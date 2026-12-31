// Stands in for the Android side with invented data. Used by tests/preview.mjs in a
// desktop browser and by tests/phone/build.sh in a temporary, separately packaged APK.
const native = window.Connector
const now = Math.floor(Date.now() / 1000)
const HOME = '/home/test',
  CODE = '/home/test/Code'
const pane = (id, cmd, cwd = CODE, active = true) => ({ id: '%' + id, index: 0, cmd, cwd, active })
const win = (id, name, panes, active = true, index = 0) => ({ id: '@' + id, index, name, active, panes })
const session = (id, name, ago, windows, clients = 0) => ({
  id: '$' + id,
  token: `9/9/$${id}/9`,
  name,
  clients,
  activity: now - ago,
  created: now - 90000 + id,
  windows,
})
let serial = 10
const sessions = [
  session(0, 'Connector', 20, [
    win(1, 'fish', [pane(1, 'fish', CODE + '/Connector')]),
    win(2, 'vim', [pane(2, 'vim'), pane(3, 'htop', HOME, false)], false, 1),
  ]),
  session(1, 'model training', 260, [win(3, 'python', [pane(4, 'python')]), { ...win(6, 'claude', [{ ...pane(6, 'claude'), program: true, width: 57 }], false, 1), waiting: true }], 1),
  session(2, 'website', 11000, [win(4, 'node', [{ ...pane(5, 'node'), dead: true, code: 3, program: false }])]),
]
const net = {
  host: 'linux-test',
  state: 'Running',
  ip: '100.64.0.1',
  peers: [
    {
      name: 'Redmi A5',
      os: 'android',
      current: true,
      ip: '100.64.0.2',
      online: true,
      active: true,
      direct: true,
      tx: 210000,
      rx: 16384,
    },
    { name: 'tablet', os: 'android', ip: '100.64.0.3', online: false },
    { name: 'nas', os: 'linux', ip: '100.64.0.4', online: true },
  ],
  health: [],
}
const tree = {
  '/': ['etc/', 'home/', 'usr/'],
  '/home': ['test/'],
  [HOME]: ['.config/', 'Code/', 'Documents/', 'notes.md'],
  [CODE]: ['Connector/', 'model-training/', 'website/', 'README.md', 'table.csv'],
  [CODE + '/Connector']: ['app/', 'docs/', 'host/', 'ui/', 'README.md', 'package.json', 'shot.png'],
  [CODE + '/Connector/app']: ['src/', 'build.gradle'],
}
// The window's name outlives a reload, also in a WebView without storage.
const unpaired = () => (window.name ? window.name === 'new' : location.hash === '#new')
const laptop = { host: net.host, user: 'test', ip: net.ip, port: 22, home: HOME }
const homeServer = { host: 'home-server', user: 'test', ip: '100.64.0.5', port: 8022, home: HOME }
const thisPhone = { host: 'Redmi A5', platform: 'android', here: true, home: '/storage/emulated/0' }
const tablet = { host: 'tablet', user: 'connector', ip: '100.64.0.3', port: 8823, platform: 'android', home: '/storage/emulated/0' }
const profiles = { here: thisPhone, '100.64.0.1:22': laptop, '100.64.0.5:8022': homeServer, '100.64.0.3:8823': tablet }
const profile = () => Object.values(profiles).find((item) => item.host === window.name) || laptop
const event = (name, value = '', wait = 120) => setTimeout(() => window.receive(name, value), wait)
const reply = (value) => event('result', JSON.stringify(value))
function browse({ path, hidden = false, query = '' }) {
  if (path.startsWith('~')) path = HOME + path.slice(1)
  const all = (tree[path] || []).filter(
    (n) => (hidden || n[0] !== '.') && n.toLowerCase().includes(query.toLowerCase()),
  )
  const entries = all.map((n) => ({
    name: n.replace('/', ''),
    directory: n.endsWith('/'),
    link: false,
    size: 5321,
    modified: now - 7000,
  }))
  const folders = entries.filter((e) => e.directory).length
  return { path, entries, folders, files: entries.length - folders, offset: 0, hidden, query }
}
/* What the files hold. An open file has its path for a token, and is short enough to come with the answer. */
const texts = {
  [HOME + '/notes.md']: `# Notes

Sample text with **bold**, \`code\` and a [link](https://example.org).

- [x] Read files on the phone
- [ ] Write some

| Name | Size |
| :-- | --: |
| ui | 48 |
| host | 5 |

\`\`\`mermaid
flowchart TD
  A[Phone] -->|SSH| B{Computer}
  B --> C[tmux]
  B --> D[Files]
\`\`\`
`,
  [CODE + '/table.csv']: 'name,size,note\nui,48,"shared, both apps"\nhost,5,\n',
}
const encoded = (text) => btoa(Array.from(new TextEncoder().encode(text), (b) => String.fromCharCode(b)).join(''))
const opened = (path, host) => {
  const text = texts[path] ?? 'Sample text of ' + path + '\n'
  return { token: path, url: 'open' + path, size: new TextEncoder().encode(text).length, head: encoded(text), ...(host.platform === 'android' ? {} : { stamp: 's1' }) }
}
/** Renames an item of the tree, removes it (to = null) or adds it (from = null). */
function put(from, to) {
  const split = (p) => [p.slice(0, p.lastIndexOf('/')) || '/', p.split('/').pop()]
  const folder = (p) => tree[p] || tree[split(p)[0]].includes(split(p)[1] + '/')
  const mark = folder(from || to) ? '/' : ''
  if (from) {
    const [dir, name] = split(from)
    if (to && tree[split(to)[0]].some((n) => n.replace('/', '') === split(to)[1])) return { error: 'This name is already taken in the folder.' }
    tree[dir] = tree[dir].filter((n) => n !== name + mark)
  }
  if (to) {
    const [dir, name] = split(to)
    tree[dir].push(name + mark)
    if (from && mark) for (const p of Object.keys(tree)) if (p === from || p.startsWith(from + '/')) {
      tree[to + p.slice(from.length)] = tree[p]
      delete tree[p]
    }
  }
  return { old: from, path: to }
}
const programs = [
  { pid: 21, start: 1, name: 'python', count: 9, cpu: 61.4, memory: 6.1e9, stop: true, folder: 'model-training' },
  { pid: 22, start: 1, name: 'firefox', count: 18, cpu: 7.2, memory: 3.4e9, stop: true, folder: 'test' },
  { pid: 23, start: 1, name: 'node', count: 2, cpu: 3.1, memory: 4.2e8, stop: true, folder: 'website' },
  { pid: 24, start: 1, name: 'tailscaled', count: 1, cpu: 0.4, memory: 6e7, stop: false, folder: '' },
]
/** The parts of an invented laptop. Its load moves a little with every look. */
function machine() {
  const about = (n, by) => Math.max(0, Math.min(100, Math.round(n + (Math.random() - 0.5) * by)))
  return {
    model: 'Test Laptop 16',
    os: 'Linux Test',
    up: 187000,
    cpu: { name: 'Intel Core i7-13700H', threads: Array.from({ length: 20 }, (_, i) => about(i % 5 ? 28 : 70, 30)), cores: [6, 8], fast: 12, clock: 3.2, temp: 71 },
    gpus: [
      { name: 'RTX 4060', use: about(64, 10), memory: 3.4e9, total: 6.44e9, temp: 66, power: 48 },
      { name: 'Intel UHD Graphics', clock: 750 },
    ],
    memory: {
      total: 16.46e9, used: 9.4e9, swap: 8.6e9, swapped: 1.2e9, slots: 4,
      sticks: [{ size: 2 ** 33, type: 'DDR5', maker: 'Samsung', speed: 4800, temp: 51 }, { size: 2 ** 33, type: 'DDR5', maker: 'Samsung', speed: 4800, temp: 52 }],
    },
    disks: { size: 512110190592, count: 1, kind: 'SSD', temp: 49, read: 5.2e6, write: 1.1e6, places: [{ name: 'Linux Test', used: 92e9, free: 8e9 }, { name: 'data', used: 210e9, free: 166e9 }] },
    battery: { level: 80, charging: true, health: 88, cycles: 148 },
    fans: [2840, 2910],
    net: { wifi: true, down: 1.3e6, up: 90000 },
    ...window.parts,
  }
}
let line = Promise.resolve()
const ports = [
  { port: 3000, name: 'node', folder: 'website', pid: 7 },
  { port: 8000, name: 'python', folder: 'api', pid: 8 },
  { port: 33479, name: '', folder: '', pid: 0 },
]
const TABLE = [
  '┌────────────────────────────┬──────────┬──────────┐',
  '│ Thử giả lập, trễ mạng      │   Bản    │   Bản    │',
  '├────────────────────────────┼──────────┼──────────┤',
  '│ Kéo 27 dòng                │ gửi 8    │ gửi 26   │',
  '└────────────────────────────┴──────────┴──────────┘',
].join('\n')

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
/** 1,500 coloured lines, packed the way host/connector.py does it. */
async function history(r) {
  const rows = [...document.querySelectorAll('.xterm-rows > div')].length || 40
  const lines = Array.from({ length: 1500 }, (_, i) => {
    const n = i + 1
    return n % 9 === 0
      ? `\x1b[1;34m## Part ${n / 9}\x1b[0m`
      : `\x1b[2m${String(n).padStart(4)}\x1b[0m  tests/case \x1b[32mpassed\x1b[0m ${'·'.repeat(n % 17)}`
  })
  lines.push(...TABLE.split('\n'), 'Connector UI test', '\x1b[32mtest@linux-test\x1b[0m ~> ')
  while (lines.length < 1505 + rows) lines.push('')
  const packed = await new Response(
    new Blob([lines.join('\n') + '\n']).stream().pipeThrough(new CompressionStream('deflate')),
  ).arrayBuffer()
  const data = btoa(Array.from(new Uint8Array(packed), (b) => String.fromCharCode(b)).join(''))
  await sleep(window.lag ?? 120)
  const place = { left: 0, top: 0, width: 999, height: rows }
  const answer = window.program ? { program: true, cmd: 'claude', ...place } : { program: false, mode: false, ...place, data }
  event('result', JSON.stringify({ history: answer, token: r.token }), 0)
}
/* An invented network: this phone, a laptop, an old phone as a server, and one that is off. */
const NAME = new URLSearchParams(location.search).get('name') || 'Redmi A5' // ?name=… tries a longer one
const PHONE = '/storage/emulated/0'
Object.assign(tree, { [PHONE]: ['DCIM/', 'Download/', 'Movies/', 'Music/', 'notes.txt', 'Video of the mountains.mp4'], [PHONE + '/Download']: ['ticket.pdf'], [PHONE + '/DCIM']: ['Camera/'] })
const sharing = { on: false, address: '100.64.0.2', open: true, problem: '', files: true, notices: false, steady: false, trash: 734003200,
  allowed: [{ ip: '100.64.0.1', name: 'linux-test' }] }
