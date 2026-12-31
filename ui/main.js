import './main.css'
import './network.css'
import './panels.css'
import './network-phone.css'
import './reading/viewer.css'
import './viewer-phone.css'
import './ascii.css'
import { applyTheme, terminalFontReady } from './theme.js'
import {
  ALargeSmall,
  AppWindow,
  Columns2,
  Copy,
  ExternalLink,
  Folder,
  Globe,
  HardDriveDownload,
  House,
  ImageUp,
  Keyboard,
  LayoutGrid,
  Maximize,
  Network,
  Pencil,
  Plus,
  Power,
  Rows2,
  ScanLine,
  SquareTerminal,
  Terminal,
  Trash2,
  X,
} from 'lucide'
import {
  $,
  active,
  animate,
  basename,
  blend,
  btn,
  bytes,
  esc,
  fitText,
  host,
  paired,
  icon,
  nameFor,
  nameProblem,
  options,
  remember,
  row,
  shortPath,
  toast,
  when,
} from './dom.js'
import { folderBrowser } from './folders.js'
import { holdable, pullToRefresh } from './gestures.js'
import { speak, t } from './i18n.js'
import { onComputer } from './links.js'
import { pairing, welcome } from './pair.js'
import { cpuLoad, machineBar, machinePage } from './machine.js'
import { createNetwork } from './network.js'
import { go as steps, hasTerminals, state as shared } from './parts.js'
import { back as backInFile, leave as leaveFile, view, viewing } from './reading/viewer.js'
import { askGuest, refreshSharing, showCode, showSharing } from './sharing.js'
import { call, heard, idOf, stored } from './shell.js'
import { ask, hide, isOpen, show } from './sheet.js'
import { terminalScreen } from './terminal.js'
import { homeOf } from './folder-panel.js'
import { paste, readTransfers, send } from './tray.js'
import { databasePage, home, hue, languages, link, offline } from './views.js'

const dash = $('#dashboard'),
  dock = $('#dock')
let page = 'home',
  state = 'loading', // loading, ready, error or off
  error = '',
  sessions = [],
  net = null,
  system = null,
  skew = 0, // host clock minus phone clock, in seconds
  chosen = null, // session the open sheet is about
  lastUpdate = 0,
  night = Connector.night?.() ?? true,
  drawn = '',
  docked = ''

/** The cards stay where they were made. The newest activity only decides what the dock continues. */
const inOrder = (list) =>
  [...list].sort((a, b) => a.created - b.created || a.id.slice(1) - b.id.slice(1))
const lastUsed = s => s.activity ?? s.created // Windows only tells when a session was made.
const latest = () => sessions.reduce((a, b) => (lastUsed(b) > lastUsed(a) ? b : a), sessions[0])

const find = (token) => sessions.find((s) => s.token === token)
const now = () => Date.now() / 1000 + skew

// The Android side answers requests one at a time and in order, with exactly one
// event each, so the oldest entry here always owns the next answer.
const flight = []
const busy = (...ops) => flight.some((f) => ops.includes(f.op))
const databaseOps = new Set(['database', 'databaseStart', 'databaseTunnel', 'closeDatabaseTunnel', 'databaseBackup', 'saveDatabaseBackup'])
const pendingDatabase = () => flight.find(({ op }) => databaseOps.has(op))?.op
const database = { data: null, localPort: 0, backupOffset: 0, backup: '', problem: '' }

function request(op, data = {}) {
  if (busy('pair', 'forget')) return
  flight.push({ op, token: data.token, path: data.path, port: data.port, pid: data.pid })
  Connector.request(JSON.stringify({ op, ...data }))
}

const terminal = terminalScreen({
  request,
  step: (direction) => change(direction),
  hold: () => action('text'),
  follow,
})
const folders = folderBrowser({
  request,
  render,
  open: openTerminal,
  serve: newPort,
  look: lookInto,
})
const pair = pairing((code) => {
  pair.waiting()
  request('pair', { code })
})
const pull = pullToRefresh(dash, () => action('refresh'))

/* Drawing */

function look() {
  const theme = applyTheme(options.theme, night)
  const behind = theme !== 'light' || (terminal.isOpen && !viewing())
  Connector.look?.(behind, theme === 'ascii' ? '#17181a' : behind ? '#0a0b0c' : '#e3e8e9')
}
/** Shows one of `files` of a machine over the page, whichever page that is. */
function lookInto(machine, files, index, actions) {
  Connector.hideKeyboard()
  const shown = view(machine, files, index, {
    ...actions,
    closed(changed) {
      Connector.hideKeyboard()
      look()
      actions.closed?.(changed)
    },
  })
  look()
  return shown
}
let typing = false
function bars(value) {
  const [top, bottom] = JSON.parse(value).map((px) => px / devicePixelRatio)
  // The keyboard covers the lower bar. A field that kept its focus after the keyboard was
  // dismissed would bring it back at the next touch, even one that only scrolls.
  if (typing && bottom) document.activeElement?.blur()
  typing = !bottom
  document.documentElement.style.setProperty('--top', top + 'px')
  document.documentElement.style.setProperty('--bottom', bottom + 'px')
}

/* The page of the network draws itself. It is about all machines, whichever one the app shows. */

