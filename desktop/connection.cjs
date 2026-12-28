const { spawnSync } = require('node:child_process')
const { createHmac, timingSafeEqual } = require('node:crypto')
const fs = require('node:fs')
const net = require('node:net')
const { hostname } = require('node:os')
const path = require('node:path')
const { Readable, Transform } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const { Client } = require('ssh2')

const MAX_FILE = 200 * 1024 * 1024

function isTailnet(ip) {
  return typeof ip === 'string' && net.isIPv4(ip) && /^100\.(6[4-9]|[789]\d|1[01]\d|12[0-7])\./.test(ip)
}

function identity(directory) {
  const keyPath = path.join(directory, 'connector_rsa')
  if (!fs.existsSync(keyPath)) {
    const created = spawnSync('ssh-keygen', ['-q', '-t', 'rsa', '-b', '3072', '-N', '', '-f', keyPath])
    if (created.status !== 0) throw new Error('OpenSSH could not generate the Connector key.')
  }
  const publicKey = spawnSync('ssh-keygen', ['-y', '-f', keyPath], { encoding: 'utf8' })
  if (publicKey.status !== 0) throw new Error('OpenSSH could not read the Connector key.')
  return { privateKey: fs.readFileSync(keyPath), publicKey: publicKey.stdout.trim().split(/\s+/).slice(0, 2).join(' ') }
}

const seal = (secret, ...parts) => createHmac('sha256', secret).update(parts.join('\n')).digest('hex')

