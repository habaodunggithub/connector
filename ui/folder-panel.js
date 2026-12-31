// The folder panel, the same on the page of a machine and on the page of the network: where it is,
// what is in it, and what can be done with that. Picked files go to the tray, or are dragged there.
import { artOf, stripNote } from './theme.js'
import { ArchiveRestore, ArrowUp, Check, ChevronRight, ClipboardPaste, Copy, Download, Ellipsis, Eye, File, Folder, FolderInput, FolderPlus,
  House, Pencil, Play, Scissors, Send, SquareTerminal, Star, Trash2, Upload, X } from 'lucide'
import { call, changeDialog, message, onMenu, openSheet, remedy, touch, withKey } from 'shell'
import { t } from './i18n.js'
import { svg } from './model.js'
import { enter, hop, keyed, rearrange, still } from './motion.js'
import { box, element, icon } from './nodes.js'
import { button, clean, count, go, hasTerminals, iconButton, itemRow, leave, machine, named, pickMachine, request, run, size, state } from './parts.js'
import { isPinned, movePins, namedPins, onPins, putBack, togglePin } from './pins.js'
import { inTray, landed, on, send, setTray, tray } from './tray.js'

const PAGE = 100  // files the helper sends at a time
/** The folder that was open last on each machine. */
const places = new Map()
/** The last files that went to the trash of each machine, for undo. */
const trashed = new Map()
export function forgetPlaces(id) {
  places.delete(id)
  trashed.delete(id)
}

const nameOf = path => path.split('/').filter(Boolean).at(-1) || '/'
const parentOf = path => path.slice(0, path.lastIndexOf('/')) || '/'

/* Pictures of files, for what hangs under the pointer and what hops into the tray. */

const FOLDER = [
  ['path', { d: 'M6 14a6 6 0 0 1 6-6h13.5a6 6 0 0 1 4.4 1.9l3 3.2a6 6 0 0 0 4.4 1.9H60a6 6 0 0 1 6 6v29a6 6 0 0 1-6 6H12a6 6 0 0 1-6-6z', fill: '#4f7fb0' }],
  ['path', { d: 'M6 27a5 5 0 0 1 5-5h50a5 5 0 0 1 5 5v23a6 6 0 0 1-6 6H12a6 6 0 0 1-6-6z', fill: '#8fc0e6' }],
  ['path', { d: 'M9 25.5h54', stroke: '#ffffffb3', 'stroke-width': 1.5, 'stroke-linecap': 'round' }]]
const PAPER = [
  ['path', { d: 'M17 9a5 5 0 0 1 5-5h20l14 14v37a5 5 0 0 1-5 5H22a5 5 0 0 1-5-5z', fill: '#fcfdfd' }],
  ['path', { d: 'M42 4l14 14H46a4 4 0 0 1-4-4z', fill: '#b9cbd8' }],
  ...[[29, 47], [37, 47], [45, 39]].map(([y, x]) => ['path', { d: `M26 ${y}H${x}`, stroke: '#7e95a5', 'stroke-width': 2.4, 'stroke-linecap': 'round' }])]

function filePicture(items) {
  const picture = (item, extra = {}) => svg('g', extra, ...(item.directory ? FOLDER : PAPER).map(([tag, attributes]) => svg(tag, attributes)))
  const drawing = svg('svg', { width: 80, height: 70, viewBox: '0 -2 80 70' })
  if (items.length > 1) drawing.append(picture(items[1], { transform: 'rotate(9 40 34) translate(8 -1)', opacity: .75 }))
  drawing.append(picture(items[0]))
  return drawing
}

function dragPicture(items) {
  const many = items.length > 1
  const ghost = box('div', 'lifted', filePicture(items), element('span', 'clip', named(items)),
    many ? element('b', '', items.length) : null)
  document.body.append(ghost)
  return ghost
}

/** What is being dragged now. Drops from other programs have none of this. */
export let dragged = null

