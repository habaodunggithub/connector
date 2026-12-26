const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, screen } = require('electron')
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { StringDecoder } = require('node:string_decoder')
const { pipeline } = require('node:stream/promises')
const { Connections, identity, pair, receive, request, upload } = require('./connection.cjs')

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

function list() {
  return profiles.map(({ key, user, ...host }) => host)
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

function terminalEvent(frame) {
  if (window && !window.isDestroyed()) window.webContents.send('connector:terminal', frame)
}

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

const simple = new Set([
  'status', 'browse', 'launch', 'rename', 'kill', 'newWindow', 'capture',
  'mkdir', 'renameItem', 'moveItem', 'trash', 'untrash',
  'database', 'databaseStart', 'databaseBackup',
  'usage', 'stopProgram', 'ports', 'stopPort',
])
const operations = {
  machines: () => list(),
  pair: async ({ code, label }) => {
    if (typeof code !== 'string' || code.length > 128 || typeof label !== 'string' || label.length > 64)
      throw new Error('Check the pairing code and machine name.')
    const host = await pair(code, getKeys().publicKey)
    closeTunnel(host.id)
    connections.close(host.id)
    host.label = label.trim() || host.host || host.ip
    return { id: host.id, machines: save([...profiles.filter(item => item.id !== host.id), host]) }
  },
  remove: ({ id }) => {
    profile(id)
    for (const [key, terminal] of terminals) if (terminal.host === id) closeTerminal(key)
    closeTunnel(id)
    connections.close(id)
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
  transfer: async ({ id, to, path: filename, folder }) => {
    if (id === to) throw new Error('Choose a different destination machine.')
    const destination = profile(to)
    if (folder !== undefined) {
      const { directory } = await request(connections, destination, { op: 'browse', path: folder })
      if (!directory.uploadHere) throw new Error('Update Connector on the destination before choosing a folder.')
      folder = directory.path
    }
    const { file, stream, close } = await receive(connections, profile(id), filename)
    try {
      return await upload(connections, destination, file, stream, folder)
    } finally {
      close()
    }
  },
  openDatabase: ({ id }) => openDatabase(profile(id)),
  closeDatabase: ({ id }) => { closeTunnel(id) },
  copy: ({ text }) => {
    if (typeof text !== 'string' || text.length > 4096) throw new Error('The clipboard text is invalid.')
    clipboard.writeText(text)
  },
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
  for (const id of terminals.keys()) closeTerminal(id)
  for (const id of tunnels.keys()) closeTunnel(id)
  for (const id of connections.links.keys()) connections.close(id)
})
