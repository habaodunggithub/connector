// The heavy reading, beside the page so that it stays quick: spreadsheets, Parquet, and the photos of an iPhone.
import { parquetMetadataAsync, parquetReadObjects, parquetSchema } from 'hyparquet'
import { compressors } from 'hyparquet-compressors'
import libheif from 'libheif-js/wasm-bundle.js'
import { read, SSF, utils } from 'xlsx'

async function photo({ bytes }) {
  const decoder = new libheif.HeifDecoder()
  const images = decoder.decode(new Uint8Array(bytes))
  if (!images.length) throw new Error('This picture could not be read. It may be damaged.')
  const image = images.find(item => item.is_primary?.()) || images[0]
  const width = image.get_width()
  const height = image.get_height()
  const canvas = new ImageData(width, height)
  await new Promise((resolve, reject) => image.display(canvas, done =>
    (done ? resolve() : reject(new Error('This picture could not be read. It may be damaged.')))))
  images.forEach(item => item.free?.())
  return createImageBitmap(canvas)
}

/** The spreadsheet that is open. With `edit` it stays here, to tell what is in a cell that is being changed. */
let book
function sheets({ bytes, edit = false }) {
  try {
    book = read(bytes, { dense: true, cellFormula: edit, cellNF: edit, sheetStubs: edit, cellHTML: false, cellStyles: false })
  } catch (error) {
    throw new Error(/password|encrypt/i.test(error.message) ? 'This spreadsheet has a password.' : 'This spreadsheet could not be read. ' + error.message)
  }
  const all = book.SheetNames.map(name => {
    const cells = book.Sheets[name]['!data'] || []
    let wide = 0
    const rows = Array.from(cells, line => {
      const row = Array.from(line || [], cell => (!cell || cell.v === undefined ? '' : cell.w ?? utils.format_cell(cell)))
      while (row.length && !row.at(-1)) row.pop()
      wide = Math.max(wide, row.length)
      return row
    })
    while (rows.length && !rows.at(-1).length) rows.pop()
    return { name, rows, columns: Array.from({ length: wide }, (_, i) => utils.encode_col(i)) }
  })
  if (!edit) book = undefined
  return all
}

const cellAt = (sheet, row, column) => book.Sheets[book.SheetNames[sheet]]['!data']?.[row]?.[column]
const at = (sheet, { row, column }) => book.Sheets[book.SheetNames[sheet]]['!merges']?.find(({ s, e }) =>
  s.r <= row && row <= e.r && s.c <= column && column <= e.c && (s.r !== row || s.c !== column))
const isDate = format => typeof format === 'string' && SSF.is_date(format)
const shift = () => (book.Workbook?.WBProps?.date1904 ? 1462 : 0)
const two = n => String(n).padStart(2, '0')

/** What the person edits: the formula or the value itself, not how it is shown. */
function cellInput({ sheet, row, column }) {
  if (book.Sheets[book.SheetNames[sheet]]['!protect']) throw new Error('This sheet is protected. It can be changed in Excel.')
  if (at(sheet, { row, column })) throw new Error('This cell is part of a merged one. Change the first cell of it.')
  const cell = cellAt(sheet, row, column)
  if (cell?.F) throw new Error('This formula fills several cells. It can be changed in Excel.')
  if (!cell || (cell.v === undefined && !cell.f)) return ''
  if (cell.f) return '=' + cell.f
  if (cell.t === 'b') return cell.v ? 'TRUE' : 'FALSE'
  if (cell.t !== 'n') return String(cell.t === 'e' ? cell.w : cell.v)
  if (isDate(cell.z)) {
    const { y, m, d, H, M, S } = SSF.parse_date_code(cell.v + shift())
    const time = H || M || S ? two(H) + ':' + two(M) + (S ? ':' + two(S) : '') : ''
    return cell.v < 1 ? time || '00:00' : [y + '-' + two(m) + '-' + two(d), time].filter(Boolean).join(' ')
  }
  return /%/.test(cell.z) ? +(cell.v * 100).toPrecision(14) + '%' : String(cell.v)
}

function dateOf(text) {
  const [, y, m, d, H, M, S] = /^(?:(\d{4})-(\d\d?)-(\d\d?))?(?:(?:^|[ T])(\d\d?):(\d\d)(?::(\d\d))?)?$/.exec(text) || []
  if (y === undefined && H === undefined) return null
  if (H > 23 || M > 59 || S > 59) return null
  let days = 0
  if (y !== undefined) {
    const date = new Date(Date.UTC(y, m - 1, d))
    if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== +d) return null
    days = date / 864e5 + 25569 - shift()
    if (days < 61) return null // Excel counts a day that never was.
  }
  return days + ((H || 0) * 3600 + (M || 0) * 60 + +(S || 0)) / 86400
}

