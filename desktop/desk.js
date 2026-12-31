// What stands around a terminal: the folder tree on its left, and above it the files that are open. Each
// terminal has a desk of its own, so that another tab brings back its folder and its files.
import { PanelBottom, Plus, SquareTerminal, X } from 'lucide'
import { enter, still } from '../ui/motion.js'
import { box, element, icon, pasteable, word } from '../ui/nodes.js'
import { button, changeDialog, go, iconButton, request, run, stored } from './app.js'
import { Reading } from '../ui/reading/reading.js'
import { createTree, nameOf, parentOf } from './tree.js'

const SOON = 2500 // ms between two looks at the machine while the terminal is busy
const LATER = 30000 // and while nothing happens in it

/* The sizes of the parts are the same for all terminals, and stay for the next time. */

const screen = document.querySelector('#terminal-view')
const between = (low, value, high) => Math.max(low, Math.min(high, value))
const sizes = {
  tree: { name: '--tree', unit: 'px', first: 250, low: 170, high: 520 },
  files: { name: '--files', unit: '%', first: 58, low: 15, high: 85 },
}
function setSize(key, value) {
  const { name, unit, low, high } = sizes[key]
  sizes[key].now = between(low, value, high)
  screen.style.setProperty(name, sizes[key].now + unit)
}
for (const [key, { first }] of Object.entries(sizes)) setSize(key, Number(stored.get('desk-' + key)) || first)

/** A line between two parts that can be dragged. `measure(event)` is the size it asks for. */
function divider(key, label, upright, measure) {
  const node = element('div', 'divider ' + (upright ? 'upright' : 'level'))
  node.setAttribute('role', 'separator')
  node.setAttribute('aria-orientation', upright ? 'vertical' : 'horizontal')
  node.setAttribute('aria-label', label)
  node.tabIndex = 0
  const keep = () => stored.set('desk-' + key, String(sizes[key].now))
  node.addEventListener('pointerdown', event => {
    if (event.button) return
    event.preventDefault()
    node.setPointerCapture(event.pointerId)
    node.classList.add('held')
  })
  node.addEventListener('pointermove', event => { if (node.hasPointerCapture(event.pointerId)) setSize(key, measure(event)) })
  node.addEventListener('lostpointercapture', () => {
    node.classList.remove('held')
    keep()
  })
  node.addEventListener('dblclick', () => {
    setSize(key, sizes[key].first)
    keep()
  })
  node.addEventListener('keydown', event => {
    const step = (upright ? { ArrowLeft: -1, ArrowRight: 1 } : { ArrowUp: -1, ArrowDown: 1 })[event.key]
    if (!step) return
    event.preventDefault()
    setSize(key, sizes[key].now + step * (upright ? 16 : 4))
    keep()
  })
  return node
}

/** Whether the tree is there. A narrow window has no room for it at first. */
export const treeShown = () => (stored.get('tree') ? stored.get('tree') === 'on' : innerWidth >= 900)
export function showTree(on) {
  stored.set('tree', on ? 'on' : 'off')
  screen.classList.toggle('no-tree', !on)
}
showTree(treeShown())

/* Keeping the place in a file that is read again */

const SCROLLERS = '.viewer-text, .viewer-markdown, .viewer-pdf, .viewer-word, .table'
function placeIn({ stage, tools }) {
  const page = stage.querySelector(SCROLLERS)
  return {
    choices: [tools, stage].map(part => [...part.querySelectorAll('.segment')].map(group => [...group.children].findIndex(item => item.getAttribute('aria-pressed') === 'true'))),
    table: stage.querySelector('.table-frame')?.table.where(),
    top: page?.scrollTop, left: page?.scrollLeft, marked: page?.matches('textarea') && [page.selectionStart, page.selectionEnd],
  }
}
async function goTo({ stage, tools }, { choices, table, top, left, marked }) {
  ;[tools, stage].forEach((part, i) => part.querySelectorAll('.segment').forEach((group, n) => {
    const item = group.children[choices[i][n]]
    if (item?.getAttribute('aria-pressed') === 'false') item.click()
  }))
  const page = stage.querySelector(SCROLLERS)
  if (!page) return
  if (marked && page.matches('textarea')) page.setSelectionRange(...marked)
  if (table) return stage.querySelector('.table-frame')?.table.go(table)
  // The pages of a PDF take their place a moment later.
  for (let i = 0; i < 30 && page.scrollHeight - page.clientHeight < top; i++) await new Promise(requestAnimationFrame)
  page.scrollTo(left, top)
}

