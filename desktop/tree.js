// The folders and files beside a terminal, as a tree. Its top is the folder the terminal is in, until the
// person goes up from there. Only what is unfolded is read, a hundred names at a time.
import { Braces, ChevronDown, ChevronRight, ChevronsDownUp, ClipboardPaste, Copy, CornerLeftUp, Ellipsis, Eye, EyeOff, File, FilePlus, FileText, Film, Folder,
  FolderPlus, Image, LocateFixed, Music, RefreshCw, SquareTerminal, Star, Table, Upload } from 'lucide'
import { askFolder, askName, askTrash, itemMenu, pinRow } from '../ui/folder-panel.js'
import { enter, still } from '../ui/motion.js'
import { box, element, icon } from '../ui/nodes.js'
import { namedPins, onPins } from '../ui/pins.js'
import { setTray, tray } from '../ui/tray.js'
import { $, button, call, changeDialog, clean, go, iconButton, leave, message, onMenu, openSheet, request, run, stored } from './app.js'
import { kindOf } from '../ui/reading/kinds.js'

const PAGE = 100 // names the helper sends at a time
const SYMBOLS = { picture: Image, sound: Music, film: Film, sheet: Table, table: Table, parquet: Table, json: Braces, '': File }
const symbolOf = name => SYMBOLS[kindOf(name, new Uint8Array())] || FileText

export const nameOf = path => path.split('/').filter(Boolean).at(-1) || '/'
export const parentOf = path => path.slice(0, path.lastIndexOf('/')) || '/'
const within = (path, folder) => path.startsWith(folder.replace(/\/$/, '') + '/')

/**
 * `look(file, { keep, focus })` shows a file. `type(path)` writes a path in the terminal. `moved(from, to)`
 * hears that an item has another place now, or none.
 */
