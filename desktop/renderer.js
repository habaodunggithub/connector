import './renderer.css'
import '../ui/ascii.css'
import { applyTheme, cutRows, dressTerminal, terminalFont, terminalFontReady, terminalTheme, themes, stripNote, whenSeen } from '../ui/theme.js'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { AppWindow, ArrowLeft, ChevronRight, ClipboardPaste, Copy, Database, Ellipsis, Folder, HardDriveDownload, History, Minus, Network, PanelLeft, Pencil, Plug, Plus,
  RefreshCw, Settings2, SquareTerminal, Trash2, X } from 'lucide'
import { loadCurve } from '../ui/load-curve.js'
import { $, api, button, call, changeDialog, clean, count, dialog, form, go, hasTerminals, iconButton, itemRow, leave, machine,
  message, onMenu, openSheet, platformName, record, request, run, size, state, uptime } from './app.js'
import { box, element, fact, icon } from '../ui/nodes.js'
import { createDesk, showTree, treeShown } from './desk.js'
import { bindClipboard, clipboardKey, paste as pasteText } from './clipboard.js'
import { createFolder, forgetPlaces } from '../ui/folder-panel.js'
import { machineCard, portPanel, programPanel } from './monitor.js'
import { arrange, enter, lens, runMeters, still } from '../ui/motion.js'
import { createNetwork } from '../ui/network.js'
import { controlWheel } from '../ui/reading/textsize.js'
import { view } from '../ui/reading/viewer.js'
import { changeTerminalSize, onTerminalSize, terminalSize, terminalSizeKey } from './termsize.js'
import { on, paste, readTransfers, setTray, transfers, tray } from '../ui/tray.js'

const dash = $('#dashboard')
let returnTo = 'sessions'
let settingsFrom = 'sessions'
let databaseFrom = 'sessions'
let revision = 0
let shown = ''
let opened = false
let activeTab
let sessionHost
const tabs = new Map()
const tunnels = new Map()
const backupPages = new Map()
let board
let programOrder = 'cpu'
const systemDark = matchMedia('(prefers-color-scheme: dark)')
let theme = localStorage.getItem('theme') || 'auto'
function updateTheme() {
  const previous = document.documentElement.dataset.theme
  const next = applyTheme(theme, systemDark.matches)
  if (previous !== next && (previous === 'ascii' || next === 'ascii')) {
    for (const { term } of tabs.values()) dressTerminal(term, 'desktop')
  }
  network?.redrawModel()
  call('windowButtons', { light: next === 'light' })
}
let network
systemDark.addEventListener('change', updateTheme)
updateTheme()

/** Without a title bar the page itself has to leave room for the buttons of the window. A film on the full screen has none. */
const buttons = navigator.windowControlsOverlay
const makeRoom = () => document.documentElement.toggleAttribute('data-bare', !!buttons?.visible)
buttons?.addEventListener('geometrychange', makeRoom)
makeRoom()

const showing = (host, view) => state.selected === host.id && state.section === view
const hue = session => 'h' + (Number(session.id?.slice(1)) % 5 || 0)

function startSession(host, path = '~') {
  sessionHost = host
  $('#session-machine').textContent = 'On ' + host.label
  const form = $('#new-session')
  form.reset()
  form.elements.path.value = path
  dialog('#session-dialog')
  form.elements.name.focus()
}

/** A free session name taken from the folder it starts in, as the phone picks it. */
function nameFor(path, sessions) {
  const folder = path === '~' ? 'home' : path.replace(/\/+$/, '').split('/').pop() || 'root'
  const base = folder.normalize('NFC').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'terminal'
  let name = base
  for (let i = 2; sessions.some(session => session.name === name); i++) name = base + '-' + i
  return name
}

function choose(id) {
  state.selected = id
  state.section = 'sessions'
  message()
  return paint()
}

function show(next) {
  const { section } = state
  if (next === 'terminal' && section !== 'terminal') returnTo = section
  if (next === 'settings' && section !== 'terminal') settingsFrom = section === 'network' ? 'network' : 'sessions'
  if (next === 'database' && section !== 'terminal') databaseFrom = section
  state.section = next
  message()
  return paint()
}

/* Pages */

function bar(back, title, note, ...actions) {
  const heading = box('div', 'grow', element('h1', 'clip', title), note ? element('small', '', note) : null)
  return box('header', 'bar', back, heading, actions.length ? box('div', 'actions', ...actions) : element('span', 'circle ghost'))
}
const backHome = () => iconButton(ArrowLeft, 'Back', () => show(settingsFrom))
const backDatabase = () => iconButton(ArrowLeft, 'Back', () => show(databaseFrom))
const refreshButton = () => iconButton(RefreshCw, 'Refresh', () => paint())

function about(host, reading) {
  const machine = reading?.machine
  return machine
    ? [machine.model, machine.os, uptime(machine.up)].filter(Boolean).join(' · ')
    : platformName(host) + ' · ' + host.ip
}

/** The way back to the terminals that stay open. */
function terminalsButton() {
  const label = tabs.size === 1 ? '1 open terminal' : tabs.size + ' open terminals'
  const item = iconButton(SquareTerminal, label, () => show('terminal'), 'circle terminals')
  item.append(element('b', '', tabs.size))
  return item
}