/** When the file changed last and how large it is, in the words of the folder list. */
function versionOf({ stamp }) {
  const [, size, time] = /^\d+-(\d+)-(\d+)$/.exec(stamp || '') || []
  return size && size + '-' + (time.slice(0, -9) || 0)
}
/** These would start again from the beginning. */
const RUNNING = new Set(['sound', 'film'])

/** `pane` is where the terminal is drawn. `fit()` gives it the size that is left for it. */
export function createDesk(tab, { pane, fit, session, live }) {
  const { host } = tab
  const open = [] // { reading, item, path, kept }
  let current
  let alone = false // The file has the place of the terminal, too.

  const type = path => {
    if (tab.closed) throw new Error('This terminal is closed. Open the session again.')
    alone = false
    arrange()
    tab.term.paste(pasteable(word(host, path)) + ' ')
    tab.term.focus()
  }
  const tree = createTree({ host, look, type, moved })
  const rail = element('nav', 'file-tabs')
  rail.setAttribute('aria-label', 'Open files')
  const reveal = () => current?.item.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  new ResizeObserver(reveal).observe(rail) // The buttons of a file come later and take some of the room.
  const tools = element('div', 'file-tools')
  const fold = iconButton(PanelBottom, 'Hide the terminal', () => {
    alone = !alone
    arrange()
    if (alone) focus()
    else tab.term.focus()
  })
  const stages = element('div', 'file-stages')
  const files = box('section', 'files viewer', box('div', 'file-bar', rail, tools, fold), stages)
  files.setAttribute('aria-label', 'Files')
  const bench = element('div', 'bench')
  const split = divider('files', 'Size of the files', false, event => {
    const { top, height } = bench.getBoundingClientRect()
    return (event.clientY - top) / height * 100
  })
  // A single attached client follows the active tmux window in this session.
  const windows = element('nav', 'window-tabs')
  windows.setAttribute('aria-label', 'Terminals in this session')
  const add = iconButton(Plus, 'New terminal in this session', () => changeWindow('newWindow'))
  const room = box('div', 'terminal-room', box('div', 'window-bar', windows, add), pane)
  let version = 0
  let changing = false
  let selected
  let drawn

  function update(next, requested = false) {
    version++
    const active = next.windows.find(win => win.active)
    if (requested || (selected && selected !== active?.id)) live()
    const place = active?.panes.find(item => item.active)?.cwd
    if (requested && treeShown() && place?.startsWith('/')) run(() => tree.follow(place))
    selected = active?.id
    const labels = JSON.stringify(next.windows.map(win => [win.id, win.index, win.name, win.active]))
    if (drawn === labels) return
    drawn = labels
    windows.replaceChildren(...next.windows.map(win => {
      const title = win.index + ' · ' + win.name
      const select = button('', () => changeWindow('window', win.id), 'window-label')
      select.title = title
      select.setAttribute('aria-pressed', String(win.active))
      select.append(icon(SquareTerminal), element('span', 'clip', title))
      const item = box('div', 'window-tab', select)
      if (win.active && next.windows.length > 1) {
        item.append(iconButton(X, 'Close terminal ' + title, () => changeDialog('Close ' + title + '?',
          'All programs in this tmux window will stop on ' + host.label + '.', 'Close terminal',
          () => changeWindow('closeWindow', win.id), undefined, true), 'window-close'))
      }
      return item
    }))
    revealWindow()
  }

  function revealWindow() {
    windows.querySelector('[aria-pressed="true"]')?.parentElement.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  async function changeWindow(op, id) {
    if (tab.closed) throw new Error('This terminal is closed. Open the session again.')
    if (changing) return
    changing = true
    version++
    windows.inert = true
    add.disabled = true
    try {
      const { sessions } = await request(host.id, op, { token: tab.token, window: id })
      const next = sessions.find(item => item.token === tab.token)
      if (!next) throw new Error('The session has ended. Refresh the list.')
      update(next, true)
      // Give the close confirmation time to release keyboard focus.
      requestAnimationFrame(() => { if (watching && !alone) tab.term.focus() })
    } finally {
      changing = false
      windows.inert = false
      add.disabled = false
      lookSoon()
    }
  }
  update(session)

  // An item of the tree that is dropped on the terminal leaves its path there.
  const over = event => {
    const ours = event.dataTransfer.types.includes('connector/path')
    room.classList.toggle('over', ours)
    if (!ours) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }
  room.addEventListener('dragover', over)
  room.addEventListener('dragleave', event => { if (!room.contains(event.relatedTarget)) room.classList.remove('over') })
  room.addEventListener('drop', event => {
    over(event)
    room.classList.remove('over')
    const path = event.dataTransfer.getData('connector/path')
    if (path) run(() => type(path))
  })
  bench.append(files, split, room)
  const node = box('div', 'desk', tree.node,
    divider('tree', 'Width of the folder tree', true, event => event.clientX - node.getBoundingClientRect().left), bench)

  function arrange() {
    if (!open.length) alone = false
    files.hidden = !open.length
    split.hidden = !open.length || alone
    room.hidden = alone
    files.classList.toggle('alone', alone)
    fold.setAttribute('aria-pressed', String(alone))
    fold.title = alone ? 'Show the terminal' : 'Hide the terminal'
    fold.setAttribute('aria-label', fold.title)
    fit()
  }

  /* Files */

  function drawTab(file) {
    const { reading, item, path, kept } = file
    item.setAttribute('aria-current', String(file === current))
    item.classList.toggle('passing', !kept)
    item.classList.toggle('changed', reading.dirty)
    item.classList.toggle('gone', !!file.gone)
    item.title = path + '\n' + reading.about + (file.gone ? '\nThis file is no longer there.' : '')
  }

  function makeTab(file) {
    const name = nameOf(file.path)
    const label = button('', () => {
      show(file)
      focus()
    }, 'file-tab-label')
    label.append(element('span', 'clip', name))
    label.addEventListener('dblclick', () => keep(file))
    const close = iconButton(X, 'Close ' + name, () => shut(file), 'file-tab-close')
    const item = box('div', 'file-tab', label, close)
    item.addEventListener('auxclick', event => { if (event.button === 1) run(() => shut(file)) })
    item.addEventListener('mousedown', event => { if (event.button === 1) event.preventDefault() })
    return item
  }

  function keep(file) {
    file.kept = true
    drawTab(file)
  }

  function start(file) {
    const { path } = file
    const reading = new Reading(host, { name: nameOf(path), path, size: file.size }, {
      told() {
        if (reading.dirty) file.kept = true // It is not a mere look any more.
        if (file.reading === reading) drawTab(file)
      },
      download: () => go.download(host, path),
      follow(goal) {
        keep(file) // To come back to.
        return look({ path: goal }, { focus: true })
      },
    })
    return reading
  }

  /** Shows only the stage and the tools of the open file. The others keep where they were scrolled to. */
  function show(file) {
    if (current && current !== file) current.reading.stage.querySelector('video')?.pause()
    current = file
    for (const other of open) {
      other.reading.stage.classList.toggle('away', other !== file)
      other.reading.stage.inert = other !== file
      drawTab(other)
    }
    tools.replaceChildren(...(file ? [file.reading.tools] : []))
    reveal()
    tree.show(file?.path)
    arrange()
    lookSoon()
  }

  /**
   * Opens a file ({ name, path, size }), or shows the one that is open already. One that is not to be kept
   * gives its place to the next, as it was only looked at.
   */
  async function look({ path, size }, { keep: kept = false, focus: into = false }) {
    let file = open.find(item => item.path === path)
    if (!file) {
      file = { path, size, kept }
      const passing = open.findIndex(item => !item.kept)
      file.reading = start(file)
      file.item = makeTab(file)
      stages.append(file.reading.stage)
      if (passing >= 0 && !kept) {
        const [old] = open.splice(passing, 1, file)
        old.reading.close()
        old.item.replaceWith(file.item)
      } else {
        open.push(file)
        rail.append(file.item)
        if (!still()) enter(file.item, { y: 6, duration: 180 })
      }
      const first = files.hidden
      show(file)
      if (first && !still()) enter(files, { y: -10, duration: 220 })
      if (into) focus()
      return load(file)
    }
    if (kept) keep(file)
    show(file)
    if (into) focus()
  }

  async function load(file) {
    const { reading } = file
    await reading.open()
    if (file.reading !== reading) return
    drawTab(file)
    if (document.activeElement === reading.stage) focus() // The keyboard waited for what is on it.
  }

  async function shut(file) {
    if (file !== current && file.reading.dirty) show(file)
    if (!(await file.reading.free())) return false
    drop(file)
    if (current) focus()
    else tab.term.focus()
    return true
  }

  function drop(file) {
    const at = open.indexOf(file)
    if (at < 0) return
    open.splice(at, 1)
    file.reading.close()
    file.item.remove()
    if (current === file) {
      current = undefined
      show(open[at] || open[at - 1])
    }
  }

  function focus() {
    const { stage } = current.reading
    ;(stage.querySelector('textarea, .viewer-markdown, .viewer-word, .viewer-pdf, .table, .viewer-text, .viewer-picture') || stage).focus({ preventScroll: true })
  }

  /** Something was renamed, moved or put in the trash from here. What is open goes along. */
  function moved(from, to) {
    for (const file of [...open]) {
      if (file.path !== from && !file.path.startsWith(from + '/')) continue
      if (file.reading.dirty) continue // Its changes are worth more than the right name.
      const before = file !== current && current
      drop(file)
      if (!to) continue
      run(() => look({ path: to + file.path.slice(from.length) }, { keep: file.kept }))
      if (before) show(before)
    }
  }

  /** Another version of the file is there, from a program in the terminal for example. It takes the place of this one. */
  async function renew(file) {
    const old = file.reading
    const next = start(file)
    next.stage.classList.add('away')
    stages.append(next.stage)
    file.next = next
    await next.open()
    // Pictures that come later would move the text away. Until then the old version stays in sight.
    await Promise.race([next.settled, new Promise(resolve => setTimeout(resolve, 3000))])
    file.next = null
    if (file.reading !== old || !open.includes(file) || old.dirty || old.edit?.busy || !next.shown) return next.close()
    const place = placeIn(old)
    const held = old.stage.contains(document.activeElement)
    file.reading = next
    next.stage.classList.toggle('away', file !== current)
    next.stage.inert = file !== current
    if (file === current) tools.replaceChildren(next.tools)
    old.close()
    drawTab(file)
    await goTo(next, place)
    if (held && file === current) focus()
  }

  /** Whether the file on the screen is still the one on the machine. */
  async function compare() {
    const file = current
    if (!file?.reading.shown || file.next || RUNNING.has(file.reading.kind)) return
    const name = nameOf(file.path)
    const { directory } = await request(host.id, 'browse', { path: parentOf(file.path), query: name, hidden: true })
    const found = directory.entries.find(entry => entry.name === name)
    if (file !== current || file.reading.edit?.busy) return
    if (!found) {
      file.gone = directory.entries.length === directory.files + directory.folders
      return drawTab(file)
    }
    const back = file.gone
    file.gone = false
    if (back) drawTab(file)
    if (found.link || found.modified === null) return // What is said of a link is not about the file.
    const now = found.size + '-' + found.modified
    const known = versionOf(file.reading) || file.version
    file.version = now
    if (!known || known === now || file.tried === now || file.reading.dirty) return
    file.tried = now // Once. A version that cannot be read would be tried for ever.
    await renew(file)
  }

  /* Looking at the machine from time to time */

  let watching = false
  let busy = false
  let heard = true
  let timer
  let ended = -LATER
  let pause = SOON

  function plan() {
    clearTimeout(timer)
    if (!watching || busy) return
    timer = setTimeout(round, Math.max(heard ? 350 : 0, (heard ? pause : LATER) - (performance.now() - ended)))
  }
  function lookSoon() {
    heard = true
    plan()
  }

  async function round() {
    if (document.hidden) return // It goes on when the window is seen again.
    busy = true
    heard = false
    const start = performance.now()
    try {
      // Ignore a poll that started before a window was added, closed or selected.
      const before = version
      const { sessions } = await request(host.id, 'targets')
      const latest = sessions.find(item => item.token === tab.token)
      const fresh = !changing && before === version
      if (latest && fresh) update(latest)
      if (treeShown() && fresh) {
        const place = latest?.windows.find(item => item.active)?.panes.find(item => item.active)?.cwd
        if (place?.startsWith('/')) await tree.follow(place)
        else if (!tree.place) await tree.follow((await request(host.id, 'browse', { path: '~' })).directory.path)
        await tree.refresh()
      }
      await compare()
    } catch (error) {
      tree.failed(error.message, lookSoon)
    }
    ended = performance.now()
    // A slow machine is asked less often, so that looking never is most of what it does.
    pause = between(SOON, (ended - start) * 8, LATER)
    busy = false
    plan()
  }
  const seen = () => { if (!document.hidden) lookSoon() }
  document.addEventListener('visibilitychange', seen)

  arrange()
  return {
    node, tree, focus, update,
    /** Something was written in the terminal, so its folder or a file may be another one now. */
    heard() {
      if (heard) return
      heard = true
      plan()
    },
    watch(on) {
      if (watching === on) return
      watching = on
      if (on) revealWindow()
      heard = true
      if (!on) current?.reading.stage.querySelector('video')?.pause()
      plan()
    },
    look: lookSoon,
    get alone() { return alone },
    get open() { return !!current },
    /** Goes between the file and the terminal. */
    swap() {
      if (!current) return tab.term.focus()
      if (files.contains(document.activeElement)) {
        alone = false
        arrange()
        tab.term.focus()
      } else focus()
    },
    /** The keys of the open files. True when it was one of them. */
    key(event) {
      if (!current || !files.contains(event.target)) return false
      const { reading } = current
      const both = event.ctrlKey || event.metaKey
      const letter = event.key.toLowerCase()
      const step = { PageUp: -1, PageDown: 1 }[event.key]
      if (reading.zoomKey(event)) return true
      if (both && !event.shiftKey && letter === 's') run(() => reading.save())
      else if (both && !event.shiftKey && letter === 'w') run(() => shut(current))
      else if (both && step) {
        show(open[(open.indexOf(current) + step + open.length) % open.length])
        focus()
      } else if (both || event.altKey || event.target.matches('input, textarea, video, audio') || event.target.isContentEditable) return false
      else return !!reading.key?.(event.key)
      return true
    },
    /** Whether the terminal may be closed: no file has changes that are still wanted. `bring()` puts the desk in sight. */
    async free(bring) {
      for (const file of [...open]) {
        file.reading.finish()
        if (!file.reading.dirty && !file.reading.edit?.busy) continue
        bring()
        show(file)
        if (!(await file.reading.free())) return false
      }
      return true
    },
    close() {
      watching = false
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', seen)
      tree.close()
      for (const file of open) {
        file.next?.close()
        file.reading.close()
      }
      node.remove()
    },
  }
}
