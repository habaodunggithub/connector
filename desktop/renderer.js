import './renderer.css'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { AppWindow, ArrowLeft, ArrowUp, ChevronRight, Copy, Database, Download, Ellipsis, File, Folder,
  FolderInput, House, FolderPlus, HardDriveDownload, History, Laptop, Network, Pencil, Play, Plug, Plus,
  RefreshCw, Send, Settings2, Smartphone, SquareTerminal, Trash2, Upload, X } from 'lucide'
import { loadCurve } from '../ui/load-curve.js'
import { box, element, fact, icon } from './dom.js'
import { bytes, machineCard, portPanel, programPanel, record, uptime } from './monitor.js'

const api = window.connectorDesktop
const $ = selector => document.querySelector(selector)
const call = (operation, args) => api.call(operation, args)
const dash = $('#dashboard')
let machines = []
let selected = ''
let section = 'sessions'
let returnTo = 'sessions'
let databaseFrom = 'sessions'
let revision = 0
let shown = ''
let directory
let transfer
let activeTab
let sessionHost
let applyChange
const tabs = new Map()
const tunnels = new Map()
const backupPages = new Map()
const lastTrashed = new Map()
const machineStates = new Map()
const lastSessions = new Map()
const readings = new Map()
let board
let programOrder = 'cpu'
const systemDark = matchMedia('(prefers-color-scheme: dark)')
let theme = localStorage.getItem('theme') || 'auto'
function updateTheme() {
  document.documentElement.dataset.theme = theme === 'auto' ? (systemDark.matches ? 'dark' : 'light') : theme
}
systemDark.addEventListener('change', updateTheme)
updateTheme()

function button(label, action, className) {
  const item = element('button', className, label)
  item.type = 'button'
  item.addEventListener('click', () => run(action, item))
  return item
}

function iconButton(symbol, label, action, className = 'circle') {
  const item = button('', action, className)
  item.setAttribute('aria-label', label)
  item.title = label
  item.append(icon(symbol))
  return item
}

/** A row of a panel or a sheet, the same as on the phone. */
function itemRow(symbol, label, action, note = '', className = '') {
  const item = button('', action, ('item ' + className).trim())
  item.append(icon(symbol), element('span', 'grow', label))
  if (note) item.append(element('small', 'clip', note))
  return item
}

/** Right click does what the three dots do. */
function onMenu(target, action) {
  target.addEventListener('contextmenu', event => {
    event.preventDefault()
    run(action)
  })
}

const clean = text => text.replace(/^Error invoking remote method '[^']+': Error: /, '')

let toastTimer
function message(text = '', error = false) {
  const item = $('#toast')
  clearTimeout(toastTimer)
  if (!text) return item.classList.remove('on')
  item.textContent = clean(text)
  item.classList.toggle('error', error)
  item.setAttribute('role', error ? 'alert' : 'status')
  item.classList.add('on')
  // Work that is still going on stays until its result replaces it.
  if (!text.endsWith('…')) toastTimer = setTimeout(() => item.classList.remove('on'), error ? 8000 : 4000)
}

async function run(action, control, errorBox) {
  if (control) control.disabled = true
  if (errorBox) errorBox.hidden = true
  try {
    return await action()
  } catch (error) {
    if (errorBox) {
      errorBox.textContent = clean(error.message)
      errorBox.hidden = false
    } else {
      message(error.message, true)
    }
  } finally {
    if (control) control.disabled = false
  }
}

function form(id, action) {
  const target = $(id)
  const submit = target.querySelector('[type=submit]')
  target.addEventListener('submit', event => {
    event.preventDefault()
    if (submit.disabled) return
    const data = Object.fromEntries(new FormData(target))
    run(() => action(data, target), submit, target.querySelector('.inline-error'))
  })
}

function dialog(selector) {
  const item = $(selector)
  item.querySelector('.inline-error').hidden = true
  if (!item.open) item.showModal()
}

