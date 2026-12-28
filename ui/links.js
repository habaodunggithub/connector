// What a tap on the terminal points at: a web address, or something that looks like a file.
const BORDER = /[│┃║]/
const STOP = /[\s"'`<>|│┃║]/ // ends every kind of name
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Emoji_Presentation}/u
const URL = /https?:\/\/[^\s"'`<>]+|(?<![\w.-])(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d{2,5}(?:[/?#][^\s"'`<>]*)?/gi
const ROWS = 8 // of one wrapped name, each way

/** A line of text as the cells of a terminal. The second half of a wide letter is ''. */
export function cells(text) {
  const list = []
  for (const letter of text) {
    if (/\p{M}/u.test(letter) && list.length) list[list.length - 1] += letter
    else list.push(...(WIDE.test(letter) ? [letter, ''] : [letter]))
  }
  return list
}

/** Without the punctuation of the sentence around it. */
function trimmed(url) {
  const more = (a, b) => url.split(a).length > url.split(b).length
  for (;;) {
    const last = url.at(-1)
    const extra = /[.,;:!?*]/.test(last) || (last === ')' && more(')', '(')) || (last === ']' && more(']', '['))
    if (!extra) return url
    url = url.slice(0, -1)
  }
}

/** Names worth looking for, from one piece of text. */
function names(text, at) {
  let from = at,
    to = at
  const end = /[()[\]{}=,;]/
  while (from > 0 && !end.test(text[from - 1])) from--
  while (to < text.length && !end.test(text[to])) to++
  return [text, text.slice(from, to)]
    .map((name) =>
      name
        .replace(/^(?:file:\/\/|[@(*]+)/, '')
        .replace(/[.,;:!?)*]+$/, '')
        .replace(/(?::\d+){1,2}$/, ''),
    )
    .filter((name) => !name.includes('://') && (/\.[a-z]\w{0,9}$/i.test(name) || /[\\/][^\\/]+$/.test(name)))
}

/** `row(y)` gives the cells of a row, or nothing outside the screen. */
export function linkAt(row, col, y, cols) {
  const here = row(y)
  if (!here || STOP.test(here[col] ?? ' ')) return
  // Rows wrap between the borders of a table or a pane.
  let left = col,
    right = col
  while (left > 0 && !BORDER.test(here[left - 1] ?? ' ')) left--
  while (right < cols && !BORDER.test(here[right] ?? ' ')) right++
  const before = left > 0 ? 1 : 0, // the space many programs leave next to a border
    after = right < cols ? 1 : 0
  const part = (n) => {
    const line = row(n)
    return line && Array.from({ length: right - left }, (_, i) => line[left + i] ?? ' ')
  }
  const blank = (list) => list.every((c) => c === ' ')
  const back = (list, i) => {
    while (i > 0 && !STOP.test(list[i - 1])) i--
    return i
  }
  const ahead = (list, i) => {
    while (i < list.length && !STOP.test(list[i])) i++
    return i
  }

  const mine = part(y)
  const from = back(mine, col - left),
    to = ahead(mine, col - left)
  const alone = mine.slice(from, to).join('')
  const at = mine.slice(from, col - left).join('').length
  let text = alone,
    spot = at
  for (let n = y - 1, line = mine, start = from; n >= y - ROWS && start <= before && blank(line.slice(0, start)); n--) {
    line = part(n)
    if (!line) break
    let end = line.length
    if (after && line[end - 1] === ' ') end--
    if (!end || STOP.test(line[end - 1])) break
    start = back(line, end)
    const more = line.slice(start, end).join('')
    text = more + text
    spot += more.length
  }
  for (let n = y + 1, line = mine, end = to; n <= y + ROWS && line.length - end <= after && blank(line.slice(end)); n++) {
    line = part(n)
    if (!line) break
    const start = before && line[0] === ' ' ? 1 : 0
    end = ahead(line, start)
    if (end === start) break
    text += line.slice(start, end).join('')
  }

  for (const m of text.matchAll(URL)) {
    const url = trimmed(m[0])
    if (spot >= m.index && spot < m.index + url.length) return { url: /^http/i.test(url) ? url : 'http://' + url }
  }
  const files = [...new Set([...names(text, spot), ...names(alone, at)])]
  if (files.length) return { names: files }
}

/** The port and the rest of an address on the computer itself, or nothing. */
export function onComputer(link) {
  const url = new window.URL(link)
  if (!/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])$/.test(url.hostname)) return
  return { port: Number(url.port) || (url.protocol === 'https:' ? 443 : 80), path: url.pathname + url.search + url.hash }
}