let network = null
async function openNetwork() {
  hide()
  shared.machines = await call('machines')
  if (!shared.machines.some((m) => m.id === shared.selected))
    shared.selected = (shared.machines.find((m) => paired && m.id === idOf(host)) || shared.machines[0]).id
  network ||= createNetwork()
  await readTransfers()
  go('network')
}
function drawNetwork() {
  if (drawn === 'network') return
  drawn = 'network'
  dash.dataset.net = ''
  dash.replaceChildren(...network.open())
  network.shown()
}
function leaveNetwork() {
  network.close()
  delete dash.dataset.net
}
/** Machines may have joined, and Android may allow more than before. */
async function lookAgain() {
  shared.machines = await call('machines')
  if (page === 'network') network.refresh()
}
/** The rest of the app is about one machine: the one that was chosen on the page of the network. */
function leaveFor(next) {
  const chosen = shared.machines.find((m) => m.id === shared.selected)
  // Before a computer is paired, the first page tells how to do that.
  if (page !== 'network' || !chosen || steps.isHome(chosen) || (!paired && chosen.here)) return go(next)
  if (mail) {
    toast(t('Files are still on their way to {name}. Change the machine when they have arrived.', { name: host.host || host.ip }))
    return go(next)
  }
  const problem = Connector.use(chosen.id)
  if (problem) return toast(t(problem))
  stored.set('page', next)
  location.reload()
}
const complain = (problem) => toast(t(problem.message))
Object.assign(steps, {
  show: (next) => leaveFor(next === 'settings' ? 'link' : next),
  pair: addMachine,
  share: showSharing,
  isHome: (machine) => machine.id === idOf(host),
  visit: () => leaveFor('home'), // It is the chosen one.
  paste: ({ id, path }) => paste(id, path),
  view: (machine, files, index) => lookInto(machine, files, index, {
    download: machine.here ? undefined : steps.download, // They are on this phone already.
    closed: (changed) => changed && network.folder.load(),
  }),
  /** What is saved on this phone goes where its browser puts things, too. */
  async download(machine, path) {
    const here = shared.machines.find((m) => m.here)
    await send([{ from: machine.id, path, name: basename(path), directory: false }], here.id, (await homeOf(here)) + '/Download')
    toast(t('It goes to the Download folder of this phone.'))
  },
})

function render() {
  if (terminal.isOpen) return
  drawDock()
  if (page === 'network') return drawNetwork()
  if (page === 'folders' && state === 'ready') {
    if (folders.patch()) {
      drawn = ''
      return
    }
  }
  const html = !paired
    ? welcome(languages()) + '<section class="panel">' + row('network', Network, t('My network')) + '</section>'
    : page === 'link'
      ? link({ state, error, net })
      : page === 'database'
        ? databasePage({ state, error, ...database, backup: database.backup && basename(database.backup), pending: pendingDatabase() })
        : page === 'folders' && state === 'ready'
          ? folders.html()
          : page === 'machine'
            ? state === 'ready'
              ? machinePage({ machine, programs, order, trail, room: ROOM })
              : machineBar(machine) + offline(state, error)
            : home({ state, error, sessions, net, system, now: now() })
  // An unchanged page keeps its scroll, focus and running transitions.
  if (html !== drawn) {
    // Measurements come every few seconds. They change the page under a finger, so its buttons stay.
    if ((page === 'machine' || page === 'database') && drawn) blend(dash, html)
    else dash.innerHTML = html
    drawn = html
  }
  if (page === 'folders' && state === 'ready') folders.ensure()
}

/** Two places and, between them, the terminal: the one thing this app is for. */
function drawDock() {
  const ready = state === 'ready' && paired
  dock.hidden = page === 'network' || page === 'link' || page === 'machine' || page === 'database' || !ready
  if (!ready) return
  if (!hasTerminals(host)) {
    const html = btn('home', House, '', 'circle ' + (page === 'home' ? 'on' : ''), t('Home')) + btn('folders', Folder, t('Folders'), 'capsule aura sea')
    if (html !== docked) dock.innerHTML = docked = html
    return
  }
  const last = latest()
  // It wears the colour of the session it opens.
  const colour = page === 'folders' || !last ? 'sea' : hue(last)
  const [act, i, label] =
    page === 'folders'
      ? ['here', Terminal, t('Open here')]
      : last
        ? ['open:' + last.token, Terminal, last.name]
        : ['create', Plus, t('New session')]
  const html =
    btn('home', LayoutGrid, '', 'circle ' + (page === 'home' ? 'on' : ''), t('Sessions')) +
    btn(act, i, label, 'capsule aura ' + colour, act.startsWith('open') ? t('Continue {name}', { name: label }) : label) +
    btn('folders', Folder, '', 'circle ' + (page === 'folders' ? 'on' : ''), t('Folders'))
  if (html !== docked) dock.innerHTML = docked = html
}

function go(next) {
  if (page === next) {
    scrollTo({ top: 0, behavior: 'smooth' })
    return
  }
  if (page === 'network') leaveNetwork()
  page = next
  drawn = ''
  render()
  scrollTo(0, 0)
  if (page !== 'network') animate(dash, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], 200)
}

/* Sheets */

function addMachine() {
  show(t('Add a machine'), `<p>${t('Run {command} on a computer. On a phone, let other machines in.', { command: '<code>connector pair</code>' })}</p>` +
    row('scan', ScanLine, t('Scan the code'), '', 'strong') +
    row('type', Keyboard, t('Type the code')))
}

