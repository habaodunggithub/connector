// The QR code of a pairing code. The same few lines as in host/manage.py: versions 1 to 5 at the
// lowest error correction, which is one block of up to 106 bytes.
const ROOM = [17, 32, 53, 78, 106]
const BLOCKS = [[19, 7], [34, 10], [55, 15], [80, 20], [108, 26]]

/** Rows of true for dark and false for light. */
export function qr(text) {
  const data = [...new TextEncoder().encode(text)]
  const version = ROOM.findIndex(room => data.length <= room) + 1
  const [words, checks] = BLOCKS[version - 1]
  const byte = n => n.toString(2).padStart(8, '0')
  let bits = '0100' + [data.length, ...data].map(byte).join('') + '0000'
  bits += '0'.repeat((8 - bits.length % 8) % 8)
  const body = bits.match(/.{8}/g).map(part => parseInt(part, 2))
  for (let i = 0; body.length < words; i++) body.push(i % 2 ? 0x11 : 0xec)

  // Reed-Solomon over GF(256)
  const power = [1]
  while (power.length < 255) power.push((power.at(-1) << 1) ^ (power.at(-1) & 0x80 ? 0x11d : 0))
  const log = new Map(power.map((value, i) => [value, i]))
  const times = (a, b) => (a && b ? power[(log.get(a) + log.get(b)) % 255] : 0)
  let divisor = [1]
  for (let i = 0; i < checks; i++) divisor = [...divisor, 0].map((a, k) => a ^ times(k ? divisor[k - 1] : 0, power[i]))
  const rest = [...body, ...Array(checks).fill(0)]
  for (let i = 0; i < words; i++) {
    const lead = rest[i]
    divisor.forEach((d, k) => { rest[i + k] ^= times(d, lead) })
  }
  const stream = [...body, ...rest.slice(words)].map(byte).join('') + '0'.repeat(7)

  const size = 17 + 4 * version
  const grid = Array.from({ length: size }, () => Array(size).fill(null))
  const square = (row, col, radius, dark) => {
    for (let r = -radius; r <= radius; r++) for (let c = -radius; c <= radius; c++)
      if (row + r >= 0 && row + r < size && col + c >= 0 && col + c < size) grid[row + r][col + c] = dark.includes(Math.max(Math.abs(r), Math.abs(c)))
  }
  for (const [row, col] of [[3, 3], [3, size - 4], [size - 4, 3]]) square(row, col, 4, [0, 1, 3])
  if (version > 1) square(size - 7, size - 7, 2, [0, 2])
  for (let i = 8; i < size - 8; i++) grid[6][i] = grid[i][6] = i % 2 === 0
  // Format: lowest correction, mask 0.
  for (let i = 0; i < 15; i++) {
    const bit = !!(0b111011111000100 >> i & 1)
    grid[i < 6 ? i : i < 8 ? i + 1 : size - 15 + i][8] = bit
    grid[8][i < 8 ? size - 1 - i : i === 8 ? 7 : 14 - i] = bit
  }
  grid[size - 8][8] = true
  let place = 0
  let up = true
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--
    for (let step = 0; step < size; step++) {
      const row = up ? size - 1 - step : step
      for (const col of [right, right - 1]) if (grid[row][col] === null) grid[row][col] = (stream[place++] === '1') !== ((row + col) % 2 === 0)
    }
    up = !up
  }
  return grid
}

/** The code as a picture: black on white in any theme, with the quiet edge that cameras need. */
export function picture(text) {
  const grid = qr(text)
  const size = grid.length + 8
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const pen = canvas.getContext('2d')
  pen.fillStyle = '#fff'
  pen.fillRect(0, 0, size, size)
  pen.fillStyle = '#000'
  grid.forEach((row, y) => row.forEach((dark, x) => dark && pen.fillRect(x + 4, y + 4, 1, 1)))
  return canvas
}
