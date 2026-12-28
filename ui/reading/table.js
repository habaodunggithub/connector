// A table of any length. Only the rows in view are on the page.
import { ChevronLeft, ChevronRight } from 'lucide'
import { message } from 'shell'
import { locale, t } from '../i18n.js'
import { box, element } from '../nodes.js'
import { button, clean, iconButton } from '../parts.js'
import { parseTable, plain } from './text.js'

const HIGH = 28
const PAGE = 400000 // rows; a browser cannot scroll much further than their height
const COLUMNS = 300
const SPARE = { rows: 30, columns: 4 } // empty ones behind a table that can be changed
const PASTED = 20000 // cells
const number = n => n.toLocaleString(locale() === 'vi-VN' ? 'vi' : 'en')

/**
 * `columns`: { name, note }. `rows(start, end)` gives lists of strings, or null for an empty value; it may
 * take its time. `first`: the number of the first row.
 *
 * With `edit` the cells can be changed: `input(row, column)` is what the person gets to edit, or an error
 * that tells why not; `set(row, column, text)` changes it and answers with what takes that back; `size()`
 * is { columns, count } after a change; `name(column)` names an empty column; `touched(changed)` hears about
 * every change. `insert(row)` and `remove(row)` are there when rows can come and go, `head` when row -1,
 * the names of the columns, can be changed, too.
 */
