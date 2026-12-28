// Lets the window look into files on the machines. The page gets an address that only it knows and reads
// from there what it needs: a film from the middle, or the last bytes of a large table. The few kinds that
// Chromium cannot show go through FFmpeg or LibreOffice on this computer.
const { spawn } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { Readable } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const { pathToFileURL } = require('node:url')
const { abortable, current, fetchFrom, send } = require('./transfer.cjs')

const SCHEME = 'connector-file'
const HEAD = 65536
// sshd gives a connection ten channels. A film that waits for its viewer keeps one.
const CHANNELS = 6
const LARGEST_DOCUMENT = 200 * 1024 * 1024
/** Kinds that hold the film themselves. A playlist could send FFmpeg to any address, so none is among them. */
const FILMS = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,asf,flv,mpeg,mpegts,mpegvideo,ogg,mp3,aac,ac3,eac3,flac,wav,w64,aiff,amr,amrnb,amrwb,caf,au,ape,wv,tta,dts,rm,dv,m4v,h264,hevc'
const PICTURES = 'tiff_pipe,jpegxl_pipe,jpegxl_anim,j2k_pipe,psd_pipe,dds_pipe,exr_pipe,hdr_pipe,pam_pipe,pbm_pipe,pgm_pipe,ppm_pipe,qoi_pipe,pcx_pipe,sgi_pipe,sunrast_pipe,bmp_pipe,png_pipe,jpeg_pipe,webp_pipe,gif_pipe,gif,mov,mp4'
const SAFE = formats => ['-protocol_whitelist', 'http,tcp', '-format_whitelist', formats]

/** The part that `Range` asks for as [start, end), all of it without one, or nothing when it is not there. */
function range(header, size) {
  const asked = /^bytes=(\d*)-(\d*)$/.exec(header || '')
  if (!asked || (!asked[1] && !asked[2])) return { start: 0, end: size, whole: true }
  const start = asked[1] ? +asked[1] : Math.max(0, size - asked[2])
  const end = asked[1] && asked[2] ? Math.min(size, +asked[2] + 1) : size
  return start < end ? { start, end } : null
}

/** Lets so many through at once. The others wait in line, and leave it when nobody wants them any more. */
class Gate {
  constructor(room) {
    this.room = room
    this.line = []
  }

  async enter(signal) {
    signal.throwIfAborted()
    if (this.room) this.room--
    else await new Promise((resolve, reject) => {
      const give = () => {
        this.line.splice(this.line.indexOf(pass), 1)
        reject(signal.reason)
      }
      const pass = () => {
        signal.removeEventListener('abort', give)
        resolve()
      }
      this.line.push(pass)
      signal.addEventListener('abort', give, { once: true })
    })
    let left = false
    return () => {
      if (left) return
      left = true
      const next = this.line.shift()
      if (next) next()
      else this.room++
    }
  }
}

async function* first(stream, left) {
  for await (const chunk of stream) {
    if (chunk.length >= left) {
      yield chunk.subarray(0, left)
      return
    }
    left -= chunk.length
    yield chunk
  }
  throw new Error('The file transfer was interrupted.')
}

function* pieces(bytes) {
  for (let at = 0; at < bytes.length; at += 65536) yield bytes.subarray(at, at + 65536)
}

/** Runs a program to its end. LibreOffice starts others, so all of them end together. */
function execute(program, args, { signal, missing, failed, seconds }) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: true })
    let output = '', problem = ''
    const stop = () => { try { process.kill(-child.pid, 'SIGKILL') } catch { /* It has ended. */ } }
    const timer = setTimeout(stop, seconds * 1000)
    signal.addEventListener('abort', stop, { once: true })
    if (signal.aborted) stop()
    child.stdout.on('data', data => { output += data })
    child.stderr.on('data', data => { problem = (problem + data).slice(-2000) })
    child.once('error', error => {
      clearTimeout(timer)
      reject(error.code === 'ENOENT' ? new Error(missing) : error)
    })
    child.once('close', code => {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      if (signal.aborted) reject(signal.reason)
      else if (code) {
        console.error(program + ': ' + problem.trim())
        reject(new Error(failed))
      } else resolve(output)
    })
  })
}

