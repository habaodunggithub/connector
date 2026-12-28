// What each kind of file is shown with. A reader gets the open file (see reading.js), fills its stage and may
// add tools. The heavy ones are loaded when they are first needed.
import { Maximize, Music } from 'lucide'
import { call, message, touch, withKey } from 'shell'
import { t } from '../i18n.js'
import { box, bytes, element, icon } from '../nodes.js'
import { button, clean, iconButton, run } from '../parts.js'
import { isHeic, isText } from './kinds.js'
import { picture } from './picture.js'
import { pinch } from './pinch.js'
import { MB, Source } from './source.js'
import { table } from './table.js'
import { textSize } from './textsize.js'
import { colour, decode, encode, encoding, indent, mend, parseTable, separator, TextTable } from './text.js'

const EDITABLE = 8 * MB // A page with more text to write in gets slow.

const loaded = new Map()
function part(name, style) {
  if (!loaded.has(name)) loaded.set(name, new Promise((resolve, reject) => {
    if (style) document.head.append(Object.assign(element('link'), { rel: 'stylesheet', href: 'reading/' + name + '.css' }))
    const script = Object.assign(element('script'), { src: 'reading/' + name + '.js', onload: resolve })
    script.onerror = () => {
      loaded.delete(name)
      reject(new Error('A part of Connector is missing. Install it again.'))
    }
    document.head.append(script)
  }))
  return loaded.get(name)
}

/** One of a few ways to look at the same thing. */
function choice(label, names, action, first = 0) {
  const group = box('div', 'segment', ...names.map((name, i) => {
    const item = element('button', '', name)
    item.type = 'button'
    item.addEventListener('click', () => { if (action(i) !== false) mark(i) })
    return item
  }))
  const mark = chosen => [...group.children].forEach((item, i) => item.setAttribute('aria-pressed', String(i === chosen)))
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', label)
  mark(first)
  return group
}

