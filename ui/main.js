import './main.css'
import {
  ALargeSmall,
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  Columns2,
  Copy,
  Folder,
  LayoutGrid,
  Maximize,
  Pencil,
  Plus,
  Rows2,
  SendHorizontal,
  SquareTerminal,
  Terminal,
  Trash2,
} from 'lucide'
import {
  $,
  active,
  animate,
  basename,
  btn,
  esc,
  fitText,
  host,
  icon,
  nameFor,
  nameProblem,
  options,
  remember,
  row,
  shortPath,
  spot,
  toast,
  when,
} from './dom.js'
import { folderBrowser } from './folders.js'
import { holdable, pullToRefresh } from './gestures.js'
import { speak, t } from './i18n.js'
import { pairing, welcome } from './pair.js'
import { ask, hide, isOpen, show } from './sheet.js'
import { terminalScreen } from './terminal.js'
import { home, languages, link } from './views.js'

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
  target = null, // and the pane it shows and answers
  lastUpdate = 0,
  night = Connector.night?.() ?? true,
  drawn = '',
  docked = ''

const find = (token) => sessions.find((s) => s.token === token)
const now = () => Date.now() / 1000 + skew

// The Android side answers requests one at a time and in order, with exactly one
// event each, so the oldest entry here always owns the next answer.
const flight = []
const busy = (...ops) => flight.some((f) => ops.includes(f.op))
function request(op, data = {}) {
  flight.push({ op, token: data.token, path: data.path, pane: data.pane })
  Connector.request(JSON.stringify({ op, ...data }))
}

const terminal = terminalScreen({
  request,
  step: (direction) => change(direction),
  hold: () => action('text'),
})
const folders = folderBrowser({ request, render, open: openTerminal })
const pair = pairing((code) => {
  pair.waiting()
  request('pair', { code })
})
const pull = pullToRefresh(dash, () => action('refresh'))

/* Drawing */

function look() {
  const dark = options.theme === 'auto' ? night : options.theme === 'dark'
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  const behind = dark || terminal.isOpen
  Connector.look?.(behind, behind ? '#0a0b0c' : '#e3e8e9')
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

function render() {
  if (terminal.isOpen) return
  drawDock()
  if (page === 'folders' && state === 'ready') {
    if (folders.patch()) {
      drawn = ''
      return
    }
  }
  const html = !host.ip
    ? welcome(languages())
    : page === 'link'
      ? link({ state, error, net })
      : page === 'folders' && state === 'ready'
        ? folders.html()
        : home({ state, error, sessions, net, system, now: now() })
  // An unchanged page keeps its scroll, focus and running transitions.
  if (html !== drawn) dash.innerHTML = drawn = html
  if (page === 'folders' && state === 'ready') folders.ensure()
}

/** Two places and, between them, the terminal: the one thing this app is for. */
function drawDock() {
  const ready = state === 'ready' && !!host.ip
  dock.hidden = page === 'link' || !ready
  if (!ready) return
  const last = sessions[0]
  const [act, i, label] =
    page === 'folders'
      ? ['here', Terminal, t('Open here')]
      : last
        ? ['open:' + last.token, Terminal, last.name]
        : ['create', Plus, t('New session')]
  const html =
    btn('home', LayoutGrid, '', 'circle ' + (page === 'home' ? 'on' : ''), t('Sessions')) +
    btn(act, i, label, 'capsule', act.startsWith('open') ? t('Continue {name}', { name: label }) : label) +
    btn('folders', Folder, '', 'circle ' + (page === 'folders' ? 'on' : ''), t('Folders'))
  if (html !== docked) dock.innerHTML = docked = html
}

function go(next) {
  if (page === next) {
    scrollTo({ top: 0, behavior: 'smooth' })
    return
  }
  page = next
  drawn = ''
  render()
  scrollTo(0, 0)
  animate(dash, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], 200)
}

/* Sheets */