export function createTree({ host, look, type, moved }) {
  const folders = new Map() // What was read, by path: { entries, total, pages } or { error }.
  const open = new Set()
  const reading = new Set()
  const rows = new Map()
  let root = ''
  let place = '' // where the terminal is
  let hidden = stored.get('treeHidden') === 'true'
  let focused = '' // the row that Tab goes to
  let shown = '' // the file that is on the screen
  let drawn = false

  const title = element('h2', 'grow clip')
  const up = iconButton(CornerLeftUp, 'Up one folder', () => climb(parentOf(root)))
  const back = iconButton(LocateFixed, 'Back to the folder of the terminal', () => climb(place))
  const pins = element('nav', 'tree-pins')
  pins.setAttribute('aria-label', 'Pinned folders')
  const list = element('div', 'tree-rows')
  list.setAttribute('role', 'tree')
  list.setAttribute('aria-label', 'Files on ' + host.label)
  const node = box('aside', 'tree', box('div', 'tree-head', title, back, up, iconButton(Ellipsis, 'Folder actions', () => folderMenu(root))), pins, list)
  list.append(element('p', 'none', 'Reading the folder…'))

  /* Reading */

  async function read(path, more = 0) {
    const seen = hidden
    const pages = (folders.get(path)?.pages || 1) + more
    const entries = []
    let total = 0
    for (let page = 0; page < pages; page++) {
      const { directory } = await request(host.id, 'browse', { path, offset: page * PAGE, hidden: seen })
      entries.push(...directory.entries)
      total = directory.folders + directory.files
      if (entries.length >= total) break
    }
    if (seen !== hidden) return
    folders.set(path, { entries, total, pages })
    // What was unfolded in it before is needed again.
    for (const { name, directory } of entries) {
      const inner = path.replace(/\/$/, '') + '/' + name
      if (directory && open.has(inner) && !folders.has(inner)) await read(inner).catch(() => open.delete(inner))
    }
  }

  /** Reads a folder that the person wants to see now. */
  async function show(path, more) {
    if (reading.has(path)) return
    reading.add(path)
    draw()
    try {
      await read(path, more)
    } catch (error) {
      if (!folders.get(path)?.entries) folders.set(path, { error: clean(error.message) })
      else message(error.message, true)
    } finally {
      reading.delete(path)
      draw()
    }
  }

  const visible = () => [root, ...[...open].filter(path => within(path, root) && rows.has(path))]

  /** Reads all that is in sight again. What cannot be read now stays as it was. */
  async function refresh() {
    for (const path of root ? visible() : []) {
      try {
        await read(path)
      } catch (error) {
        if (path === root) throw error
        folders.delete(path) // It is gone, or its name is another one now.
        open.delete(path)
      }
    }
    draw()
  }

  const refreshFolder = (_host, path) => (path === root || open.has(path) ? show(path) : undefined)

  function climb(path) {
    if (path === root || !path) return
    if (within(root, path)) open.add(root) // Going up, the way back down stays unfolded.
    root = path
    drawn = false
    draw()
    return show(root)
  }

  /** The terminal is in another folder now. The tree goes along, unless the person has left that place. */
  function follow(path) {
    const along = !root || root === place
    if (path === place) return
    place = path
    if (along) return climb(path)
    head()
  }

  /* Drawing */

  function head() {
    title.textContent = root ? nameOf(root) : ''
    title.title = root
    up.disabled = !root || root === '/'
    back.hidden = root === place
    for (const pin of pins.children) pin.setAttribute('aria-current', String(pin.dataset.path === root))
  }

  /** Above the tree: a press makes a pinned folder the top of it, wherever the terminal is. */
  function drawPins() {
    pins.replaceChildren(...namedPins(host.id).map(({ path, name }) => {
      const pin = button('', () => climb(path), 'tree-row')
      pin.append(icon(Star), element('span', 'clip', name))
      pin.title = path
      pin.dataset.path = path
      carry(pin, path)
      onMenu(pin, () => openSheet(name, host.label + ' · ' + path, leave(Folder, 'Open folder', () => climb(path), 'strong'),
        leave(SquareTerminal, 'Type the path in the terminal', () => type(path)), pinRow(host, path)))
      return pin
    }))
    pins.hidden = !pins.childElementCount
    head()
  }
  const forget = onPins(id => { if (id === host.id) drawPins() })

  /** A row can be dragged onto the terminal, which gets its path. */
  function carry(node, path) {
    node.draggable = true
    node.addEventListener('dragstart', event => {
      event.dataTransfer.setData('text/plain', path)
      event.dataTransfer.setData('connector/path', path)
      event.dataTransfer.effectAllowed = 'copy'
    })
  }

  function lines(path, level, found = []) {
    const folder = folders.get(path)
    if (!folder) return found
    if (folder.error) found.push({ key: path + '/:', level, note: folder.error })
    for (const file of folder.entries || []) {
      const at = path.replace(/\/$/, '') + '/' + file.name
      const unfolded = file.directory && open.has(at)
      found.push({ key: at, level, file, folder: path, unfolded, busy: unfolded && reading.has(at) && !folders.has(at) })
      if (unfolded) lines(at, level + 1, found)
    }
    if (folder.entries && !folder.entries.length) found.push({ key: path + '/:', level, note: 'Empty' })
    if (folder.total > folder.entries?.length) found.push({ key: path + '/+', level, more: folder.total - folder.entries.length, folder: path })
    return found
  }

  function row(line) {
    const { key, level, file, folder } = line
    if (line.note) {
      const node = element('p', 'tree-note', line.note)
      node.style.setProperty('--level', level)
      return node
    }
    const node = element('div', 'tree-row')
    node.style.setProperty('--level', level)
    node.setAttribute('role', 'treeitem')
    node.setAttribute('aria-level', level + 1)
    node.tabIndex = -1
    node.dataset.path = key
    if (line.more) {
      node.append(element('span', 'tree-fold'), element('span', 'tree-more', line.more + ' more'))
      node.addEventListener('click', () => run(() => show(folder, 1)))
      return node
    }
    if (file.directory) node.setAttribute('aria-expanded', String(line.unfolded))
    if (file.name.startsWith('.')) node.classList.add('dotfile')
    node.classList.toggle('busy', line.busy)
    node.title = key
    const fold = element('span', 'tree-fold')
    if (file.directory) fold.append(icon(line.unfolded ? ChevronDown : ChevronRight))
    node.append(fold, icon(file.directory ? Folder : symbolOf(file.name)), element('span', 'clip', file.name))
    node.addEventListener('click', () => {
      mark(key)
      if (file.directory) toggle(key)
      else run(() => look(asFile(line), {}))
    })
    if (!file.directory) node.addEventListener('dblclick', () => run(() => look(asFile(line), { keep: true, focus: true })))
    onMenu(node, () => {
      mark(key)
      manage(line)
    })
    carry(node, key)
    return node
  }

  const lineOf = new Map()
  const asFile = ({ key, file }) => ({ name: file.name, path: key, size: file.size })

  /** Rows that read the same stay the nodes they are, so that nothing blinks or loses the keyboard. */
  function draw() {
    head()
    const found = root && folders.has(root) ? lines(root, 0) : []
    if (!found.length && root) return
    const old = new Map(rows)
    const first = !drawn
    const held = list.contains(document.activeElement)
    rows.clear()
    lineOf.clear()
    const fresh = []
    const nodes = found.map(line => {
      const { key, level, file, unfolded, busy, more, note } = line
      const looks = JSON.stringify([level, file?.directory, unfolded, busy, more, note])
      let item = old.get(key)
      if (item?.looks !== looks) {
        const known = !!item
        item = { looks, node: row(line) }
        if (!known || first) fresh.push(item.node)
      } else if (first) fresh.push(item.node)
      rows.set(key, item)
      lineOf.set(key, line)
      return item.node
    })
    if (nodes.length !== list.childElementCount || nodes.some((node, i) => node !== list.children[i])) {
      const { scrollTop } = list
      list.replaceChildren(...nodes)
      list.scrollTop = first ? 0 : scrollTop
    }
    drawn = true
    if (!rows.has(focused)) focused = [...rows.keys()].find(key => rows.get(key).node.matches('.tree-row')) || ''
    choose()
    if (held) rows.get(focused)?.node.focus({ preventScroll: true })
    if (still()) return
    const sight = Math.ceil(list.clientHeight / 28) || 1
    const step = Math.min(12, 220 / Math.min(sight, fresh.length || 1))
    fresh.forEach((node, i) => enter(node, first ? { x: -10, delay: Math.min(i, sight) * step, duration: 200 } : { y: -6, delay: Math.min(i, sight) * step, duration: 160 }))
  }

  function choose() {
    for (const [key, { node }] of rows) {
      if (!node.matches('.tree-row')) continue
      node.tabIndex = key === focused ? 0 : -1
      node.setAttribute('aria-selected', String(key === shown))
    }
  }
  function mark(key, focus = true) {
    focused = key
    choose()
    const node = rows.get(key)?.node
    if (focus) node?.focus({ preventScroll: true })
    node?.scrollIntoView({ block: 'nearest' })
  }

  const focus = () => (rows.get(focused)?.node || up).focus()

  /* Folding, keys and menus */

  function toggle(path, unfold = !open.has(path)) {
    if (unfold) open.add(path)
    else open.delete(path)
    draw()
    return unfold ? run(() => show(path)) : undefined
  }

  list.addEventListener('keydown', event => {
    if (event.ctrlKey || event.altKey || event.metaKey) return
    const keys = [...rows.keys()].filter(key => rows.get(key).node.matches('.tree-row'))
    const at = keys.indexOf(focused)
    const line = lineOf.get(focused)
    const step = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: keys.length - 1 }[event.key]
    if (step !== undefined) {
      if (keys[step]) mark(keys[step])
    } else if (!line) return
    else if (event.key === 'ArrowRight' && line.file?.directory) {
      if (!line.unfolded) toggle(focused, true)
      else if (lineOf.get(keys[at + 1])?.folder === focused) mark(keys[at + 1])
    } else if (event.key === 'ArrowLeft') {
      if (line.unfolded) toggle(focused, false)
      else if (rows.has(line.folder)) mark(line.folder)
    } else if (event.key === 'Enter' || event.key === ' ') {
      if (line.more) run(() => show(line.folder, 1))
      else if (line.file.directory) toggle(focused)
      else run(() => look(asFile(line), { keep: event.key === 'Enter', focus: event.key === 'Enter' }))
    } else if (['F2', 'Delete'].includes(event.key) && line.file) {
      if (event.key === 'F2') askName(host, asItem(line), told)
      else askTrash(host, [asItem(line)], told)
      // The row it was opened from may be gone by then, and the keyboard with it.
      $('#change-dialog').addEventListener('close', () => { if (document.activeElement === document.body) focus() }, { once: true })
    } else return
    event.preventDefault()
  })

  const asItem = ({ key, file, folder }) =>
    ({ from: host.id, path: key, folder, name: file.name, directory: file.directory, size: file.directory ? undefined : file.size })
  const told = {
    refresh: refreshFolder,
    moved(from, to) {
      // A folder with another name stays unfolded, with all that is in it.
      for (const path of [...open]) {
        if (path !== from && !within(path, from)) continue
        open.delete(path)
        folders.delete(path)
        if (!to) continue
        open.add(to + path.slice(from.length))
      }
      moved(from, to)
    },
  }

  function manage(line) {
    if (line.more) return
    const { key, file } = line
    itemMenu(host, asItem(line), {
      ...told, sessions: true,
      open: () => (file.directory ? toggle(key, true) : look(asFile(line), { keep: true, focus: true })),
      take(cut) {
        setTray([{ ...asItem(line), cut }])
        message((cut ? 'Cut ' : 'Copied ') + file.name + '. Open the folder it should go to and paste.')
      },
      more: [leave(SquareTerminal, 'Type the path in the terminal', () => type(key)), ...(file.directory ? inside(key) : [])],
    })
  }

  /** What can be put into a folder. */
  const inside = path => [
    leave(FilePlus, 'New file', () => changeDialog('New file', host.label + ' · ' + path, 'Create file', async name => {
      if (/^\.{0,2}$|[/\0]/.test(name.trim())) throw new Error('A file name cannot be . or .. or contain /.')
      const made = await call('newFile', { id: host.id, folder: path, name: name.trim() })
      if (path !== root) open.add(path)
      await show(path)
      $('#change-dialog').close() // Behind it the file could not have the keyboard.
      await look({ name: nameOf(made.path), path: made.path, size: 0 }, { keep: true, focus: true })
    }, { label: 'File name' })),
    leave(FolderPlus, 'New folder', () => askFolder(host, path, hidden, (_host, at) => {
      if (at !== root) open.add(at)
      return show(at)
    })),
    leave(Upload, 'Upload files here', async () => {
      const sent = await call('upload', { id: host.id, folder: path })
      if (sent.queued || sent.length) message('Sending the files to ' + host.label)
      await refreshFolder(host, path)
    }),
    tray.length > 0 && leave(ClipboardPaste, 'Paste here', async () => {
      await go.paste({ id: host.id, path })
      await refreshFolder(host, path)
    }),
  ]

  function folderMenu(path) {
    openSheet(nameOf(path), host.label + ' · ' + path,
      path && leave(SquareTerminal, 'Start a session here', () => go.startSession(host, path), 'strong'),
      pinRow(host, path),
      ...inside(path),
      leave(hidden ? EyeOff : Eye, hidden ? 'Hide dotfiles' : 'Show dotfiles', () => {
        hidden = !hidden
        stored.set('treeHidden', String(hidden))
        return refresh()
      }),
      open.size > 0 && leave(ChevronsDownUp, 'Fold all folders', () => {
        open.clear()
        draw()
      }),
      leave(RefreshCw, 'Read again', refresh),
      leave(Copy, 'Copy the path', async () => {
        await call('copy', { text: path })
        message('Path copied')
      }))
  }
  list.addEventListener('contextmenu', event => {
    if (!root || event.target.closest('.tree-row')) return // A row has a menu of its own.
    event.preventDefault()
    folderMenu(root)
  })

  drawPins()
  return {
    node, follow, refresh, close: forget,
    get place() { return root },
    /** Marks the file that is on the screen. */
    show(path = '') {
      shown = path
      choose()
    },
    focus,
    failed(text, again) {
      if (!drawn) list.replaceChildren(element('p', 'none', clean(text)), button('Try again', again, 'outline'))
    },
  }
}
