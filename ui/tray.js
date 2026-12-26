// The tray, what is on its way, and the backups. Files wait in the tray until they are pasted;
// the copying itself is done outside the page (desktop/queue.cjs, Transfers.java), which tells how far it is.
import { ArchiveRestore, ClipboardPaste, Copy, Database, Download, File, Folder, Pause, Play, RotateCw, Scissors, Trash2, X } from 'lucide'
import { call, message, onTransfers, openSheet, touch, withKey } from 'shell'
import { locale, t } from './i18n.js'
import { follow, keyed, redraw } from './motion.js'
import { box, element, icon } from './nodes.js'
import { button, clean, count, iconButton, labelOf, leave, named, request, size, state } from './parts.js'

/** Files to paste: { from, path, folder, name, directory, size, cut }. */
export let tray = []
export let transfers = { jobs: [], finished: [], backups: [] }
/** Where files just arrived, so that their rows can light up once: machine id + path. */
export const landed = new Set()

const listeners = { tray: new Set(), transfers: new Set(), arrived: new Set() }
/** `arrived` gets each copy that ended. */
export const on = (what, action) => listeners[what].add(action)
const tell = (what, ...values) => listeners[what].forEach(action => action(...values))

export function setTray(items, wait = 0) {
  tray = items
  tell('tray', wait)
}

export const inTray = (from, path) => tray.find(item => item.from === from && item.path === path)

/** Files that are dropped on the tray join what is there already, from any machine and folder. */
export function collect(items) {
  const fresh = items.filter(item => !inTray(item.from, item.path))
  setTray([...tray, ...fresh.map(item => ({ ...item, cut: false }))])
  message(fresh.length ? t('{name} is in the tray', { name: named(fresh) }) : t('Already in the tray'))
}

/** Sends files on their way. Folders cannot go inside themselves, and nothing is moved to where it is. */
export async function send(items, to, folder) {
  const own = item => item.from === to
  if (items.some(item => own(item) && item.directory && (folder + '/').startsWith(item.path + '/')))
    throw new Error(t('A folder cannot go inside itself. Open another folder first.'))
  const moving = items.filter(item => !(item.cut && own(item) && item.folder === folder))
  if (!moving.length) throw new Error(t('These files are already here.'))
  await call('paste', { items: moving.map(({ from, path, name, cut, directory }) => ({ from, path, name, cut, directory, to, folder })) })
}

/** A cut goes once; a copy stays in the tray and can be pasted again somewhere else. */
export async function paste(to, folder) {
  if (!tray.length || !folder) return
  await send(tray, to, folder)
  setTray(tray.filter(item => !item.cut))
}

/* What is told about the copies */

let known
function arrive(next) {
  transfers = next
  const ended = known ? next.finished.filter(item => !known.has(item.id)) : []
  known = new Set(next.finished.map(item => item.id))
  for (const item of ended) {
    if (item.saved) landed.add(item.to + item.saved)
    tell('arrived', item)
    if (item.skipped) message(t('{name} was copied, except {n} links or unreadable files.', { name: item.name, n: item.skipped }))
    else if (item.stayed) message(t('{name} was copied. The original stays, because it has changed meanwhile.', { name: item.name }))
  }
  tell('transfers')
}
onTransfers(arrive)
export const readTransfers = async () => arrive(await call('transfers'))

/* Panels */

const kind = item => (item.cut ? Scissors : item.directory ? Folder : File)
const total = items => items.reduce((sum, item) => sum + (item.size || 0), 0)