export const readers = {
  async picture(view) {
    const { file, source, signal, stage, tools } = view
    const done = drawing => {
      signal.throwIfAborted()
      const wide = drawing.naturalWidth || drawing.width
      const high = drawing.naturalHeight || drawing.height
      view.describe(wide + ' × ' + high)
      const shown = picture(drawing, wide || 300, high || 300)
      view.key = shown.key
      stage.replaceChildren(shown.node)
      view.zoomTools(() => shown.step(-1), () => shown.step(1), shown.label)
      tools.append(iconButton(Maximize, withKey(t('Fit the window'), '0'), shown.whole))
    }
    const load = url => new Promise((resolve, reject) => {
      const image = element('img')
      image.alt = file.name
      image.onload = () => resolve(image)
      image.onerror = reject
      image.src = url
      signal.addEventListener('abort', () => { image.src = '' }, { once: true }) // Lets go of its pixels.
    })
    if (isHeic(source.head)) {
      const tell = view.waiting(t('Reading the photo…'))
      const copy = (await source.whole(200 * MB, tell)).slice()
      const bitmap = await view.ask('photo', { bytes: copy }, [copy])
      const canvas = Object.assign(element('canvas'), { width: bitmap.width, height: bitmap.height })
      canvas.setAttribute('role', 'img')
      canvas.setAttribute('aria-label', file.name)
      canvas.getContext('2d').drawImage(bitmap, 0, 0) // Handing it over whole ends the WebView of Android.
      bitmap.close()
      return done(canvas)
    }
    view.waiting(t('Reading the picture…'))
    let image
    try {
      image = await load(source.url)
    } catch {
      signal.throwIfAborted()
      image = await load((await call('pictureOf', { token: source.token })).url)
    }
    done(image)
  },

  sound: view => play(view, false),
  film: view => play(view, true),

  async pdf(view, source = view.source) {
    const { signal, stage, tools } = view
    view.waiting(t('Opening the document…'))
    await part('pdf', true)
    if (source.size <= 8 * MB) await source.whole(8 * MB)
    signal.throwIfAborted()
    const container = element('div', 'viewer-pdf')
    container.tabIndex = 0
    const place = element('small', 'viewer-place')
    const scale = element('small', 'viewer-place')
    const wait = stage.firstChild
    stage.append(container)
    const pdf = await globalThis.connectorPdf({
      source, container, signal,
      ask: again => view.password(again),
      onPage: (page, pages) => { place.textContent = page + ' / ' + pages },
      onZoom: part => { scale.textContent = Math.round(part * 100) + '%' },
    })
    wait.remove()
    stage.querySelector('.viewer-password')?.remove()
    tools.append(place)
    view.zoomTools(() => pdf.zoom(-1), () => pdf.zoom(1), scale)
    pinch(container, pdf.pinch)
    if (stage.contains(document.activeElement)) container.focus({ preventScroll: true })
  },

  async word(view) {
    const { source, signal, stage } = view
    const tell = view.waiting(t('Opening the document…'))
    const [content] = await Promise.all([source.whole(100 * MB, tell), part('word')])
    const container = element('div', 'viewer-word')
    container.tabIndex = 0
    const why = view.readOnly()
    let changed
    let late
    let words
    let saved
    const touched = () => {
      changed(true)
      clearTimeout(late)
      late = setTimeout(() => { if (!signal.aborted) changed(words.state() !== saved) }, 500) // It may have been taken back.
    }
    // It has to be on the page while it is being drawn, but not in sight yet.
    container.classList.add('hidden')
    stage.append(container)
    try {
      words = await globalThis.connectorWord(content, container, why ? null : { touched, say: text => message(clean(text)) })
    } catch (error) {
      console.error(error)
      throw new Error('This document could not be read. It may be damaged or have a password.')
    }
    signal.throwIfAborted()
    container.classList.remove('hidden')
    stage.replaceChildren(container)
    if (touch) paper(view, container)
    if (why) return view.justReading(why)
    saved = words.state()
    changed = view.editing(async () => {
      const state = words.state()
      return { data: await words.build(), done() {
        saved = state
        changed(words.state() !== saved)
      } }
    })
  },

  async office(view) {
    const { source, signal } = view
    view.waiting(t('LibreOffice is opening the document…'))
    const made = await call('pdfOf', { token: source.token })
    signal.throwIfAborted()
    return readers.pdf(view, new Source(made, signal))
  },

  async sheet(view) {
    const { file, source, signal, stage } = view
    const tell = view.waiting(t('Opening the spreadsheet…'))
    const content = await source.whole(60 * MB, tell)
    const why = !/\.(xlsx|xlsm|xltx)$/i.test(file.name) ? t('Only .xlsx spreadsheets can be changed here. Save this one as .xlsx first.')
      : source.size > EDITABLE ? t('This spreadsheet is too large to change here.') : view.readOnly()
    let edits = new Map() // by sheet, row and column
    let sheets
    let book
    let shown = 0
    let changed
    const read = async bytes => {
      const copy = bytes.slice()
      sheets = await view.ask('sheets', { bytes: copy, edit: !why }, [copy])
      signal.throwIfAborted()
    }
    await read(content)
    const editor = index => ({
      async input(row, column) {
        const edit = edits.get(index + ':' + row + ':' + column)
        if (edit) return edit.text
        if (!book) {
          await part('book')
          book = await globalThis.connectorBook(source.kept)
        }
        await book.check(index, row, column)
        return view.ask('cellInput', { sheet: index, row, column })
      },
      set(row, column, text) {
        const { rows, columns } = sheets[index]
        const key = index + ':' + row + ':' + column
        const before = { rows: rows.length, columns: columns.length, edit: edits.get(key), line: rows[row] }
        while (rows.length <= row) rows.push([])
        while (columns.length <= column) columns.push({ name: letters(columns.length) })
        rows[row] = Array.from({ length: Math.max(rows[row].length, column + 1) }, (_, i) => (i === column ? text : rows[row][i] || ''))
        edits.set(key, { sheet: index, row, column, text })
        return () => {
          if (before.edit) edits.set(key, before.edit)
          else edits.delete(key)
          if (before.line) rows[row] = before.line
          rows.length = before.rows
          columns.length = before.columns
        }
      },
      size: () => ({ columns: sheets[index].columns, count: sheets[index].rows.length }),
      name: letters,
      touched: () => changed(edits.size > 0),
    })
    const tables = new Map() // The changes of a sheet can still be taken back after a look at another one.
    const open = index => {
      if (!tables.has(index)) {
        const { rows, columns } = sheets[index]
        columns.forEach((name, i) => { columns[i] = { name } })
        tables.set(index, rows.length || !why
          ? table({ columns, count: rows.length, rows: (start, end) => rows.slice(start, end), edit: why ? undefined : editor(index) })
          : element('p', 'none', t('This sheet is empty.')))
      }
      return tables.get(index)
    }
    const stack = box('div', 'viewer-stack', sheets.length > 1 && choice(t('Sheets'), sheets.map(item => item.name), index => {
      stack.lastChild.table?.finish()
      const where = tables.get(index)?.table?.where()
      stack.lastChild.replaceWith(open(shown = index))
      if (where) stack.lastChild.table.go(where) // Out of the page it forgot how far it was scrolled.
    }), open(0))
    if (sheets.length > 1) stack.firstChild.classList.add('viewer-sheets')
    stage.replaceChildren(stack)
    if (why) return view.justReading(why)

    changed = view.editing(async () => {
      stack.inert = true // What is typed now would be lost when the sheet is read again.
      try {
        const list = [...edits.values()]
        const values = await view.ask('typed', { edits: list })
        book = await globalThis.connectorBook(source.kept)
        await book.edit(list.map(({ text, ...cell }, i) => ({ ...cell, ...values[i] })), cells => view.ask('formulas', { cells }))
        const cells = await book.formulas()
        let note
        if (cells.length) {
          message(t('Working out the formulas…'))
          const done = await call('calculate', { data: await book.bytes(true) })
          if (done) book.results(await view.ask('results', { bytes: done, cells }))
          else note = t('Saved. The results of the formulas are from before; Excel works them out when it opens the file.')
        }
        const data = await book.bytes()
        return { data, note, async done() {
          const where = stack.lastChild.table.where()
          book = undefined
          edits = new Map()
          tables.clear()
          await read(data.slice().buffer)
          stack.lastChild.replaceWith(open(shown))
          stack.lastChild.table.go(where)
          changed(false)
        } }
      } catch (error) {
        book = undefined
        throw error
      } finally {
        stack.inert = false
      }
    })
  },

  table: view => growing(view, 4 * MB, (text, whole, bytes) => {
    const mark = separator(text, view.file.name)
    const why = whole ? view.readOnly() || unclear(text, bytes) : ''
    if (!whole || why) {
      if (why) view.justReading(why)
      const [head = [], ...rows] = parseTable(text, mark, whole)
      if (!head.length) return element('p', 'none', t('This file is empty.'))
      const wide = rows.reduce((most, row) => Math.max(most, row.length), head.length)
      return table({ columns: Array.from({ length: wide }, (_, i) => ({ name: head[i] || '' })), count: rows.length, rows: (start, end) => rows.slice(start, end) })
    }
    const content = new TextTable(text, mark)
    // The first line is the head, so row 0 of the table is line 1.
    const size = () => ({ columns: Array.from({ length: content.width }, (_, i) => ({ name: content.lines[0]?.[i] || '' })), count: Math.max(0, content.lines.length - 1) })
    const node = table({ ...size(), rows: (start, end) => content.lines.slice(start + 1, end + 1), edit: {
      head: true,
      input: (row, column) => content.lines[row + 1]?.[column] || '',
      set: (row, column, value) => content.set(row + 1, column, value),
      insert: row => content.insert(row + 1),
      remove: row => content.remove(row + 1),
      size,
      touched: dirty => changed(dirty),
    } })
    const changed = view.editing(() => {
      const at = node.table.mark()
      return written(content.toString(), bytes, () => node.table.saved(at))
    })
    return node
  }),

  async parquet(view) {
    const { source, signal, stage } = view
    view.waiting(t('Reading the table…'))
    const { columns, count } = await view.ask('parquetOpen', { size: source.size })
    signal.throwIfAborted()
    const seen = new Set()
    const rows = async (start, end) => {
      const answer = await view.ask('parquetRows', { start, end })
      for (let i = Math.floor(start / 1000); i * 1000 < end; i++) seen.add(i)
      return answer
    }
    rows.near = row => seen.has(Math.floor(row / 1000))
    stage.replaceChildren(table({ columns, count, rows }))
  },

  json: view => growing(view, 4 * MB, (text, whole, bytes) => {
    const why = whole ? hinder(view, text, bytes) : ''
    const page = whole && !why ? writable(view, text, bytes, saved => {
      try {
        JSON.parse(saved)
      } catch (error) {
        return t('Saved, but this is not valid JSON: {problem}', { problem: error.message })
      }
    }) : reading(text)
    if (why) view.justReading(why)
    const neat = reading('')
    const layout = () => {
      neat.replaceChildren(...colour(indent(page.value ?? text)))
      return neat
    }
    if (!whole) return page
    // What has lines already is read and changed as it is.
    let first = /\n\s/.test(text.trim()) && !why && !touch ? 1 : 0
    if (!first) {
      try {
        layout()
      } catch {
        first = 1
      }
    }
    view.tools.prepend(choice(t('Layout'), [t('Indented'), why ? t('As it is') : t('Edit')], i => {
      try {
        const next = i ? page : layout()
        ;(i ? neat : page).replaceWith(next)
        if (!touch) next.focus({ preventScroll: true })
      } catch (error) {
        message(t('This is not valid JSON: {problem}', { problem: error.message }), true)
        return false
      }
    }, first))
    return first ? page : neat
  }),

  async markdown(view) {
    const { file, host, signal } = view
    view.waiting(t('Opening the document…'))
    await part('markdown')
    signal.throwIfAborted()
    const opened = new Map() // The pictures in it. They stay open as long as the file is.
    const picture = path => {
      if (!opened.has(path)) opened.set(path, call('openFile', { id: host.id, path }).then(({ token, url }) => {
        const close = () => { call('closeFile', { token }).catch(() => {}) }
        if (signal.aborted) close()
        else signal.addEventListener('abort', close, { once: true })
        return url
      }))
      return opened.get(path)
    }
    const diagram = async (text, dark) => {
      await part('diagram')
      return globalThis.connectorDiagram(text, dark)
    }
    const follow = ({ path, url }) => run(() => (url ? call('openLink', { url }) : view.follow(path)))
    return growing(view, 2 * MB, (text, whole, bytes) => {
      const why = whole ? hinder(view, text, bytes) : ''
      const page = whole && !why ? writable(view, text, bytes) : reading(text)
      if (why) view.justReading(why)
      if (!whole) return page
      const neat = element('div', 'viewer-markdown')
      neat.tabIndex = 0
      let drawn
      const layout = () => {
        const now = page.value ?? text
        if (now !== drawn) view.settled = globalThis.connectorMarkdown(neat, drawn = now, { path: file.path, picture, diagram, follow, say: t })
        return neat
      }
      // There is nothing to look at in a new file.
      const first = !text.trim() && !why ? 1 : 0
      view.tools.prepend(choice(t('View'), [t('Preview'), why ? t('Source') : t('Edit')], i => {
        swap(i ? neat : page, i ? page : layout())
      }, first))
      return first ? page : layout()
    })
  },

  text: view => growing(view, MB, (text, whole, bytes) => {
    const why = whole ? hinder(view, text, bytes) : ''
    if (why) view.justReading(why)
    if (!whole || why) return reading(text || t('This file is empty.'))
    const page = writable(view, text, bytes)
    if (!touch || !text.trim()) return page
    // A finger that only scrolls would bring up the keyboard.
    const neat = reading(text)
    view.tools.prepend(choice(t('View'), [t('Read'), t('Edit')], i => {
      if (!i) neat.textContent = page.value
      swap(i ? neat : page, i ? page : neat)
    }))
    return neat
  }),
}

