// Changing cells of an Excel workbook. Only these cells are written anew in its XML: styles, charts and all
// else stay as they are, which no library for spreadsheets would keep.
import { Package, parse, serialize } from './office.js'

const letters = column => (column >= 26 ? letters(Math.floor(column / 26) - 1) : '') + String.fromCharCode(65 + column % 26)
const columnOf = reference => [...reference.replace(/\d+$/, '')].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1
const rowOf = reference => +/\d+$/.exec(reference)[0] - 1
const child = (node, name) => [...node.children].find(item => item.localName === name)
const create = (near, name) => near.ownerDocument.createElementNS(near.namespaceURI, (near.prefix ? near.prefix + ':' : '') + name)

/** The first place in a sorted list whose number is not smaller. */
function find(list, number) {
  let from = 0
  let to = list.length
  while (from < to) {
    const middle = (from + to) >> 1
    if (list[middle].number < number) from = middle + 1
    else to = middle
  }
  return from
}

class Sheet {
  constructor(xml) {
    this.xml = xml
    this.data = child(xml.documentElement, 'sheetData')
    let number = -1
    this.rows = [...this.data.children].filter(node => node.localName === 'row').map(node => {
      number = node.hasAttribute('r') ? node.getAttribute('r') - 1 : number + 1
      return { number, node }
    })
  }

  cellsOf(row) {
    if (row.cells) return row.cells
    let number = -1
    return row.cells = [...row.node.children].filter(node => node.localName === 'c').map(node => {
      number = node.hasAttribute('r') ? columnOf(node.getAttribute('r')) : number + 1
      return { number, node }
    })
  }

  cell(row, column) {
    const line = this.rows[find(this.rows, row)]
    if (line?.number !== row) return null
    const found = this.cellsOf(line)[find(this.cellsOf(line), column)]
    return found?.number === column ? found.node : null
  }

  add(row, column) {
    const place = (list, number, parent, name) => {
      const at = find(list, number)
      if (list[at]?.number === number) return list[at]
      const node = create(this.data, name)
      node.setAttribute('r', name === 'row' ? row + 1 : letters(column) + (row + 1))
      parent.insertBefore(node, list[at]?.node || (list.length ? list.at(-1).node.nextSibling : null))
      list.splice(at, 0, { number, node })
      return list[at]
    }
    const line = place(this.rows, row, this.data, 'row')
    line.node.removeAttribute('spans')
    child(this.xml.documentElement, 'dimension')?.remove() // Both only help to read it faster.
    return place(this.cellsOf(line), column, line.node, 'c').node
  }

  * formulas() {
    for (const row of this.rows) {
      for (const { number, node } of this.cellsOf(row)) if (child(node, 'f')) yield { node, reference: letters(number) + (row.number + 1) }
    }
  }
}

/** Gives a cell a value: { kind, value }. Its style stays. */
function fill(node, { kind, value }) {
  for (const name of ['t', 'cm', 'vm']) node.removeAttribute(name)
  for (const item of [...node.children]) if (item.localName !== 'extLst') item.remove()
  const put = (name, text) => {
    const item = create(node, name)
    item.textContent = text
    node.prepend(item)
    return item
  }
  if (kind === 'number') put('v', value)
  else if (kind === 'truth') {
    node.setAttribute('t', 'b')
    put('v', value ? 1 : 0)
  } else if (kind === 'formula') put('f', value)
  else if (kind === 'text') {
    node.setAttribute('t', 'inlineStr')
    const text = create(node, 't')
    text.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve')
    text.textContent = value
    put('is', '').append(text)
  }
}

function result(node, found) {
  const old = child(node, 'v')
  if (!found) return
  const { type, value } = found
  // A function that LibreOffice does not know is no reason to lose what Excel had worked out.
  if (type === 'e' && old && node.getAttribute('t') !== 'e') return
  if (type === 'n' && old && !node.hasAttribute('t') && Math.abs(old.textContent - value) <= Math.abs(value) * 1e-12) return
  node.removeAttribute('t')
  if (type !== 'n') node.setAttribute('t', { b: 'b', e: 'e' }[type] || 'str')
  const next = old || create(node, 'v')
  next.textContent = type === 'b' ? +value : value
  if (!old) child(node, 'f').after(next)
}

class Book {
  static async open(bytes) {
    const book = new Book()
    book.file = await Package.open(bytes)
    book.path = await book.file.main()
    book.xml = parse(await book.file.read(book.path))
    const links = new Map((await book.file.links(book.path)).map(link => [link.id, link]))
    book.links = [...links.values()]
    book.sheets = [...child(book.xml.documentElement, 'sheets').children].map(sheet =>
      links.get([...sheet.attributes].find(({ localName, prefix }) => localName === 'id' && prefix).value))
    book.open = new Map()
    book.heads = new Map()
    return book
  }

  async sheet(index) {
    if (!this.open.has(index)) this.open.set(index, new Sheet(parse(await this.file.read(this.sheets[index].path))))
    return this.open.get(index)
  }

