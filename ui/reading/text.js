// Text, JSON and tables of text. They are read from the start, and the rest only when it is asked for.
import { element } from '../nodes.js'

/** How a text is written: { name, mark }, where `mark` says that it begins with a byte order mark. */
export function encoding(bytes, whole) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { name: 'utf-16le', mark: true }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { name: 'utf-16be', mark: true }
  try {
    // A cut may fall inside a letter, so the last one may be missing.
    new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: !whole })
    return { name: 'utf-8', mark: bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf }
  } catch {
    return { name: 'windows-1252', mark: false }
  }
}

export const decode = (bytes, whole) => new TextDecoder(encoding(bytes, whole).name).decode(bytes, { stream: !whole })

/** The bytes of a text, or null when the encoding does not have all of its letters. */
export function encode(text, { name, mark }) {
  if (name === 'utf-8') return new TextEncoder().encode((mark ? '\ufeff' : '') + text)
  if (name === 'windows-1252') {
    const letters = new TextDecoder(name).decode(Uint8Array.from({ length: 256 }, (_, i) => i))
    const codes = new Map([...letters].map((letter, i) => [letter, i]))
    const bytes = new Uint8Array(text.length)
    for (let i = 0; i < text.length; i++) {
      const code = codes.get(text[i])
      if (code === undefined) return null
      bytes[i] = code
    }
    return bytes
  }
  const bytes = new Uint8Array(text.length * 2 + 2)
  const view = new DataView(bytes.buffer)
  view.setUint16(0, 0xfeff, name === 'utf-16le')
  for (let i = 0; i < text.length; i++) view.setUint16(2 + i * 2, text.charCodeAt(i), name === 'utf-16le')
  return bytes
}

/** What most lines of a text end with. */
export function lineEnd(text) {
  const all = text.split('\n').length - 1
  return (text.split('\r\n').length - 1) * 2 > all ? '\r\n' : '\n'
}
/** A field on a page knows only one end of a line. */
export const plain = text => text.replace(/\r\n?/g, '\n')
/** `edited` with the ends of the lines as `original` has them. */
export function mend(original, edited) {
  if (!original.includes('\r')) return edited
  const old = plain(original)
  const most = Math.min(old.length, edited.length)
  let start = 0
  while (start < most && old[start] === edited[start]) start++
  let end = 0
  while (end < most - start && old[old.length - 1 - end] === edited[edited.length - 1 - end]) end++
  /** Where a place in `old` is in `original`. */
  const find = place => {
    let at = 0
    for (let i = 0; i < place; i++) at += original[at] === '\r' && original[at + 1] === '\n' ? 2 : 1
    return at
  }
  return original.slice(0, find(start)) + edited.slice(start, edited.length - end).replaceAll('\n', lineEnd(original)) + original.slice(find(old.length - end))
}

const TOKEN = /"(?:\\.|[^"\\])*"|[{}[\],:]|[^\s{}[\],:"]+/g

/** JSON with a line for each value. The values stay as they are written: parsing would round long numbers. */
export function indent(text) {
  JSON.parse(text) // Says what is wrong with it.
  const tokens = text.match(TOKEN)
  const parts = []
  let depth = 0
  const line = () => '\n' + '  '.repeat(depth)
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token === '{' || token === '[') {
      const empty = tokens[i + 1] === (token === '{' ? '}' : ']')
      if (empty) parts.push(token + tokens[++i])
      else {
        depth++
        parts.push(token, line())
      }
    } else if (token === '}' || token === ']') {
      depth--
      parts.push(line(), token)
    } else if (token === ',') parts.push(token, line())
    else if (token === ':') parts.push(': ')
    else parts.push(token)
  }
  return parts
}

const COLOURED = 60000 // pieces; more of them would make the page slow
export function colour(parts) {
  if (parts.length > COLOURED) return [parts.join('')]
  return parts.map((part, i) => {
    if (part[0] === '"') return element('span', parts[i + 1] === ': ' ? 'key' : 'string', part)
    return /^[-\dtfn]/.test(part) ? element('span', 'value', part) : part
  })
}

/** What stands between the columns: the candidate that the first lines have most of, outside quotes. */
export function separator(text, name) {
  if (/\.(tsv|tab)$/i.test(name)) return '\t'
  const sample = text.slice(0, 20000).split('\n').slice(0, 20).join('\n').replace(/"(?:[^"]|"")*"/g, '')
  const often = mark => sample.split(mark).length
  return [',', ';', '\t', '|'].reduce((best, mark) => (often(mark) > often(best) ? mark : best))
}