function create() {
  const places = [[host.home || '~', t('Home')], ...folders.pins().map((p) => [p, basename(p)])]
  show(
    t('New session'),
    `<input id="name" aria-label="${t('Session name')}" placeholder="${t('Session name (optional)')}" maxlength="40" autocapitalize="off" autocomplete="off" spellcheck="false">
    <p class="problem"></p>
    <h3>${t('Start in')}</h3>
    ${places.map(([p, label]) => row('launch:' + p, Folder, label, ['~', label].includes(shortPath(p)) ? '' : shortPath(p))).join('')}
    ${row('folders', Plus, t('Another folder'))}`,
  )
}
function launch(path) {
  const name = $('#name').value.trim().normalize('NFC') || nameFor(path, sessions)
  const problem = nameProblem(name, sessions)
  if (problem) {
    $('.problem').textContent = problem
    return
  }
  hide()
  Connector.hideKeyboard()
  if (!busy('launch')) request('launch', { path, name })
}

function manage(s) {
  const { cwd } = active(active(s.windows).panes)
  show(
    s.name,
    `<p>${esc(t('Created {time}', { time: when(s.created) }))}${s.clients ? ' · ' + t(s.clients === 1 ? 'open on {n} device' : 'open on {n} devices', { n: s.clients }) : ''}</p>` +
      row('open:' + s.token, SquareTerminal, t('Open terminal'), '', 'strong') +
      (cwd ? row('cwd:' + cwd, Folder, t('Show folder'), shortPath(cwd)) : '') +
      row('pin', AppWindow, t('Put on the home screen')) +
      row('rename', Pencil, t('Rename')) +
      row('kill', Trash2, t('End session'), '', 'red'),
  )
}

function rename(s) {
  ask(t('Rename session'), {
    value: s.name,
    submit: t('Save'),
    accept(value) {
      const name = value.trim().normalize('NFC')
      if (name === s.name) return
      const problem = nameProblem(name, sessions)
      if (problem) return problem
      request('rename', { token: s.token, name })
    },
  })
}

function tools(s) {
  const w = active(s.windows)
  const tile = (act, i, label) =>
    `<button class="tile" data-act="${act}"><i>${icon(i)}</i>${label}</button>`
  show(
    s.name,
    `<div class="tiles">${tile('text', Copy, t('Copy'))}${tile('right', Columns2, t('Split right'))}${tile('below', Rows2, t('Split below'))}${w.panes.length > 1 ? tile('zoom', Maximize, t('Zoom')) : tile('newWindow', Plus, t('Window'))}</div>
    ${
      w.panes.length > 1
        ? `<h3>${esc(t('Panes in {name}', { name: w.name }))}</h3>` +
          w.panes
            .map(
              (p) =>
                `<div class="line">${row('pane:' + p.id, Terminal, p.cmd, p.cwd ? basename(p.cwd) : '', p.active ? 'here' : '')}${btn('closePane:' + p.id, X, '', 'circle', t('Close {name}', { name: p.cmd }))}</div>`,
            )
            .join('')
        : ''
    }
    ${row('attach', ImageUp, t('Send photos or files'))}${row('ports', Globe, t('Localhost ports'))}
    <div class="item size">${icon(ALargeSmall)}<span class="grow">${t('Text size')}</span>
      <button class="circle" data-act="font:-1" aria-label="${t('Smaller text')}">−</button><output id="size">${options.font}</output><button class="circle" data-act="font:1" aria-label="${t('Larger text')}">+</button></div>`,
  )
}

/* Files from the phone. They are saved on the computer, and their paths go where they are needed. */

let goal = null, // where the paths of the files being picked go
  mail = null, // files on their way
  parcel = null // shared files that wait for a connection

function attach() {
  const { token } = terminal
  goal = (text) => (terminal.isOpen && terminal.token === token ? terminal.paste(text) : land(text))
  Connector.pick()
}
/** Nothing asks for the path any more, so leave it on the clipboard. */
function land(text) {
  Connector.copy?.(text.trim())
  toast(t('Saved on the computer. The path is copied.'))
}
function mailOut(files, done) {
  if (mail) return toast(t('Other files are still on their way.'))
  mail = { left: [...files], texts: [], done }
  nextFile()
}
function nextFile() {
  const file = mail.left.shift()
  if (!file) {
    const { texts, done } = mail
    mail = null
    toast(t('Sent'))
    done(texts.join(' ') + ' ')
    return
  }
  mail.name = file.name
  toast(t('Sending {name}…', { name: file.name }))
  request('put', { id: file.id, name: file.name })
}
function stopMail() {
  for (const file of mail?.left || []) Connector.drop(file.id)
  mail = null
}
function arrived(shared) {
  const files = JSON.parse(Connector.arrived?.() || '[]')
  if (!files.length) return
  if (!shared && goal) return mailOut(files, goal)
  parcel = files
  if (!paired) toast(t('Pair a computer first.'))
  else if (host.here) {
    for (const file of files) Connector.drop(file.id)
    parcel = null
    toast(t('These files are on this phone already. Choose a computer in My network first.'))
  }
  else if (state === 'ready') deliver()
}
/** Another app shared files: ask which session wants them. */
function deliver() {
  const n = parcel.length
  show(
    n === 1 ? parcel[0].name : t('{n} files', { n }),
    `<h3>${t('Send to')}</h3>` +
      sessions.map((s) => row('deliver:' + s.token, SquareTerminal, s.name, active(active(s.windows).panes).cmd)).join('') +
      row('deliver:', HardDriveDownload, t('Only save on the computer')),
  )
}

/* Web servers on the computer's localhost */

const PATIENCE = 40000 // ms for a new server to come up, before the sheet points to its output
let doors = [], // what was listed last
  coming = null, // a server that was just started: { port, token, until }
  visit = null // an address to open as soon as the ports are known: { port, path }

