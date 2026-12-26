// Run with: node --test tests/transfer.test.mjs
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { connections, world } from './machines.mjs'

const { copy } = createRequire(import.meta.url)('../desktop/transfer.cjs')

const big = randomBytes(3_000_000)
const fill = () => {
  writeFileSync(join(world.laptop.home, 'Photos/sub/big.bin'), big)
  writeFileSync(join(world.laptop.home, 'Photos/nothing'), '')
}
const options = (extra = {}) => ({ path: join(world.laptop.home, 'Photos'), folder: join(world.server.home, 'inbox'), ...extra })
const arrived = path => join(world.server.home, 'inbox', path)

test('a folder arrives whole and the original stays', async () => {
  fill()
  let last
  const result = await copy(connections, world.laptop, world.server, options({ onProgress: p => (last = p) }))
  assert.equal(result.saved, arrived('Photos'))
  assert.ok(big.equals(readFileSync(arrived('Photos/sub/big.bin'))))
  assert.equal(readFileSync(arrived('Photos/nothing')).length, 0)
  assert.ok(existsSync(arrived('Photos/empty')))
  assert.ok(existsSync(join(world.laptop.home, 'Photos/sub/big.bin')))
  assert.deepEqual([last.done, last.total], [big.length, big.length])
  assert.deepEqual(readdirSync(join(world.server.home, 'inbox')), ['Photos'])
})

test('after a lost network only the rest is sent', async () => {
  fill()
  const id = 'abcdefabcdefabcd'
  world.dropAfter = 1_000_000
  await assert.rejects(copy(connections, world.laptop, world.server, options({ id })), /one piece/)
  assert.ok(!existsSync(arrived('Photos')))
  world.requests = []
  await copy(connections, world.laptop, world.server, options({ id }))
  const offset = world.requests.find(r => r.op === 'fetch' && r.path.endsWith('big.bin')).offset
  assert.ok(offset > 0 && offset < big.length, String(offset))
  assert.ok(big.equals(readFileSync(arrived('Photos/sub/big.bin'))))
})

test('cut puts the original in the trash, only after the copy is in place', async () => {
  fill()
  const result = await copy(connections, world.laptop, world.server, options({ cut: true }))
  assert.equal(result.trashed, true)
  assert.ok(!existsSync(join(world.laptop.home, 'Photos')))
  assert.ok(existsSync(join(world.laptop.home, '.local/share/Trash/files/Photos/sub/big.bin')))
  assert.ok(big.equals(readFileSync(arrived('Photos/sub/big.bin'))))
})

test('cut keeps the original when something could not be copied', async () => {
  fill()
  symlinkSync('/etc/hostname', join(world.laptop.home, 'Photos/link'))
  const result = await copy(connections, world.laptop, world.server, options({ cut: true }))
  assert.deepEqual([result.skipped, result.trashed], [['Photos/link'], false])
  assert.ok(existsSync(join(world.laptop.home, 'Photos/sub/big.bin')))
})

test('cut keeps the original when the network drops', async () => {
  fill()
  world.dropAfter = 1_000_000
  await assert.rejects(copy(connections, world.laptop, world.server, options({ cut: true })))
  assert.ok(existsSync(join(world.laptop.home, 'Photos/sub/big.bin')))
  assert.ok(!world.requests.some(r => r.op === 'trash'))
})

test('a copy can get another name, and goes on under it', async () => {
  fill()
  const id = 'abcdefabcdefabcd'
  world.dropAfter = 1_000_000
  await assert.rejects(copy(connections, world.laptop, world.server, options({ id, as: 'Photos 2026-12-26' })))
  const result = await copy(connections, world.laptop, world.server, options({ id, as: 'Photos 2026-12-26' }))
  assert.equal(result.saved, arrived('Photos 2026-12-26'))
  assert.ok(big.equals(readFileSync(arrived('Photos 2026-12-26/sub/big.bin'))))
  assert.ok(existsSync(arrived('Photos 2026-12-26/empty')))
})

test('giving up ends a copy at once, and the rest can follow later', async () => {
  fill()
  const id = 'abcdefabcdefabcd', controller = new AbortController()
  Object.assign(world, { dropAfter: 1_000_000, hang: true })
  const onProgress = ({ done }) => done >= 900_000 && controller.abort(new Error('Paused'))
  await assert.rejects(copy(connections, world.laptop, world.server, options({ id, signal: controller.signal, onProgress })), /Paused/)
  await copy(connections, world.laptop, world.server, options({ id }))
  assert.ok(big.equals(readFileSync(arrived('Photos/sub/big.bin'))))
})
