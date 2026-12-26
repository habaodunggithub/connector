const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, screen } = require('electron')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { StringDecoder } = require('node:string_decoder')
const { pipeline } = require('node:stream/promises')
const { Connections, identity, pair, receive, request, upload } = require('./connection.cjs')
const { Queue } = require('./queue.cjs')
const { copy, discard } = require('./transfer.cjs')

app.setName('Connector')
const directory = process.env.CONNECTOR_DESKTOP_DATA_DIR || app.getPath('userData')
if (process.env.CONNECTOR_DESKTOP_DATA_DIR) app.setPath('userData', directory)
const profilesPath = path.join(directory, 'machines.json')
let window
let profiles = []
let keys
const terminals = new Map()
const tunnels = new Map()
const connections = new Connections(() => getKeys().privateKey)
// Copies travel on connections of their own, so that a terminal stays quick beside them.
const carriers = new Connections(() => getKeys().privateKey)
let queue

function getKeys() {
  return keys ||= identity(directory)
}

function own(event) {
  return window && !window.isDestroyed() && event.senderFrame === window.webContents.mainFrame
}

function profile(id) {
  const host = profiles.find(item => id === item.id)
  if (!host) throw new Error('Select a paired machine.')
  return host
}

const isHere = host => Object.values(os.networkInterfaces()).flat().some(item => item.address === host.ip)

function list() {
  return profiles.map(({ key, user, ...host }) => ({ ...host, here: isHere(host) }))
}

function save(next) {
  const draft = profilesPath + '.tmp'
  fs.writeFileSync(draft, JSON.stringify(next, null, 2), { mode: 0o600 })
  fs.renameSync(draft, profilesPath)
  profiles = next
  return list()
}

function dimensions(cols, rows) {
  return Number.isInteger(cols) && cols >= 2 && cols <= 600 &&
    Number.isInteger(rows) && rows >= 2 && rows <= 300
}

function send(channel, frame) {
  if (window && !window.isDestroyed()) window.webContents.send('connector:' + channel, frame)
}
const terminalEvent = frame => send('terminal', frame)

function closeTerminal(id) {
  const terminal = terminals.get(id)
  terminals.delete(id)
  terminal?.stream.destroy()
}

function closeTunnel(id) {
  const tunnel = tunnels.get(id)
  if (!tunnel) return
  tunnels.delete(id)
  for (const socket of tunnel.sockets) socket.destroy()
  tunnel.server.close()
}

async function openDatabase(host) {
  const { database } = await request(connections, host, { op: 'database' })
  if (database.state !== 'ready' || database.port !== 5432)
    throw new Error('PostgreSQL is not ready on this machine.')
  let tunnel = tunnels.get(host.id)
  if (!tunnel) {
    const sockets = new Set()
    const server = net.createServer(socket => {
      sockets.add(socket)
      socket.on('error', () => socket.destroy())
      socket.once('close', () => sockets.delete(socket))
      connections.open(host, { op: 'tunnel', port: database.port }).then(channel => {
        if (socket.destroyed) return channel.destroy()
        channel.on('error', () => socket.destroy())
        channel.once('close', () => socket.destroy())
        socket.once('close', () => channel.destroy())
        socket.pipe(channel).pipe(socket)
      }, () => socket.destroy())
    })
    const listening = new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    tunnel = { server, sockets, listening }
    tunnels.set(host.id, tunnel)
    server.on('error', () => closeTunnel(host.id))
  }
  await tunnel.listening
  return { ...database, host: '127.0.0.1', port: tunnel.server.address().port }
}

async function download(host, remotePath) {
  const { file, stream, close } = await receive(connections, host, remotePath)
  try {
    const selected = await dialog.showSaveDialog(window, {
      defaultPath: path.join(app.getPath('downloads'), path.basename(file.name)),
    })
    if (selected.canceled) return null
    const draft = path.join(path.dirname(selected.filePath), '.connector-' + randomUUID())
    try {
      await pipeline(stream, fs.createWriteStream(draft, { flags: 'wx', mode: 0o600 }))
      await fs.promises.link(draft, selected.filePath)
    } catch (error) {
      if (error.code === 'EEXIST') throw new Error('Choose a new filename. Connector keeps the existing file.')
      throw error
    } finally {
      await fs.promises.unlink(draft).catch(() => {})
    }
    return selected.filePath
  } finally {
    close()
  }
}