const doorName = (port) => 'localhost:' + port
const about = (p) => [p.name, p.folder].filter(Boolean).join(' · ')

function showPorts() {
  show(t('Localhost ports'), `<div id="ports"><p>${t('Looking for web servers…')}</p></div>`)
  if (!busy('ports')) request('ports')
}
function listed(found) {
  doors = found
  if (visit) {
    const { port, path } = visit
    visit = null
    return openWeb(port, path)
  }
  if (coming && found.some((p) => p.port === coming.port)) {
    toast(t('{name} is running', { name: doorName(coming.port) }))
    coming = null
  }
  const box = $('#ports')
  if (!box || !isOpen()) return
  const wait = coming
  box.innerHTML =
    (found.length || wait ? '' : `<p>${t('No web server runs there now.')}</p>`) +
    (wait
      ? row('open:' + wait.token, SquareTerminal, doorName(wait.port), Date.now() < wait.until ? t('Starting…') : t('No answer yet. See its output'))
      : '') +
    found
      .map(
        (p) =>
          `<div class="line">${row('web:' + p.port, Globe, doorName(p.port), about(p))}${p.pid ? btn('stopPort:' + p.port, Power, '', 'circle', t('Stop {name}', { name: doorName(p.port) })) : ''}</div>`,
      )
      .join('') +
    row('newPort', Plus, t('Create a port'), '', 'strong') +
    row('otherPort', ExternalLink, t('Open another port'))
  if (wait)
    setTimeout(() => {
      if (coming === wait && isOpen() && $('#ports') && !busy('ports')) request('ports')
    }, 1500)
}
function openWeb(port, path = '') {
  hide()
  toast(t('Opening {name}…', { name: doorName(port) }))
  if (!busy('web')) request('web', { port, path, others: doors.map((p) => p.port) })
}

/* Links in the terminal */

let address = '', // of the sheet
  miss = null // what a tap does when it was on no file after all

/** `place` is the cell that was touched, `otherwise` what an ordinary tap there does. */
function follow(link, place, otherwise) {
  if (link.names) {
    if (gone || busy('locate')) return otherwise()
    miss = otherwise
    return request('locate', { token: terminal.token, names: link.names, ...place })
  }
  address = link.url
  const here = onComputer(address)
  show(
    here ? doorName(here.port) : new URL(address).hostname,
    `<p class="path">${esc(address)}</p>` +
      row('visit', here ? Globe : ExternalLink, here ? t('Open through Connector') : t('Open in the browser'), '', 'strong') +
      row('copyLink', Copy, t('Copy the link')),
  )
}

/* The computer: its parts and what it is busy with */

const ROOM = 40 // measurements in the curve
let machine = null,
  programs = null, // not known yet
  order = 'cpu',
  trail = []

/** Measures again as long as the page is seen. */
function watch() {
  if (page === 'machine' && state === 'ready' && !gone && !document.hidden && !terminal.isOpen && !flight.length) request('usage')
}
function measured(result) {
  programs = result.programs
  if (result.machine) {
    machine = result.machine
    trail = [...trail, cpuLoad(machine)].slice(-ROOM)
  }
  if (page === 'machine') render()
}
/** Asks before a program is stopped, and again before it is stopped by force. */
function askStop(p, force) {
  show(
    force ? t('{name} is still running', { name: p.name }) : t('Stop {name}?', { name: p.name }),
    `<p>${force ? t('It may still be saving its work. Stopping it now loses what it has not saved.') : t('This program ends, with everything it was doing.')}</p>
    <div class="between">${btn('cancel', null, t('Cancel'), 'outline grow')}${btn(`${force ? 'forceProgram' : 'endProgram'}:${p.pid}:${p.start}`, null, force ? t('Stop it now') : t('Stop'), 'danger grow')}</div>`,
  )
}

/* The home screen of the phone */

let wish = '', // name of the session chosen there
  offered = ''

/** The widget and the icon's menu show the sessions in use, in the order of the cards. */
function offer() {
  const recent = [...sessions].sort((a, b) => lastUsed(b) - lastUsed(a)).slice(0, 4)
  const list = JSON.stringify(sessions.filter((s) => recent.includes(s)).map((s) => ({ name: s.name, hue: Number(hue(s).slice(1)) })))
  if (list !== offered) Connector.sessions?.((offered = list))
}
function grant(sure) {
  wish = Connector.wanted?.() || wish
  if (!wish || !paired) return
  if (viewing()) {
    const wanted = wish
    wish = ''
    // The file may have something to ask first.
    return leaveFile().then((free) => {
      if (!free) return
      wish = wanted
      setTimeout(() => grant(sure))
    })
  }
  const s = state === 'ready' && sessions.find((s) => s.name === wish)
  if (!s && !sure) return refresh()
  if (!s) toast(t('There is no session called “{name}” now.', { name: wish }))
  wish = ''
  if (s) openTerminal(s.token)
}

/* A connection that was lost comes back by itself */

const WAITS = [0.5, 1, 2, 4, 8, 15] // seconds between attempts
let gone = false,
  tries = 0,
  attempt = 0