/** Lets a node take dragged files. `takes` may refuse them while they are over it. */
export function dropZone(node, takes, action) {
  const leave = () => node.classList.remove('over')
  node.addEventListener('dragover', event => {
    if (!dragged || !takes(dragged)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    node.classList.add('over')
  })
  node.addEventListener('dragleave', event => node.contains(event.relatedTarget) || leave())
  node.addEventListener('drop', event => {
    leave()
    if (!dragged || !takes(dragged)) return
    event.preventDefault()
    const items = dragged
    run(() => action(items))
  })
}

/* What can be done with files, here and in the folder tree beside a terminal. `refresh(host, folder)` reads a
   folder again, `moved(from, to)` hears where an item is now; without `to` it is in the trash, or in
   a place that only the machine knows. */

const itemPath = (folder, name) => folder.replace(/\/$/, '') + '/' + name

async function modify(host, item, op, fields, to, done, { refresh, moved }) {
  await request(host.id, op, { path: item.path, ...fields })
  movePins(host.id, item.path, to)
  moved?.(item.path, to)
  await refresh(host, item.folder)
  message(done)
}

async function discard(host, items, { refresh, moved }) {
  const gone = []
  const pins = []
  try {
    for (const { path } of items) {
      gone.push((await request(host.id, 'trash', { path })).trashed)
      pins.push(...movePins(host.id, path))
      moved?.(path)
    }
  } finally {
    const what = items.length === 1 ? items[0].name : count(gone.length, 'item')
    if (gone.length) trashed.set(host.id, { name: what, paths: gone, pins })
    await refresh(host, items[0].folder)
    if (gone.length) message(t('Moved to trash: {name}', { name: what }))
  }
}

export const askTrash = (host, items, told) => changeDialog(t('Move to trash?'),
  t('{name} on {machine}', { name: named(items), machine: host.label }), t('Move to trash'),
  () => discard(host, items, told), undefined, true)

export const askName = (host, item, told) => changeDialog(t('Rename item'), item.name, t('Save name'),
  name => modify(host, item, 'renameItem', { name }, itemPath(item.folder, name), t('Renamed'), told), { label: t('Name'), value: item.name })

export function askFolder(host, path, hidden, refresh) {
  changeDialog(t('New folder'), host.label + ' · ' + path, t('Create folder'), async name => {
    await request(host.id, 'mkdir', { path, name, hidden })
    await refresh(host, path)
    message(t('Folder created'))
  }, { label: t('Folder name') })
}

/** The row that pins a folder, or takes its pin away. */
export const pinRow = (host, path) => leave(Star, t(isPinned(host.id, path) ? 'Unpin' : 'Pin folder'), () => togglePin(host.id, path),
  isPinned(host.id, path) ? 'pinned' : '')

/**
 * The sheet of one item ({ from, path, folder, name, directory, size }). `open()` shows it, `take(cut)` puts
 * it in the tray, and `more` are rows of the one who asks.
 */
export function itemMenu(host, item, { open, take, more = [], sessions, ...told }) {
  const { path, folder, name, directory } = item
  const others = state.machines.filter(other => other.id !== host.id)
  const readable = !directory && go.view
  openSheet(name, host.label + ' · ' + folder,
    directory && leave(Folder, t('Open folder'), open, 'strong'),
    readable && leave(Eye, t('Open'), open, 'strong'),
    ...more,
    directory && pinRow(host, path),
    !directory && !(touch && host.here) && leave(Download, t(touch ? 'Save on this phone' : 'Download'), () => go.download(host, path), readable ? '' : 'strong'),
    sessions && directory && hasTerminals(host) && leave(Play, t('Start a session here'), () => go.startSession(host, path)),
    leave(Copy, t('Copy'), () => take(false)),
    leave(Scissors, t('Cut'), () => take(true)),
    others.length > 0 && itemRow(Send, t('Send to another machine'), () => pickMachine(t('Send to'), t('{name} · to the home folder', { name }), others, async to => {
      await send([item], to.id, await homeOf(to))
      message(t('Sending {name} to {machine}', { name, machine: to.label }))
    })),
    directory && others.length > 0 && itemRow(ArchiveRestore, t('Back up to another machine'), () => pickMachine(t('Keep backups on'),
      t('Each backup is a copy of its own. It is made when you ask for it, on the network page.'), others, async to => {
        await call('addBackup', { from: host.id, to: to.id, path, name })
        message(t('{name} is on the list of backups now', { name }))
      })),
    itemRow(Pencil, t('Rename'), () => askName(host, item, told)),
    itemRow(FolderInput, t('Move'), () => changeDialog(t('Move item'), t('{name} on {machine}', { name, machine: host.label }), t('Move item'),
      to => modify(host, item, 'moveItem', { to }, to.startsWith('/') ? itemPath(to, name) : undefined, t('Moved'), told), { label: t('Destination folder'), value: folder })),
    itemRow(Trash2, t('Move to the trash'), () => askTrash(host, [item], told), '', 'red'))
}

/* The panel */

/**
 * `sessions`: the page has terminals, so a session can start in the folder. `trayNode()`: where copied
 * files fly to. `onMove`: another folder is open now.
 */
export function createFolder({ sessions = false, trayNode = () => null, onMove = () => {} }) {
  const node = element('section', 'panel folder aura steel')
  const picked = new Set()
  let info  // the last answer of the machine
  let shown  // the machine it is from
  let drawnPlace = ''
  let asked = 0
  let closed = -1000  // when a sheet was closed: files fly off only when it no longer covers them

  const pathOf = file => info.path.replace(/\/$/, '') + '/' + file.name
  const filesOf = names => info.entries.filter(file => names.includes(file.name))
  const asItems = names => filesOf(names).map(file => ({ from: shown.id, path: pathOf(file), folder: info.path, name: file.name, directory: file.directory, size: file.directory ? undefined : file.size }))

  async function load() {
    const host = machine()
    const mine = ++asked
    if (!host) return
    if (shown?.id !== host.id) {
      picked.clear()
      info = undefined
      shown = host
      node.replaceChildren(element('p', 'none', t('Reading the folder…')))
    }
    node.setAttribute('aria-busy', 'true')
    try {
      const place = places.get(host.id) || {}
      const { directory } = await request(host.id, 'browse', { path: place.path || '~', offset: place.offset || 0, hidden: place.hidden || false })
      if (mine !== asked) return
      info = directory
      places.set(host.id, { path: info.path, offset: info.offset, hidden: info.hidden, home: place.home || (place.path ? undefined : info.path) })
      for (const name of picked) if (!info.entries.some(file => file.name === name)) picked.delete(name)
      draw()
      onMove()
    } catch (error) {
      if (mine !== asked) return
      const back = places.get(host.id)?.path && button(t('Home folder'), () => open('~'), 'outline')
      info = undefined
      drawnPlace = ''
      node.replaceChildren(...pinLine(), element('p', 'none', clean(error.message)), box('div', 'pager', remedy(error, host) || button(t('Try again'), load, 'outline'), back))
      onMove()
    } finally {
      if (mine === asked) node.removeAttribute('aria-busy')
    }
  }

  function open(path, offset = 0, hidden) {
    const place = places.get(state.selected) || {}
    places.set(state.selected, { ...place, path: path === '~' ? undefined : path, offset, hidden: hidden ?? place.hidden })
    picked.clear()
    return load()
  }

  /** Reads the folder again when it is the one that changed. */
  const refresh = (host, path) => (shown?.id === host.id && node.isConnected && info?.path === path ? load() : undefined)

  function take(names, cut) {
    const items = asItems(names).map(item => ({ ...item, cut }))
    if (!items.length) return
    const rows = [...node.querySelectorAll('.line')].filter(line => names.includes(line.dataset.name))
    const target = trayNode()
    const wait = target ? hop(rows, line => filePicture(filesOf([line.dataset.name])), target, performance.now() - closed < 120 ? 160 : 0) : 0
    picked.clear()
    setTray(items, wait)
    message(t(cut ? 'Cut {name}. Open the folder it should go to and paste.' : 'Copied {name}. Open the folder it should go to and paste.', { name: named(items) }))
  }

  /** Shows a file, with the others of the folder next to it. Only an app that has readers can do this. */
  function look(file) {
    const files = info.entries.filter(other => !other.directory)
    return go.view(shown, files.map(other => ({ name: other.name, size: other.size, path: pathOf(other) })), files.indexOf(file))
  }

  function manage(file) {
    const host = shown
    const [item] = asItems([file.name])
    itemMenu(host, item, {
      sessions, refresh, moved: () => picked.delete(file.name),
      open: () => (file.directory ? open(item.path) : go.view && look(file)),
      take(cut) {
        closed = performance.now()
        take([file.name], cut)
      },
    })
  }

  const newFolder = () => askFolder(shown, info.path, info.hidden, refresh)

  async function upload() {
    const host = shown
    const { path, uploadHere } = info
    message(t('Sending files…'))
    try {
      const sent = await call('upload', { id: host.id, folder: uploadHere ? path : undefined })
      message(sent.queued ? t('Sending {name} to {machine}', { name: count(sent.queued, 'file'), machine: host.label })
        : sent.length ? t('{n} saved. Last file: {path}', { n: sent.length, path: sent.at(-1).saved }) : '')
    } catch (error) {
      message()
      throw error
    } finally {
      if (uploadHere) await refresh(host, path)
    }
  }

  function menu() {
    const host = shown
    const { path, hidden } = info
    openSheet(t('This folder'), path,
      sessions && hasTerminals(host) && leave(SquareTerminal, t('Start a session here'), () => go.startSession(host, path), 'strong'),
      pinRow(host, path),
      itemRow(FolderPlus, t('New folder'), newFolder),
      !touch && leave(Upload, t('Upload files here'), upload),
      leave(File, t(hidden ? 'Hide dotfiles' : 'Show dotfiles'), () => open(path, 0, !hidden)),
      leave(Copy, t('Copy the path'), async () => {
        await call('copy', { text: path })
        message(t('Path copied'))
      }))
  }

  const pasteHere = () => go.paste({ id: shown.id, path: info.path })

  function headLine() {
    if (picked.size) {
      const names = [...picked]
      return box('div', 'head',
        iconButton(X, t('Clear the selection'), unpick),
        box('div', 'grow', element('h2', 'clip', t('{name} selected', { name: count(names.length, 'item') })), element('small', '', shown.label)),
        iconButton(Copy, withKey(t('Copy'), 'Ctrl+C'), () => take(names, false)),
        iconButton(Scissors, withKey(t('Cut'), 'Ctrl+X'), () => take(names, true)),
        iconButton(Trash2, t('Move to the trash'), () => askTrash(shown, asItems(names), { refresh, moved: () => picked.clear() })))
    }
    const host = shown
    const { path } = info
    const up = iconButton(ArrowUp, t('Up one folder'), () => open(parentOf(path)))
    up.disabled = path === '/'
    const gone = trashed.get(host.id)
    let undo = null
    if (gone) {
      undo = button(t('Undo trash'), async () => {
        for (const path of gone.paths) await request(host.id, 'untrash', { path })
        if (trashed.get(host.id) === gone) trashed.delete(host.id)
        putBack(host.id, gone.pins)
        await load()
        message(t('It is back'))
      }, 'chip')
      undo.title = t('Restore {name}', { name: gone.name })
    }
    const put = iconButton(ClipboardPaste, withKey(t('Paste here'), 'Ctrl+V'), pasteHere)
    put.disabled = !tray.length
    return box('div', 'head', up,
      box('div', 'grow', element('h2', 'clip', path === places.get(host.id)?.home && !sessions ? host.label : nameOf(path)),
        element('small', '', count(info.folders, 'folder') + ' · ' + count(info.files, 'file'))),
      undo,
      touch ? null : !sessions || tray.length ? put : null, // The bar of the tray has this button, too.
      sessions && hasTerminals(host) ? iconButton(SquareTerminal, t('Start a session here'), () => go.startSession(host, path)) : null,
      touch ? null : iconButton(Star, t(isPinned(host.id, path) ? 'Unpin' : 'Pin folder'), () => togglePin(host.id, path), 'circle spare' + (isPinned(host.id, path) ? ' pinned' : '')),
      iconButton(House, t('Home folder'), () => open('~')),
      sessions ? null : iconButton(FolderPlus, t('New folder'), newFolder, 'circle spare'),
      touch ? null : iconButton(Upload, t('Upload files here'), upload, 'circle spare'),
      iconButton(Ellipsis, t('Folder actions'), menu))
  }

  /** The pinned folders, one press away. Also there when a folder cannot be read: it may be a pin that is gone. */
  function pinLine() {
    const pins = namedPins(shown.id)
    if (!pins.length) return []
    const host = shown
    const line = box('nav', 'pins', ...pins.map(({ path, name }) => {
      const chip = button('', () => open(path), 'chip')
      chip.append(icon(Star), element('span', 'clip', name))
      chip.title = path
      if (path === info?.path) {
        chip.classList.add('on')
        chip.setAttribute('aria-current', 'true')
      }
      onMenu(chip, () => openSheet(name, host.label + ' · ' + path, leave(Folder, t('Open folder'), () => open(path), 'strong'), pinRow(host, path)))
      return chip
    }))
    line.setAttribute('aria-label', t('Pinned folders'))
    return [line]
  }

  function crumbs() {
    const parts = info.path.split('/').filter(Boolean)
    const line = element('nav', 'crumbs')
    line.setAttribute('aria-label', t('Path'))
    line.append(button('/', () => open('/'), 'crumb'))
    parts.forEach((name, i) => line.append(icon(ChevronRight), button(name, () => open('/' + parts.slice(0, i + 1).join('/')), 'crumb')))
    return line
  }

  function unpick() {
    picked.clear()
    draw()
  }

  function toggle(file) {
    if (!picked.delete(file.name)) picked.add(file.name)
    draw()
    // The rows are new now, and the keyboard should stay on the same one.
    ;[...node.querySelectorAll('.line')].find(line => line.dataset.name === file.name)?.querySelector('.entry').focus({ preventScroll: true })
  }

  function row(file) {
    const path = pathOf(file)
    const chosen = picked.has(file.name)
    const pick = box('span', 'pick', icon(chosen ? Check : file.directory ? Folder : File))
    pick.title = t('Select')
    const entry = button('', event => {
      if (event.ctrlKey || picked.size || event.target.closest('.pick')) toggle(file)
      else if (file.directory) return open(path)
      else if (go.view) return look(file)
      else manage(file)
    }, file.directory ? 'entry' : 'entry file')
    entry.append(pick, element('span', 'grow', file.name))
    if (!file.directory) entry.append(element('small', '', size(file.size)))
    if (picked.size) entry.setAttribute('aria-pressed', String(chosen))
    const line = box('div', 'line' + (chosen ? ' picked' : ''), entry, sessions && !file.directory
      ? iconButton(Download, t('Download {name}', { name: file.name }), () => go.download(shown, path))
      : iconButton(Ellipsis, t('Manage {name}', { name: file.name }), () => manage(file)))
    line.dataset.name = file.name
    keyed(line, 'file:' + shown.id + path)
    if (landed.delete(shown.id + path)) line.classList.add('landed')
    line.classList.toggle('leaving', !!inTray(shown.id, path)?.cut)
    line.draggable = !touch // There, holding a row opens its menu.
    line.addEventListener('dragstart', event => {
      const names = chosen ? [...picked] : [file.name]
      dragged = asItems(names)
      const ghost = dragPicture(filesOf(names))
      event.dataTransfer.setData('text/plain', names.join('\n'))
      event.dataTransfer.effectAllowed = 'copy'
      event.dataTransfer.setDragImage(ghost, ghost.offsetWidth / 2, 42)
      // The browser takes its picture now; after that the drawing is no longer needed.
      setTimeout(() => {
        ghost.remove()
        for (const other of node.querySelectorAll('.line')) other.classList.toggle('held', names.includes(other.dataset.name))
      })
    })
    line.addEventListener('dragend', () => {
      dragged = null
      node.querySelectorAll('.held').forEach(other => other.classList.remove('held'))
    })
    onMenu(line, () => manage(file))
    return line
  }

  function draw() {
    if (!info) return
    stripNote(node, 'PATH', info.path)
    node.dataset.art = artOf(info.path)
    const lines = info.entries.map(row)
    const pager = element('div', 'pager')
    if (info.offset) pager.append(button(t('Previous'), () => open(info.path, info.offset - PAGE), 'outline'))
    if (info.folders + info.files > info.offset + PAGE) pager.append(button(t('Next'), () => open(info.path, info.offset + PAGE), 'outline'))
    const list = box('div', 'entries', ...(lines.length ? lines : [element('p', 'none', t('This folder is empty.'))]), pager)
    const place = shown.id + info.path + ':' + info.offset
    // In the same folder rows glide; another folder comes in from the side it lies on.
    if (place === drawnPlace) {
      const scrolled = node.querySelector('.entries')?.scrollTop || 0
      // Scrolled back before the rows are measured, or each would glide by as much as the list was scrolled.
      return rearrange(node, () => {
        node.replaceChildren(headLine(), ...pinLine(), crumbs(), list)
        list.scrollTop = scrolled
      })
    }
    const was = drawnPlace.replace(/:\d+$/, '')
    const now = shown.id + info.path
    const within = (inner, outer) => inner.startsWith(outer.replace(/\/$/, '') + '/') && inner !== outer
    const x = !was ? 0 : within(now, was) ? 22 : within(was, now) ? -22 : 0
    drawnPlace = place
    node.replaceChildren(headLine(), ...pinLine(), crumbs(), list)
    if (still() || !lines.length) return
    // Every row comes in. The wave runs over the rows in sight, faster when there are many; those below arrive with its end.
    const sight = Math.ceil(Math.min(list.clientHeight, innerHeight) / (lines[0].offsetHeight || 38))
    const step = Math.min(16, 320 / sight)
    lines.forEach((line, i) => enter(line, { x, y: x ? 0 : 10, delay: Math.min(i, sight) * step, duration: 220 }))
  }

  /** Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+A and Escape. True when the key was meant for files. */
  function key(event) {
    if (!info || !node.isConnected) return false
    const letter = event.key.toLowerCase()
    if (event.key === 'Escape' && picked.size) unpick()
    else if (!event.ctrlKey || event.shiftKey || event.altKey) return false
    else if ((letter === 'c' || letter === 'x') && picked.size && !String(getSelection())) take([...picked], letter === 'x')
    else if (letter === 'v' && tray.length) run(pasteHere)
    else if (letter === 'a') {
      info.entries.forEach(file => picked.add(file.name))
      draw()
    } else return false
    return true
  }

  onPins(id => { if (node.isConnected && shown?.id === id) info ? draw() : run(load) })
  on('tray', () => { if (node.isConnected) draw() })
  on('arrived', item => {
    if (!node.isConnected || !info) return
    if ((item.to === shown.id && item.folder === info.path) || (item.cut && item.from === shown.id)) run(load)
  })
  return { node, load, open, key, place: () => (info && shown ? { id: shown.id, path: info.path, title: nameOf(info.path) } : null) }
}

/** The home folder of a machine as a full path, which is what the copying needs. */
export async function homeOf(host) {
  const known = places.get(host.id)?.home
  if (known) return known
  const { directory } = await request(host.id, 'browse', { path: '~' })
  places.set(host.id, { ...places.get(host.id), home: directory.path })
  return directory.path
}
