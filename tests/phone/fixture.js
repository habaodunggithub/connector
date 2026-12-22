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
  created: now - 90000,
  windows,
})
let serial = 10
const sessions = [
  session(0, 'Connector', 20, [
    win(1, 'fish', [pane(1, 'fish', CODE + '/Connector')]),
    win(2, 'vim', [pane(2, 'vim'), pane(3, 'htop', HOME, false)], false, 1),
  ]),
  session(1, 'huấn luyện mô hình', 260, [win(3, 'python', [pane(4, 'python')])], 1),
  session(2, 'web', 11000, [win(4, 'node', [pane(5, 'node')])]),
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
    { name: 'may-tinh-bang', os: 'android', ip: '100.64.0.3', online: false },
    { name: 'nas', os: 'linux', ip: '100.64.0.4', online: true },
  ],
  health: [],
}
const tree = {
  '/': ['etc/', 'home/', 'usr/'],
  '/home': ['test/'],
  [HOME]: ['.config/', 'Code/', 'Tài liệu/', 'ghi-chú.md'],
  [CODE]: ['Connector/', 'mô-hình-3d/', 'trang-web/', 'README.md'],
  [CODE + '/Connector']: ['app/', 'docs/', 'host/', 'ui/', 'README.md', 'package.json', 'shot.png'],
  [CODE + '/Connector/app']: ['src/', 'build.gradle'],
}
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
let line = Promise.resolve()
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
/** 1,500 coloured lines, packed the way host/connector.py does it. */
async function history(r) {
  const rows = [...document.querySelectorAll('.xterm-rows > div')].length || 40
  const lines = Array.from({ length: 1500 }, (_, i) => {
    const n = i + 1
    return n % 9 === 0
      ? `\x1b[1;34m## Mục ${n / 9}\x1b[0m`
      : `\x1b[2m${String(n).padStart(4)}\x1b[0m  dòng kết quả \x1b[32mđạt\x1b[0m ${'·'.repeat(n % 17)}`
  })
  lines.push('Connector UI test', '\x1b[32mtest@linux-test\x1b[0m ~> ')
  while (lines.length < 1500 + rows) lines.push('')
  const packed = await new Response(
    new Blob([lines.join('\n') + '\n']).stream().pipeThrough(new CompressionStream('deflate')),
  ).arrayBuffer()
  const data = btoa(Array.from(new Uint8Array(packed), (b) => String.fromCharCode(b)).join(''))
  await sleep(window.lag ?? 120)
  const place = { left: 0, top: 0, width: 999, height: rows }
  const answer = window.program ? { program: true, ...place } : { program: false, mode: false, ...place, data }
  event('result', JSON.stringify({ history: answer, token: r.token }), 0)
}
const api = {
  config: () =>
    JSON.stringify({ host: net.host, user: 'test', ip: net.ip, port: 22, home: HOME, projects: CODE }),
  folders: () => '[]',
  saveFolders() {},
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
      event('failure', 'Không kết nối được SSH. Kiểm tra Tailscale và máy chủ.')
      return
    }
    const select = (i) => s.windows.forEach((v, k) => (v.active = k === i))
    switch (r.op) {
      case 'browse':
        return reply({ directory: browse(r) })
      case 'mkdir':
        tree[r.path].unshift(r.name + '/')
        tree[r.path + '/' + r.name] = []
        return reply({ directory: browse({ path: r.path + '/' + r.name }) })
      case 'read':
        return reply({ file: { text: '# Ghi chú\n\nNội dung thử của ' + r.path, truncated: false } })
      case 'capture':
        return reply({
          sessions,
          token: s.token,
          text: 'test@linux-test ~> make\nBước 1/3 xong\nBước 2/3 xong\nBước 3/3 xong\ntest@linux-test ~> ',
        })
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
        event('output', btoa('Connector UI test\r\n\x1b[32mtest@linux-test\x1b[0m ~> '), 160)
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
            net,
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
  openApp: (name) => event('notice', 'Mở ' + name),
  bars: () => native?.bars() ?? JSON.stringify([28, 16].map((n) => n * devicePixelRatio)),
  night: () => native?.night() ?? matchMedia('(prefers-color-scheme: dark)').matches,
  look: (...a) => native?.look(...a),
  tick: () => native?.tick(),
  copy: (text) => (window.copied = text),
  paste: () => event('paste', 'echo xin chào', 5),
  options: () => native?.options() ?? (sessionStorage.getItem('options') || '{}'),
  saveOptions: (value) =>
    native ? native.saveOptions(value) : sessionStorage.setItem('options', value),
  hideKeyboard: () => native?.hideKeyboard(),
  leave: () => native?.leave(),
}
Object.defineProperty(window, native ? 'TestConnector' : 'Connector', { value: api })
