// The load of a processor since the page was opened, newest at the right. Only numbers go into this markup.
const smooth = (list, x) => {
  const i = Math.min(list.length - 2, Math.floor(x))
  const [a, b, c, d] = [-1, 0, 1, 2].map(k => list[Math.min(list.length - 1, Math.max(0, i + k))])
  const t = x - i
  return b + .5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
}
const shiver = i => (Math.sin(i * 127.1) * 43758.5453 % 1) // the same for the same place, so a line that did not change stands still

/** `room` is how many values fit. The ASCII theme shows a scope: the load, and behind it, fainter, its running average. */
export function trace(values, room) {
  const n = values.length
  if (n < 3) return ''
  const place = i => (100 * (i + room - n) / (room - 1)).toFixed(2)
  const open = '<svg class="trace" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">'
  if (document.documentElement.dataset.theme !== 'ascii') {
    const points = values.map((v, i) => place(i) + ' ' + (98 - .96 * Math.min(100, v)).toFixed(1))
    return `${open}<path class="area" d="M${place(0)} 100L${points.join('L')}V100Z"/><path class="line" d="M${points.join('L')}"/></svg>`
  }
  const near = values.map((_, i) => [1, 2, 3, 2, 1].reduce((sum, w, k) => sum + w * values[Math.min(n - 1, Math.max(0, i + k - 2))], 0) / 9)
  let last = values[0]
  const past = values.map(v => (last += (v - last) * .16))
  // As the curve of the page: a quiet computer still shows how it moves.
  const top = Math.max(25, ...near) * 1.15
  const wave = (list, seed) => Array.from({ length: (n - 1) * 3 + 1 }, (_, i) =>
    place(i / 3) + ' ' + (96 - 92 * Math.max(0, smooth(list, i / 3)) / top + 1.7 * shiver(i + seed)).toFixed(1)).join('L')
  return `${open}<path class="past" d="M${wave(past, 900)}"/><path class="line" d="M${wave(near, 1)}"/></svg>`
}