async function pair(text, key) {
  const code = /^(?:CONNECTOR:)?([^:]+):(\d{1,5})\/([A-Z0-9-]{16,24})$/.exec(text.replace(/\s/g, '').toUpperCase())
  if (!code || !isTailnet(code[1]) || +code[2] < 1 || +code[2] > 65535)
    throw new Error('Enter a Connector pairing code from a Tailscale machine.')
  const [, ip, port, raw] = code
  const secret = raw.replace(/-/g, '')
  const socket = net.createConnection({ host: ip, port: +port })
  try {
    const answer = await new Promise((resolve, reject) => {
      let buffer = ''
      socket.setEncoding('utf8')
      socket.setTimeout(9000)
      socket.once('connect', () => {
        socket.setTimeout(180000)
        // A computer looks the name up in Tailscale. The app on a phone cannot, so it is told.
        socket.write(JSON.stringify({ key, name: hostname(), mac: seal(secret, 'phone', key) }) + '\n')
      })
      socket.once('timeout', () => reject(new Error('Pairing timed out. Check Tailscale and request a new code.')))
      socket.once('error', reject)
      socket.once('end', () => reject(new Error('The host stopped pairing. Request a new code.')))
      socket.on('data', data => {
        buffer += data
        if (buffer.length > 16384) reject(new Error('Invalid pairing response.'))
        else if (buffer.includes('\n')) {
          try { resolve(JSON.parse(buffer.slice(0, buffer.indexOf('\n')))) } catch { reject(new Error('Invalid pairing response.')) }
        }
      })
    })
    if (answer.error) throw new Error(answer.error)
    const supplied = Buffer.from(answer.mac || '', 'utf8')
    const expected = Buffer.from(seal(secret, 'computer', key, answer.host || ''), 'utf8')
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
      throw new Error('The pairing response could not be verified.')
    const host = JSON.parse(answer.host)
    if (host.ip !== ip || !Number.isInteger(host.port) || host.port < 1 || host.port > 65535 ||
        !/^[^\0-\x1f/:*?"<>|@]{1,80}$/.test(host.user) || !/^ecdsa-sha2-nistp256 [A-Za-z0-9+/=]+$/.test(host.key))
      throw new Error('The host supplied an invalid SSH profile.')
    return { ...host, id: ip + ':' + host.port }
  } finally {
    socket.destroy()
  }
}

class Connections {
  constructor(getKey) {
    this.getKey = getKey
    this.links = new Map()
  }

  connect(host) {
    if (this.links.has(host.id)) return this.links.get(host.id).ready
    const client = new Client()
    const ready = new Promise((resolve, reject) => {
      client.once('ready', () => {
        client.setNoDelay(true)  // Small requests go out at once instead of waiting to be joined.
        resolve(client)
      })
      client.on('error', reject)
      client.once('close', () => {
        if (this.links.get(host.id)?.client === client) this.links.delete(host.id)
        reject(new Error('The SSH connection closed.'))
      })
    })
    this.links.set(host.id, { client, ready })
    const trusted = Buffer.from(host.key.split(' ')[1], 'base64')
    try {
      client.connect({
        host: host.ip, port: host.port, username: host.user, privateKey: this.getKey(),
        algorithms: { serverHostKey: ['ecdsa-sha2-nistp256'] },
        hostVerifier: key => key.equals(trusted), readyTimeout: 9000,
        keepaliveInterval: 12000, keepaliveCountMax: 2,
      })
    } catch (error) {
      this.links.delete(host.id)
      client.destroy()
      return Promise.reject(error)
    }
    return ready
  }

  async open(host, request, options = {}) {
    const encoding = Buffer.from(JSON.stringify(request)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_')
    if (encoding.length > 65536) throw new Error('The request is too long.')
    const client = await this.connect(host)
    // sshd on Windows gives every request of a connection the command of the first one, so there it goes ahead of the data.
    const ahead = host.platform === 'windows'
    return new Promise((resolve, reject) => {
      client.exec('connector ' + (ahead ? '-' : encoding), options, (error, stream) => {
        if (error) reject(error)
        else {
          stream.stderr.resume()
          if (ahead) stream.write('connector ' + encoding + (options.pty ? '\r' : '\n'))
          resolve(stream)
        }
      })
    })
  }

  /** Milliseconds to the SSH server and back. It has to answer this, if only to say there is no such forward. */
  async latency(host) {
    const client = await this.connect(host)
    const start = performance.now()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The machine did not answer in time.')), 8000)
      client.unforwardIn('127.0.0.1', 1, () => {
        clearTimeout(timer)
        resolve(performance.now() - start)
      })
    })
  }

  close(id) {
    const link = this.links.get(id)
    this.links.delete(id)
    link?.client.destroy()
  }
}

async function response(channel) {
  let size = 0
  const chunks = []
  for await (const chunk of channel) {
    size += chunk.length
    if (size > 8 * 1024 * 1024) throw new Error('The host response is too large.')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (!text) throw new Error('The host closed the request without a response.')
  const result = JSON.parse(text)
  if (result.error) throw new Error(result.error)
  return result
}

async function request(connections, host, body) {
  const channel = await connections.open(host, body)
  channel.end()
  return response(channel)
}

async function receive(connections, host, remotePath) {
  const channel = await connections.open(host, { op: 'get', path: remotePath })
  channel.end()
  const iterator = channel[Symbol.asyncIterator]()
  let header = Buffer.alloc(0)
  try {
    for (;;) {
      const { value, done } = await iterator.next()
      if (done) throw new Error('The host closed the file transfer.')
      const newline = value.indexOf(10)
      header = Buffer.concat([header, newline < 0 ? value : value.subarray(0, newline)])
      if (header.length > 65536) throw new Error('Invalid file header.')
      if (newline < 0) continue
      const metadata = JSON.parse(header.toString('utf8'))
      if (metadata.error) throw new Error(metadata.error)
      const file = metadata.file
      if (!Number.isSafeInteger(file?.size) || file.size < 0 || file.size > MAX_FILE)
        throw new Error('Invalid file size.')
      async function* body() {
        try {
          let left = file.size
          let chunk = value.subarray(newline + 1)
          for (;;) {
            left -= chunk.length
            if (left < 0) throw new Error('Received more bytes than expected.')
            if (chunk.length) yield chunk
            const next = await iterator.next()
            if (next.done) break
            chunk = next.value
          }
          if (left !== 0) throw new Error('The file transfer was interrupted.')
        } finally {
          channel.destroy()
        }
      }
      return { file, stream: Readable.from(body()), close: () => channel.destroy() }
    }
  } catch (error) {
    channel.destroy()
    throw error
  }
}

async function upload(connections, host, file, source, folder) {
  if (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > MAX_FILE)
    throw new Error('Choose a regular file of up to 200 MB.')
  const body = { op: 'put', size: file.size, name: path.basename(file.name) }
  if (folder !== undefined) Object.assign(body, { op: 'putInFolder', directory: folder })
  const channel = await connections.open(host, body)
  const result = response(channel)
  let sent = 0
  const limit = new Transform({
    transform(bytes, encoding, callback) {
      sent += bytes.length
      callback(sent > file.size ? new Error('The source file size changed.') : null, bytes)
    },
    flush(callback) {
      callback(sent !== file.size ? new Error('The source file was incomplete.') : null)
    },
  })
  try {
    const [answer] = await Promise.all([result, pipeline(source, limit, channel, { end: true })])
    return answer
  } finally {
    channel.destroy()
  }
}

module.exports = { Connections, identity, isTailnet, pair, receive, request, response, upload }