function lose(asked, why) {
  gone = true
  error = why
  if (mail) {
    stopMail()
    toast(t('Not every file has arrived. Send them again.'))
  }
  if (asked.op === 'history') terminal.history(null, asked.token)
  if (asked.op === 'locate') miss = null
  if (asked.op === 'web') toast(why)
  visit = null
  folders.interrupted()
  if (terminal.isOpen) terminal.pause()
  else {
    state = 'error'
    if (page !== 'network' && !viewing()) hide()
    render()
  }
  clearTimeout(attempt)
  attempt = setTimeout(retry, WAITS[Math.min(tries++, WAITS.length - 1)] * 1000)
}
function retry() {
  clearTimeout(attempt)
  // A hidden app waits until it is seen again. An answer on its way decides by itself.
  if (gone && !document.hidden && !flight.length) request(terminal.isOpen ? 'windows' : 'status')
}
function found() {
  gone = false
  tries = 0
  clearTimeout(attempt)
}
/** Without a path it offers the folders in use. */
function newPort(path) {
  let port = 3000
  while (doors.some((p) => p.port === port)) port++
  const used = sessions.map((s) => active(active(s.windows).panes).cwd).filter(Boolean)
  const places = path ? [path] : [...new Set([...used, ...folders.pins(), host.home || '~'])]
  show(
    t('Create a port'),
    `<label for="port">${t('Port')}</label><input id="port" inputmode="numeric" maxlength="5" autocomplete="off" value="${port}">
    <label for="command">${t('Command')}</label><input id="command" placeholder="npm run dev -- --port $PORT" maxlength="1000" autocapitalize="off" autocomplete="off" spellcheck="false">
    <p>${t('Leave it empty to show the files of the folder. $PORT holds the number above.')}</p><p class="problem"></p>
    <h3>${t('Start in')}</h3>
    ${places.map((p) => row('serve:' + p, Folder, p === host.home ? t('Home') : basename(p), shortPath(p))).join('')}
    ${path ? '' : row('otherFolder', Plus, t('Another folder'))}`,
  )
}
function serve(path) {
  const port = Number($('#port').value.trim())
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    $('.problem').textContent = t('Type a number from 1024 to 65535.')
    return
  }
  if (busy('serve')) return
  Connector.hideKeyboard()
  request('serve', { port, path, command: $('#command').value.trim() })
}

/* Actions */

function refresh() {
  if (!paired) pull.done()
  if (!paired || busy('status')) return
  if (state !== 'ready') {
    state = 'loading'
    error = ''
    render()
  }
  request('status')
}

function databaseRequest(op, arg) {
  if (state !== 'ready' || pendingDatabase()) return
  let fields = {}
  if (op === 'saveDatabaseBackup') {
    const path = arg ? database.data?.backups?.entries[Number(arg)]?.path : database.backup
    if (!path) return
    fields = { path }
  }
  if (op === 'database' || op === 'databaseTunnel') {
    fields = { backupOffset: arg ?? database.backupOffset }
  }
  database.problem = ''
  request(op, fields)
  render()
}

function databaseAnswered(op, result) {
  if (result.error) database.problem = result.error
  else if (op === 'databaseBackup') {
    database.backup = result.saved
    database.backupOffset = 0
    toast(t('Backup created on the host.'))
    if (page === 'database' && database.data?.backups) return databaseRequest('database')
  } else if (op === 'saveDatabaseBackup') {
    toast(t('Backup saved in Downloads/Connector.'))
  } else {
    if (result.database) {
      database.data = result.database
      database.backupOffset = result.database.backups?.offset || 0
    }
    database.localPort = result.localPort || 0
  }
  if (page === 'database') render()
}

function openTerminal(token, text) {
  const s = find(token)
  if (!s) {
    toast(t('The session has ended.'))
    refresh()
    return
  }
  hide()
  if (page === 'network') go('home')
  if (terminal.isOpen) {
    if (terminal.token === token) return
    closeTerminal()
  }
  terminal.open(s, text)
  dash.hidden = dock.hidden = true
  look()
}
function closeTerminal() {
  if (!terminal.isOpen) return
  if (gone) state = 'error'
  terminal.close()
  hide()
  dash.hidden = false
  look()
  render()
  animate(dash, [{ opacity: 0 }, { opacity: 1 }], 160)
}

/** Window and pane operations on the session in the terminal. */
function change(op, ids = {}) {
  const s = find(terminal.token)
  if (!s || gone || busy(op)) return
  terminal.settle()
  const w = s.windows.find((w) => w.id === ids.window) || active(s.windows)
  request(op, { token: s.token, window: w.id, pane: ids.pane || active(w.panes).id })
}

