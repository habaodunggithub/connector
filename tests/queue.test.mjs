// Run with: node --test tests/queue.test.mjs
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { connections, world } from './machines.mjs'

const require = createRequire(import.meta.url)
const { copy, discard } = require('../desktop/transfer.cjs')
const { Queue } = require('../desktop/queue.cjs')

const big = randomBytes(3_000_000)
const inbox = (...path) => join(world.server.home, 'inbox', ...path)

/** A queue, and a way to wait until what it tells is as the test wants it. */
function start(extra = {}) {
  let look = () => {}
  const queue = new Queue({
    file: join(world.root, 'transfers.json'), copy, discard, connections,
    host: id => { if (!world[id]) throw new Error('Select a paired machine.'); return world[id] },
    prepare: async host => join(host.home, 'inbox'),
    onChange: () => look(), ...extra,
  })
  world.open.push(queue)
  const until = (ready, what) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Never came: ' + what + ' ' + JSON.stringify(queue.list()))), 8000)
    look = () => { if (ready(queue.list())) { clearTimeout(timer); resolve(queue.list()) } }
    look()
  })
  return { queue, until }
}
const photos = (extra = {}) => ({ from: 'laptop', to: 'server', path: join(world.laptop.home, 'Photos'), folder: inbox(), name: 'Photos', directory: true, ...extra })
const fill = () => writeFileSync(join(world.laptop.home, 'Photos/sub/big.bin'), big)

test('several copies, and what is told when they are done', async () => {
  fill()
  const { queue, until } = start()
  queue.add([photos(), photos({ path: join(world.laptop.home, 'Photos/sub'), name: 'sub' }), photos()])
  const { finished } = await until(list => !list.jobs.length, 'all done')
  assert.deepEqual(finished.map(item => item.saved).sort(), [inbox('Photos'), inbox('Photos (2)'), inbox('sub')])
  assert.equal(finished[0].skipped, 0)
})

test('pause, close the app, open it again, resume', async () => {
  fill()
  Object.assign(world, { dropAfter: 1_000_000, hang: true })
  const { queue, until } = start()
  const [id] = queue.add([photos()])
  await until(list => list.jobs[0]?.done > 900_000, 'half way')
  queue.pause(id)
  assert.equal(queue.list().jobs[0].state, 'paused')
  queue.close()

  const again = start()
  assert.equal(again.queue.list().jobs[0].state, 'paused')
  world.requests = []
  again.queue.resume(id)
  await again.until(list => !list.jobs.length, 'done')
  assert.ok(big.equals(readFileSync(inbox('Photos/sub/big.bin'))))
  assert.ok(world.requests.find(r => r.op === 'fetch' && r.path.endsWith('big.bin')).offset > 0)
})

test('a lost network is tried again without being asked', async () => {
  fill()
  world.dropAfter = 1_000_000
  const { queue, until } = start()
  queue.add([photos()])
  await until(list => /network/.test(list.jobs[0]?.error), 'waiting')
  await until(list => !list.jobs.length, 'done')
  assert.ok(big.equals(readFileSync(inbox('Photos/sub/big.bin'))))
})

test('an error that waiting cannot mend stops the copy, which can be cancelled', async () => {
  const { queue, until } = start()
  const [id] = queue.add([photos({ path: join(world.laptop.home, 'gone'), name: 'gone' })])
  const { jobs } = await until(list => list.jobs[0]?.state === 'failed', 'failed')
  assert.match(jobs[0].error, /no longer there/)
  await queue.cancel(id)
  assert.deepEqual(queue.list().jobs, [])
})

test('cancel removes what had arrived', async () => {
  fill()
  Object.assign(world, { dropAfter: 1_000_000, hang: true })
  const { queue, until } = start()
  const [id] = queue.add([photos()])
  await until(list => list.jobs[0]?.done > 900_000, 'half way')
  assert.equal(readdirSync(inbox()).length, 1)
  await queue.cancel(id)
  assert.deepEqual(readdirSync(inbox()), [])
  assert.deepEqual(queue.data.leftovers, [])
})

test('a machine with an older helper is named', async () => {
  const old = { open: async () => { throw new Error('The session has changed. Refresh the list.') } }
  const { queue, until } = start({ connections: old })
  queue.add([photos()])
  const { jobs } = await until(list => list.jobs[0]?.state === 'failed', 'failed')
  assert.match(jobs[0].error, /Update Connector on Laptop/)
})

test('a backup gets the date in its name and remembers when it ran', async () => {
  fill()
  const { queue, until } = start()
  queue.addBackup({ from: 'laptop', to: 'server', path: join(world.laptop.home, 'Photos'), name: 'Photos' })
  const [{ id }] = queue.list().backups
  await queue.runBackup(id)
  await assert.rejects(queue.runBackup(id), /already running/)
  const { backups } = await until(list => list.backups[0]?.last, 'backed up')
  assert.match(backups[0].saved, /inbox\/Photos \d{4}-\d\d-\d\d$/)
  assert.ok(existsSync(join(backups[0].saved, 'sub/big.bin')))
})