/** The way to the network. It counts the copies that are on their way. */
function networkButton() {
  const item = iconButton(Network, 'Network and transfers', () => show('network'), 'circle terminals')
  const badge = element('b')
  item.append(badge)
  drawBadge = () => {
    const active = transfers.jobs.length
    badge.textContent = active
    badge.hidden = !active
  }
  drawBadge()
  return item
}
let drawBadge = () => {}
on('transfers', () => drawBadge())

function hello(host) {
  const logo = element('img', 'logo')
  logo.src = 'logo.webp'
  logo.alt = ''
  return box('header', 'hello', logo,
    box('div', 'grow', element('span', 'about', about(host, state.readings.get(host.id))), element('h1', 'clip', host.label)),
    box('div', 'actions',
      tabs.size ? terminalsButton() : null,
      networkButton(),
      refreshButton(),
      iconButton(Settings2, 'Connection and settings', () => show('settings'))))
}

function offline(host, state, detail) {
  const card = box('section', 'hero aura ' + (state === 'loading' ? 'mist breathe' : 'ember'),
    element('h2', '', state === 'loading' ? 'Connecting…' : 'No connection'),
    element('p', '', detail || 'Looking for ' + host.label + ' through Tailscale.'))
  if (state !== 'loading') {
    const retry = button('', () => paint(), 'solid')
    retry.append(icon(Plug), element('span', '', 'Reconnect'))
    card.append(box('div', 'between', retry))
  }
  return box('div', 'first', card)
}

function appearance() {
  const group = element('fieldset', 'segment')
  group.setAttribute('aria-label', 'Appearance')
  for (const [value, label] of themes) {
    const input = element('input')
    input.type = 'radio'
    input.name = 'appearance'
    input.value = value
    input.checked = theme === value
    input.addEventListener('change', () => lens(input.parentElement, () => {
      theme = value
      localStorage.setItem('theme', theme)
      updateTheme()
    }))
    group.append(box('label', '', input, element('span', '', label)))
  }
  return group
}

function welcome() {
  const logo = element('img')
  logo.src = 'logo.webp'
  logo.alt = ''
  const step = (number, text) => box('li', '', element('b', 'dot', number), element('div', 'grow', text))
  const add = button('', () => dialog('#pair-dialog'), 'solid grow')
  add.append(icon(Plus), element('span', '', 'Add a machine'))
  return box('div', 'first',
    box('header', 'welcome', logo, element('h1', '', 'Connector'),
      element('p', '', 'The terminals of your computer, on this desktop.')),
    box('section', 'hero aura dusk',
      box('ol', 'steps',
        step(1, 'Turn on Tailscale here and on the computer.'),
        step(2, 'On the computer, run connector pair.'),
        step(3, 'Paste the code it shows.')),
      box('div', 'between', add)),
    element('h3', '', 'Appearance'), appearance())
}

function settingsPage(host) {
  return [
    bar(backHome(), 'Settings'),
    element('h3', '', 'Appearance'),
    appearance(),
    element('h3', '', 'Computer'),
    box('section', 'panel aura steel',
      fact('Name', host.label),
      fact('System', platformName(host)),
      fact('SSH', host.ip + ':' + host.port),
      fact('Network', 'Tailscale'),
      hasTerminals(host) ? itemRow(Database, 'Database', () => show('database')) : null),
    box('section', 'panel aura plum',
      itemRow(Plus, 'Add a machine', () => dialog('#pair-dialog')),
      itemRow(Trash2, 'Forget this computer', () => changeDialog('Forget ' + host.label + '?',
        'This desktop will no longer connect to it. Revoke its key on the computer with connector unpair.',
        'Forget', () => forget(host), undefined, true), '', 'red')),
  ]
}

async function forget(host) {
  const ids = [...tabs].filter(([, tab]) => tab.host.id === host.id).map(([id]) => id)
  for (const id of ids) if (await closeTab(id) === false) return $('#change-dialog').close()
  state.machines = await call('remove', { id: host.id })
  for (const map of [tunnels, backupPages, state.readings]) map.delete(host.id)
  forgetPlaces(host.id)
  network?.added(host.id)
  setTray(tray.filter(item => item.from !== host.id))
  $('#change-dialog').close()
  await choose(first())
}

/** The machine to begin with: this computer's own terminals are not why it was opened. */
const first = () => (state.machines.find(hasTerminals) || state.machines[0])?.id || ''