function action(act) {
  const cut = act.indexOf(':')
  const op = cut < 0 ? act : act.slice(0, cut),
    arg = cut < 0 ? '' : act.slice(cut + 1)
  switch (op) {
    case 'cancel':
      hide()
      break
    case 'tailscale':
    case 'termux':
    case 'guide':
      Connector.openApp(op)
      break
    case 'home':
    case 'folders':
    case 'link':
      hide()
      go(op)
      break
    case 'network':
      openNetwork().catch(complain)
      break
    case 'share':
      showSharing().catch(complain)
      break
    case 'databasePage':
      hide()
      go('database')
      databaseRequest('database')
      break
    case 'databaseStart':
    case 'databaseTunnel':
    case 'closeDatabaseTunnel':
    case 'databaseBackup':
      databaseRequest(op)
      break
    case 'saveDatabaseBackup':
      databaseRequest(op, arg)
      break
    case 'databaseBackupsPage':
      databaseRequest('database', Number(arg))
      break
    case 'copyDatabase':
      if (database.localPort) {
        Connector.copy?.([`Host: 127.0.0.1`, `Port: ${database.localPort}`, `Database: ${database.data.database}`, `User: ${database.data.user}`].join('\n'))
        toast(t('Copied'))
      }
      break
    case 'dir':
      hide()
      folders.run(arg)
      break
    case 'undo':
      $('#toast').classList.remove('on')
      request('untrash', { path: arg })
      break
    case 'machine':
      hide()
      if (page !== op) trail = []
      go(op)
      watch()
      break
    case 'order':
      order = arg
      render()
      break
    case 'stopProgram': {
      const p = programs?.find((p) => p.pid === Number(arg))
      if (p) askStop(p, false)
      break
    }
    case 'endProgram':
    case 'forceProgram': {
      const [pid, start] = arg.split(':').map(Number)
      hide()
      request('stopProgram', { pid, start, force: op === 'forceProgram' })
      break
    }
    case 'visit': {
      const here = onComputer(address)
      if (!here) {
        hide()
        Connector.browse(address)
      } else if (doors.length) openWeb(here.port, here.path)
      else {
        // The page may call other servers there, so find out which ones there are.
        hide()
        toast(t('Opening {name}…', { name: doorName(here.port) }))
        visit = here
        if (!busy('ports')) request('ports')
      }
      break
    }
    case 'copyLink':
      Connector.copy?.(address)
      hide()
      toast(t('Copied'))
      break
    case 'pin':
      hide()
      if (find(chosen)) Connector.pin?.(find(chosen).name)
      break
    case 'here':
      folders.pick()
      break
    case 'cwd':
      hide()
      folders.load(arg)
      go('folders')
      break
    case 'refresh':
      if (page === 'network') lookAgain().then(pull.done, complain)
      else if (page === 'folders' && state === 'ready') folders.refresh()
      else if (page === 'database' && state === 'ready') databaseRequest('database')
      else refresh()
      break
    case 'theme':
      remember({ theme: arg })
      look()
      terminalFontReady()
      terminal.recolor()
      render()
      break
    case 'lang':
      remember({ lang: arg })
      speak(arg)
      docked = ''
      render()
      break
    case 'lock':
      remember({ lock: arg === 'on' })
      render()
      break
    case 'scan':
      hide()
      pair.scan()
      break
    case 'type':
      hide()
      pair.type()
      break
    case 'stopScan':
      pair.close()
      break
    case 'stopPairing':
      Connector.cancelPairing?.()
      hide()
      break
    case 'forget':
      show(
        t('Forget {name}?', { name: host.host }),
        `<p>${t('To use it again you have to pair again. To take away this phone’s access, also run {command} on the computer.', { command: '<code>connector unpair</code>' })}</p>
        <div class="between">${btn('cancel', null, t('Cancel'), 'outline grow')}${btn('forgetNow', null, t('Forget'), 'danger grow')}</div>`,
      )
      break
    case 'forgetNow':
      hide()
      request('forget')
      break
    case 'disconnect':
      if (!busy(op)) request(op)
      break
    case 'create':
      create()
      break
    case 'launch':
      launch(arg)
      break
    case 'open':
      openTerminal(arg)
      break
    case 'more':
      chosen = arg
      if (find(arg)) manage(find(arg))
      break
    case 'attach':
      hide()
      attach()
      break
    case 'deliver': {
      const files = parcel || [],
        s = find(arg)
      parcel = null
      hide()
      mailOut(files, (text) => {
        if (!s || !find(arg)) land(text)
        else if (terminal.token === arg) terminal.paste(text)
        else openTerminal(arg, text)
      })
      break
    }
    case 'ports':
      showPorts()
      break
    case 'newPort':
      newPort()
      break
    case 'serve':
      serve(arg)
      break
    case 'otherFolder':
      hide()
      if (terminal.isOpen) action('detach')
      go('folders')
      toast(t('Open the folder, then … and Create a port here.'))
      break
    case 'stopPort': {
      const p = doors.find((p) => p.port === Number(arg))
      if (p)
        show(
          t('Stop {name}?', { name: doorName(p.port) }),
          `<p>${esc(about(p))}</p><p>${t('This program ends, with everything it was doing.')}</p>
          <div class="between">${btn('ports', null, t('Cancel'), 'outline grow')}${btn(`stopNow:${p.port}:${p.pid}`, null, t('Stop'), 'danger grow')}</div>`,
        )
      break
    }
    case 'stopNow': {
      const [port, pid] = arg.split(':').map(Number)
      showPorts()
      request('stopPort', { port, pid })
      break
    }
    case 'web':
      openWeb(Number(arg))
      break
    case 'otherPort':
      ask(t('Open another port'), {
        placeholder: '3000',
        keyboard: 'numeric',
        submit: t('Open'),
        accept(value) {
          if (!/^\d{1,5}$/.test(value.trim()) || value < 1 || value > 65535) return t('Type a number from 1 to 65535.')
          setTimeout(() => openWeb(Number(value)))
        },
      })
      break
    case 'rename':
      if (find(chosen)) rename(find(chosen))
      break
    case 'kill': {
      const s = find(chosen)
      if (s)
        show(
          t('End “{name}”?', { name: s.name }),
          `<p>${t('Every program in the session stops. This cannot be undone.')}</p>
          <div class="between">${btn('cancel', null, t('Cancel'), 'outline grow')}${btn('confirm', null, t('End'), 'danger grow')}</div>`,
        )
      break
    }
    case 'confirm':
      hide()
      if (find(chosen)) request('kill', { token: chosen, name: find(chosen).name })
      break
    // In the terminal
    case 'detach':
      closeTerminal()
      request('detach')
      break
    case 'latest':
      terminal.latest()
      break
    case 'tools':
      if (find(terminal.token)) tools(find(terminal.token))
      break
    case 'text':
      if (!busy('capture')) request('capture', { token: terminal.token })
      break
    case 'font':
      terminal.setFont(options.font + Number(arg))
      $('#size').textContent = options.font
      break
    case 'window':
      change(op, { window: arg })
      break
    case 'closeWindow': {
      const w = find(terminal.token)?.windows.find((w) => w.id === arg)
      if (w)
        show(
          t('Close window “{name}”?', { name: w.index + ' ' + w.name }),
          `<p>${t('Every program in this window stops. This cannot be undone.')}</p>
          <div class="between">${btn('cancel', null, t('Cancel'), 'outline grow')}${btn('closeNow:' + esc(arg), null, t('Close'), 'danger grow')}</div>`,
        )
      break
    }
    case 'closeNow':
      hide()
      // Only the window that was asked about: it may be gone by now, and another one in front.
      if (find(terminal.token)?.windows.some((w) => w.id === arg)) change('closeWindow', { window: arg })
      break
    case 'closePane': {
      const w = active(find(terminal.token)?.windows || [])
      const p = w?.panes.find((p) => p.id === arg)
      if (p)
        show(
          t('Close pane “{name}”?', { name: p.cmd }),
          `<p>${t('The program in this pane stops. This cannot be undone.')}</p>
          <div class="between">${btn('tools', null, t('Cancel'), 'outline grow')}${btn('closePaneNow:' + w.id + ':' + p.id, null, t('Close'), 'danger grow')}</div>`,
        )
      break
    }
    case 'closePaneNow': {
      hide()
      const [id, pane] = arg.split(':')
      if (find(terminal.token)?.windows.find((w) => w.id === id)?.panes.some((p) => p.id === pane))
        change('closePane', { window: id, pane })
      break
    }
    case 'pane':
      hide()
      change(op, { pane: arg })
      break
    case 'right':
    case 'below':
    case 'zoom':
    case 'newWindow':
      hide()
      change(op)
      break
  }
}