const machine = () => machines.find(host => host.id === selected)
const request = (id, op, fields) => call('request', { id, body: { ...fields, op } })
const showing = (host, view) => selected === host.id && section === view
const platformName = host => host.platform === 'termux' ? 'Termux' : 'Linux'
const platformIcon = host => host.platform === 'termux' ? Smartphone : Laptop
const hue = session => 'h' + (Number(session.id?.slice(1)) % 5 || 0)

function changeDialog(title, description, submit, action, field, danger = false) {
  $('#item-dialog').close()
  $('#change-title').textContent = title
  $('#change-description').textContent = description
  const label = $('#change-label')
  const input = label.querySelector('input')
  label.hidden = input.disabled = !field
  if (field) {
    label.firstElementChild.textContent = field.label
    input.value = field.value ?? ''
    input.maxLength = field.maxLength ?? 4096
    input.required = true
  }
  const send = $('#change [type=submit]')
  send.textContent = submit
  send.className = danger ? 'danger' : 'solid'
  applyChange = action
  dialog('#change-dialog')
  if (field) {
    input.focus()
    input.select()
  }
}

function itemDialog(title, location, ...rows) {
  $('#item-title').textContent = title
  $('#item-location').textContent = location
  $('#item-location').hidden = !location
  $('#item-actions').replaceChildren(...rows.filter(Boolean))
  dialog('#item-dialog')
}

/** A row that leaves the sheet before it does its work. */
function leave(symbol, label, action, className) {
  return itemRow(symbol, label, () => {
    $('#item-dialog').close()
    return action()
  }, '', className)
}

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
  selected = id
  section = 'sessions'
  directory = undefined
  message()
  paint()
}

function show(next) {
  if (next === 'terminal' && section !== 'terminal') returnTo = section
  if (next === 'database' && section !== 'terminal') databaseFrom = section
  section = next
  message()
  paint()
}

function machineSheet() {
  const notes = { connected: 'Connected', unavailable: 'Could not connect' }
  itemDialog('Machines', '', ...machines.map(host => {
    const current = host.id === selected
    const line = leave(platformIcon(host), host.label, () => { if (!current) choose(host.id) }, current ? 'strong' : '')
    line.append(element('small', 'clip', current ? 'Current machine' : notes[machineStates.get(host.id)] || host.ip))
    line.title = host.ip + ':' + host.port
    if (current) line.setAttribute('aria-current', 'true')
    return line
  }), leave(Plus, 'Add a machine', () => dialog('#pair-dialog')))
}

/* Pages */

function bar(back, title, note, ...actions) {
  const heading = box('div', 'grow', element('h1', 'clip', title), note ? element('small', '', note) : null)
  return box('header', 'bar', back, heading, actions.length ? box('div', 'actions', ...actions) : element('span', 'circle ghost'))
}
const backHome = () => iconButton(ArrowLeft, 'Back', () => show('sessions'))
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