/** Pages of paper are wider than a phone. They begin as wide as the screen, and two fingers make them larger. */
function paper(view, container) {
  const pages = container.querySelector('[class$="-wrapper"]')
  if (!pages) return
  const label = element('small', 'viewer-place')
  let fit = 1
  let scale = 0 // as wide as the screen
  const now = () => scale || fit
  const draw = () => {
    pages.style.zoom = now()
    label.textContent = Math.round(now() * 100) + '%'
  }
  const zoom = (next, x = container.clientWidth / 2, y = container.clientHeight / 2) => {
    const before = now()
    scale = Math.min(4, Math.max(Math.min(fit, .2), next))
    draw()
    // The place between the fingers stays there.
    container.scrollLeft = (container.scrollLeft + x) * scale / before - x
    container.scrollTop = (container.scrollTop + y) * scale / before - y
  }
  const size = new ResizeObserver(() => {
    if (!container.clientWidth) return
    pages.style.zoom = 1
    fit = Math.min(1, container.clientWidth / pages.scrollWidth)
    draw()
  })
  size.observe(container)
  view.signal.addEventListener('abort', () => size.disconnect(), { once: true })
  pinch(container, (by, x, y) => {
    const { left, top } = container.getBoundingClientRect()
    zoom(now() * by, x - left, y - top)
  })
  view.zoomTools(() => zoom(now() / 1.25), () => zoom(now() * 1.25), label)
}