async function paint() {
  const version = ++revision
  const host = machine()
  if (host && !hasTerminals(host) && state.section === 'sessions') state.section = 'network'
  const { section } = state
  const terminal = section === 'terminal'
  document.body.dataset.view = section
  const terminalView = $('#terminal-view')
  const wasTerminal = !terminalView.hidden
  terminalView.hidden = !terminal
  dash.hidden = terminal
  for (const tab of tabs.values()) tab.desk.watch(terminal && tab.id === activeTab)
  if (section !== 'network') network?.close()
  if (terminal) {
    if (!wasTerminal) arrange([terminalView])
    return drawTerminal()
  }

  const view = (host?.id || '') + ':' + section
  // Coming back from a terminal counts as another page, a second reading of this one does not.
  const moved = view !== shown
  shown = view
  dash.classList.toggle('narrow', !!host && (section === 'settings' || section === 'database'))
  dash.toggleAttribute('data-board', !!host && (section === 'sessions' || section === 'network'))
  dash.toggleAttribute('data-net', !!host && section === 'network')
  if (moved) scrollTo(0, 0)
  if (!host) return dash.replaceChildren(welcome())
  if (section === 'settings') {
    dash.replaceChildren(...settingsPage(host))
    return arrange([...dash.children])
  }
  if (section === 'network') {
    network ||= createNetwork()
    dash.removeAttribute('aria-busy')
    dash.replaceChildren(...network.open(tabs.size ? terminalsButton() : null))
    return network.shown()
  }

  const heading = () => section === 'sessions' ? hello(host) : bar(backDatabase(), 'Database', '', refreshButton())
  // A page that is already there stays while it is read again, so nothing jumps.
  if (moved) dash.replaceChildren(heading(), offline(host, 'loading'))
  else dash.setAttribute('aria-busy', 'true')
  try {
    const pages = { sessions, database }
    const draw = await pages[section](host)
    if (version !== revision) return
    dash.replaceChildren(...draw)
    if (moved) {
      arrange(section === 'sessions' ? [board.overview, ...board.grid.children, folder.node, ...dash.querySelector('.side').children] : [...dash.children], { slow: !opened })
      opened = true
    }
    if (section === 'sessions') watch(version, host)
  } catch (error) {
    if (version !== revision) return
    shown = ''
    dash.replaceChildren(heading(), offline(host, 'error', clean(error.message)))
  }
  dash.removeAttribute('aria-busy')
}

/* Sessions */

/** What a session wants the person to know, as [kind, words]. Nothing while it simply runs. */
function news(session) {
  const ended = session.windows.flatMap(win => win.panes).filter(pane => pane.dead)
  const failed = ended.find(pane => pane.code !== 0)
  if (session.windows.some(win => win.waiting)) return ['waiting', 'Waiting for you']
  if (failed) return ['failed', failed.code ? 'Failed (' + failed.code + ')' : 'Stopped']
  if (ended.length) return ['done', 'Finished']
}

function idle(seconds) {
  const line = element('span', 'idle')
  if (Number.isNaN(seconds)) return line // Windows does not tell when something last happened.
  if (seconds < 60) line.append('Just now')
  else {
    const [amount, unit] = seconds < 3600 ? [seconds / 60, 'min']
      : seconds < 86400 ? [seconds / 3600, 'hours'] : [seconds / 86400, 'days']
    line.append(element('b', 'dot', Math.floor(amount)), element('small', '', unit))
  }
  return line
}

function healthCard(host, system) {
  const card = box('article', 'hero aura sea',
    box('span', 'between', element('span', 'live', 'Connected'), element('span', 'tag', platformName(host))))
  card.setAttribute('aria-label', 'Machine health')
  const load = system?.load
  if (Array.isArray(load) && load.length === 3 && load.every(Number.isFinite)) {
    const value = box('b', 'dot', document.createTextNode(load[0]), element('small', '', '%'))
    const graph = element('template')
    graph.innerHTML = loadCurve(load, ([a, b, c]) => 'CPU load over 1, 5 and 15 minutes: ' + [a, b, c].join(', ') + '%')
    card.append(box('span', 'reading', element('span', '', 'CPU load'), value), graph.content)
  }
  const list = element('dl')
  for (const [name, label, limited] of [['memory', 'Memory', true], ['disk', 'Disk', true], ['battery', 'Battery', false]]) {
    const value = system?.[name]
    if (value == null) continue
    list.append(box('div', '',
      element('dt', limited && value >= 90 ? 'high' : '', label),
      box('dd', '', document.createTextNode(value), element('small', '', '%'))))
  }
  card.append(list)
  return card
}

function sessionCard(host, session, now) {
  const pane = session.windows.find(win => win.active)?.panes.find(item => item.active)
  const count = session.windows.length
  const detail = [pane?.cmd, count > 1 ? count + ' windows' : ''].filter(Boolean).join(' · ')
  const open = button('', () => openTerminal(host, session), 'hit')
  open.setAttribute('aria-label', 'Open ' + session.name)
  open.append(element('b', 'name', session.name), element('span', 'quiet clip', detail), idle(now - session.activity))
  const card = box('article', 'blob aura ' + hue(session), open)
  const [kind, words] = news(session) || []
  if (kind) {
    const tag = button('', () => openTerminal(host, session), 'news ' + kind)
    tag.append(element('span', '', words))
    card.append(tag)
  }
  card.append(iconButton(Ellipsis, 'Manage ' + session.name, () => manageSession(host, session)))
  onMenu(card, () => manageSession(host, session))
  return card
}

/* The first page: what the computer is doing, and its sessions. */

const folder = createFolder({ sessions: true })

