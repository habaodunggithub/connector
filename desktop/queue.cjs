// What is being copied between the machines. It is written down, so a large copy goes on after
// the network was gone, after a pause, and after Connector was closed.
const { randomBytes } = require('node:crypto')
const fs = require('node:fs')
const { posix } = require('node:path')

const AT_ONCE = 2
const WAITS = [2, 5, 15, 30, 60, 60, 60, 60]  // seconds before the next try
// The network's fault, or a copy that says itself that it can be resumed.
const PASSING = /^E(CONN|HOST|NET|PIPE|TIMEDOUT|AI_)|clos(e|ing)|one piece|partial copy|did not arrive as it was sent|without a response|time(d )?out|not connected|channel open|JSON/i
const KEPT = 40

const passes = error => PASSING.test(error.code || '') || PASSING.test(error.message)

class Queue {
  constructor({ file, copy, discard, connections, host, prepare, onChange }) {
    Object.assign(this, { file, copy, discard, connections, host, prepare, onChange })
    this.running = new Map()
    this.data = { jobs: [], finished: [], leftovers: [], backups: [] }
    try {
      Object.assign(this.data, JSON.parse(fs.readFileSync(file, 'utf8')))
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    // Nothing starts by itself when the app opens: the person may be on a mobile network now.
    for (const job of this.data.jobs) if (job.state !== 'failed') job.state = 'paused'
  }

  save() {
    const draft = this.file + '.tmp'
    fs.writeFileSync(draft, JSON.stringify(this.data), { mode: 0o600 })
    fs.renameSync(draft, this.file)
  }

  list() {
    const today = new Date().toDateString()
    return {
      jobs: this.data.jobs,
      finished: this.data.finished.filter(item => new Date(item.time).toDateString() === today),
      backups: this.data.backups,
    }
  }

  /** Progress is told a few times a second, everything else at once. */
  tell(now = true) {
    if (now) {
      clearTimeout(this.timer)
      this.timer = undefined
      this.save()
      this.onChange(this.list())
    } else {
      this.timer ||= setTimeout(() => { this.timer = undefined; this.onChange(this.list()) }, 300)
    }
  }

  find(id) {
    const job = this.data.jobs.find(item => item.id === id)
    if (!job) throw new Error('This copy has already ended.')
    return job
  }

  add(items) {
    const jobs = items.map(({ from, to, path, folder, cut, name, directory, as, backup }) => ({
      id: randomBytes(8).toString('hex'), from, to, path, folder, cut: !!cut, name, directory: !!directory, as, backup,
      state: 'waiting', done: 0, total: 0,
    }))
    this.data.jobs.push(...jobs)
    this.next()
    return jobs.map(job => job.id)
  }

  /** Starts what may run now, and tells how things stand. */
  next() {
    for (const job of this.data.jobs) {
      if (this.running.size >= AT_ONCE) break
      if (job.state === 'waiting' && !this.running.has(job.id)) this.run(job)
    }
    this.tell()
  }

  async run(job) {
    const controller = new AbortController()
    this.running.set(job.id, controller)
    Object.assign(job, { state: 'running', error: undefined, rate: 0, checking: true })
    let marks = []
    let failures = 0
    try {
      for (;;) {
        try {
          const result = await this.copy(this.connections, this.host(job.from), this.host(job.to), {
            path: job.path, folder: job.folder, as: job.as, cut: job.cut, id: job.id, signal: controller.signal,
            onProgress: ({ done, total, checking }) => {
              if (controller.signal.aborted) return
              if (done > job.done) failures = 0
              Object.assign(job, { done, total, checking, error: undefined })
              const now = Date.now()
              if (checking) marks = []
              else if (!marks.length || now - marks.at(-1)[0] > 250) marks = [...marks.filter(([time]) => now - time < 4000), [now, done]]
              const [time, before] = marks[0] || [now, done]
              job.rate = now - time > 700 ? 1000 * (done - before) / (now - time) : job.rate
              this.tell(false)
            },
          })
          return this.finish(job, result)
        } catch (error) {
          controller.signal.throwIfAborted()
          if (!passes(error) || failures >= WAITS.length) {
            Object.assign(job, { state: 'failed', error: error.message, rate: 0 })
            return
          }
          Object.assign(job, { error: 'Waiting for the network', rate: 0 })
          marks = []
          this.tell()
          await rest(1000 * WAITS[failures++], controller.signal)
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) Object.assign(job, { state: 'failed', error: error.message, rate: 0 })
    } finally {
      if (this.running.get(job.id) === controller) this.running.delete(job.id)
      if (!this.closed) this.next()
    }
  }

  finish(job, { saved, skipped, trashed }) {
    this.data.jobs = this.data.jobs.filter(item => item !== job)
    const { id, name, from, to, folder, cut, directory, total } = job
    this.data.finished.unshift({ id, name, from, to, folder, cut, directory, total, saved, skipped: skipped.length,
      // A cut whose original had to stay is worth a word.
      stayed: cut && from !== to && !trashed, time: Date.now() })
    this.data.finished.splice(KEPT)
    const backup = this.data.backups.find(item => item.id === job.backup)
    if (backup) Object.assign(backup, { last: Date.now(), saved })
    this.sweep()
  }

  stop(job, state) {
    job.state = state
    job.rate = 0
    this.running.get(job.id)?.abort(new Error('Stopped'))
    this.running.delete(job.id)
  }

  pause(id) {
    this.stop(this.find(id), 'paused')
    this.next()
  }

  resume(id) {
    const job = this.find(id)
    if (this.running.has(id)) return
    Object.assign(job, { state: 'waiting', error: undefined })
    this.next()
  }

  cancel(id) {
    const job = this.find(id)
    this.stop(job, 'cancelled')
    this.data.jobs = this.data.jobs.filter(item => item !== job)
    this.data.leftovers.push({ id, to: job.to, folder: job.folder })
    this.next()
    return this.sweep()
  }

  /** Removes what had arrived of cancelled copies. A machine that is off now gets another chance later. */
  async sweep() {
    for (const item of [...this.data.leftovers]) {
      try {
        await this.discard(this.connections, this.host(item.to), item.folder, item.id)
      } catch (error) {
        if (passes(error) || (item.tries = (item.tries || 0) + 1) < 4) continue
      }
      this.data.leftovers = this.data.leftovers.filter(other => other !== item)
      this.save()
    }
  }

  /** A machine that was removed takes its copies and backups with it. */
  forget(host) {
    for (const job of this.data.jobs.filter(item => item.from === host || item.to === host)) this.stop(job, 'cancelled')
    const other = item => item.from !== host && item.to !== host
    for (const list of ['jobs', 'leftovers', 'backups']) this.data[list] = this.data[list].filter(other)
    this.next()
  }

  /* Backups: a folder that is copied to another machine under the day's date, whenever it is asked for. */

  addBackup({ from, path, name, to }) {
    if (!this.data.backups.some(item => item.from === from && item.path === path && item.to === to))
      this.data.backups.push({ id: randomBytes(8).toString('hex'), from, path, name, to })
    this.tell()
  }

  removeBackup(id) {
    this.data.backups = this.data.backups.filter(item => item.id !== id)
    this.tell()
  }

  async runBackup(id) {
    const backup = this.data.backups.find(item => item.id === id)
    if (!backup) throw new Error('This backup is no longer set up.')
    if (this.data.jobs.some(job => job.backup === id)) throw new Error('This backup is already running.')
    const folder = await this.prepare(this.host(backup.to))
    const { name, ext } = posix.parse(backup.name)
    const now = new Date()
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-')
    this.add([{ ...backup, folder, as: name + ' ' + day + ext, directory: true, backup: id }])
  }

  close() {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.timer)
    this.save()
    for (const controller of this.running.values()) controller.abort(new Error('Stopped'))
  }
}

const rest = (time, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, time)
  signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason) }, { once: true })
})

module.exports = { Queue }