document.addEventListener('click', (e) => {
  const button = e.target.closest('[data-act]')
  if (!button) return
  e.preventDefault()
  action(button.dataset.act)
})
holdable(action)

/* Answers */

function captured({ error, text }) {
  if (!terminal.isOpen) return
  if (error || !text) {
    toast(error || t('This pane is empty.'))
    return
  }
  show(
    t('Copy'),
    `<p>${t('Hold a word to choose a part.')}</p><pre class="text tall">${esc(text)}</pre><button class="solid full" id="copyAll">${t('Copy all')}</button>`,
  )
  const box = $('#sheet pre')
  const s = find(terminal.token)
  if (s) fitText(box, active(active(s.windows).panes).width)
  box.scrollTop = box.scrollHeight
  $('#copyAll').onclick = () => {
    Connector.copy?.(text)
    hide()
    toast(t('Copied'))
  }
}

function answered({ op, token, path, port, pid }, result) {
  if (result.error) result.error = t(result.error)
  if (databaseOps.has(op)) return databaseAnswered(op, result)
  if (op === 'pair' && result.error) return pair.failed(result.error)
  // Everything here belongs to one computer, so start over with the new one, or with none.
  if (op === 'pair' || op === 'forget') {
    if (result.error) return toast(result.error)
    if (op === 'pair' && page === 'network') stored.set('page', page)
    return location.reload()
  }
  if (op === 'scrollEnd') {
    terminal.scrollEnded()
    if (result.error) toast(result.error)
    return
  }
  if (op === 'browse' || op === 'mkdir') return folders.complete(result)
  if (['renameItem', 'moveItem', 'trash', 'untrash'].includes(op)) return folders.changed(op, result)
  if (op === 'locate') {
    const otherwise = miss
    miss = null
    if (!terminal.isOpen || terminal.token !== token || isOpen()) return
    if (result.file) folders.openFile([result.file], 0, false)
    else otherwise?.()
    return
  }
  if (op === 'usage') return result.error ? toast(result.error) : measured(result)
  if (op === 'stopProgram') {
    const p = programs?.find((p) => p.pid === pid)
    if (result.error) toast(result.error)
    else if (result.stopped) toast(t('Stopped'))
    else if (p && page === 'machine' && !terminal.isOpen && !isOpen()) return askStop(p, true)
    if (result.programs) measured(result)
    return
  }
  if (op === 'get') return result.error ? toast(result.error) : Connector.save(result.file.id)
  if (op === 'put') {
    if (!mail) return
    if (result.error) {
      stopMail()
      return toast(result.error)
    }
    mail.texts.push(result.text)
    return nextFile()
  }
  if (op === 'ports') {
    if (result.error && visit) result.ports = [] // Open it without the others.
    else if (result.error) return toast(result.error)
    return listed(result.ports)
  }
  if (op === 'stopPort') {
    if (result.error) {
      toast(result.error)
      return request('ports')
    }
    toast(t('Stopped'))
    listed(result.ports)
  }
  if (op === 'serve' && result.error && $('#port') && isOpen()) {
    $('.problem').textContent = result.error
    return
  }
  if (op === 'web') {
    if (result.error) toast(result.error)
    else Connector.web(result.web, path || '')
    return
  }
  if (op === 'history') {
    if (result.error) toast(result.error)
    return terminal.history(result.history, token)
  }
  if (op === 'capture') return captured(result)
  if (result.error) {
    if (terminal.isLost) closeTerminal()
    if (op === 'status') {
      state = 'error'
      error = result.error
      render()
    } else {
      toast(result.error)
      refresh()
    }
    return
  }
  const recovering = state !== 'ready'
  state = 'ready'
  sessions = inOrder(result.sessions)
  lastUpdate = Date.now()
  offer()
  if (terminal.isLost) {
    if (find(terminal.token)) terminal.resume()
    else {
      closeTerminal()
      toast(t('The session has ended.'))
    }
  }
  if (result.net) {
    net = result.net
    system = result.system || null
    if (system?.now) skew = system.now - Date.now() / 1000
  }
  if (op === 'targets') {
    if (page === 'folders') folders.launch(sessions)
    return
  }
  if (op === 'launch' && result.opened && !terminal.isOpen) {
    openTerminal(result.opened)
    return
  }
  if (op === 'status') grant(true)
  if (op === 'status' && recovering && page === 'database') databaseRequest('database')
  if (parcel && op === 'status' && !isOpen()) deliver()
  if (op === 'serve') {
    coming = { port, token: result.opened, until: Date.now() + PATIENCE }
    showPorts()
  }
  if (op === 'rename') toast(t('Renamed'))
  if (op === 'kill') toast(t('Session ended'))
  if (terminal.isOpen) terminal.paint(find(terminal.token))
  render()
}