class Files {
  /** `host(id)` is the profile of a machine. `office`: the folder in which LibreOffice keeps its settings for us. */
  constructor({ connections, host, office }) {
    Object.assign(this, { connections, host, office })
    this.known = new Map()
    this.gates = new Map()
    this.converting = Promise.resolve()
  }

  entry(token) {
    const entry = this.known.get(token)
    if (!entry) throw new Error('This file is closed. Open it again.')
    return entry
  }

  add(entry) {
    const token = randomUUID()
    this.known.set(token, Object.assign(entry, { token, ending: new AbortController() }))
    return { token, url: SCHEME + '://file/' + token, size: entry.size }
  }

  /** The address of a file, its size, and its first bytes, which tell what it is. */
  async open({ id, path: filename }) {
    if (typeof filename !== 'string' || !filename.startsWith('/') || filename.length > 4096) throw new Error('Choose a file.')
    const host = this.host(id)
    const { size, stamp, stream } = await current(host, fetchFrom(this.connections, host, filename, 0))
    const head = []
    let length = 0
    for await (const chunk of stream) {
      head.push(chunk)
      if ((length += chunk.length) >= HEAD) break
    }
    return { ...this.add({ host, path: filename, name: path.posix.basename(filename), size, stamp }), stamp, head: Buffer.concat(head).subarray(0, HEAD) }
  }