/** `place()` tells the open folder as { id, path, title }, or nothing while it is not known. */
export function trayPanel({ place, below }) {
  const node = element('section', 'panel tray aura ember')
  const clear = () => setTray([])
  const drop = () => {
    const target = place()
    if (!target) throw new Error(t('Open the folder to paste into first.'))
    return paste(target.id, target.path)
  }
  function draw(wait = 0) {
    const target = place()
    const pasteButton = className => {
      const item = button('', drop, className)
      item.append(icon(ClipboardPaste), element('span', '', t('Paste')))
      item.title = target ? withKey(t('Paste into {name}', { name: target.title }), 'Ctrl+V') : ''
      return item
    }
    const bytes = total(tray)
    const sources = new Set(tray.map(item => item.from))
    follow(below(), () => redraw(node, [
      box('div', 'between', element('h2', '', t('Tray')), tray.length ? iconButton(Trash2, t('Empty the tray'), clear) : null),
      ...(tray.length ? [
        box('div', 'entries', ...tray.map(item => keyed(box('div', 'line',
          box('div', 'item use', icon(kind(item)),
            box('span', 'grow', element('span', 'clip', item.name), element('small', 'clip', t(item.cut ? 'Cut from {name}' : 'Copy from {name}', { name: labelOf(item.from) }))),
            element('small', '', item.directory ? '' : size(item.size))),
          iconButton(X, t('Remove {name} from the tray', { name: item.name }), () => setTray(tray.filter(other => other !== item)))), 'tray:' + item.from + item.path))),
        box('div', 'between foot', element('small', '', count(tray.length, 'item') + (bytes ? ' · ' + size(bytes) : '')), pasteButton('solid')),
        // On a phone and in a narrow window the tray is one bar at the bottom.
        box('div', 'brief', icon(tray[0].cut ? Scissors : Copy),
          box('span', 'grow', element('span', 'clip', named(tray)),
            element('small', 'clip', t('from {name}', { name: sources.size === 1 ? labelOf(tray[0].from) : count(sources.size, 'machine') }))),
          iconButton(X, t('Empty the tray'), clear), pasteButton('solid')),
      ] : [box('p', 'none', icon(Download), element('span', '', t(touch ? 'Files that you copy or cut wait here.' : 'Drag files and folders here')))]),
    ], { delay: wait }))
    node.dataset.count = tray.length
  }
  on('tray', draw)
  return { node, draw }
}

const clock = time => new Date(time).toLocaleTimeString(touch ? locale() : [], { hour: '2-digit', minute: '2-digit' })

function left(job) {
  if (!job.rate || job.done >= job.total) return ''
  const seconds = (job.total - job.done) / job.rate
  return seconds < 60 ? t('less than a minute') : seconds < 5400 ? t('{n} min left', { n: Math.round(seconds / 60) }) : t('{n} hours left', { n: (seconds / 3600).toFixed(1) })
}

function doing(job) {
  if (job.state === 'paused') return t('Paused')
  if (job.state === 'failed') return clean(job.error)
  if (job.state === 'waiting') return t('Next in line')
  if (job.error) return t('Waiting for the network')
  if (job.checking) return t(job.total && job.done >= job.total ? 'Checking the copy' : 'Reading the file')
  return [size(job.rate || 0) + '/s', left(job)].filter(Boolean).join(' · ')
}

export function queuePanel() {
  const node = element('section', 'panel queue aura dusk')
  let drawn = ''
  let rows = new Map()
  const way = job => labelOf(job.from) + ' → ' + labelOf(job.to)

  function row(job) {
    const detail = element('small', 'clip')
    const value = element('b')
    const use = box('div', 'item use', box('span', 'grow', element('span', 'clip', job.name), detail), value)
    rows.set(job.id, next => {
      detail.textContent = doing(next) + (next.state === 'failed' ? '' : ' · ' + way(next))
      detail.title = detail.textContent
      detail.classList.toggle('high', next.state === 'failed')
      const part = next.total ? next.done / next.total : 0
      value.textContent = Math.floor(100 * part) + '%'
      use.style.setProperty('--part', part.toFixed(3))
    })
    const broken = job.state === 'failed'
    const halted = broken || job.state === 'paused'
    return keyed(box('div', 'line', use,
      halted ? iconButton(broken ? RotateCw : Play, t(broken ? 'Try again' : 'Resume'), () => call('resumeTransfer', { id: job.id }))
        : iconButton(Pause, t('Pause'), () => call('pauseTransfer', { id: job.id })),
      iconButton(X, t('Cancel'), () => call('cancelTransfer', { id: job.id }))), 'job:' + job.id)
  }

  function draw() {
    const { jobs, finished } = transfers
    // Between two drawings only the numbers change, so that the bars run without a break.
    const next = JSON.stringify([jobs.map(job => [job.id, job.state]), finished.map(item => item.id), state.machines.map(host => host.label)])
    if (next !== drawn) {
      drawn = next
      rows = new Map()
      const lines = jobs.map(row)
      jobs.forEach(job => rows.get(job.id)(job))
      redraw(node, [
        element('h2', '', t('Transferring')),
        lines.length ? box('div', 'entries', ...lines) : element('p', 'none', t('Nothing is on its way.')),
        ...(finished.length ? [
          keyed(element('h2', '', t('Done today')), 'done'),
          box('div', 'entries', ...finished.map(item => {
            const line = box('div', 'line', box('div', 'item use',
              box('span', 'grow', element('span', 'clip', item.name), element('small', 'clip', way(item))), element('small', '', clock(item.time))))
            line.title = item.saved
            return keyed(line, 'done:' + item.id)
          })),
        ] : []),
      ])
    } else {
      jobs.forEach(job => rows.get(job.id)?.(job))
    }
  }
  on('transfers', draw)
  return { node, draw }
}