function hello(host) {
  const logo = element('img', 'logo')
  logo.src = 'logo.webp'
  logo.alt = ''
  return box('header', 'hello', logo,
    box('div', 'grow', element('span', 'about', about(host, readings.get(host.id))), element('h1', 'clip', host.label)),
    box('div', 'actions',
      tabs.size ? terminalsButton() : null,
      iconButton(Network, 'Machines', machineSheet),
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

const themes = [['light', 'Light'], ['dark', 'Dark'], ['auto', 'Automatic']]
function appearance() {
  const group = element('fieldset', 'segment')
  group.setAttribute('aria-label', 'Appearance')
  for (const [value, label] of themes) {
    const input = element('input')
    input.type = 'radio'
    input.name = 'appearance'
    input.value = value
    input.checked = theme === value
    input.addEventListener('change', () => {
      theme = value
      localStorage.setItem('theme', theme)
      updateTheme()
    })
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
      element('p', '', 'The terminals of your Linux computer, on this desktop.')),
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
      itemRow(Database, 'Database', () => show('database'))),
    box('section', 'panel aura plum',
      itemRow(Plus, 'Add a machine', () => dialog('#pair-dialog')),
      itemRow(Trash2, 'Forget this computer', () => changeDialog('Forget ' + host.label + '?',
        'This desktop will no longer connect to it. Revoke its key on the computer with connector unpair.',
        'Forget', () => forget(host), undefined, true), '', 'red')),
  ]
}

async function forget(host) {
  const ids = [...tabs].filter(([, tab]) => tab.host.id === host.id).map(([id]) => id)
  for (const id of ids) await closeTab(id)
  machines = await call('remove', { id: host.id })
  for (const map of [tunnels, backupPages, lastTrashed, lastSessions, machineStates, readings]) map.delete(host.id)
  $('#change-dialog').close()
  choose(machines[0]?.id || '')
}

async function paint() {
  const version = ++revision
  const host = machine()
  const terminal = section === 'terminal'
  document.body.dataset.view = section
  $('#terminal-view').hidden = !terminal
  dash.hidden = terminal
  if (terminal) return drawTerminal()

  const view = (host?.id || '') + ':' + section
  const moved = view !== shown
  shown = view
  dash.classList.toggle('narrow', !!host && section !== 'sessions')
  dash.toggleAttribute('data-board', !!host && section === 'sessions')
  if (moved) scrollTo(0, 0)
  if (!host) return dash.replaceChildren(welcome())
  if (section === 'settings') return dash.replaceChildren(...settingsPage(host))

  const heading = () => section === 'sessions' ? hello(host) : bar(backDatabase(), 'Database', '', refreshButton())
  // A page that is already there stays while it is read again, so nothing jumps.
  if (moved) dash.replaceChildren(heading(), offline(host, 'loading'))
  else dash.setAttribute('aria-busy', 'true')
  try {
    const pages = { sessions, database }
    const draw = await pages[section](host)
    if (version !== revision) return
    if (section === 'sessions') machineStates.set(host.id, 'connected')
    dash.replaceChildren(...draw)
    if (section === 'sessions') watch(version, host)
  } catch (error) {
    if (version !== revision) return
    if (section === 'sessions') machineStates.set(host.id, 'unavailable')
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

async function sessions(host) {
  const data = await request(host.id, 'status')
  const header = hello(host)
  const overview = element('div', 'overview')
  const folder = element('section', 'panel folder aura steel')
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
    loadFiles: fill(folder, () => folderPanel(host), 'Reading the folder…'),
    loadDatabase: fill(store, () => databasePanel(host), 'Checking PostgreSQL…') }
  showStatus(host, data)
  showReading(host)
  board.loadFiles()
  board.loadDatabase()
  return [header, box('div', 'board', overview,
    box('div', 'column', grid, folder),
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
      if (mine === asked) panel.replaceChildren(...content)
    } catch (error) {
      if (mine === asked) panel.replaceChildren(element('p', 'none', clean(error.message)), button('Try again', load, 'outline'))
    }
    if (mine === asked) panel.removeAttribute('aria-busy')
  }
  return load
}

function showStatus(host, data) {
  const list = [...data.sessions].sort((a, b) => a.created - b.created || a.id.slice(1) - b.id.slice(1))
  lastSessions.set(host.id, list)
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
  const reading = readings.get(host.id)
  board.header.querySelector('.about').textContent = about(host, reading)
  if (reading?.programs) board.programs.update(reading.programs)
  if (reading?.machine) {
    const scrolled = board.overview.firstElementChild?.scrollTop || 0
    board.overview.replaceChildren(machineCard(reading, board.system?.load))
    board.overview.firstElementChild.scrollTop = scrolled
    return
  }
  const health = healthCard(host, board.system)
  const why = reading ? 'To see the hardware too, update Connector on the computer: run install.sh there again.' : ''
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
        if (result?.programs) readings.set(host.id, record(readings.get(host.id), result))
        else {
          wait = 15000
          if (!readings.has(host.id)) readings.set(host.id, { load: [] })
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
      if (result.programs && readings.has(host.id)) {
        readings.get(host.id).programs = result.programs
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
  itemDialog(session.name, host.label + ' · tmux',
    leave(SquareTerminal, 'Open terminal', () => openTerminal(host, session), 'strong'),
    cwd && leave(Folder, 'Show folder', async () => {
      await moveTo(cwd, 0, false)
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

/* Folders */

const size = count => (typeof count === 'number' ? bytes(count) : '')

function moveTo(path, offset = 0, hidden = directory?.hidden || false) {
  directory = { path, offset, hidden }
  return board.loadFiles()
}

function refreshFolder(host, folder) {
  if (!showing(host, 'sessions') || (directory?.path && directory.path !== folder.path)) return
  directory = { path: folder.path, offset: 0, hidden: folder.hidden }
  return board.loadFiles()
}

async function download(host, path, done = 'Saved to ') {
  const saved = await call('download', { id: host.id, path })
  if (saved) message(done + saved)
}

function sendTo(host, file, path) {
  transfer = { id: host.id, path }
  $('#transfer').reset()
  $('#transfer-file').textContent = file.name
  $('#destinations').replaceChildren(...machines.filter(item => item.id !== host.id).map((item, index) => {
    const input = element('input')
    input.type = 'radio'
    input.name = 'machine'
    input.value = item.id
    input.required = true
    input.checked = index === 0
    return box('label', 'item', icon(platformIcon(item)), element('span', 'grow', item.label), input)
  }))
  dialog('#transfer-dialog')
}

function manageFile(host, folder, file, path) {
  const modify = async (op, fields, label) => {
    const result = await request(host.id, op, { path, ...fields })
    if (op === 'trash') lastTrashed.set(host.id, { name: file.name, path: result.trashed })
    await refreshFolder(host, folder)
    message(label)
  }
  itemDialog(file.name, host.label + ' · ' + folder.path,
    file.directory && leave(Folder, 'Open folder', () => moveTo(path), 'strong'),
    file.directory && leave(Play, 'Start a session here', () => startSession(host, path)),
    !file.directory && leave(Download, 'Download', () => download(host, path), 'strong'),
    !file.directory && machines.length > 1 && leave(Send, 'Send to another machine', () => sendTo(host, file, path)),
    itemRow(Pencil, 'Rename', () => changeDialog('Rename item', file.name, 'Save name',
      name => modify('renameItem', { name }, 'Renamed ' + file.name), { label: 'Name', value: file.name })),
    itemRow(FolderInput, 'Move', () => changeDialog('Move item', file.name + ' on ' + host.label, 'Move item',
      to => modify('moveItem', { to }, 'Moved ' + file.name), { label: 'Destination folder', value: folder.path })),
    itemRow(Trash2, 'Move to the trash', () => changeDialog('Move to trash?', file.name + ' on ' + host.label, 'Move to trash',
      () => modify('trash', {}, 'Moved to trash: ' + file.name), undefined, true), '', 'red'))
}

function folderMenu(host, info, upload) {
  itemDialog('This folder', info.path,
    itemRow(FolderPlus, 'New folder', () => changeDialog('New folder', host.label + ' · ' + info.path, 'Create folder', async name => {
      await request(host.id, 'mkdir', { path: info.path, name, hidden: info.hidden })
      await refreshFolder(host, info)
      message('Created ' + name + ' on ' + host.label)
    }, { label: 'Folder name' })),
    leave(File, info.hidden ? 'Hide dotfiles' : 'Show dotfiles', () => moveTo(info.path, 0, !info.hidden)),
    leave(Upload, info.uploadHere ? 'Upload files here' : 'Send local files', upload),
    leave(Copy, 'Copy the path', async () => {
      await call('copy', { text: info.path })
      message('Path copied')
    }))
}

async function readFolder(host) {
  const asked = directory?.path || '~'
  const { directory: info } = await request(host.id, 'browse', {
    path: asked, offset: directory?.offset || 0, hidden: directory?.hidden || false,
  })
  if (selected === host.id) directory = { path: info.path, offset: info.offset, hidden: info.hidden }
  return info
}

function uploader(host, info) {
  return async () => {
    message('Sending files…')
    try {
      const sent = await call('upload', { id: host.id, folder: info.uploadHere ? info.path : undefined })
      message(sent.length ? sent.length + ' saved. Last file: ' + sent.at(-1).saved : '')
    } catch (error) {
      message()
      throw error
    } finally {
      if (info.uploadHere) await refreshFolder(host, info)
    }
  }
}

function crumbPath(info) {
  const parts = info.path.split('/').filter(Boolean)
  const crumbs = element('nav', 'crumbs')
  crumbs.setAttribute('aria-label', 'Path')
  crumbs.append(button('/', () => moveTo('/'), 'crumb'))
  parts.forEach((name, index) => {
    crumbs.append(icon(ChevronRight), button(name, () => moveTo('/' + parts.slice(0, index + 1).join('/')), 'crumb'))
  })
  return crumbs
}

function folderEntries(host, info) {
  const lines = info.entries.map(file => {
    const path = info.path.replace(/\/$/, '') + '/' + file.name
    const manage = () => manageFile(host, info, file, path)
    const entry = button('', () => file.directory ? moveTo(path) : manage(), file.directory ? 'entry grow' : 'entry file')
    entry.append(icon(file.directory ? Folder : File), element('span', 'grow', file.name))
    if (!file.directory) entry.append(element('small', '', size(file.size)))
    const line = box('div', 'line', entry, file.directory
      ? iconButton(Ellipsis, 'Manage ' + file.name, manage)
      : iconButton(Download, 'Download ' + file.name, () => download(host, path)))
    onMenu(line, manage)
    return line
  })
  if (!lines.length) lines.push(element('p', 'none', 'This folder is empty.'))
  const pager = element('div', 'pager')
  if (info.offset) pager.append(button('Previous', () => moveTo(info.path, info.offset - 100), 'outline'))
  if (info.folders + info.files > info.offset + 100) pager.append(button('Next', () => moveTo(info.path, info.offset + 100), 'outline'))
  return [...lines, pager]
}

/** The folder on the first page: where it is, what can be done there, and what is in it. */
async function folderPanel(host) {
  const info = await readFolder(host)
  const parts = info.path.split('/').filter(Boolean)
  const up = iconButton(ArrowUp, 'Up one folder', () => moveTo(info.path.slice(0, info.path.lastIndexOf('/')) || '/'))
  up.disabled = info.path === '/'
  const counts = info.folders + (info.folders === 1 ? ' folder · ' : ' folders · ') + info.files + (info.files === 1 ? ' file' : ' files')
  const upload = uploader(host, info)
  const trashed = lastTrashed.get(host.id)
  let undo = null
  if (trashed) {
    undo = button('Undo trash', async () => {
      await request(host.id, 'untrash', { path: trashed.path })
      if (lastTrashed.get(host.id) === trashed) lastTrashed.delete(host.id)
      await refreshFolder(host, info)
      message('Restored ' + trashed.name)
    }, 'chip')
    undo.title = 'Restore ' + trashed.name
  }
  const head = box('div', 'head', up,
    box('div', 'grow', element('h2', 'clip', parts.at(-1) || '/'), element('small', '', counts)),
    undo,
    iconButton(SquareTerminal, 'Start a session here', () => startSession(host, info.path)),
    iconButton(House, 'Home folder', () => moveTo('~')),
    iconButton(Upload, info.uploadHere ? 'Upload files here' : 'Send local files', upload),
    iconButton(Ellipsis, 'Folder actions', () => folderMenu(host, info, upload)))
  return [head, crumbPath(info), box('div', 'entries', ...folderEntries(host, info))]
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
  if (selected !== host.id) return
  if (section === 'database') return paint()
  if (section === 'sessions') return board.loadDatabase()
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
  if (section !== 'terminal' || activeTab !== tab.id) return
  tab.fit.fit()
  api.resize(tab.id, tab.term.cols, tab.term.rows)
}

async function openTerminal(host, session) {
  const already = [...tabs.values()].find(tab => tab.host.id === host.id && tab.token === session.token && !tab.closed)
  if (already) {
    activeTab = already.id
    return show('terminal')
  }
  const id = crypto.randomUUID()
  const pane = element('div', 'terminal-pane')
  pane.id = 'terminal-' + id
  const term = new Terminal({ fontFamily: 'Fira Code, monospace', fontSize: 13, scrollback: 3000,
    allowTransparency: true,
    theme: { background: '#00000000', foreground: '#f0f2f3', cursor: '#83c9dd' }, cursorBlink: true,
    disableStdin: true })
  const fit = new FitAddon()
  term.loadAddon(fit)
  $('#terminal-deck').append(pane)
  const tab = { id, host, name: session.name, colour: hue(session), token: session.token, pane, term, fit }
  tabs.set(id, tab)
  activeTab = id
  pane.hidden = false
  $('#terminal-view').hidden = false
  term.open(pane)
  term.onData(data => api.input(id, data))
  show('terminal')
  try {
    await call('attach', { id: host.id, token: session.token, tab: id, cols: term.cols, rows: term.rows })
    tab.pane.dataset.connected = 'true'
    term.options.disableStdin = false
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
  syncHistoryToggle(tab)
  tab.term.focus()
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
$('#terminal-view').addEventListener('keydown', event => {
  const tab = tabs.get(activeTab)
  if (event.key === 'Escape' && tab?.history) {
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
    tab.pane.hidden = tab.id !== activeTab
    return item
  }))
  const current = tabs.get(activeTab)
  syncHistoryToggle(current)
  if (current) {
    rail.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    fitTerminal(current)
    if (current.history) current.history.focus()
    else current.term.focus()
  }
}

async function closeTab(id) {
  const tab = tabs.get(id)
  if (!tab) return
  await call('detach', { tab: id })
  tab.term.dispose()
  tab.pane.remove()
  tabs.delete(id)
  if (activeTab === id) activeTab = [...tabs.keys()].at(-1)
  if (!tabs.size && section === 'terminal') section = returnTo
  await paint()
}

api.terminal(frame => {
  const tab = tabs.get(frame.tab)
  if (!tab) return
  if (frame.data) tab.term.write(frame.data)
  if (frame.error) message(frame.error, true)
  if (frame.closed) {
    tab.closed = true
    delete tab.pane.dataset.connected
    tab.term.options.disableStdin = true
    tab.term.writeln('\r\nConnection closed. Open the session again to reconnect.')
  }
})
new ResizeObserver(() => { const current = tabs.get(activeTab); if (current) fitTerminal(current) }).observe($('#terminal-deck'))

$('#terminal-back').append(icon(ArrowLeft))
$('#terminal-back').addEventListener('click', () => show(returnTo))

// F5 reads the page again. In a terminal every key belongs to the program there.
document.addEventListener('keydown', event => {
  if (section === 'terminal' || document.querySelector('dialog[open]')) return
  if (event.key === 'F5' || (event.ctrlKey && event.key === 'r')) {
    event.preventDefault()
    paint()
  }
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
  machines = result.machines
  target.closest('dialog').close()
  target.reset()
  choose(result.id)
})
form('#new-session', async (data, target) => {
  const host = sessionHost
  const path = data.path.trim()
  const name = data.name.trim().normalize('NFC') || nameFor(path, lastSessions.get(host.id) || [])
  const result = await request(host.id, 'launch', { path, name })
  target.closest('dialog').close()
  await openTerminal(host, result.sessions.find(entry => entry.token === result.opened))
})
form('#change', async ({ value }, target) => {
  const action = applyChange
  await action(value)
  if (applyChange === action) target.closest('dialog').close()
})
form('#transfer', async (data, target) => {
  message('Sending file…')
  try {
    const result = await call('transfer', { ...transfer, to: data.machine, folder: data.folder || undefined })
    target.closest('dialog').close()
    message('Saved to ' + result.saved)
  } catch (error) {
    message()
    throw error
  }
})

run(async () => {
  machines = await call('machines')
  choose(machines[0]?.id || '')
})