  /**
   * Puts `data` in the place of the file. When somebody else changed it since it was opened, the machine
   * refuses, and this answers { changed: true }; with `force` that other change is given up.
   */
  async save({ token, data, force = false }) {
    const entry = this.entry(token)
    if (!(data instanceof Uint8Array) || !entry.host) throw new Error('This file cannot be saved.')
    if (force) {
      const now = await fetchFrom(this.connections, entry.host, entry.path, 0)
      now.stream.destroy()
      entry.stamp = now.stamp
    }
    if (entry.stamp === null) throw new Error('You may not change this.')
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    const body = { op: 'replace', path: entry.path, stamp: entry.stamp, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
    try {
      const { stamp } = await current(entry.host, send(this.connections, entry.host, body, Readable.from(pieces(bytes))))
      Object.assign(entry, { stamp, size: bytes.length })
      return { size: bytes.length, stamp }
    } catch (error) {
      if (/has changed on the computer/.test(error.message)) return { changed: true }
      throw error
    }
  }

  close(token) {
    const entry = this.known.get(token)
    if (!entry) return
    this.known.delete(token)
    entry.ending.abort(new Error('This file is closed. Open it again.'))
    if (entry.made) this.close(entry.made)
    if (entry.folder) fs.rmSync(entry.folder, { recursive: true, force: true })
  }

  end() {
    for (const token of [...this.known.keys()]) this.close(token)
    this.server?.close()
    this.server?.closeAllConnections()
  }

  /** The bytes from `start` to `end`. Whoever stops reading them ends the channel, too. */
  async bytes(entry, start, end, signal) {
    if (start === end) return Readable.from([])
    if (entry.file) return fs.createReadStream(entry.file, { start, end: end - 1 })
    const reading = new AbortController()
    const both = AbortSignal.any([reading.signal, entry.ending.signal, ...(signal ? [signal] : [])])
    if (!this.gates.has(entry.host.id)) this.gates.set(entry.host.id, new Gate(CHANNELS))
    const leave = await this.gates.get(entry.host.id).enter(both)
    try {
      const { size, stream } = await fetchFrom(abortable(this.connections, both), entry.host, entry.path, start)
      if (size !== entry.size) throw new Error('The file has changed. Open it again.')
      const part = Readable.from(first(stream, end - start), { highWaterMark: 4 })
      part.on('error', () => {})
      part.once('close', () => {
        reading.abort()
        leave()
      })
      return part
    } catch (error) {
      reading.abort()
      leave()
      throw error
    }
  }

  /** What to answer to a request for (a part of) a file. */
  async answer(token, header, signal) {
    const entry = this.entry(token)
    const part = range(header, entry.size)
    if (!part) return { status: 416, headers: { 'content-range': 'bytes */' + entry.size } }
    return {
      status: part.whole ? 200 : 206,
      headers: {
        'accept-ranges': 'bytes', 'cache-control': 'no-store', 'content-length': String(part.end - part.start),
        // Chromium looks at the bytes of the other kinds itself.
        'content-type': /\.svg$/i.test(entry.name) ? 'image/svg+xml' : 'application/octet-stream',
        ...(part.whole ? {} : { 'content-range': `bytes ${part.start}-${part.end - 1}/${entry.size}` }),
      },
      body: await this.bytes(entry, part.start, part.end, signal),
    }
  }

  /** For protocol.handle. The page is a local file, so its requests come from another origin than the answer. */
  async handle(request) {
    const url = new URL(request.url)
    const token = url.pathname.slice(1)
    const common = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range' }
    try {
      const { status, headers, body } = url.searchParams.has('play')
        ? await this.play(token, Number(url.searchParams.get('play')) || 0)
        : await this.answer(token, request.headers.get('range'), request.signal)
      return new Response(body ? Readable.toWeb(body) : null, { status, headers: { ...headers, ...common } })
    } catch (error) {
      return new Response(error.message, { status: 500, headers: { ...common, 'content-type': 'text/plain; charset=utf-8' } })
    }
  }

  /* Films and sound that Chromium does not play */

  /** FFmpeg reads the file from this computer's own address, so that it can jump in it as well. */
  async local(token) {
    this.listening ||= new Promise((resolve, reject) => {
      this.server = http.createServer(async (request, response) => {
        response.on('error', () => {})
        try {
          const ending = new AbortController()
          response.once('close', () => ending.abort())
          const { status, headers, body } = await this.answer(request.url.slice(1), request.headers.range, ending.signal)
          response.writeHead(status, headers)
          if (body) await pipeline(body, response).catch(() => {})
          else response.end()
        } catch {
          if (response.headersSent) response.destroy()
          else response.writeHead(404).end()
        }
      })
      this.server.once('error', reject)
      this.server.listen(0, '127.0.0.1', resolve)
    })
    await this.listening
    return 'http://127.0.0.1:' + this.server.address().port + '/' + token
  }

  /** How long it is, and what it is made of. */
  async media(token) {
    const entry = this.entry(token)
    const missing = 'This kind of file needs FFmpeg to play. Install ffmpeg on this computer.'
    const options = { signal: entry.ending.signal, missing, failed: 'This file could not be played. It may be damaged.', seconds: 60 }
    const found = JSON.parse(await execute('ffprobe', ['-v', 'error', ...SAFE(FILMS),
      '-show_entries', 'format=duration:stream=codec_type,codec_name,pix_fmt:stream_disposition=attached_pic', '-of', 'json', await this.local(token)], options))
    const film = found.streams.find(stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic)
    if (!film && !found.streams.some(stream => stream.codec_type === 'audio')) throw new Error(options.failed)
    let codec
    if (film?.codec_name === 'h264' && film.pix_fmt === 'yuv420p') codec = ['copy']
    else if (film) {
      this.encoders ||= await execute('ffmpeg', ['-hide_banner', '-encoders'], options)
      const encoder = ['libx264', 'libopenh264'].find(name => this.encoders.includes(' ' + name + ' '))
      if (!encoder) throw new Error('The FFmpeg on this computer cannot make H.264 video.')
      codec = [encoder, ...(encoder === 'libx264' ? ['-preset', 'veryfast', '-crf', '22'] : ['-b:v', '6M']),
        // A phone films in 4K. Turning that around in time is more than most processors can do.
        '-vf', "scale='if(gt(iw,ih),min(1920,iw),-2)':'if(gt(iw,ih),-2,min(1920,ih))',format=yuv420p", '-g', '60']
    }
    entry.media = { codec }
    return { duration: Number(found.format.duration) || 0, film: !!film, codec: film?.codec_name }
  }

  /** The film from a moment on, turned into what Chromium plays while it is being watched. */
  async play(token, start) {
    const entry = this.entry(token)
    if (!entry.media) await this.media(token)
    const { codec } = entry.media
    entry.playing?.kill('SIGKILL') // Another moment was chosen.
    const child = entry.playing = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', ...SAFE(FILMS),
      '-ss', String(Math.max(0, start)), '-i', await this.local(token),
      ...(codec ? ['-map', '0:v:0', '-c:v', ...codec] : ['-vn']), '-map', '0:a:0?', '-c:a', 'aac', '-b:a', '160k', '-ac', '2',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '500000', '-f', 'mp4', 'pipe:1'],
    { stdio: ['ignore', 'pipe', 'pipe'] })
    const stop = () => child.kill('SIGKILL')
    entry.ending.signal.addEventListener('abort', stop, { once: true })
    let problem = ''
    child.stderr.on('data', data => { problem = (problem + data).slice(-2000) })
    child.stdout.once('close', stop)
    child.once('close', code => {
      entry.ending.signal.removeEventListener('abort', stop)
      if (code) console.error('ffmpeg: ' + problem.trim())
    })
    child.on('error', () => {})
    return { status: 200, headers: { 'content-type': 'video/mp4', 'cache-control': 'no-store' }, body: child.stdout }
  }

  /* Pictures and documents that Chromium does not show */

  /** Makes another file of this one, once. It goes when this one is closed. */
  async make(token, work) {
    const entry = this.entry(token)
    if (entry.made) return this.described(entry.made)
    entry.folder ||= await fs.promises.mkdtemp(path.join(os.tmpdir(), 'connector-'))
    const file = await work(entry)
    const { size } = await fs.promises.stat(file)
    entry.ending.signal.throwIfAborted()
    const made = this.add({ file, name: path.basename(file), size })
    entry.made = made.token
    return made
  }

  described(token) {
    return { token, url: SCHEME + '://file/' + token, size: this.entry(token).size }
  }

  picture(token) {
    return this.make(token, async entry => {
      const file = path.join(entry.folder, 'picture.png')
      await execute('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', ...SAFE(PICTURES), '-i', await this.local(token),
        '-frames:v', '1', '-update', '1', file], {
        signal: entry.ending.signal, seconds: 60,
        missing: 'This kind of picture needs FFmpeg. Install ffmpeg on this computer.',
        failed: 'This picture could not be read. It may be damaged.',
      })
      return file
    })
  }

  /** LibreOffice, one at a time: two of them would share their settings, and the second only wake the first. */
  convert(source, format, folder, signal) {
    const turn = this.converting.then(() => {
      signal.throwIfAborted()
      return execute('soffice', ['--headless', '--norestore', '--nologo', '-env:UserInstallation=' + pathToFileURL(this.office),
        '--convert-to', format, '--outdir', folder, source], {
        signal, seconds: 180,
        missing: 'This kind of document needs LibreOffice. Install it on this computer.',
        failed: 'LibreOffice could not read this document. It may be damaged.',
      })
    })
    this.converting = turn.catch(() => {})
    return turn
  }

  /** A spreadsheet with its formulas worked out, or null when LibreOffice is not there to do it. */
  async calculate({ data }) {
    if (!(data instanceof Uint8Array)) throw new Error('This file cannot be saved.')
    const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'connector-'))
    try {
      const source = path.join(folder, 'book.xlsx')
      const done = path.join(folder, 'done')
      await fs.promises.writeFile(source, data, { mode: 0o600 })
      await this.convert(source, 'xlsx', done, new AbortController().signal)
      return await fs.promises.readFile(path.join(done, 'book.xlsx'))
    } catch (error) {
      console.error('The formulas were not worked out: ' + error.message)
      return null
    } finally {
      await fs.promises.rm(folder, { recursive: true, force: true })
    }
  }

  pdf(token) {
    return this.make(token, async entry => {
      if (entry.size > LARGEST_DOCUMENT) throw new Error('This document is too large to show. Download it instead.')
      const source = path.join(entry.folder, 'document' + (/\.\w{1,8}$/.exec(entry.name)?.[0] || ''))
      await pipeline(await this.bytes(entry, 0, entry.size), fs.createWriteStream(source, { mode: 0o600 }))
      await this.convert(source, 'pdf', entry.folder, entry.ending.signal)
      const file = path.join(entry.folder, 'document.pdf')
      // LibreOffice reports success even when it could not open the document.
      if (!fs.existsSync(file)) throw new Error('LibreOffice could not read this document. It may have a password.')
      return file
    })
  }
}

module.exports = { Files, Gate, SCHEME, range }