  /** Says no to a cell that this program cannot change without breaking the workbook. */
  async check(index, row, column) {
    if (this.sheets[index]?.type !== 'worksheet') throw new Error('This sheet can only be changed in Excel.')
    if (!this.heads.has(index)) {
      const tables = (await this.file.links(this.sheets[index].path)).filter(link => link.type === 'table')
      this.heads.set(index, await Promise.all(tables.map(async ({ path }) => {
        const table = parse(await this.file.read(path)).documentElement
        const [start, end] = table.getAttribute('ref').split(':')
        return table.getAttribute('headerRowCount') === '0' ? null : { row: rowOf(start), from: columnOf(start), to: columnOf(end || start) }
      })))
    }
    if (this.heads.get(index).some(head => head && head.row === row && head.from <= column && column <= head.to))
      throw new Error('This cell names a column of an Excel table. It can be changed in Excel.')
  }

  /** `edits`: { sheet, row, column, kind, value }. `formulasOf(cells)` writes out the formulas that cells share. */
  async edit(edits, formulasOf) {
    const shared = new Map()
    for (const { sheet: index, row, column, ...value } of [...edits].sort((a, b) => a.row - b.row)) {
      const sheet = await this.sheet(index)
      let node = sheet.cell(row, column)
      if (!node) {
        if (value.kind === 'blank') continue
        node = sheet.add(row, column)
        const above = row > 1 && sheet.cell(row - 1, column)?.getAttribute('s')
        if (above) node.setAttribute('s', above)
      }
      const formula = child(node, 'f')
      if (formula?.getAttribute('t') === 'dataTable') throw new Error('A cell of a data table can only be changed in Excel.')
      if (formula?.getAttribute('t') === 'shared' && formula.textContent) {
        if (!shared.has(index)) shared.set(index, new Set())
        shared.get(index).add(formula.getAttribute('si'))
      }
      fill(node, value)
    }
    // The others that used the formula of a changed cell get their own.
    for (const [index, numbers] of shared) {
      const cells = [...this.open.get(index).formulas()].filter(({ node }) => {
        const formula = child(node, 'f')
        return formula.getAttribute('t') === 'shared' && numbers.has(formula.getAttribute('si'))
      })
      const texts = await formulasOf(cells.map(({ reference }) => ({ sheet: index, reference })))
      cells.forEach(({ node }, i) => {
        const formula = child(node, 'f')
        for (const name of ['t', 'si', 'ref']) formula.removeAttribute(name)
        formula.textContent = texts[i]
      })
    }
  }

  /** All cells with a formula, as { sheet, reference }. */
  async formulas() {
    this.found = []
    for (let i = 0; i < this.sheets.length; i++) {
      if (this.sheets[i]?.type !== 'worksheet' || !/<(\w+:)?f[\s>/]/.test(await this.file.read(this.sheets[i].path)) && !this.open.has(i)) continue
      for (const cell of (await this.sheet(i)).formulas()) this.found.push({ sheet: i, ...cell })
    }
    return this.found.map(({ sheet, reference }) => ({ sheet, reference }))
  }

  results(list) {
    list.forEach((found, i) => result(this.found[i].node, found))
  }

  /** The workbook. `bare`: without what the formulas gave before, so that LibreOffice works all of them out. */
  async bytes(bare = false) {
    for (const [index, { xml }] of this.open) {
      let copy = xml
      if (bare) {
        copy = xml.cloneNode(true)
        for (const cell of copy.getElementsByTagNameNS('*', 'c')) if (child(cell, 'f')) child(cell, 'v')?.remove()
      }
      this.file.write(this.sheets[index].path, serialize(copy))
    }
    if (this.found?.length) {
      const root = this.xml.documentElement
      let settings = child(root, 'calcPr')
      if (!settings) {
        settings = create(root, 'calcPr')
        ;['definedNames', 'externalReferences', 'functionGroups', 'sheets'].map(name => child(root, name)).find(Boolean).after(settings)
      }
      settings.setAttribute('fullCalcOnLoad', '1')
      this.file.write(this.path, serialize(this.xml))
    }
    await this.dropChain()
    return this.file.bytes(bare)
  }

  /** The order in which Excel worked out the formulas. It makes a new one; an old one that is wrong counts as damage. */
  async dropChain() {
    const chain = this.links.find(link => link.type === 'calcChain')
    if (!chain || !this.file.zip.file(chain.path)) return
    this.file.zip.remove(chain.path)
    const at = this.path.lastIndexOf('/') + 1
    for (const [path, name, value] of [
      [this.path.slice(0, at) + '_rels/' + this.path.slice(at) + '.rels', 'Id', chain.id],
      ['[Content_Types].xml', 'PartName', '/' + chain.path],
    ]) {
      const xml = parse(await this.file.read(path))
      ;[...xml.documentElement.children].find(item => item.getAttribute(name) === value)?.remove()
      this.file.write(path, serialize(xml))
    }
  }
}

globalThis.connectorBook = bytes => Book.open(bytes)