/** The folder on a machine that takes the backups of others. */
async function backupFolder(host) {
  const { directory: home } = await request(connections, host, { op: 'browse', path: '~' })
  const folder = path.posix.join(home.path, 'Connector backups')
  await request(connections, host, { op: 'mkdir', path: home.path, name: 'Connector backups' }).catch(() => {})
  await request(connections, host, { op: 'browse', path: folder })
  return folder
}

const absolute = value => typeof value === 'string' && value.startsWith('/') && value.length <= 4096
const checkCopy = ({ from, to, path: source, folder, name }) => {
  profile(from)
  profile(to)
  if (!absolute(source) || !absolute(folder) || typeof name !== 'string') throw new Error('Choose a file and a folder.')
}

const simple = new Set([
  'status', 'browse', 'launch', 'rename', 'kill', 'newWindow', 'capture',
  'mkdir', 'renameItem', 'moveItem', 'trash', 'untrash',
  'database', 'databaseStart', 'databaseBackup',
  'usage', 'stopProgram', 'ports', 'stopPort', 'access', 'revoke',
])
const operations = {
  machines: () => list(),
  pair: async ({ code, label }) => {
    if (typeof code !== 'string' || code.length > 128 || typeof label !== 'string' || label.length > 64)
      throw new Error('Check the pairing code and machine name.')
    const host = await pair(code, getKeys().publicKey)
    closeTunnel(host.id)
    connections.close(host.id)
    carriers.close(host.id)
    host.label = label.trim() || host.host || host.ip
    return { id: host.id, machines: save([...profiles.filter(item => item.id !== host.id), host]) }
  },
  remove: ({ id }) => {
    profile(id)
    for (const [key, terminal] of terminals) if (terminal.host === id) closeTerminal(key)
    closeTunnel(id)
    queue.forget(id)
    connections.close(id)
    carriers.close(id)
    return save(profiles.filter(item => item.id !== id))
  },
  request: ({ id, body }) => {
    if (!simple.has(body?.op)) throw new Error('This action is unavailable.')
    return request(connections, profile(id), body)
  },
  attach: async ({ id, token, tab, cols, rows }) => {
    if (typeof token !== 'string' || !/^[a-z0-9-]{1,70}$/i.test(tab) || !dimensions(cols, rows))
      throw new Error('Invalid terminal dimensions or session.')
    closeTerminal(tab)
    const stream = await connections.open(profile(id), { op: 'attach', token }, {
      pty: { term: 'xterm-256color', cols, rows },
    })
    terminals.set(tab, { stream, host: id })
    const decode = new StringDecoder('utf8')
    stream.on('data', data => terminalEvent({ tab, data: decode.write(data) }))
    stream.on('error', error => terminalEvent({ tab, error: error.message }))
    stream.once('close', () => {
      if (terminals.get(tab)?.stream === stream) {
        terminals.delete(tab)
        terminalEvent({ tab, data: decode.end(), closed: true })
      }
    })
    return true
  },
  detach: ({ tab }) => { closeTerminal(tab) },
  upload: async ({ id, folder }) => {
    const host = profile(id)
    const selection = await dialog.showOpenDialog(window, { properties: ['openFile', 'multiSelections'] })
    if (selection.canceled) return []
    // Between paired machines a file may have any size, and its copy can be seen, paused and resumed.
    const here = profiles.find(isHere)
    if (here && folder !== undefined) {
      queue.add(selection.filePaths.map(filename =>
        ({ from: here.id, to: id, path: filename, folder, name: path.basename(filename) })))
      return { queued: selection.filePaths.length }
    }
    const files = []
    for (const filename of selection.filePaths) {
      const handle = await fs.promises.open(filename, 'r')
      try {
        const info = await handle.stat()
        if (!info.isFile()) throw new Error('Choose a regular file.')
        files.push(await upload(connections, host, { name: filename, size: info.size }, handle.createReadStream({ autoClose: false }), folder))
      } finally {
        await handle.close()
      }
    }
    return files
  },
  download: ({ id, path: filename }) => download(profile(id), filename),
  latency: ({ id }) => connections.latency(profile(id)),
  transfers: () => queue.list(),
  paste: ({ items }) => {
    if (!Array.isArray(items) || !items.length || items.length > 500) throw new Error('Choose what to copy first.')
    items.forEach(checkCopy)
    return queue.add(items.map(({ from, to, path, folder, name, cut, directory }) => ({ from, to, path, folder, name, cut, directory })))
  },
  pauseTransfer: ({ id }) => queue.pause(id),
  resumeTransfer: ({ id }) => queue.resume(id),
  cancelTransfer: ({ id }) => queue.cancel(id),
  addBackup: ({ from, to, path: source, name }) => {
    if (from === to) throw new Error('Choose a different machine for the backup.')
    checkCopy({ from, to, path: source, folder: '/', name })
    queue.addBackup({ from, to, path: source, name })
  },
  removeBackup: ({ id }) => queue.removeBackup(id),
  runBackup: ({ id }) => queue.runBackup(id),
  openDatabase: ({ id }) => openDatabase(profile(id)),
  closeDatabase: ({ id }) => { closeTunnel(id) },
  copy: ({ text }) => {
    if (typeof text !== 'string' || text.length > 4e6) throw new Error('This text is too long for the clipboard.')
    clipboard.writeText(text)
  },
  clipboard: () => clipboard.readText(),
}