/** The letter or letters that Excel gives a column. */
const letters = column => (column >= 26 ? letters(Math.floor(column / 26) - 1) : '') + String.fromCharCode(65 + column % 26)

/** Text that would not come out the same must not be saved. */
function unclear(text, bytes) {
  const again = encode(text, encoding(bytes, true))
  const old = new Uint8Array(bytes)
  return again?.length === old.length && again.every((byte, i) => byte === old[i]) ? '' : t('This text has parts that Connector cannot save as they are.')
}
const hinder = (view, text, bytes) => (bytes.length > EDITABLE ? t('This file is too large to change here.') : view.readOnly() || unclear(text, bytes))

/** Puts another look at the same text in the place of the one that is there. */
function swap(old, next) {
  if (!old.isConnected) return
  const part = old.scrollTop / Math.max(1, old.scrollHeight - old.clientHeight)
  old.replaceWith(next)
  if (!touch) next.focus({ preventScroll: true })
  next.scrollTop = part * (next.scrollHeight - next.clientHeight) // About the same place.
}

/** The bytes for a changed text, written the way the file was. */
function written(text, old, done, note) {
  const way = encoding(old, true)
  const data = encode(text, way)
  if (data) return { data, done, note }
  return { data: encode(text, { name: 'utf-8' }), done, note: note || t('Saved as UTF-8, because the old encoding does not have all of these letters.') }
}