async function sessions(host) {
  const data = await request(host.id, 'status')
  const header = hello(host)
  const overview = element('div', 'overview')
  stripNote(overview, 'HOST', host.label)
  const store = element('section', 'panel store aura plum')
  const grid = element('section', 'grid')
  grid.setAttribute('aria-label', 'tmux sessions')
  const programs = programPanel({
    order: programOrder,
    onOrder: order => { programOrder = order },
    onStop: program => askStop(host, program, false),
  })
  const ports = portPanel({ onStop: port => askStopPort(host, port) })
  board = { host: host.id, header, overview, grid, programs, ports, drawn: '',
    loadDatabase: fill(store, () => databasePanel(host), 'Checking PostgreSQL…') }
  showStatus(host, data)
  showReading(host)
  run(folder.load)
  board.loadDatabase()
  return [header, box('div', 'board', overview,
    box('div', 'column', grid, folder.node),
    box('aside', 'side', programs.node, ports.node, store))]
}

/** A panel that reads its own content, so a slow or failed one holds nothing else back. */
function fill(panel, read, waiting) {
  let asked = 0
  const load = async () => {
    const mine = ++asked
    if (!panel.children.length) panel.append(element('p', 'none', waiting))
    panel.setAttribute('aria-busy', 'true')
    try {
      const content = await read()
      if (mine !== asked) return
      const first = panel.children.length === 1 && panel.firstChild.classList.contains('none')
      panel.replaceChildren(...content)
      if (first && !still()) content.forEach((part, i) => enter(part, { y: 8, delay: i * 25, duration: 220 }))
    } catch (error) {
      if (mine === asked) panel.replaceChildren(element('p', 'none', clean(error.message)), button('Try again', load, 'outline'))
    }
    if (mine === asked) panel.removeAttribute('aria-busy')
  }
  return load
}

function showStatus(host, data) {
  const list = [...data.sessions].sort((a, b) => a.created - b.created || a.id.slice(1) - b.id.slice(1))
  board.system = data.system
  const now = data.system?.now || Date.now() / 1000 // the computer’s clock, as on the phone
  // The cards are rebuilt only when one of them would read differently, so focus stays on them.
  const drawn = JSON.stringify(list.map(session => [session.token, session.name, news(session),
    session.windows.map(win => [win.active, win.panes.map(pane => [pane.active, pane.cmd])]),
    idle(now - session.activity).textContent]))
  if (drawn === board.drawn) return
  board.drawn = drawn
  const add = iconButton(Plus, 'New session', () => startSession(host), list.length ? 'blob add' : 'blob add wide')
  if (!list.length) add.append(element('span', '', 'Start your first session'))
  board.grid.replaceChildren(...list.map(session => sessionCard(host, session, now)), add)
}

/** The parts when the computer sends them. Until then, or with an older Connector there, its health. */
function showReading(host) {
  const reading = state.readings.get(host.id)
  board.header.querySelector('.about').textContent = about(host, reading)
  if (reading?.programs) board.programs.update(reading.programs)
  if (reading?.machine) {
    const scrolled = board.overview.firstElementChild?.scrollTop || 0
    runMeters(board.overview, () => board.overview.replaceChildren(machineCard(reading, board.system?.load)))
    board.overview.firstElementChild.scrollTop = scrolled
    return
  }
  const health = healthCard(host, board.system)
  const why = reading ? 'To see the hardware too, update Connector on the computer: run install.sh there again, or install.cmd on Windows.' : ''
  board.overview.replaceChildren(health, ...(why ? [element('p', 'warning', why)] : []))
}

/** Measures again as long as the page is seen. Another page, or a new drawing of this one, ends the loop. */
function watch(version, host) {
  let round = 0
  const step = async () => {
    if (version !== revision) return
    let wait = 2000
    if (!document.hidden && !document.querySelector('dialog[open]')) {
      try {
        // Sessions and web servers change more slowly than the load does.
        if (round % 5 === 0) {
          request(host.id, 'ports').then(({ ports }) => { if (version === revision) board.ports.update(ports) },
            () => { if (version === revision) board.ports.update([]) })
          if (round) {
            const data = await request(host.id, 'status')
            if (version !== revision) return
            showStatus(host, data)
          }
        }
        round++
        const result = await request(host.id, 'usage').catch(() => null)
        if (version !== revision) return
        if (result?.programs) state.readings.set(host.id, record(state.readings.get(host.id), result))
        else {
          wait = 15000
          if (!state.readings.has(host.id)) state.readings.set(host.id, { load: [] })
        }
        showReading(host)
      } catch (error) {
        // The computer is gone. Reading the page again says so.
        if (version === revision) paint()
        return
      }
    }
    setTimeout(step, wait)
  }
  step()
}

function askStop(host, program, force) {
  changeDialog(force ? program.name + ' is still running' : 'Stop ' + program.name + '?',
    force ? 'It may still be saving its work. Stopping it now loses what it has not saved.'
      : 'This program ends on ' + host.label + ', with everything it was doing.',
    force ? 'Stop it now' : 'Stop', async () => {
      const result = await request(host.id, 'stopProgram', { pid: program.pid, start: program.start, force })
      if (result.programs && state.readings.has(host.id)) {
        state.readings.get(host.id).programs = result.programs
        if (board.host === host.id) board.programs.update(result.programs)
      }
      if (result.stopped) message('Stopped ' + program.name)
      else if (!force) askStop(host, program, true)
      else message(program.name + ' is still running.', true)
    }, undefined, true)
}

