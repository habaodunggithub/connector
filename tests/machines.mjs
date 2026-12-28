// Two "machines" for the tests: two home folders. Each request starts the real helper, as sshd would.
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Duplex, PassThrough } from 'node:stream'
import { beforeEach } from 'node:test'
import { fileURLToPath } from 'node:url'

const helper = fileURLToPath(new URL('../host/connector.py', import.meta.url))

/** The two homes, what they were asked, and `dropAfter`: the network goes after so many bytes of big.bin. */
export const world = {}

export const connections = {
  async open(host, body) {
    world.requests.push({ host: host.id, ...body })
    const command = 'connector ' + Buffer.from(JSON.stringify(body)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_')
    const child = spawn('python3', ['-I', helper], {
      env: { PATH: process.env.PATH, HOME: host.home, LC_ALL: 'C.UTF-8', SSH_ORIGINAL_COMMAND: command },
    })
    child.stdin.on('error', () => {})
    let output = child.stdout
    if (body.op === 'fetch' && world.dropAfter && body.path.endsWith('big.bin')) {
      let left = world.dropAfter
      if (!world.dropAlways) world.dropAfter = 0
      output = new PassThrough()
      child.stdout.on('data', data => {
        if (left <= 0) return
        output.write(data.subarray(0, left))
        if ((left -= data.length) <= 0 && !world.hang) output.end()
      })
      child.stdout.on('end', () => left > 0 && output.end())
    }
    const channel = Duplex.from({ writable: child.stdin, readable: output })
    // A helper that is still writing when nobody reads any more ends, as it does behind sshd.
    channel.once('close', () => { if (!child.stdout.readableEnded) child.kill() })
    return channel
  },
}

beforeEach(t => {
  const root = mkdtempSync(join(tmpdir(), 'connector-transfer-'))
  Object.assign(world, {
    root, open: [], requests: [], dropAfter: 0, dropAlways: false, hang: false,
    laptop: { id: 'laptop', label: 'Laptop', home: join(root, 'laptop') },
    server: { id: 'server', label: 'Server', home: join(root, 'server') },
  })
  mkdirSync(join(world.laptop.home, 'Photos/sub'), { recursive: true })
  mkdirSync(join(world.laptop.home, 'Photos/empty'))
  mkdirSync(join(world.server.home, 'inbox'), { recursive: true })
  t.after(() => {
    for (const item of world.open) item.close()
    rmSync(root, { recursive: true, force: true })
  })
})