function reading(text) {
  const page = element('pre', 'viewer-text', text)
  page.tabIndex = 0
  return page
}

/** A page to write in. `check(text)` may have something to say about what was saved. */
function writable(view, text, bytes, check) {
  const page = Object.assign(element('textarea', 'viewer-text'), { spellcheck: false, value: text })
  page.setAttribute('aria-label', view.file.name)
  page.placeholder = t('This file is empty.')
  page.setSelectionRange(0, 0)
  const { source } = view
  let saved = page.value
  let original = text
  let content = bytes
  view.text = () => page.value
  const changed = view.editing(() => {
    const { value } = page
    const next = mend(original, value)
    return written(next, content, () => {
      saved = value
      original = next
      content = new Uint8Array(source.kept)
      changed(page.value !== saved)
    }, check?.(next))
  })
  page.addEventListener('input', () => changed(page.value !== saved))
  page.addEventListener('keydown', event => {
    if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    document.execCommand('insertText', false, '\t')
  })
  return page
}

/** Shows the start of a file, and four times as much each time the person asks for more. */
async function growing(view, most, draw) {
  const { source, signal, stage, tools } = view
  view.waiting(t('Reading the file…'))
  if (!isText(source.head)) throw new Error('This file does not hold text.')
  const show = async length => {
    const whole = length >= source.size
    const content = new Uint8Array(await source.slice(0, whole ? source.size : length))
    const text = decode(content, whole)
    view.text = () => text
    signal.throwIfAborted()
    tools.replaceChildren()
    const page = draw(text, whole, content)
    if (page.matches('.viewer-text, .viewer-markdown')) {
      const sizes = textSize(view)
      if (view.edit) view.edit.control.before(sizes)
      else tools.append(sizes)
    }
    // Text of more than this makes the page too heavy.
    const more = !whole && length < 64 * MB && button(t('Show more'), () => show(length * 4), 'chip')
    const note = !whole && box('div', 'viewer-more', element('span', '', t('The first {part} of {whole}.', { part: bytes(length), whole: bytes(source.size) })), more)
    const place = stage.querySelector('.viewer-text, .viewer-markdown, .table')?.scrollTop || 0
    stage.replaceChildren(note ? box('div', 'viewer-stack', page, note) : page)
    ;(page.matches('.viewer-text') ? page : page.querySelector('.table') || page).scrollTop = place
  }
  if (!source.size) return stage.replaceChildren(draw('', true, new Uint8Array()))
  return show(Math.min(most, source.size))
}