function askStopPort(host, port) {
  changeDialog('Stop localhost:' + port.port + '?',
    [port.name, port.folder].filter(Boolean).join(' · ') + ' on ' + host.label + ' stops serving this port.',
    'Stop', async () => {
      const { ports } = await request(host.id, 'stopPort', { port: port.port, pid: port.pid })
      if (board.host === host.id) board.ports.update(ports)
      message('Stopped localhost:' + port.port)
    }, undefined, true)
}

function manageSession(host, session) {
  const tab = () => [...tabs.values()].find(entry => entry.host.id === host.id && entry.token === session.token)
  const cwd = session.windows.find(win => win.active)?.panes.find(item => item.active)?.cwd
  openSheet(session.name, host.label + ' · tmux',
    leave(SquareTerminal, 'Open terminal', () => openTerminal(host, session), 'strong'),
    cwd && leave(Folder, 'Show folder', async () => {
      await folder.open(cwd, 0, false)
      $('.folder').scrollIntoView({ block: 'nearest' })
    }),
    itemRow(AppWindow, 'New tmux window', async () => {
      const { sessions: updated } = await request(host.id, 'newWindow', { token: session.token })
      const opened = updated.find(item => item.token === session.token)
      if (!opened) throw new Error('The session has ended. Refresh the list.')
      $('#item-dialog').close()
      await openTerminal(host, opened)
    }),
    itemRow(Pencil, 'Rename', () => changeDialog('Rename session', session.name, 'Save name', async value => {
      const { sessions: updated } = await request(host.id, 'rename', { token: session.token, name: value.trim().normalize('NFC') })
      const renamed = updated.find(item => item.token === session.token)
      const attached = tab()
      if (renamed && attached) attached.name = renamed.name
      if (showing(host, 'sessions')) await paint()
      message('Session renamed on ' + host.label)
    }, { label: 'Name', value: session.name, maxLength: 40 })),
    itemRow(Trash2, 'End session', () => changeDialog('End ' + session.name + '?',
      'All programs in this tmux session will stop on ' + host.label + '.', 'End session', async () => {
        await request(host.id, 'kill', { token: session.token, name: session.name })
        const attached = tab()
        if (attached) await closeTab(attached.id)
        if (showing(host, 'sessions')) await paint()
        message('Session ended on ' + host.label)
      }, undefined, true), '', 'red'))
}

async function download(host, path, done = 'Saved to ') {
  const saved = await call('download', { id: host.id, path })
  if (saved) message(done + saved)
}

/* Database */

const databaseStates = {
  missing: 'Install PostgreSQL and the current Connector host helper on this machine.',
  uninitialized: 'Run connector-db setup in a terminal on this machine.',
  stopped: 'PostgreSQL is stopped on this machine.',
  ready: 'PostgreSQL is running.',
}

async function readDatabase(host) {
  const { database: data } = await request(host.id, 'database', { backupOffset: backupPages.get(host.id) ?? 0 })
  return data
}

function refreshDatabase(host) {
  if (state.selected !== host.id) return
  if (state.section === 'database') return paint()
  if (state.section === 'sessions') return board.loadDatabase()
}

const endpointDetails = endpoint =>
  [['Host', endpoint.host], ['Local port', endpoint.port], ['Database', endpoint.database], ['User', endpoint.user]]

/** What can be done with the database as it is now. */
function databaseActions(host, data) {
  if (data.state === 'stopped') {
    return [itemRow(Plug, 'Start PostgreSQL', async () => {
      message('Starting PostgreSQL…')
      const { database: started } = await request(host.id, 'databaseStart')
      if (started.state !== 'ready') throw new Error('PostgreSQL did not become ready.')
      await refreshDatabase(host)
      message('PostgreSQL is running on ' + host.label)
    })]
  }
  if (data.state !== 'ready') return []
  const endpoint = tunnels.get(host.id)
  return [
    itemRow(Plug, endpoint ? 'Close local tunnel' : 'Open local tunnel', async () => {
      if (endpoint) {
        await call('closeDatabase', { id: host.id })
        tunnels.delete(host.id)
      } else {
        tunnels.set(host.id, await call('openDatabase', { id: host.id }))
      }
      await refreshDatabase(host)
    }),
    endpoint && itemRow(Copy, 'Copy connection details', async () => {
      await call('copy', { text: endpointDetails(endpoint).map(([key, value]) => key + ': ' + value).join('\n') })
      message('Connection details copied')
    }),
    itemRow(Database, 'Create backup', async () => {
      message('Creating backup…')
      const backup = await request(host.id, 'databaseBackup')
      backupPages.delete(host.id)
      try {
        const saved = await call('download', { id: host.id, path: backup.saved })
        message(saved ? 'Backup saved to ' + saved : 'Backup saved on ' + host.label + ': ' + backup.saved)
      } finally {
        await refreshDatabase(host)
      }
    }),
  ].filter(Boolean)
}