const words = (message) => message.split('\n').map((line) => t(line)).join(' ')

window.receive = (event, value) => {
  if (heard(event, value)) return
  switch (event) {
    // Events the phone sends on its own
    case 'output':
      terminal.output(value)
      return
    case 'back':
      if (pair.isOpen) pair.close()
      else if (isOpen()) hide()
      else if (viewing()) backInFile()
      else if (terminal.isOpen) action('detach')
      else if (page === 'folders' && state === 'ready' && folders.back()) return
      else if (page === 'network' && network.folder.key({ key: 'Escape' })) return
      else if (page === 'network') leaveFor('home')
      else if (page === 'database') go('link')
      else if (page !== 'home') go('home')
      else Connector.leave()
      return
    case 'resume':
      look()
      refreshSharing()?.catch(complain)
      if (page === 'network' && !terminal.isOpen) lookAgain().catch(complain)
      if (gone) return retry()
      if (terminal.isAttached && !flight.length) request('windows') // Is it still there?
      if (terminal.isOpen || viewing() || state === 'off') return
      if (page === 'database' && state === 'ready') databaseRequest('database')
      else if (state === 'error' || page !== 'folders') refresh()
      else if (folders.isStuck()) folders.refresh() // Android may allow more than before.
      return
    case 'guestCode':
      showCode(value)
      return
    case 'guestAsks':
      askGuest(JSON.parse(value))
      return
    case 'network':
      tries = 0
      if (gone) retry()
      else if (terminal.isAttached && !flight.length) request('windows')
      return
    case 'wanted':
      grant()
      return
    case 'notice':
      toast(t(value))
      return
    case 'paste':
      if (value) terminal.paste(value)
      else toast(t('The clipboard is empty.'))
      return
    case 'bars':
      bars(value)
      return
    case 'picked':
    case 'shared':
      arrived(event === 'shared')
      return
    case 'progress':
      if (mail) toast(t('Sending {name}…', { name: mail.name }) + ` ${value}%`)
      return
    case 'saved':
      toast(t('Saved on the phone'))
      return
    case 'webClosed':
      look()
      return
    case 'night':
      night = value === 'true'
      look()
      return
    case 'ended':
      // An earlier attachment may end after another terminal was opened.
      if (terminal.isOpen && !terminal.isAttached) return
      closeTerminal()
      refresh()
      return
    case 'lost':
      if (terminal.isAttached) lose({}, '')
      return
  }
  const asked = flight.shift() || {}
  // A page of the computer has a connection of its own, and leaving a terminal needs none.
  if (event === 'attached' || (event === 'result' && !['web', 'closeDatabaseTunnel'].includes(asked.op))) found()
  if (event === 'attached') {
    state = 'ready'
    if (!terminal.attached()) request('detach')
  } else if (event === 'detached') {
    if (!terminal.isOpen) refresh()
  } else if (event === 'failure') lose(asked, words(value))
  else if (event === 'refused' || event === 'disconnected') {
    found()
    state = event === 'refused' ? 'error' : 'off'
    error = words(value)
    sessions = []
    net = system = null
    folders.reset()
    Object.assign(database, { data: null, localPort: 0, backupOffset: 0, backup: '', problem: '' })
    stopMail()
    hide()
    if (page === 'folders') page = 'home'
    closeTerminal()
    render()
  } else if (event === 'result') answered(asked, JSON.parse(value))
  if (!gone && !flight.length) {
    if (terminal.isLost) request('windows')
    else if (state === 'error' && event === 'result' && !terminal.isOpen && asked.op !== 'status') request('status')
  }
  if (!busy('status', 'browse')) pull.done()
}

look()
terminalFontReady()
bars(Connector.bars?.() || '[0,0]')
render()
arrived(true)
wish = Connector.wanted?.() || ''
refresh()
// Pairing starts the page anew. Who added a machine from the network wants to see it there.
const wanted = stored.get('page')
if (wanted === 'network') openNetwork().catch(complain)
else if (wanted === 'link' && paired) go(wanted)
stored.set('page', '')
setInterval(() => {
  if (document.hidden || gone || flight.length || state !== 'ready') return
  if (Date.now() - lastUpdate < 12000) return watch()
  if (terminal.isAttached) request('windows')
  else if (page !== 'folders' && page !== 'network') refresh()
}, 3000)