export function table({ columns, count, rows, first = 1, edit }) {
  let shown = []
  let edges = [] // where each column begins
  const head = element('div', 'table-head')
  const body = element('div', 'table-rows')
  const space = box('div', 'table-space', body)
  const scroller = box('div', 'table', head, space)
  const value = element('output', 'table-value')
  const place = element('small')
  const back = iconButton(ChevronLeft, t('Earlier rows'), () => turn(-1))
  const on = iconButton(ChevronRight, t('Later rows'), () => turn(1))
  const add = edit?.insert && button(t('Add row'), () => addRow(), 'chip')
  const drop = edit?.remove && button(t('Delete row'), () => dropRow(), 'chip')
  const foot = box('div', 'table-foot', value, add, drop, place, count > PAGE ? back : null, count > PAGE ? on : null)
  const node = box('div', edit ? 'table-frame editable' : 'table-frame', scroller, foot)
  scroller.tabIndex = 0
  let page = 0
  let drawn = ''
  let asked = 0
  let picked // { row, column }
  let widths
  let field // the cell that is being written in

  const inPage = () => Math.min(PAGE, count - page * PAGE)
  const spare = () => (edit && (page + 1) * PAGE >= count ? SPARE.rows : 0)

  /** Wide enough for what the first rows hold. Columns of numbers stand to the right. */
  function measure(sample) {
    const long = text => (text ? Math.min(60, text.length) : 0)
    widths = columns.slice(0, COLUMNS).map((column, i) => {
      const values = sample.map(row => row[i]).filter(Boolean)
      column.numbers = values.length > 0 && values.every(text => /^-?[\d.,]+(e[+-]?\d+)?%?$/i.test(text))
      return Math.min(380, Math.max(64, 26 + 7.7 * Math.max(long(column.name), long(column.note) * .85, ...values.map(long))))
    })
    drawHead()
  }

  function drawHead() {
    shown = columns.slice(0, COLUMNS)
    for (let i = 0; edit && i < SPARE.columns && shown.length < COLUMNS; i++) shown.push({ name: edit.name?.(shown.length) || '' })
    while (widths.length < shown.length) widths.push(110)
    const all = [28 + 8 * String(first + count).length, ...widths].map(Math.round)
    let edge = 0
    edges = all.map(width => (edge += width))
    scroller.style.setProperty('--columns', all.map(width => width + 'px').join(' '))
    scroller.style.setProperty('--wide', edges.at(-1) + 'px')
    head.replaceChildren(element('span', 'number'), ...shown.map(({ name, note, numbers }, i) => {
      const cell = box('span', numbers ? 'right' : '', element('b', '', name), note ? element('small', '', note) : null)
      cell.title = [name, note].filter(Boolean).join(' · ')
      cell.full = name
      if (edit?.head && picked?.row === -1 && picked.column === i) cell.classList.add('picked')
      return cell
    }))
  }

  function line(row, index) {
    return box('div', index % 2 ? 'table-row odd' : 'table-row', element('span', 'number', index < count ? number(first + index) : ''),
      ...shown.map((column, i) => {
        const text = row?.[i]
        const cell = element('span', column.numbers ? 'right' : '', text === null ? 'null' : (text || '').slice(0, 300))
        if (text === null) cell.classList.add('nothing')
        if (picked?.row === index && picked.column === i) cell.classList.add('picked')
        cell.full = text
        return cell
      }))
  }

  async function draw() {
    const seen = Math.ceil(scroller.clientHeight / HIGH)
    const top = Math.floor(scroller.scrollTop / HIGH)
    const from = Math.max(0, top - 12)
    const to = Math.min(inPage() + spare(), top + seen + 12)
    const wanted = page + ':' + from + ':' + to
    if (wanted === drawn) return
    drawn = wanted
    const mine = ++asked
    const offset = page * PAGE
    let answer = rows(offset + from, Math.min(count, offset + to))
    if (answer instanceof Promise) {
      node.setAttribute('aria-busy', 'true')
      try {
        answer = await answer
      } catch (error) {
        if (mine === asked) {
          drawn = ''
          value.textContent = error.message
        }
        return
      } finally {
        if (mine === asked) node.removeAttribute('aria-busy')
      }
      if (mine !== asked) return
    }
    if (!widths) measure(answer.slice(0, 100))
    body.style.transform = `translateY(${from * HIGH}px)`
    body.replaceChildren(...Array.from({ length: to - from }, (_, i) => line(answer[i], offset + from + i)))
  }
  const redraw = () => {
    drawn = ''
    return draw()
  }

  function describe() {
    const from = page * PAGE
    space.style.height = (inPage() + spare()) * HIGH + 'px'
    const wide = t(columns.length === 1 ? '{n} column' : '{n} columns', { n: number(columns.length) })
    const long = t(count === 1 ? '{n} row' : '{n} rows', { n: number(count) })
    place.textContent = (count > PAGE ? t('{part} of {whole}', { part: number(first + from) + '–' + number(first + from + inPage() - 1), whole: long }) : long) + ' · ' +
      (columns.length > COLUMNS ? t('first {part} of {whole}', { part: COLUMNS, whole: wide }) : wide)
    back.disabled = !page
    on.disabled = (page + 1) * PAGE >= count
  }
  function open(next) {
    finish()
    page = next
    describe()
    scroller.scrollTop = 0
    return redraw()
  }
  const turn = step => open(page + step)

  let waiting
  scroller.addEventListener('scroll', () => {
    // While the bar is being dragged, rows that have to be fetched wait for it to rest.
    clearTimeout(waiting)
    if (rows.near === undefined || rows.near(page * PAGE + scroller.scrollTop / HIGH)) draw()
    else waiting = setTimeout(draw, 90)
  }, { passive: true })

  /* Choosing a cell */

  const cellOf = ({ row, column }) => (row < 0 ? head
    : [...body.children].find((_, i) => page * PAGE + parseInt(drawn.split(':')[1]) + i === row))?.children[column + 1]
  function pick(row, column) {
    for (const cell of node.querySelectorAll('.picked')) cell.classList.remove('picked')
    picked = { row, column }
    if (row >= 0) {
      const top = (row - page * PAGE) * HIGH
      const high = scroller.clientHeight - head.offsetHeight
      if (top < scroller.scrollTop) scroller.scrollTop = top
      else if (top + HIGH > scroller.scrollTop + high) scroller.scrollTop = top + HIGH - high
    }
    if (edges[column] - edges[0] < scroller.scrollLeft) scroller.scrollLeft = edges[column] - edges[0]
    else if (edges[column + 1] > scroller.scrollLeft + scroller.clientWidth) scroller.scrollLeft = edges[column + 1] - scroller.clientWidth
    draw()
    const cell = cellOf(picked)
    cell?.classList.add('picked')
    value.textContent = cell?.full ?? ''
    if (drop) drop.disabled = row < 0 || row >= count
  }
  if (drop) drop.disabled = true
  const at = event => {
    const cell = event.target.closest('.table-row > span, .table-head > span')
    if (!cell || cell.classList.contains('number')) return null
    const column = [...cell.parentNode.children].indexOf(cell) - 1
    if (head.contains(cell)) return edit?.head ? { row: -1, column } : null
    return { row: page * PAGE + parseInt(drawn.split(':')[1]) + [...body.children].indexOf(cell.parentNode), column }
  }
  scroller.addEventListener('click', event => {
    const found = event.target !== field && !String(getSelection()) && at(event)
    if (found) pick(found.row, found.column)
  })
  scroller.addEventListener('dblclick', event => {
    if (!edit || event.target === field || !at(event)) return
    getSelection().removeAllRanges()
    write()
  })
  scroller.addEventListener('copy', event => {
    if (!picked || field || String(getSelection())) return
    event.preventDefault()
    event.clipboardData.setData('text/plain', cellOf(picked)?.full ?? '')
  })

  /* Changing cells */

  const done = []
  let undone = []
  let saved = 0 // how many changes the file has; -1 when it has some that were taken back and are lost
  function report() {
    ;({ columns, count } = edit.size())
    if (!widths) measure([])
    else drawHead()
    describe()
    redraw()
    if (picked) pick(Math.min(picked.row, count + spare() - 1), picked.column)
    edit.touched(done.length !== saved)
  }
  /** `work` makes a change and answers with what takes it back. */
  function change(work) {
    done.push({ work, undo: work() })
    if (saved > done.length - 1) saved = -1
    undone = []
    report()
  }
  function undo() {
    const last = done.pop()
    if (!last) return
    last.undo()
    undone.push(last.work)
    report()
  }
  function redo() {
    const work = undone.pop()
    if (!work) return
    done.push({ work, undo: work() })
    report()
  }
  const several = works => () => {
    const undos = works.map(work => work())
    return () => undos.reverse().forEach(undo => undo())
  }
  const setter = (row, column, text) => () => edit.set(row, column, text)

  function addRow() {
    finish()
    const row = picked && picked.row < count ? picked.row + 1 : count
    change(() => edit.insert(row))
    if ((page + 1) * PAGE > row) pick(row, picked?.column || 0)
    scroller.focus({ preventScroll: true })
  }
  function dropRow() {
    finish()
    const { row } = picked
    change(() => edit.remove(row))
    scroller.focus({ preventScroll: true })
  }

  /** Opens the chosen cell. With `fresh` what the person is typing takes the place of what is there. */
  async function write(fresh = false) {
    if (field || !picked) return
    const { row, column } = picked
    const cell = field = Object.assign(element('textarea', 'table-field'), { rows: 1, spellcheck: false })
    cell.setAttribute('aria-label', t('Value of the cell'))
    cell.style.left = edges[column] + 'px'
    cell.style.minWidth = widths[column] + 'px'
    if (row >= 0) cell.style.top = (row - page * PAGE) * HIGH + 'px'
    ;(row < 0 ? head : space).append(cell)
    cell.focus({ preventScroll: true })
    let old = ''
    try {
      old = await edit.input(row, column)
    } catch (error) {
      if (field === cell) stop()
      return message(clean(error.message), true)
    }
    if (field !== cell) return
    if (!fresh) {
      cell.value = old
      cell.setSelectionRange(cell.value.length, cell.value.length)
    }
    cell.old = plain(old)
    cell.addEventListener('blur', () => finish())
  }
  function stop() {
    const cell = field
    field = undefined
    cell?.remove()
  }
  /** Takes over what was typed. */
  function finish(down = 0, right = 0) {
    if (!field) return
    const { value: text, old } = field
    const { row, column } = picked
    stop()
    if (old !== undefined && text !== old) change(setter(row, column, text))
    if (down || right) {
      pick(Math.min(count + spare() - 1, Math.max(edit.head ? -1 : 0, row + down)), Math.min(shown.length - 1, Math.max(0, column + right)))
      scroller.focus({ preventScroll: true })
    }
  }
  async function paste(text) {
    const cells = parseTable(plain(text), '\t')
    const { row, column } = picked
    const works = []
    if (cells.reduce((sum, line) => sum + line.length, 0) > PASTED) return message(t('That is too much to paste at once.'), true)
    try {
      for (const [i, line] of cells.entries()) {
        for (const [k, cell] of line.entries()) {
          await edit.input(row + i, column + k)
          works.push(setter(row + i, column + k, cell))
        }
      }
    } catch (error) {
      return message(clean(error.message), true)
    }
    if (works.length) change(several(works))
  }
  scroller.addEventListener('paste', event => {
    if (!edit || field || !picked) return
    event.preventDefault()
    paste(event.clipboardData.getData('text/plain'))
  })

  const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
  scroller.addEventListener('keydown', event => {
    const { key } = event
    const take = () => {
      event.preventDefault()
      event.stopPropagation()
    }
    if (field) {
      if (event.isComposing) return
      if (key === 'Escape') {
        take()
        stop()
        scroller.focus({ preventScroll: true })
      } else if (key === 'Enter' && event.altKey) {
        take()
        document.execCommand('insertText', false, '\n')
      } else if (key === 'Enter') {
        take()
        finish(event.shiftKey ? -1 : 1)
      } else if (key === 'Tab') {
        take()
        finish(0, event.shiftKey ? -1 : 1)
      }
      return
    }
    const command = event.ctrlKey || event.metaKey
    if (edit && command && key.toLowerCase() === 'z') {
      take()
      return event.shiftKey ? redo() : undo()
    }
    if (edit && command && key.toLowerCase() === 'y') {
      take()
      return redo()
    }
    if (!picked || command || event.altKey) return
    if (moves[key]) {
      take()
      const [down, right] = moves[key]
      const top = page * PAGE
      const row = Math.min(top + inPage() + spare() - 1, Math.max(edit?.head && !page ? -1 : top, picked.row + down))
      return pick(row, Math.min(shown.length - 1, Math.max(0, picked.column + right)))
    }
    if (!edit) return
    if (key === 'Enter' || key === 'F2') {
      take()
      write()
    } else if (key === 'Tab') {
      take()
      pick(picked.row, Math.min(shown.length - 1, Math.max(0, picked.column + (event.shiftKey ? -1 : 1))))
    } else if (key === 'Delete' || key === 'Backspace') {
      take()
      if (cellOf(picked)?.full) paste('""')
    } else if (key.length === 1 || key === 'Process') {
      event.stopPropagation()
      write(true) // The letter itself goes into the field, which has the keyboard now.
    }
  })

  new ResizeObserver(() => { if (scroller.clientHeight) draw() }).observe(scroller)
  /** For the one who shows it. */
  node.table = {
    finish,
    /** The file has all changes up to now, or up to `mark`. */
    mark: () => done.length,
    saved(mark) {
      saved = mark
      edit.touched(done.length !== saved)
    },
    where: () => ({ picked, page, top: scroller.scrollTop, left: scroller.scrollLeft }),
    async go(where) {
      if (where.page) await open(where.page)
      scroller.scrollTop = where.top
      scroller.scrollLeft = where.left
      await redraw()
      if (where.picked) pick(where.picked.row, where.picked.column)
    },
  }
  open(0)
  return node
}