/** What was typed, as Excel would take it: { kind, value }, for each of `edits` ({ sheet, row, column, text }). */
function typed({ edits }) {
  const changed = new Set(edits.map(({ sheet, row, column }) => sheet + ':' + row + ':' + column))
  return edits.map(({ sheet, row, column, text }) => {
    let above = row
    // A new cell looks like the one above it, but not like the head of the table.
    while (!cellAt(sheet, above, column) && above > 1 && (above === row || changed.has(sheet + ':' + above + ':' + column))) above--
    const format = above > 0 || row === 0 ? cellAt(sheet, above, column)?.z : undefined
    if (!text) return { kind: 'blank' }
    if (format === '@') return { kind: 'text', value: text }
    if (text[0] === "'") return { kind: 'text', value: text.slice(1) }
    if (text[0] === '=' && text.length > 1) return { kind: 'formula', value: text.slice(1) }
    if (isDate(format)) {
      const date = dateOf(text.trim())
      if (date !== null) return { kind: 'number', value: date }
    }
    const number = /^(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?)(%?)$/i.exec(text.trim())
    // Longer ones are the numbers of accounts and the like. Excel would round them.
    if (number && (!number[2] || /%/.test(format)) && text.replace(/\D/g, '').length <= 15) return { kind: 'number', value: number[2] ? +(number[1] / 100).toPrecision(15) : +number[1] }
    if (/^(true|false)$/i.test(text)) return { kind: 'truth', value: /true/i.test(text) }
    return { kind: 'text', value: text }
  })
}

/** The formulas of cells that share one, each written out: a list for each sheet of [reference, formula]. */
function formulas({ cells }) {
  return cells.map(({ sheet, reference }) => {
    const { r, c } = utils.decode_cell(reference)
    return cellAt(sheet, r, c)?.f
  })
}

/** What LibreOffice worked out for `cells` ({ sheet, reference }). */
function results({ bytes, cells }) {
  const done = read(bytes, { dense: true, cellHTML: false, cellText: false })
  return cells.map(({ sheet, reference }) => {
    const { r, c } = utils.decode_cell(reference)
    const cell = done.Sheets[done.SheetNames[sheet]]?.['!data']?.[r]?.[c]
    return cell && cell.v !== undefined ? { type: cell.t, value: cell.t === 'e' ? utils.format_cell(cell) : cell.v } : null
  })
}

/* Parquet: the end of the file tells where everything is, and only the rows in view are read. */

const BLOCK = 1000 // rows
let parquet

/** The page reads the file, because the WebView of Android does not let a worker do it. */
const pieces = new Map()
let wanted = 0
function piece(start, end) {
  return new Promise((resolve, reject) => {
    pieces.set(++wanted, { resolve, reject })
    postMessage({ piece: wanted, start, end })
  })
}

const typeOf = ({ type, logical_type: logical, converted_type: converted }) =>
  (logical?.type || converted || type || 'group').toLowerCase().replaceAll('_', ' ')

const plain = (key, value) => (typeof value === 'bigint' ? (Number.isSafeInteger(Number(value)) ? Number(value) : String(value))
  : value instanceof Uint8Array ? `<${value.length} bytes>` : value)
function written(value, type) {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return isNaN(value) ? 'Invalid date' : type === 'date' ? value.toISOString().slice(0, 10) : value.toISOString().replace('T', ' ').replace(/(\.000)?Z$/, '')
  if (value instanceof Uint8Array) return `<${value.length} bytes>`
  return typeof value === 'object' ? JSON.stringify(value, plain) : String(value)
}

async function parquetOpen({ size }) {
  const kept = new Map()
  const file = {
    byteLength: size,
    slice(start, end = size) {
      if (start < 0) start += size
      const key = start + '-' + end
      const known = kept.get(key)
      if (known) {
        kept.delete(key)
        kept.set(key, known)
        return known.bytes
      }
      const bytes = piece(start, end)
      bytes.catch(() => kept.delete(key))
      kept.set(key, { bytes, size: end - start })
      // The last ones used stay, up to 256 MB, because neighbouring rows need the same ones.
      let total = [...kept.values()].reduce((sum, item) => sum + item.size, 0)
      for (const [old, item] of kept) {
        if (total <= 256 << 20 || old === key) break
        kept.delete(old)
        total -= item.size
      }
      return bytes
    },
  }
  const metadata = await parquetMetadataAsync(file)
  parquet = { file, metadata, blocks: new Map() }
  const columns = parquetSchema(metadata).children.map(({ element }) => ({ name: element.name, note: typeOf(element) }))
  parquet.columns = columns
  return { columns, count: Number(metadata.num_rows) }
}

function block(index) {
  const { file, metadata, blocks, columns } = parquet
  if (!blocks.has(index)) {
    const rowStart = index * BLOCK
    const work = parquetReadObjects({ file, metadata, compressors, columns: columns.slice(0, 300).map(column => column.name), rowStart,
      rowEnd: Math.min(Number(metadata.num_rows), rowStart + BLOCK), useOffsetIndex: true })
      .then(rows => rows.map(row => columns.map(({ name, note }) => written(row[name], note))))
    work.catch(() => blocks.delete(index))
    blocks.set(index, work)
    if (blocks.size > 40) blocks.delete(blocks.keys().next().value)
  }
  return blocks.get(index)
}

async function parquetRows({ start, end }) {
  const from = Math.floor(start / BLOCK)
  const parts = await Promise.all(Array.from({ length: Math.ceil(end / BLOCK) - from }, (_, i) => block(from + i)))
  return parts.flat().slice(start - from * BLOCK, end - from * BLOCK)
}

const jobs = { photo, sheets, cellInput, typed, formulas, results, parquetOpen, parquetRows }
addEventListener('message', async ({ data: { id, job, ...values } }) => {
  if (values.piece) {
    const { resolve, reject } = pieces.get(values.piece)
    pieces.delete(values.piece)
    return values.bytes ? resolve(values.bytes) : reject(new Error(values.error))
  }
  try {
    const result = await jobs[job](values)
    postMessage({ id, result }, result instanceof ImageBitmap ? [result] : [])
  } catch (error) {
    postMessage({ id, error: error.message || String(error) })
  }
})