async function database(host) {
  const data = await readDatabase(host)
  const endpoint = data.state === 'ready' && tunnels.get(host.id)
  const panel = box('section', 'panel aura plum', fact('Status', databaseStates[data.state] || 'The database is unavailable.'),
    ...(endpoint ? endpointDetails(endpoint).map(([label, value]) => fact(label, value)) : []),
    ...databaseActions(host, data))
  const page = [bar(backDatabase(), 'Database', '', refreshButton()), element('h3', '', 'PostgreSQL · ' + host.label), panel]
  if (endpoint) {
    page.push(element('p', 'warning', 'Use these values in psql or DBeaver while Connector is open. Set the database password on the computer with connector-db password.'))
  }
  if (data.backups && (data.state === 'ready' || data.state === 'stopped' || data.backups.entries.length)) {
    page.push(element('h3', '', 'Backups'), backupArchive(host, data.backups))
  }
  return page
}

function backupLine(host, entry, short) {
  const detail = [short ? '' : new Date(entry.modified * 1000).toLocaleString(), size(entry.size), entry.downloadable ? '' : 'Over 200 MB']
    .filter(Boolean).join(' · ')
  if (!entry.downloadable) return fact(entry.name, detail)
  const line = itemRow(HardDriveDownload, entry.name, () => download(host, entry.path, 'Backup saved to '), detail)
  line.title = 'Download ' + entry.name
  return line
}

function backupArchive(host, archive) {
  const panel = box('section', 'panel backup-entries aura steel', ...archive.entries.map(entry => backupLine(host, entry, false)))
  if (!archive.entries.length) panel.append(element('p', 'none', 'No database backups yet.'))
  const flip = offset => {
    backupPages.set(host.id, offset)
    return paint()
  }
  if (archive.previous != null) panel.append(itemRow(Database, 'Newer backups', () => flip(archive.previous)))
  if (archive.next != null) panel.append(itemRow(Database, 'Older backups', () => flip(archive.next)))
  return panel
}

/** The database on the first page: its state, what to do with it, and the newest backup. */
async function databasePanel(host) {
  const data = await readDatabase(host)
  const ready = data.state === 'ready'
  const endpoint = ready && tunnels.get(host.id)
  const latest = data.backups?.entries[0]
  return [
    box('div', 'head', element('h2', 'grow', 'Database'),
      element('small', ready ? 'live' : '', ready ? 'Running' : data.state === 'stopped' ? 'Stopped' : 'Not set up'),
      iconButton(ChevronRight, 'All backups and details', () => show('database'))),
    ready || data.state === 'stopped' ? null : element('p', 'none', databaseStates[data.state] || 'The database is unavailable.'),
    endpoint ? fact(endpoint.user + ' @ ' + endpoint.database, endpoint.host + ':' + endpoint.port) : null,
    ...databaseActions(host, data),
    latest ? backupLine(host, latest, true) : null,
  ].filter(Boolean)
}

/* Terminals */

function fitTerminal(tab) {
  // Behind a file that has the whole place there is no size to take.
  if (state.section !== 'terminal' || activeTab !== tab.id || !tab.pane.clientHeight) return
  tab.fit.fit()
  const { cols, rows } = tab.term
  if (tab.fitted === cols + 'x' + rows) return
  tab.fitted = cols + 'x' + rows
  api.resize(tab.id, cols, rows)
}
const roomChanged = new ResizeObserver(() => {
  const current = tabs.get(activeTab)
  if (current) fitTerminal(current)
})

const INPUT = 32768

async function openTerminal(host, session) {
  await terminalFontReady()
  const already = [...tabs.values()].find(tab => tab.host.id === host.id && tab.token === session.token && !tab.closed)
  if (already) {
    already.desk.update(session)
    activeTab = already.id
    return show('terminal')
  }
  const id = crypto.randomUUID()
  const pane = element('div', 'terminal-pane')
  pane.id = 'terminal-' + id
  const term = new Terminal({ fontFamily: terminalFont(), fontSize: terminalSize(), scrollback: 3000,
    allowTransparency: true,
    theme: terminalTheme('desktop'), cursorBlink: true,
    disableStdin: true })
  const fit = new FitAddon()
  term.loadAddon(fit)
  cutRows(term)
  const tab = { id, host, name: session.name, colour: hue(session), token: session.token, pane, term, fit }
  tab.desk = createDesk(tab, { pane, session, fit: () => fitTerminal(tab),
    live: () => { if (tab.history) closeHistory(tab) } })
  for (const other of tabs.values()) other.desk.node.hidden = true
  $('#terminal-deck').append(tab.desk.node)
  tabs.set(id, tab)
  activeTab = id
  $('#terminal-view').hidden = false
  roomChanged.observe(pane)
  controlWheel(pane, changeTerminalSize)
  term.open(pane)
  tab.send = data => {
    // A long paste goes in pieces, because the main process takes no more at once.
    for (let at = 0; at < data.length; at += INPUT) api.input(id, data.slice(at, at + INPUT))
  }
  term.onData(data => { tab.held ? tab.held.push(data) : tab.send(data) })
  bindClipboard(tab, {
    isActive: () => state.section === 'terminal' && activeTab === id,
    others: () => [...tabs.values()].filter(other => other !== tab && !other.closed),
    activate(target) {
      if (target.history) closeHistory(target)
      if (activeTab === target.id) return
      activeTab = target.id
      drawTerminal()
    },
  })
  show('terminal')
  try {
    await call('attach', { id: host.id, token: session.token, tab: id, cols: term.cols, rows: term.rows })
    tab.pane.dataset.connected = 'true'
    term.options.disableStdin = false
    tab.fitted = '' // What was said before the terminal was there got lost.
    fitTerminal(tab)
  } catch (error) {
    tab.closed = true
    term.writeln('Connection failed. Open the session again to reconnect.')
    throw error
  }
}