function startWindow() {
  // The first page shows much at once, so it takes what the screen has, up to a laptop's size.
  const { width, height } = screen.getPrimaryDisplay().workAreaSize
  window = new BrowserWindow({
    width: Math.min(1600, width), height: Math.min(1000, height), minWidth: 650, minHeight: 470,
    backgroundColor: '#e3e8e9', title: 'Connector',
    icon: path.join(__dirname, '../.github/readme/logo.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  })
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, respond) => respond(false))
  window.loadFile(path.join(__dirname, 'dist/index.html'))
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => window?.focus())
  app.whenReady().then(() => {
    fs.mkdirSync(directory, { mode: 0o700, recursive: true })
    try {
      profiles = JSON.parse(fs.readFileSync(profilesPath, 'utf8'))
    } catch (error) {
      if (error.code !== 'ENOENT') {
        dialog.showErrorBox('Connector', 'The machine list could not be read. ' + error.message)
        app.quit()
        return
      }
    }
    try {
      queue = new Queue({
        file: path.join(directory, 'transfers.json'), copy, discard, connections: carriers,
        host: profile, prepare: backupFolder, onChange: list => send('transfers', list),
      })
    } catch (error) {
      dialog.showErrorBox('Connector', 'The list of copies could not be read. ' + error.message)
      app.quit()
      return
    }
    queue.sweep()
    Menu.setApplicationMenu(null)
    ipcMain.handle('connector:call', async (event, operation, args = {}) => {
      if (!own(event) || !Object.hasOwn(operations, operation)) throw new Error('Invalid Connector action.')
      return operations[operation](args)
    })
    ipcMain.on('connector:input', (event, tab, data) => {
      if (own(event) && typeof data === 'string' && data.length <= 65536) terminals.get(tab)?.stream.write(data)
    })
    ipcMain.on('connector:resize', (event, tab, cols, rows) => {
      if (own(event) && dimensions(cols, rows)) terminals.get(tab)?.stream.setWindow(rows, cols, 0, 0)
    })
    startWindow()
  })
}

app.on('window-all-closed', () => app.quit())
app.on('before-quit', () => {
  queue?.close()
  for (const id of terminals.keys()) closeTerminal(id)
  for (const id of tunnels.keys()) closeTunnel(id)
  for (const all of [connections, carriers]) for (const id of all.links.keys()) all.close(id)
})