const network = () => [
  { id: 'here', label: NAME, host: NAME, ip: '100.64.0.2', platform: 'android', here: true },
  ...(unpaired() ? [] : [{ id: '100.64.0.1:22', label: 'linux-test', ip: '100.64.0.1' }, { id: '100.64.0.5:8022', label: 'home-server', ip: '100.64.0.5', platform: 'termux' },
    { id: '100.64.0.3:8823', label: 'tablet', ip: '100.64.0.3', platform: 'android' }]),
]
const moving = { jobs: [], finished: [], backups: [] }
const told = () => window.receive('transfers', JSON.stringify(moving))
setInterval(() => {
  const job = moving.jobs.find((job) => job.state === 'running')
  if (!job) return
  job.done = Math.min(job.total, job.done + job.rate)
  if (job.done === job.total) {
    moving.jobs.splice(moving.jobs.indexOf(job), 1)
    moving.finished.unshift({ ...job, time: Date.now(), saved: job.folder + '/' + job.name })
    if (!tree[job.folder]?.includes(job.name)) tree[job.folder]?.push(job.name)
  }
  told()
}, 1000)
function hub(op, args) {
  const host = network().find((item) => item.id === args.id)
  if (host?.label === 'tablet') throw new Error('The machine could not be reached. Check Tailscale on both devices.')
  const job = moving.jobs.find((job) => job.id === args.id)
  switch (op) {
    case 'machines': return network()
    case 'latency': return host.here ? 0 : host.platform ? 9 : 14
    case 'transfers': return moving
    case 'paste':
      for (const item of args.items) moving.jobs.push({ ...item, id: 'job' + ++serial, state: 'running', done: 0, total: 5e7, rate: 6e6 })
      return told()
    case 'pauseTransfer': job.state = 'paused'; return told()
    case 'resumeTransfer': job.state = 'running'; return told()
    case 'cancelTransfer': moving.jobs.splice(moving.jobs.indexOf(job), 1); return told()
    case 'addBackup': moving.backups.push({ ...args, id: 'backup' + ++serial, last: 0 }); return told()
    case 'sharing': return sharing
    case 'share': return Object.assign(sharing, args)
    case 'emptyTrash': return Object.assign(sharing, { trash: 0 })
    case 'letIn': event('guestCode', '100.64.0.2:41234/BCGH-KLMN-PQTV-3479'); return false
    case 'request': return ask(host, args.body)
    case 'openFile': return opened(args.path, host)
    case 'closeFile': return
    case 'saveFile':
      if (window.changed && !args.force) return { changed: true }
      texts[args.token] = new TextDecoder().decode(Uint8Array.from(atob(args.data), (c) => c.charCodeAt(0)))
      return { stamp: 's2', size: atob(args.data).length }
  }
}
function ask(host, r) {
  if (host.here && !sharing.files && !['usage', 'access'].includes(r.op)) throw new Error('Connector may not see the files of this phone yet.')
  if (host.here && r.path?.startsWith('~')) r.path = PHONE + r.path.slice(1)
  switch (r.op) {
    case 'browse': return { directory: browse(r) }
    case 'mkdir': tree[r.path].unshift(r.name + '/'); tree[r.path + '/' + r.name] = []; return { directory: browse(r) }
    case 'renameItem': return put(r.path, r.path.replace(/[^/]+$/, r.name))
    case 'moveItem': return put(r.path, r.to + '/' + r.path.split('/').pop())
    case 'trash': put(r.path, null); return { old: r.path, trashed: '/trash/files' + r.path }
    case 'untrash': put(null, r.path.slice(12)); return { path: r.path.slice(12) }
    case 'access': return { allowed: host.here ? sharing.allowed : [{ ip: '100.64.0.2', name: 'Redmi A5', current: true }, ...(host.platform ? [{ ip: '100.64.0.1', name: 'linux-test' }] : [{ ip: '100.64.0.9', name: 'old tablet' }])] }
    case 'revoke': sharing.allowed = sharing.allowed.filter((item) => item.ip !== r.ip); return { allowed: sharing.allowed }
    case 'status': return { net }
    case 'quota': return { quota: host.platform ? [] : [
      { agent: 'claude', plan: 'max', limits: [{ used: 34, minutes: 300, reset: now + 7000 }, { used: 91.5, minutes: 10080, reset: now + 190000 }] },
      { agent: 'codex', plan: 'plus', limits: [{ used: 30, minutes: 300, reset: now + 9000 }, { used: 14, minutes: 10080, reset: now + 520000 }] },
      { agent: 'antigravity', limits: [{ used: 3.1, minutes: 10080, reset: now + 470000 }] },
    ] }
    case 'usage': {
      if (!host.platform) return { programs, machine: machine() }
      const { memory, net } = machine()
      return { programs: [], machine: { model: host.here ? 'Redmi A5' : 'Galaxy A23', os: host.here ? 'Android 15' : 'Termux', up: 520000, net, battery: { level: host.here ? 64 : 80, charging: !host.here },
        memory: { total: memory.total / 4, used: memory.used / 4 }, disks: { home: { name: 'Storage', used: 48e9, free: 71e9 } }, ...(host.here ? {} : { cpu: { threads: [9, 4, 12, 5, 3, 8, 6, 11], temp: 34 } }) } }
    }
  }
  return {}
}
const api = {
  // Open the page with #new to see it before a computer is paired.
  config: () =>
    unpaired()
      ? '{}'
      : JSON.stringify(profile()),
  // Hub.java: the page of the network, every machine at once.
  call(raw) {
    const { n, op, args } = JSON.parse(raw)
    ;(window.calls ??= []).push({ op, ...args })
    setTimeout(() => {
      let answer
      try { answer = { n, result: hub(op, args) } } catch (error) { answer = { n, error: error.message } }
      window.receive('answer', JSON.stringify(answer))
    }, op === 'latency' ? 40 : 90)
  },
  allow(what) {
    sharing[what] = true
    event('resume', '', 60)
  },
  note: (name) => (native ? native.note(name) : sessionStorage.getItem('note-' + name) || ''),
  keepNote: (name, text) => (native ? native.keepNote(name, text) : sessionStorage.setItem('note-' + name, text)),
  canLock: () => true,
  use(id) {
    if (!profiles[id]) return 'This machine is no longer paired.'
    ;(window.used ??= []).push(id)
    window.name = profiles[id].host
    return ''
  },
  cancelPairing: () => window.pairing?.({ error: 'The computer stopped pairing. Run connector pair again.' }),
  folders: () => JSON.stringify([CODE]),
  // Like the Android side: one request at a time, answered in order.
  request(raw) {
    const r = JSON.parse(raw)
    ;(window.requests ??= []).push(r)
    line = line.then(() => (r.op === 'history' && !window.offline ? history(r) : (api.answer(r), sleep(125))))
  },
  answer(r) {
    const s = sessions.find((v) => v.token === r.token),
      w = s?.windows.find((v) => v.active)
    if (window.offline) {
      event('failure', 'The computer could not be reached. Check Tailscale on both devices, and that SSH is on there (connector on).\nconnection timed out')
      return
    }
    if (r.op === 'pair') {
      // A code with AAAA is refused. window.wait keeps the question on the computer open.
      const done = (answer) => {
        if (answer.paired) window.name = 'paired'
        reply(answer)
      }
      if (window.wait) window.pairing = done
      else done(r.code.includes('AAAA') ? { error: 'The code is wrong or has expired.' } : { paired: true })
      return
    }
    if (r.op === 'forget') {
      window.name = 'new'
      return reply({})
    }
    if (profile().here) {
      try { return reply(r.op === 'status' ? { sessions: [], net: { ...net, host: NAME, ip: '100.64.0.2', peers: [] }, system: { now, memory: 61, disk: 40, battery: 64, charging: false } } : ask(network()[0], r)) }
      catch (error) { return reply({ error: error.message }) }
    }
    const select = (i) => s.windows.forEach((v, k) => (v.active = k === i))
    switch (r.op) {
      case 'database':
      case 'databaseStart':
      case 'databaseTunnel': {
        if (r.op === 'databaseStart') window.databaseState = 'ready'
        if (r.op === 'databaseTunnel') window.databasePort = 15432
        const state = window.databaseState || 'stopped'
        const backups = {
          entries: window.databaseBackups || [],
          offset: 0,
          previous: null,
          next: null,
        }
        const database = state === 'ready'
          ? { state, port: 5432, database: 'personal', user: 'connector_user', backups }
          : { state, backups }
        return reply({ database, localPort: window.databasePort || 0 })
      }
      case 'closeDatabaseTunnel':
        window.databasePort = 0
        return reply({ localPort: 0 })
      case 'databaseBackup': {
        const name = 'personal-example.dump'
        const path = '/home/test/.local/share/connector/postgresql/backups/' + name
        const previous = (window.databaseBackups || []).filter(item => item.path !== path)
        window.databaseBackups = [{ name, path, size: 4096, modified: 1704000000, downloadable: true }, ...previous]
        return reply({ saved: path })
      }
      case 'saveDatabaseBackup':
        return reply((window.databaseBackups || []).some(item => item.path === r.path)
          ? { saved: true } : { error: 'This file could not be opened.' })
      case 'browse':
        return reply({ directory: browse(r) })
      case 'mkdir':
        tree[r.path].unshift(r.name + '/')
        tree[r.path + '/' + r.name] = []
        return reply({ directory: browse({ path: r.path + '/' + r.name }) })
      case 'renameItem':
        return reply(put(r.path, r.path.replace(/[^/]+$/, r.name)))
      case 'moveItem':
        return reply(put(r.path, r.to + '/' + r.path.split('/').pop()))
      case 'trash':
        put(r.path, null)
        return reply({ old: r.path, trashed: '/trash/files' + r.path })
      case 'untrash':
        put(null, r.path.slice(12))
        return reply({ old: r.path, path: r.path.slice(12) })
      case 'usage':
        return reply(window.older ? { programs } : { programs, machine: machine() })
      case 'stopProgram':
        if (r.pid === 21 && !r.force) return reply({ stopped: false })
        programs.splice(programs.findIndex((p) => p.pid === r.pid), 1)
        return reply({ stopped: true, programs })
      case 'locate':
        return reply({ file: r.names.includes('ui/main.js') ? { path: CODE + '/Connector/ui/main.js', name: 'main.js', size: 5321, modified: now } : null, token: r.token })
      case 'closePane':
        w.panes = w.panes.filter((p) => p.id !== r.pane)
        w.panes[0].active = true
        break
      case 'capture':
        return reply({
          sessions,
          token: s.token,
          text: 'test@linux-test ~> make\nStep 1/3 done\nStep 2/3 done\nStep 3/3 done\ntest@linux-test ~> ',
        })
      case 'ports':
        if (window.booting && --window.booting.looks < 0) {
          ports.unshift(window.booting.port)
          window.booting = null
        }
        return reply({ ports })
      case 'stopPort':
        ports.splice(ports.findIndex((p) => p.port === r.port), 1)
        return reply({ ports, sessions })
      case 'serve': {
        if (ports.some((p) => p.port === r.port)) return reply({ error: 'This port is already in use.' })
        const made = session(++serial, 'localhost ' + r.port, 0, [win(serial, 'python3', [pane(serial, 'python3', r.path)])])
        sessions.push(made)
        window.booting = { looks: 1, port: { port: r.port, name: 'python3', folder: r.path.split('/').pop(), pid: 9 } }
        return reply({ sessions, opened: made.token })
      }
      case 'web':
        return reply({ web: r.port })
      case 'put':
        return reply({ saved: '/x', text: '/home/test/Downloads/Connector/' + r.name })
      case 'get':
        return reply({ file: { id: document.querySelector('.logo')?.src || 'data:,', name: r.path, type: 'image/png', size: 5321 } })
      case 'launch': {
        if (s) {
          s.windows.push(win(++serial, 'fish', [pane(++serial, 'fish', r.path)], true, s.windows.length))
          select(s.windows.length - 1)
          return reply({ sessions, opened: s.token })
        }
        const made = session(++serial, r.name, 0, [win(serial, 'fish', [pane(serial, 'fish', r.path)])])
        sessions.unshift(made)
        return reply({ sessions, opened: made.token })
      }
      case 'rename':
        s.name = r.name
        break
      case 'kill':
        sessions.splice(sessions.indexOf(s), 1)
        break
      case 'attach':
        event('attached')
        event('output', btoa((window.screenText || '') + 'Connector UI test\r\n\x1b[32mtest@linux-test\x1b[0m ~> '), 160)
        return
      case 'detach':
        return event('detached')
      case 'disconnect':
        return event('disconnected')
      case 'newWindow':
        s.windows.push(win(++serial, 'fish', [pane(++serial, 'fish')], true, s.windows.length))
        select(s.windows.length - 1)
        break
      case 'window':
        select(s.windows.findIndex((v) => v.id === r.window))
        break
      case 'closeWindow':
        s.windows = s.windows.filter((v) => v.id !== r.window)
        select(0)
        break
      case 'next':
      case 'previous': {
        const step = r.op === 'next' ? 1 : -1
        select((s.windows.indexOf(w) + step + s.windows.length) % s.windows.length)
        break
      }
      case 'pane':
        w.panes.forEach((p) => (p.active = p.id === r.pane))
        break
      case 'right':
      case 'below':
        w.panes.forEach((p) => (p.active = false))
        w.panes.push(pane(++serial, 'fish'))
        break
    }
    reply(
      r.op === 'status'
        ? {
            sessions,
            net: { ...net, host: profile().host, ip: profile().ip },
            system: { now, load: [34, 58, 21], memory: 57, disk: 92, battery: 80, charging: true },
          }
        : { sessions },
    )
  },
  send(data) {
    ;(window.sent ??= []).push(data)
    if (data[0] === '\x1b') return
    event('output', btoa(unescape(encodeURIComponent(data.replace(/\r/g, '\r\n')))), 5)
  },
  resize() {},
  openApp: (name) => event('notice', 'Would open ' + name),
  bars: () => native?.bars() ?? JSON.stringify([28, 16].map((n) => n * devicePixelRatio)),
  night: () => native?.night() ?? matchMedia('(prefers-color-scheme: dark)').matches,
  look: (...a) => native?.look(...a),
  tick: () => native?.tick(),
  copy: (text) => (window.copied = text),
  paste: () => event('paste', 'echo xin chào', 5),
  options: () => native?.options() ?? (sessionStorage.getItem('options') || '{}'),
  saveOptions: (value) =>
    native ? native.saveOptions(value) : sessionStorage.setItem('options', value),
  pick() {
    window.files = [{ id: 'file-1', name: 'Screenshot_1.png', size: 90000 }, { id: 'file-2', name: 'photo.jpg', size: 5000 }]
    event('picked', '', 5)
  },
  arrived() {
    const list = JSON.stringify(window.files || [])
    window.files = null
    return list
  },
  drop() {},
  save: () => event('saved', '', 5),
  web: (port, path) => (window.opened = port + path),
  browse: (link) => (window.browsed = link),
  sessions: (list) => (window.offered = list),
  pin: (name) => (window.pinned = name),
  wanted() {
    const name = window.wish || ''
    window.wish = ''
    return name
  },
  hideKeyboard: () => native?.hideKeyboard(),
  leave: () => native?.leave(),
}
Object.defineProperty(window, native ? 'TestConnector' : 'Connector', { value: api })
