// tmux captures (text with SGR colours) as HTML that looks like xterm's own rows.
import { esc } from './dom.js'

const BASE =
  '2e3436 cc0000 4e9a06 c4a000 3465a4 75507b 06989a d3d7cf 555753 ef2929 8ae234 fce94f 729fcf ad7fa8 34e2e2 eeeeec'
    .split(' ')
    .map((c) => '#' + c)
const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']
NAMES.push(...NAMES.map((name) => 'bright' + name[0].toUpperCase() + name.slice(1)))
function indexed(n, theme) {
  if (n < 16) return theme[NAMES[n]] || BASE[n]
  if (n > 231) return `rgb(${Array(3).fill(8 + (n - 232) * 10)})`
  const level = (v) => (v ? 55 + v * 40 : 0)
  n -= 16
  return `rgb(${level(Math.floor(n / 36))},${level(Math.floor(n / 6) % 6)},${level(n % 6)})`
}

const PLAIN = { fg: null, bg: null, bold: 0, dim: 0, italic: 0, under: 0, inverse: 0, strike: 0, hide: 0 }
function sgr(style, params) {
  // Colon groups (4:3, 38:2::r:g:b) are one attribute; semicolons separate them.
  const parts = params.split(';')
  const s = { ...style }
  for (let i = 0; i < parts.length; i++) {
    const sub = parts[i].split(':')
    const n = Number(sub[0])
    if (n === 38 || n === 48) {
      const args = sub.length > 1 ? sub.slice(1) : parts.slice(i + 1)
      let colour = null
      if (args[0] === '5') colour = Number(args[1])
      else if (args[0] === '2') colour = `rgb(${sub.length > 1 ? args.slice(-3) : args.slice(1, 4)})`
      if (sub.length === 1) i += args[0] === '5' ? 2 : 4
      s[n === 38 ? 'fg' : 'bg'] = colour
    } else if (n === 0) Object.assign(s, PLAIN)
    else if (n === 1) s.bold = 1
    else if (n === 2) s.dim = 1
    else if (n === 3) s.italic = 1
    else if (n === 4) s.under = sub[1] === '0' ? 0 : 1
    else if (n === 7) s.inverse = 1
    else if (n === 8) s.hide = 1
    else if (n === 9) s.strike = 1
    else if (n === 22) s.bold = s.dim = 0
    else if (n === 23) s.italic = 0
    else if (n === 24) s.under = 0
    else if (n === 27) s.inverse = 0
    else if (n === 28) s.hide = 0
    else if (n === 29) s.strike = 0
    else if (n >= 30 && n <= 37) s.fg = n - 30
    else if (n === 39) s.fg = null
    else if (n >= 40 && n <= 47) s.bg = n - 40
    else if (n === 49) s.bg = null
    else if (n >= 90 && n <= 97) s.fg = n - 82
    else if (n >= 100 && n <= 107) s.bg = n - 92
  }
  return s
}

function css(s, theme) {
  const colour = (c) => (typeof c === 'number' ? indexed(c, theme) : c)
  let fg = colour(s.bold && typeof s.fg === 'number' && s.fg < 8 ? s.fg + 8 : s.fg),
    bg = colour(s.bg)
  if (s.inverse) [fg, bg] = [bg || theme.background, fg || theme.foreground]
  const line = [s.under && 'underline', s.strike && 'line-through'].filter(Boolean).join(' ')
  return (
    (fg ? `color:${fg};` : '') +
    (bg ? `background:${bg};` : '') +
    (s.bold ? 'font-weight:700;' : '') +
    (s.dim ? 'opacity:.5;' : '') +
    (s.italic ? 'font-style:italic;' : '') +
    (line ? `text-decoration:${line};` : '') +
    (s.hide ? 'visibility:hidden;' : '')
  )
}

// The alternate character set old programs draw boxes with.
const BOXES = { j: '┘', k: '┐', l: '┌', m: '└', n: '┼', q: '─', t: '├', u: '┤', v: '┴', w: '┬', x: '│', a: '▒', '`': '◆', '~': '·' }
const clean = (text) =>
  text
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '') // hyperlinks
    .replace(/\x0e([^\x0f]*)\x0f?/g, (_, t) => t.replace(/[^\x1b]/g, (c) => BOXES[c] || c))
const CODE = /\x1b\[([\d;:]*)m/g

export const plain = (text) => text.replace(CODE, '')

/** Splits a capture into blocks of lines. Each can be turned into HTML on its own, in any order. */
export function blocks(capture, size) {
  const lines = clean(capture).replace(/\n$/, '').split('\n')
  const list = []
  let style = PLAIN
  for (let i = 0; i < lines.length; i += size) {
    const text = lines.slice(i, i + size).join('\n')
    list.push({ text, style, count: Math.min(size, lines.length - i) })
    // Colours carry over line ends, so note the state each block starts in.
    for (const m of text.matchAll(CODE)) style = sgr(style, m[1])
  }
  return { list, count: lines.length }
}
export function html({ text, style }, theme) {
  let out = '',
    at = 0,
    look = css(style, theme)
  const put = (t) => {
    if (t) out += look ? `<span style="${look}">${esc(t)}</span>` : esc(t)
  }
  for (const m of text.matchAll(CODE)) {
    put(text.slice(at, m.index))
    at = m.index + m[0].length
    style = sgr(style, m[1])
    look = css(style, theme)
  }
  put(text.slice(at))
  return out
}