/**
 * `whole` is false when the text was cut off: then its last line is not complete. `starts` is filled with
 * the place where each line begins.
 */
export function parseTable(text, mark, whole = true, starts = []) {
  const rows = []
  let row = []
  let at = 0
  const end = text.length
  while (at < end) {
    if (!row.length) starts.push(at)
    let value = ''
    if (text[at] === '"') {
      let from = ++at
      for (;;) {
        const quote = text.indexOf('"', from)
        if (quote < 0) {
          value += text.slice(at)
          at = end
          break
        }
        value += text.slice(at, quote)
        at = from = quote + 1
        if (text[at] !== '"') break
        value += '"'
        at = from = at + 1
      }
    }
    let stop = at
    while (stop < end && text[stop] !== mark && text[stop] !== '\n') stop++
    value += text.slice(at, stop > at && text[stop - 1] === '\r' && text[stop] !== mark ? stop - 1 : stop)
    row.push(value)
    at = stop + 1
    if (stop >= end || text[stop] === '\n') {
      rows.push(row)
      row = []
    } else if (at >= end) row.push('') // The text ends with a separator.
  }
  if (row.length) rows.push(row)
  if (!whole && rows.length > 1) rows.pop()
  return rows
}

/** The fields of one line as they are written, with their quotes. */
export function fields(line, mark) {
  const all = []
  let from = 0
  while (from <= line.length) {
    let at = from
    // Inside quotes two of them stand for a letter, so the field goes on after the second.
    while (line[at] === '"' && (at = line.indexOf('"', at + 1) + 1 || line.length) && line[at] === '"');
    const stop = line.indexOf(mark, at)
    all.push(line.slice(from, stop < 0 ? line.length : stop))
    if (stop < 0) break
    from = stop + 1
  }
  return all
}

export const quote = (value, mark) => (value.includes(mark) || /["\r\n]|^\s|\s$/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value)

/** A table of text that can be changed. Lines that nobody touched are saved as they were written. */
export class TextTable {
  constructor(text, mark) {
    this.starts = []
    this.text = text
    this.mark = mark
    this.lines = parseTable(text, mark, true, this.starts) // the first one holds the names of the columns
    this.old = this.lines.slice()
    this.from = this.lines.map((_, i) => i) // which old line each one was, or -1
    this.wide = this.width = this.lines.reduce((most, line) => Math.max(most, line.length), 0)
    this.even = this.lines.every(line => line.length === this.width)
  }

  /** Each change answers with what takes it back. Line 0 is the first one of the file. */
  set(line, column, value) {
    const { length } = this.lines
    const before = this.lines[line]
    const { width } = this
    while (this.lines.length <= line) {
      this.lines.push([''])
      this.from.push(-1)
    }
    const next = (before || []).slice()
    while (next.length <= column) next.push('')
    next[column] = value
    this.lines[line] = next
    this.width = Math.max(width, next.length)
    return () => {
      this.lines.length = this.from.length = length
      if (before) this.lines[line] = before
      this.width = width
    }
  }

  insert(line) {
    this.lines.splice(line, 0, Array(this.width).fill(''))
    this.from.splice(line, 0, -1)
    return () => {
      this.lines.splice(line, 1)
      this.from.splice(line, 1)
    }
  }

  remove(line) {
    const [cells] = this.lines.splice(line, 1)
    const [from] = this.from.splice(line, 1)
    return () => {
      this.lines.splice(line, 0, cells)
      this.from.splice(line, 0, from)
    }
  }

  toString() {
    const end = lineEnd(this.text)
    const { mark } = this
    // A table with lines of the same length stays one.
    const goal = this.even ? this.width : 0
    const all = this.lines.map((cells, i) => {
      const from = this.from[i]
      const raw = from < 0 ? '' : this.text.slice(this.starts[from], this.starts[from + 1])
      const stop = /\r?\n$/.exec(raw)?.[0] ?? (from < 0 ? end : '')
      if (from >= 0 && cells === this.old[from] && cells.length >= goal) return raw
      const written = from < 0 ? [] : fields(raw.slice(0, raw.length - stop.length), mark)
      const line = cells.map((cell, k) => (from >= 0 && cell === this.old[from][k] ? written[k] ?? '' : quote(cell, mark)))
      while (line.length < goal) line.push('')
      return line.join(mark) + stop
    })
    all.forEach((line, i) => { if (i < all.length - 1 && !line.endsWith('\n')) all[i] += end })
    // The last line ends as it did before.
    if (all.length && this.text && !this.text.endsWith('\n')) all.push(all.pop().replace(/\r?\n$/, ''))
    return all.join('')
  }
}
