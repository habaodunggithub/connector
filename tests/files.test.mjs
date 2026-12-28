// Run with: node --test tests/files.test.mjs
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { appendFileSync, chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { connections, world } from './machines.mjs'

const { Files, Gate, range } = createRequire(import.meta.url)('../desktop/files.cjs')

/** Counts the channels that are open, as sshd does. */
function counted() {
  const open = new Set()
  return { open, connections: { async open(...request) {
    const channel = await connections.open(...request)
    open.add(channel)
    channel.once('close', () => open.delete(channel))
    return channel
  } } }
}
const settled = async open => {
  for (let i = 0; open.size && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 20))
  return open.size
}
const big = randomBytes(3_000_000)

function setUp(t) {
  const path = join(world.laptop.home, 'big.bin')
  writeFileSync(path, big)
  const { open, connections } = counted()
  const files = new Files({ connections, host: id => world[id], office: world.root })
  t.after(() => files.end())
  const ask = (url, header) => files.handle(new Request(url, { headers: header ? { range: header } : {} }))
  return { path, open, files, ask }
}

test('a range is the part that was asked for', () => {
  assert.deepEqual(range('bytes=10-19', 100), { start: 10, end: 20 })
  assert.deepEqual(range('bytes=90-', 100), { start: 90, end: 100 })
  assert.deepEqual(range('bytes=-5', 100), { start: 95, end: 100 })
  assert.deepEqual(range('bytes=90-500', 100), { start: 90, end: 100 })
  assert.equal(range('bytes=100-', 100), null)
  assert.equal(range(null, 100).whole, true)
})

test('a file is read whole and in parts, and every channel ends', async t => {
  const { path, open, files, ask } = setUp(t)
  const { url, size, head } = await files.open({ id: 'laptop', path })
  assert.equal(size, big.length)
  assert.ok(big.subarray(0, 65536).equals(head))
  const whole = await ask(url)
  assert.equal(whole.status, 200)
  assert.ok(big.equals(Buffer.from(await whole.arrayBuffer())))
  const part = await ask(url, 'bytes=2000000-2000099')
  assert.equal(part.status, 206)
  assert.equal(part.headers.get('content-range'), 'bytes 2000000-2000099/3000000')
  assert.ok(big.subarray(2000000, 2000100).equals(Buffer.from(await part.arrayBuffer())))
  assert.equal((await ask(url, 'bytes=3000000-')).status, 416)
  assert.equal(await settled(open), 0)
})

test('who stops reading ends the channel', async t => {
  const { path, open, files, ask } = setUp(t)
  const { url } = await files.open({ id: 'laptop', path })
  // More than there is room for at once, so later ones only come through when earlier ones leave.
  for (let i = 0; i < 20; i++) {
    const reader = (await ask(url)).body.getReader()
    await reader.read()
    await reader.cancel()
  }
  assert.equal(await settled(open), 0)
})

test('closing a file ends what is still being read of it', async t => {
  const { path, open, files, ask } = setUp(t)
  const { url, token } = await files.open({ id: 'laptop', path })
  const reader = (await ask(url)).body.getReader()
  await reader.read()
  files.close(token)
  await assert.rejects(async () => { while (!(await reader.read()).done); })
  assert.equal(await settled(open), 0)
  const after = await ask(url)
  assert.equal(after.status, 500)
  assert.match(await after.text(), /closed/)
})

test('a file that changed is not mixed with what was read before', async t => {
  const { path, files, ask } = setUp(t)
  const { url } = await files.open({ id: 'laptop', path })
  appendFileSync(path, 'more')
  assert.match(await (await ask(url, 'bytes=0-9')).text(), /has changed/)
})

test('a folder or a missing file is refused with the words of the machine', async t => {
  const { files } = setUp(t)
  await assert.rejects(files.open({ id: 'laptop', path: join(world.laptop.home, 'Photos') }), /Only regular files/)
  await assert.rejects(files.open({ id: 'laptop', path: join(world.laptop.home, 'gone') }), /could not be opened/)
  await assert.rejects(files.open({ id: 'laptop', path: 'big.bin' }), /Choose a file/)
})

test('the gate lets the next one in, but not one that gave up', async () => {
  const gate = new Gate(1)
  const never = new AbortController()
  const leave = await gate.enter(never.signal)
  const impatient = new AbortController()
  const given = gate.enter(impatient.signal)
  const second = gate.enter(never.signal)
  impatient.abort(new Error('enough'))
  await assert.rejects(given, /enough/)
  leave()
  leave()
  ;(await second)()
  assert.equal(gate.room, 1)
})

test('a changed file is saved, but not over the change of somebody else', async t => {
  const { path, open, files, ask } = setUp(t)
  const { token, url, stamp } = await files.open({ id: 'laptop', path })
  assert.ok(stamp)
  const next = new Uint8Array(randomBytes(2_000_000))
  const saved = await files.save({ token, data: next })
  assert.equal(saved.size, next.length)
  assert.equal(saved.stamp, (await files.open({ id: 'laptop', path })).stamp) // So that the page knows its own change.
  assert.ok(readFileSync(path).equals(next))
  assert.ok(Buffer.from(next).equals(Buffer.from(await (await ask(url)).arrayBuffer())))
  assert.equal((await files.save({ token, data: new Uint8Array([1]) })).size, 1) // Twice in a row.
  writeFileSync(path, 'theirs')
  assert.deepEqual(await files.save({ token, data: new Uint8Array([2]) }), { changed: true })
  assert.equal(readFileSync(path, 'utf8'), 'theirs')
  assert.equal((await files.save({ token, data: new Uint8Array([2]), force: true })).size, 1)
  assert.deepEqual([...readFileSync(path)], [2])
  assert.equal(await settled(open), 0)
})

test('a file that may not be changed says so', { skip: process.getuid() === 0 }, async t => {
  const { path, files } = setUp(t)
  chmodSync(path, 0o444)
  const { token, stamp } = await files.open({ id: 'laptop', path })
  assert.equal(stamp, null)
  await assert.rejects(files.save({ token, data: new Uint8Array(1) }), /may not change/)
})