export function when(time) {
  if (!time) return t('Never yet')
  const date = new Date(time)
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(time).setHours(0, 0, 0, 0)) / 864e5)
  return (days <= 0 ? t('Today') : days === 1 ? t('Yesterday') : days < 7 ? t('{n} days ago', { n: days }) : date.toLocaleDateString(touch ? locale() : [])) + (days < 2 ? ', ' + clock(time) : '')
}

/** Databases that Connector can back up, and the folders the person chose. Each runs only when asked. */
export function backupPanel() {
  const node = element('section', 'panel backups aura plum')
  const databases = new Map()  // machine id → time of the newest backup, or 0

  async function read() {
    await Promise.all(state.machines.map(async host => {
      try {
        const { database } = await request(host.id, 'database')
        if (database.state === 'ready') databases.set(host.id, 1000 * (database.backups?.entries[0]?.modified || 0))
        else databases.delete(host.id)
      } catch {}  // A machine that is off, or a phone without databases, simply has no row.
    }))
    draw()
  }

  function draw() {
    const line = (id, symbol, name, note, busy, action, menu) => {
      const item = box('div', 'item use', icon(symbol), box('span', 'grow', element('span', 'clip', name), element('small', 'clip', note)))
      const go = iconButton(ArchiveRestore, t('Back up {name} now', { name }), action)
      go.disabled = busy
      return keyed(box('div', 'line', item, go, menu), 'backup:' + id)
    }
    const rows = [
      ...state.machines.filter(host => databases.has(host.id)).map(host => line(host.id, Database, t('Database'), when(databases.get(host.id)) + ' · ' + host.label, false, async () => {
        message(t('Creating backup…'))
        await request(host.id, 'databaseBackup')
        message(t('The database is backed up on {name}', { name: host.label }))
        await read()
      })),
      ...transfers.backups.map(item => {
        const busy = transfers.jobs.some(job => job.backup === item.id)
        return line(item.id, Folder, item.name, (busy ? t('Running') : when(item.last)) + ' · ' + labelOf(item.from) + ' → ' + labelOf(item.to), busy,
          () => call('runBackup', { id: item.id }),
          iconButton(X, t('Remove this backup'), () => openSheet(t('Remove this backup?'), t('The copies that were already made stay on {name}.', { name: labelOf(item.to) }),
            leave(Trash2, t('Remove {name}', { name: item.name }), () => call('removeBackup', { id: item.id }), 'red'))))
      }),
    ]
    redraw(node, [element('h2', '', t('Backups')),
      rows.length ? box('div', 'entries', ...rows) : element('p', 'none', t('Open the menu of a folder and choose Back up to keep copies of it on another machine.'))])
  }
  let drawn = ''
  on('transfers', () => {
    const next = JSON.stringify([transfers.backups, transfers.jobs.map(job => job.backup)])
    if (next === drawn) return
    drawn = next
    draw()
  })
  return { node, draw, read }
}