const clock = seconds => {
  const [h, m, s] = [seconds / 3600, seconds / 60 % 60, seconds % 60].map(Math.floor)
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0')
}

async function play(view, film) {
  const { file, source, signal, stage } = view
  const player = element(film ? 'video' : 'audio')
  player.controls = true
  player.autoplay = true
  player.setAttribute('aria-label', file.name)
  signal.addEventListener('abort', () => {
    player.pause()
    player.removeAttribute('src')
    player.load() // Lets go of the file.
  }, { once: true })
  view.waiting(t('Opening {name}…', { name: file.name }))
  const load = url => new Promise((resolve, reject) => {
    player.onloadeddata = resolve
    player.onerror = () => reject(new Error(player.error?.message))
    player.src = url
  })
  const node = film ? box('div', 'viewer-film', player)
    : box('div', 'viewer-sound aura dusk', icon(Music), element('b', 'clip', file.name), player)
  try {
    await load(source.url)
    // The sound of a film can play without its picture. That is no way to watch it.
    if (film && !player.videoWidth) throw new Error()
    signal.throwIfAborted()
    return stage.replaceChildren(node)
  } catch {
    signal.throwIfAborted()
  }

  // FFmpeg turns it into what Chromium plays while it runs. That stream has no end yet, so the bar is our own.
  const { duration } = await call('mediaOf', { token: source.token })
  signal.throwIfAborted()
  let from = 0
  const bar = Object.assign(element('input'), { type: 'range', min: 0, max: Math.max(1, duration), step: .1, value: 0 })
  bar.setAttribute('aria-label', t('Position'))
  const time = element('small')
  const tell = seconds => {
    time.textContent = clock(seconds) + ' / ' + clock(duration)
    bar.style.setProperty('--part', seconds / Math.max(1, duration))
  }
  let held = false
  player.ontimeupdate = () => {
    if (held) return
    const seconds = Math.min(duration || Infinity, from + player.currentTime)
    bar.value = seconds
    tell(seconds)
  }
  bar.addEventListener('input', () => {
    held = true
    tell(+bar.value)
  })
  bar.addEventListener('change', () => run(async () => {
    from = Math.min(+bar.value, Math.max(0, duration - 1))
    held = false
    await load(source.url + '?play=' + from)
  }))
  player.classList.add('converted')
  await load(source.url + '?play=0').catch(() => { throw new Error('This file could not be played. It may be damaged.') })
  signal.throwIfAborted()
  tell(0)
  if (duration) node.append(box('div', 'viewer-seek', bar, time))
  stage.replaceChildren(node)
}