function create() {
  const places = [[host.home || '~', t('Home')], ...folders.pins.map((p) => [p, basename(p)])]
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

// Keys that answer a program without opening the terminal, by the names tmux has for them.
const ANSWERS = [
  ['Enter', '⏎', 'Enter'],
  ['Tab', 'Tab'],
  ['y', 'y'],
  ['n', 'n'],
  ['1', '1'],
  ['2', '2'],
  ['3', '3'],
  ['Up', ArrowUp, 'Up'],
  ['Down', ArrowDown, 'Down'],
  ['Escape', 'Esc'],
  ['C-c', '^C'],
]
const saved = () => options.replies || []
const chips = () =>
  saved()
    .map((text, i) => `<button class="chip" data-act="fill:${i}" data-hold="unsave:${i}"><span class="clip">${esc(text)}</span></button>`)
    .join('')

function answerForm() {
  return `<div class="answers">${ANSWERS.map(
    ([key, face, label]) =>
      `<button class="chip" data-act="press:${key}" aria-label="${label ? t(label) : face}">${typeof face === 'string' ? face : icon(face)}</button>`,
  ).join('')}</div>
    <form id="reply"><input aria-label="${t('Reply')}" placeholder="${t('Type a reply or a command')}" maxlength="2000" enterkeyhint="send" autocapitalize="off" autocomplete="off" spellcheck="false">
    ${btn('save', BookmarkPlus, '', 'circle', t('Keep this reply'))}<button class="circle send" type="submit" aria-label="${t('Send')}">${icon(SendHorizontal)}</button></form>
    <div class="answers" id="saved">${chips()}</div>`
}
function answer(what) {
  if (busy('reply') || !find(chosen)) return
  request('reply', { token: chosen, pane: target, ...what })
}
/** The screen of the pane in the open sheet. It follows new output unless it was scrolled up. */
function peeked(text) {
  const box = $('#peek')
  if (!box || (box.textContent === text && !box.hidden)) return
  const follow = box.hidden || box.scrollTop + box.clientHeight > box.scrollHeight - 24
  box.textContent = text
  box.hidden = !text
  const panes = find(chosen)?.windows.flatMap((w) => w.panes) || []
  fitText(box, panes.find((p) => p.id === target)?.width)
  if (follow) box.scrollTop = box.scrollHeight
}

function manage(s) {
  const { window: w, pane } = spot(s)
  const { cwd } = pane
  target = pane.id
  show(
    s.name,
    `<p>${esc(t('Created {time}', { time: when(s.created) }))}${s.clients ? ' · ' + t(s.clients === 1 ? 'open on {n} device' : 'open on {n} devices', { n: s.clients }) : ''}</p>
    ${s.windows.length > 1 || w.panes.length > 1 ? `<h3>${esc(w.index + ' ' + w.name + ' · ' + pane.cmd)}</h3>` : ''}
    <pre id="peek" class="text" hidden></pre>${pane.dead ? '' : answerForm()}` +
      row('open:' + s.token, SquareTerminal, t('Open terminal'), '', 'strong') +
      (cwd ? row('cwd:' + cwd, Folder, t('Show folder'), shortPath(cwd)) : '') +
      row('rename', Pencil, t('Rename')) +
      row('kill', Trash2, t('End session'), '', 'red'),
  )
  const form = $('#reply')
  if (form)
    form.onsubmit = (e) => {
      e.preventDefault()
      const field = form.querySelector('input')
      if (!field.value || busy('reply')) return
      answer({ text: field.value })
    }
  request('peek', { token: s.token, pane: target })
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
            .map((p) =>
              row('pane:' + p.id, Terminal, p.cmd, p.cwd ? basename(p.cwd) : '', p.active ? 'here' : ''),
            )
            .join('')
        : ''
    }
    <div class="item size">${icon(ALargeSmall)}<span class="grow">${t('Text size')}</span>
      <button class="circle" data-act="font:-1" aria-label="${t('Smaller text')}">−</button><output id="size">${options.font}</output><button class="circle" data-act="font:1" aria-label="${t('Larger text')}">+</button></div>`,
  )
}

/* Actions */

function refresh() {
  if (!host.ip) pull.done()
  if (!host.ip || busy('status')) return
  if (state !== 'ready') {
    state = 'loading'
    error = ''
    render()
  }
  request('status')
}

function openTerminal(token) {
  const s = find(token)
  if (!s) {
    toast(t('The session has ended.'))
    refresh()
    return
  }
  hide()
  if (terminal.isOpen) return
  terminal.open(s)
  dash.hidden = dock.hidden = true
  look()
}
function closeTerminal() {
  if (!terminal.isOpen) return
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
  if (!s || busy(op)) return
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
    case 'dir':
      hide()
      folders.run(arg)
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
      if (page === 'folders' && state === 'ready') folders.refresh()
      else refresh()
      break
    case 'theme':
      remember({ theme: arg })
      look()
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
    case 'press':
      answer({ key: arg })
      break
    case 'fill': {
      const field = $('#reply input')
      field.value = saved()[arg]
      field.focus()
      break
    }
    case 'save': {
      const text = $('#reply input').value.trim()
      if (!text) toast(t('Type the reply to keep first.'))
      else {
        remember({ replies: [text, ...saved().filter((r) => r !== text)].slice(0, 12) })
        $('#saved').innerHTML = chips()
        toast(t('Kept. Hold it to remove it.'))
      }
      break
    }
    case 'unsave':
      remember({ replies: saved().filter((_, i) => i !== Number(arg)) })
      $('#saved').innerHTML = chips()
      toast(t('Removed'))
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

function answered({ op, token, path, pane }, result) {
  if (result.error) result.error = t(result.error)
  if (op === 'pair' && result.error) return pair.failed(result.error)
  // Everything here belongs to one computer, so start over with the new one, or with none.
  if (op === 'pair' || op === 'forget') return location.reload()
  if (op === 'scrollEnd') {
    terminal.scrollEnded()
    if (result.error) toast(result.error)
    return
  }
  if (op === 'browse' || op === 'mkdir') return folders.complete(result)
  if (op === 'read') return folders.fileRead(result, path)
  if (op === 'history') {
    if (result.error) toast(result.error)
    return terminal.history(result.history, token)
  }
  if (op === 'capture') return captured(result)
  if (op === 'peek' && result.error) return // The next look, or the answer, tells.
  if (result.error) {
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
  state = 'ready'
  sessions = result.sessions
  lastUpdate = Date.now()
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
  if ((op === 'peek' || op === 'reply') && isOpen() && token === chosen && pane === target) {
    peeked(result.text)
    if (op === 'reply' && $('#reply')) $('#reply').reset()
  }
  if (op === 'rename') toast(t('Renamed'))
  if (op === 'kill') toast(t('Session ended'))
  if (terminal.isOpen) terminal.paint(find(terminal.token))
  render()
}

window.receive = (event, value) => {
  switch (event) {
    // Events the phone sends on its own
    case 'output':
      terminal.output(value)
      return
    case 'back':
      if (pair.isOpen) pair.close()
      else if (isOpen()) hide()
      else if (terminal.isOpen) action('detach')
      else if (page === 'folders' && state === 'ready' && folders.back()) return
      else if (page !== 'home') go('home')
      else Connector.leave()
      return
    case 'resume':
      look()
      if (terminal.isOpen || state === 'off') return
      if (state === 'error' || page !== 'folders') refresh()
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
  }
  const asked = flight.shift() || {}
  if (event === 'attached') {
    if (!terminal.attached()) request('detach')
  } else if (event === 'detached') {
    if (!terminal.isOpen) refresh()
  } else if (event === 'failure' || event === 'disconnected') {
    state = event === 'failure' ? 'error' : 'off'
    error = value.split('\n').map((line) => t(line)).join(' ')
    sessions = []
    net = system = null
    folders.reset()
    hide()
    if (page === 'folders') page = 'home'
    closeTerminal()
    render()
  } else if (event === 'result') answered(asked, JSON.parse(value))
  if (!busy('status', 'browse')) pull.done()
}

document.fonts.load("12px 'Fira Code'", '─') // The terminal measures it only once.
look()
bars(Connector.bars?.() || '[0,0]')
render()
refresh()
setInterval(() => {
  // What an open sheet shows of a session is what an answer goes to, so it stays current.
  if (!document.hidden && !flight.length && state === 'ready' && isOpen() && !terminal.isOpen && $('#peek') && find(chosen))
    return request('peek', { token: chosen, pane: target })
  if (document.hidden || flight.length || state !== 'ready' || Date.now() - lastUpdate < 12000) return
  if (terminal.isAttached) request('windows')
  else if (page !== 'folders') refresh()
}, 3000)
