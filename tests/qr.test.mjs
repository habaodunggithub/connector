// The code that a phone shows is read by the camera of another phone, which uses jsQR.
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'
import jsQR from 'jsqr'
import { qr } from '../ui/qr.js'

const CODES = ['connector:100.64.0.2:41234/BCGH-KLMN-PQTV-3479', 'connector:100.127.255.254:65535/ZZZZ-YYYY-XXXX-WWWW', 'a', 'x'.repeat(17), 'y'.repeat(78), 'z'.repeat(106)]

test('a camera reads every size of code', () => {
  for (const text of CODES) {
    const grid = qr(text), side = (grid.length + 8) * 4
    const pixels = new Uint8ClampedArray(side * side * 4).fill(255)
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++)
      if (grid[(y >> 2) - 4]?.[(x >> 2) - 4]) pixels.fill(0, (y * side + x) * 4, (y * side + x) * 4 + 3)
    assert.equal(jsQR(pixels, side, side)?.data, text)
  }
})

test('it is the code that connector pair draws', () => {
  const python = execFileSync('python3', ['-c', 'import sys, json; sys.path.insert(0, "host"); import manage; print(json.dumps([manage.qr(t.encode()) for t in json.loads(sys.argv[1])]))', JSON.stringify(CODES)])
  assert.deepEqual(CODES.map(qr), JSON.parse(python).map(grid => grid.map(row => row.map(Boolean))))
})
