// Copies or moves a file or folder from one machine to another. The bytes pass through this
// computer, so the machines need no keys for each other.
const { randomBytes } = require('node:crypto')
const { posix } = require('node:path')
const { Readable, Transform } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const { request, response } = require('./connection.cjs')

/**
 * The bytes of a file from `offset` on, after the line that says how long the whole of it is. `stamp` names
 * this state of the file: null when it may not be changed, undefined from a helper that cannot save it.
 */
async function fetchFrom(connections, host, path, offset) {
  const channel = await connections.open(host, { op: 'fetch', path, offset })
  channel.end()
  const iterator = channel[Symbol.asyncIterator]()
  let header = Buffer.alloc(0)
  for (;;) {
    const { value, done } = await iterator.next()
    if (done) throw new Error('The host closed the file transfer.')
    const newline = value.indexOf(10)
    header = Buffer.concat([header, newline < 0 ? value : value.subarray(0, newline)])
    if (header.length > 65536) throw new Error('Invalid file header.')
    if (newline < 0) continue
    const answer = JSON.parse(header.toString('utf8'))
    if (answer.error) throw new Error(answer.error)
    async function* body() {
      try {
        if (newline + 1 < value.length) yield value.subarray(newline + 1)
        for (let next = await iterator.next(); !next.done; next = await iterator.next()) yield next.value
      } finally {
        channel.destroy()
      }
    }
    const stream = Readable.from(body())
    stream.once('close', () => channel.destroy()) // Also when nobody read any of it.
    return { size: answer.file.size, stamp: answer.file.stamp, stream }
  }
}

/** Sends a request that carries bytes and waits for its answer. */
async function send(connections, host, body, source, count) {
  const channel = await connections.open(host, body)
  const answer = response(channel)
  const meter = new Transform({
    transform(bytes, encoding, done) {
      count?.(bytes.length)
      done(null, bytes)
    },
  })
  try {
    // The answer decides: the host counts the bytes itself, and it may answer and leave before
    // the sending side has closed, which would otherwise look like a failure.
    const [result] = await Promise.allSettled([answer, pipeline(source, meter, channel)])
    if (result.status === 'rejected') throw result.reason
    return result.value
  } finally {
    channel.destroy()
  }
}

/** The same connections, but giving up ends every channel that is open and opens no more. */
function abortable(connections, signal) {
  if (!signal) return connections
  return {
    async open(host, body) {
      signal.throwIfAborted()
      const channel = await connections.open(host, body)
      const end = () => channel.destroy()
      channel.once('close', () => signal.removeEventListener('abort', end))
      signal.addEventListener('abort', end, { once: true })
      if (signal.aborted) end()
      return channel
    },
  }
}

/** A helper from before copying existed takes the request for one about a session. */
async function current(host, answer) {
  try {
    return await answer
  } catch (error) {
    if (/session has changed|unknown request/i.test(error.message))
      throw new Error('Update Connector on ' + (host.label || host.ip) + ' first: run install.sh there again, or install.cmd on Windows.')
    throw error
  }
}

const listing = (connections, host, path) => request(connections, host, { op: 'tree', path }).then(r => r.tree)

/**
 * `path` on `from` goes into `folder` on `to`, there called `as` if that is given. Run it again with
 * the same `id` after a failure or an abort: what already arrived is not sent again. With `cut` the
 * original goes to the trash, but only when everything in it was copied and nothing changed meanwhile.
 */
function copy(connections, from, to, options) {
  const { signal } = options
  const work = carry(abortable(connections, signal), from, to, options)
  if (!signal) return work
  // A host may take long to close a channel, for example while it reads a large file.
  return new Promise((resolve, reject) => {
    const give = () => reject(signal.reason)
    if (signal.aborted) give()
    signal.addEventListener('abort', give, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', give))
  })
}

async function carry(connections, from, to, { path, folder, as, cut = false, id = randomBytes(8).toString('hex'), onProgress }) {
  if (cut && from.id === to.id) {
    const moved = await request(connections, from, { op: 'moveItem', path, to: folder })
    return { saved: moved.path, skipped: [], trashed: false }
  }
  const tree = await current(from, listing(connections, from, path))
  const files = tree.entries.filter(entry => !entry.directory)
  const total = files.reduce((sum, file) => sum + file.size, 0)
  const staged = { directory: folder, id }
  const { have, free } = await current(to, request(connections, to, { op: 'stage', ...staged }))
  const name = as || tree.name
  const renamed = relative => name + relative.slice(tree.name.length)
  let done = files.reduce((sum, file) => sum + Math.min(have[renamed(file.path)] ?? 0, file.size), 0)
  if (total - done > free) throw new Error('The other machine does not have enough free space.')
  const report = (file, checking = false) => onProgress?.({ done, total, file, checking })

  const parent = posix.dirname(path.replace(/\/+$/, ''))
  const manifest = { name, directories: [], files: [] }
  for (const entry of tree.entries) {
    const target = renamed(entry.path)
    if (entry.directory) {
      manifest.directories.push(target)
      continue
    }
    const source = posix.join(parent, entry.path)
    report(entry.path, true)
    const { size, sha256 } = await request(connections, from, { op: 'digest', path: source })
    if (size !== entry.size) throw new Error('The file has changed. Start the copy again.')
    manifest.files.push({ path: target, size, sha256 })
    const offset = have[target]
    if (offset !== undefined && offset >= size) continue  // The check at the end still reads it.
    const { stream } = await fetchFrom(connections, from, source, offset ?? 0)
    await send(connections, to, { op: 'deposit', ...staged, path: target, offset: offset ?? 0, length: size - (offset ?? 0) },
      stream, bytes => { done += bytes; report(entry.path) })
  }

  report('', true)
  const text = Buffer.from(JSON.stringify(manifest))
  const { saved } = await send(connections, to, { op: 'commit', ...staged, length: text.length }, Readable.from([text]))

  let trashed = false
  if (cut && !tree.skipped.length) {
    const now = await listing(connections, from, path)
    if (JSON.stringify(now) === JSON.stringify(tree)) {
      await request(connections, from, { op: 'trash', path })
      trashed = true
    }
  }
  return { saved, skipped: tree.skipped, trashed }
}

/** Gives up on a copy that failed, and removes what had arrived of it. */
const discard = (connections, to, folder, id) => request(connections, to, { op: 'discard', directory: folder, id })

module.exports = { abortable, copy, current, discard, fetchFrom, send }