const historyToggle = $('#terminal-history')
historyToggle.prepend(icon(History))

function syncHistoryToggle(tab) {
  historyToggle.setAttribute('aria-pressed', String(!!tab?.history))
  historyToggle.title = tab?.history ? 'Return to the live terminal' : 'Read tmux scrollback'
}

function closeHistory(tab) {
  tab.history.remove()
  tab.history = null
  tab.pane.classList.remove('show-history')
  tab.term.element.inert = false
  if (activeTab === tab.id && state.section === 'terminal') {
    syncHistoryToggle(tab)
    if (!tab.desk.alone) tab.term.focus()
  }
}

async function toggleHistory() {
  const tab = tabs.get(activeTab)
  if (!tab) return
  if (tab.history) return closeHistory(tab)
  const history = element('pre', 'terminal-history-output', 'Reading tmux history…')
  history.tabIndex = 0
  history.setAttribute('aria-label', 'tmux scrollback')
  tab.history = history
  tab.term.element.inert = true
  tab.pane.classList.add('show-history')
  tab.pane.append(history)
  syncHistoryToggle(tab)
  history.focus()
  try {
    const result = await request(tab.host.id, 'capture', { token: tab.token })
    if (tab.history !== history || !tabs.has(tab.id)) return
    history.textContent = result.text || 'This pane has no output yet.'
    history.scrollTop = history.scrollHeight
  } catch (error) {
    if (tab.history === history && tabs.has(tab.id)) history.textContent = clean(error.message)
  }
}

historyToggle.addEventListener('click', toggleHistory)
async function pasteHere() {
  const tab = tabs.get(activeTab)
  if (tab?.history) closeHistory(tab)
  await pasteText(tab)
}
/** The two keys that work everywhere on this page, also in the terminal. No program there gets them. */
function deskKey(event, tab) {
  if (!event.ctrlKey || event.altKey || event.metaKey) return false
  if (event.shiftKey && event.key.toLowerCase() === 'e') toggleTree(true)
  else if (!event.shiftKey && event.code === 'Backquote') tab.desk.swap()
  else return false
  return true
}
const treeToggle = $('#terminal-tree')
treeToggle.append(icon(PanelLeft))
/** With the keyboard the first press goes into the tree, and the next one puts it away. */
function toggleTree(byKey) {
  const desk = tabs.get(activeTab)?.desk
  const inside = desk?.tree.node.contains(document.activeElement)
  const on = !treeShown() || (byKey && !inside)
  const news = on !== treeShown()
  showTree(on)
  treeToggle.setAttribute('aria-pressed', String(on))
  if (on) {
    if (news) {
      desk?.look()
      if (desk && !still()) enter(desk.tree.node, { x: -16, duration: 200 })
    }
    if (byKey) desk?.tree.focus()
  } else if (inside) tabs.get(activeTab).term.focus()
}
treeToggle.setAttribute('aria-pressed', String(treeShown()))
treeToggle.addEventListener('click', () => toggleTree(false))
const pasteButton = $('#terminal-paste')
pasteButton.prepend(icon(ClipboardPaste))
pasteButton.addEventListener('click', () => run(pasteHere))
/* The size of the letters. The history is not drawn by the terminal, but looks the same. */
const drawHistorySize = size => document.documentElement.style.setProperty('--terminal-size', size + 'px')
drawHistorySize(terminalSize())
const sizeNow = button(terminalSize(), () => changeTerminalSize(0))
sizeNow.title = 'Back to the normal size (Ctrl+0)'
$('#terminal-size').append(iconButton(Minus, 'Smaller letters (Ctrl+-)', () => changeTerminalSize(-1)), sizeNow,
  iconButton(Plus, 'Larger letters (Ctrl++)', () => changeTerminalSize(1)))
$('#terminal-size').addEventListener('mousedown', event => event.preventDefault()) // The keyboard stays with the terminal.
onTerminalSize((size, was) => {
  sizeNow.textContent = size
  const current = tabs.get(activeTab)
  const top = current?.history?.scrollTop
  drawHistorySize(size)
  if (top) current.history.scrollTop = top * size / was
  for (const tab of tabs.values()) whenSeen(tab.term, () => {
    tab.term.options.fontSize = terminalSize()
    fitTerminal(tab)
  })
})
$('#terminal-view').addEventListener('keydown', event => {
  const tab = tabs.get(activeTab)
  if (!tab) return
  const inFiles = tab.desk.node.contains(event.target) && !tab.pane.contains(event.target)
  if (deskKey(event, tab) || (!inFiles && (terminalSizeKey(event) || clipboardKey(event, tab, pasteHere)))) {
    // The browser and xterm would paste a second time.
    event.preventDefault()
    event.stopPropagation()
  }
}, true)
$('#terminal-view').addEventListener('keydown', event => {
  const tab = tabs.get(activeTab)
  if (tab?.desk.key(event)) event.preventDefault()
  else if (event.key === 'Escape' && tab?.history && tab.pane.contains(event.target)) {
    event.preventDefault()
    closeHistory(tab)
  }
})

function drawTerminal() {
  const rail = $('#tabs')
  rail.replaceChildren(...[...tabs.values()].map(tab => {
    const item = element('div', 'terminal-tab')
    item.setAttribute('aria-current', String(tab.id === activeTab))
    const label = tab.name + ' / ' + tab.host.label
    const select = button('', () => { activeTab = tab.id; drawTerminal() }, 'terminal-tab-label')
    select.setAttribute('aria-label', label)
    select.setAttribute('aria-controls', tab.pane.id)
    select.title = label
    select.append(element('span', 'terminal-tab-name', tab.name), element('span', 'terminal-tab-host', tab.host.label))
    const close = iconButton(X, 'Close ' + tab.name + ' terminal tab', () => closeTab(tab.id), 'terminal-tab-close')
    item.append(select, close)
    tab.desk.node.hidden = tab.id !== activeTab
    tab.desk.watch(tab.id === activeTab && state.section === 'terminal')
    return item
  }))
  const current = tabs.get(activeTab)
  syncHistoryToggle(current)
  if (current) {
    rail.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    fitTerminal(current)
    if (current.history && !current.desk.alone) current.history.focus()
    else if (current.desk.alone) current.desk.focus()
    else current.term.focus()
  }
}

async function closeTab(id) {
  const tab = tabs.get(id)
  if (!tab) return
  const free = await tab.desk.free(() => {
    activeTab = id
    show('terminal')
  })
  if (!free) return false
  await call('detach', { tab: id })
  tab.term.dispose()
  roomChanged.unobserve(tab.pane)
  tab.desk.close()
  tabs.delete(id)
  if (activeTab === id) activeTab = [...tabs.keys()].at(-1)
  if (!tabs.size && state.section === 'terminal') state.section = returnTo
  await paint()
}

api.terminal(frame => {
  const tab = tabs.get(frame.tab)
  if (!tab) return
  if (frame.data) {
    tab.term.write(frame.data)
    tab.desk.heard()
  }
  if (frame.error) message(frame.error, true)
  if (frame.closed) {
    tab.closed = true
    delete tab.pane.dataset.connected
    tab.term.options.disableStdin = true
    tab.term.writeln('\r\nConnection closed. Open the session again to reconnect.')
  }
})

$('#terminal-back').append(icon(ArrowLeft))
$('#terminal-back').addEventListener('click', () => show(returnTo))

// F5 reads the page again. In a terminal every key belongs to the program there.
document.addEventListener('keydown', event => {
  if (state.section === 'terminal' || document.querySelector('dialog[open]') || event.target.matches?.('input, textarea')) return
  const files = state.section === 'network' ? network.folder : state.section === 'sessions' ? folder : null
  if (event.key === 'F5' || (event.ctrlKey && event.key === 'r')) {
    event.preventDefault()
    paint()
  } else if (files?.key(event)) event.preventDefault()
})

Object.assign(go, {
  show, startSession, download,
  view: (host, files, index) => view(host, files, index, { download }),
  pair: () => dialog('#pair-dialog'),
  /** Pastes the tray and tells where to look for it, unless that is in view anyway. */
  async paste({ id, path }) {
    const items = tray.length
    await paste(id, path)
    if (state.section !== 'network') message('Copying ' + count(items, 'item') + '. The network page shows how far it is.')
  },
})

for (const sheet of document.querySelectorAll('dialog')) {
  // As on the phone, a press beside the sheet puts it away.
  let beside = false
  sheet.addEventListener('pointerdown', event => { beside = event.target === sheet })
  sheet.addEventListener('click', event => { if (beside && event.target === sheet) sheet.close() })
}
for (const close of document.querySelectorAll('[data-close]')) {
  close.append(icon(X))
  close.addEventListener('click', () => close.closest('dialog').close())
}
form('#pair', async (data, target) => {
  const result = await call('pair', data)
  state.machines = result.machines
  target.closest('dialog').close()
  target.reset()
  network?.added(result.id)
  if (state.section !== 'network') return choose(result.id)
  state.selected = result.id
  return paint()
})
form('#new-session', async (data, target) => {
  const host = sessionHost
  const path = data.path.trim()
  const name = data.name.trim().normalize('NFC') || nameFor(path, (await request(host.id, 'targets')).sessions)
  const result = await request(host.id, 'launch', { path, name })
  target.closest('dialog').close()
  await openTerminal(host, result.sessions.find(entry => entry.token === result.opened))
})

run(async () => {
  state.machines = await call('machines')
  state.selected = first()
  await Promise.all([paint(), readTransfers()])
})
