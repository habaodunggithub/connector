// Editing the words of a Word document. The page shows what docx-preview draws; the document itself stays
// the XML it came as. Before drawing, every piece of text gets a mark, so that afterwards each place on the
// page is known in the XML. Saving compares the page with how it was and makes the same changes there, so
// all that is not shown (fields, bookmarks, styles) stays as it was.
const MARK = '\uE0F3'
const MARKED = /^\uE0F3([pta])(\d+)\uE0F3/
const WORD = /^http:\/\/(schemas\.openxmlformats\.org|purl\.oclc\.org\/ooxml)\/wordprocessingml/
const SPACE = 'http://www.w3.org/XML/1998/namespace'
const named = (node, name) => node.localName === name && WORD.test(node.namespaceURI)
const SEALED = new Set(['drawing', 'pict', 'object', 'AlternateContent', 'oMath', 'oMathPara', 'txbxContent', 'del', 'moveFrom'])
const UNSEEN = new Set(['rPr', 'delText', 'instrText', 'delInstrText', 'fldChar', 'lastRenderedPageBreak', 'commentReference', 'annotationRef'])

/** The paragraphs of a document, and what stands in them: { node, paragraph, text }. The order is always the same. */
export function contents(xml) {
  const paragraphs = []
  const items = []
  const inline = (node, paragraph) => {
    for (const child of node.children) {
      if (named(child, 'r')) {
        for (const part of child.children) if (!UNSEEN.has(part.localName)) items.push({ node: part, paragraph, text: named(part, 't') })
      } else if (child.localName === 'oMath' || child.localName === 'oMathPara') items.push({ node: child, paragraph, text: false })
      else if (!SEALED.has(child.localName) && !named(child, 'pPr')) inline(child, paragraph)
    }
  }
  const walk = node => {
    for (const child of node.children) {
      if (named(child, 'p')) inline(child, paragraphs.push(child) - 1)
      else if (!SEALED.has(child.localName)) walk(child)
    }
  }
  walk(xml.documentElement)
  return { paragraphs, items }
}

const create = (near, name) => near.ownerDocument.createElementNS(near.namespaceURI, (near.prefix ? near.prefix + ':' : '') + name)
const property = (node, name) => [...node.children].find(child => named(child, name))
const inRun = node => named(node.parentNode, 'r')

/** Puts the marks into a document that is only going to be drawn. */
export function mark(xml) {
  const { paragraphs, items } = contents(xml)
  const sign = (near, text) => {
    const node = create(near, 't')
    node.textContent = MARK + text + MARK
    return node
  }
  items.forEach(({ node, paragraph, text }, i) => {
    if (text) node.textContent = MARK + 't' + i + MARK + node.textContent
    else if (inRun(node)) node.before(sign(node.parentNode, 'a' + i))
    else {
      const run = create(paragraphs[paragraph], 'r')
      run.append(sign(run, 'a' + i))
      node.before(run)
    }
  })
  paragraphs.forEach((paragraph, i) => {
    const run = create(paragraph, 'r')
    run.append(sign(run, 'p' + i))
    const first = property(paragraph, 'pPr')
    if (first) first.after(run)
    else paragraph.prepend(run)
  })
}

/* The page */

const HOST = 'article'
/** Takes the marks off the page, and remembers what they said: in attributes, which last when nodes are split. */
function unmark(page) {
  const known = new Map()
  const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT)
  const signs = []
  while (walker.nextNode()) if (MARKED.test(walker.currentNode.data)) signs.push(walker.currentNode)
  for (const node of signs) {
    const [all, kind, digits] = MARKED.exec(node.data)
    if (kind === 't') {
      node.data = node.data.slice(all.length).replace(/\s/g, space => (space === '\n' || space === '\r' ? ' ' : space))
      if (node.data) {
        known.set(node, +digits)
        node.parentElement.dataset.r ??= digits // One number for each run.
      }
      else node.remove()
      continue
    }
    const run = node.parentElement
    if (kind === 'p') run.closest('p')?.setAttribute('data-p', digits)
    else {
      let drawn = node.nextSibling || (run.childNodes.length === 1 ? run.nextSibling : null)
      if (drawn?.nodeType === Node.TEXT_NODE && !MARKED.test(drawn.data)) {
        const holder = document.createElement('span')
        drawn.replaceWith(holder)
        holder.append(drawn)
        drawn = holder
      }
      if (drawn?.nodeType === Node.ELEMENT_NODE && !drawn.dataset.a && !MARKED.test(drawn.textContent)) {
        drawn.dataset.a = digits
        if (drawn.localName !== 'br') drawn.contentEditable = 'false'
      }
    }
    node.remove()
    if (!run.childNodes.length) run.remove()
  }
  return known
}

/** The text of a paragraph on the page, letter by letter. A thing that is no text is one piece, too. */
function tokens(paragraph, known) {
  const list = []
  const from = []
  const runs = [] // which run a letter stands in, where the page still knows it
  const push = (token, item, run = '') => {
    list.push(token)
    from.push(item)
    runs.push(run)
  }
  let filler = false
  const walk = node => {
    if (node.nodeType === Node.TEXT_NODE) {
      // Where spaces count, the browser starts a line with this letter and not with an element.
      const run = node.parentElement.closest('[data-r]')?.dataset.r
      for (const letter of node.data.replace(/[\0-\x08\x0b-\x1f]/g, '')) {
        if (letter === '\n') push('\v')
        else push(letter, known?.get(node), run)
      }
      if (node.data) filler = node.data.endsWith('\n')
    } else if (node.nodeType === Node.ELEMENT_NODE && node.dataset.remark === undefined) {
      filler = false
      if (node.dataset.a) push('a' + node.dataset.a, +node.dataset.a)
      else if (node.localName === 'br') {
        push('\v')
        filler = true
      } else node.childNodes.forEach(walk)
    }
  }
  walk(paragraph)
  if (filler) { // The browser puts one at the end of a line that would otherwise have no height.
    for (const each of [list, from, runs]) each.pop()
  }
  return { list, from, runs }
}

/** The paragraphs of the page in the pieces that a table or the edge of a cell parts from each other. */
function segments(host, known) {
  const found = []
  const walk = container => {
    let open
    const start = after => { open = { container, after, paragraphs: [] } }
    const add = (node, id, half) => {
      if (!open.paragraphs.length) found.push(open)
      open.paragraphs.push({ id, half, ...tokens(node, known) })
    }
    const each = parent => {
      for (const node of parent.childNodes) {
        if (node.localName === 'p') add(node, node.dataset.p === undefined ? undefined : +node.dataset.p, node.dataset.half !== undefined)
        else if (node.localName === 'table') {
          for (const row of node.rows) for (const cell of row.cells) walk(cell)
          start(node)
        } else if (node.nodeType === Node.ELEMENT_NODE && node.querySelector('p, table')) each(node)
        else if (node.textContent) add(node) // Written after everything was erased.
      }
    }
    start(null)
    each(container)
  }
  walk(host)
  return found
}

const place = node => {
  const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement
  const container = element?.closest('td, ' + HOST)
  let child = node
  while (child && child.parentNode !== container) child = child.parentNode
  while (child && child.localName !== 'table') child = child.previousSibling
  return { container, after: child || null }
}

/**
 * Lets the person write into what was drawn. `touched()` is called after each change, `say(text)` tells why
 * something cannot be done. The answer has `state()`, which is the same again when a change was taken back,
 * and `apply(xml)`, which makes the changes in a copy of the document.
 */
export function editor(page, touched, say) {
  const known = unmark(page)
  const hosts = [...page.querySelectorAll('section ' + HOST)]
  for (const remark of page.querySelectorAll('[class$="-comment-ref"], [class$="-comment-popover"]')) {
    remark.dataset.remark = ''
    remark.contentEditable = 'false'
  }
  let before
  for (const host of hosts) {
    // A paragraph with a page break in it was drawn as two, and only the first has the mark.
    for (const paragraph of host.querySelectorAll('p')) {
      if (paragraph.closest('[data-a], [data-remark]')) continue
      if (paragraph.dataset.p === undefined && before !== undefined) {
        paragraph.dataset.p = before
        paragraph.dataset.half = ''
      }
      before = paragraph.dataset.p
    }
    host.contentEditable = 'true'
    host.spellcheck = false
  }
  const origin = hosts.map(host => segments(host, known))
  known.clear()
  document.execCommand('defaultParagraphSeparator', false, 'p')
  document.execCommand('styleWithCSS', false, false)

  page.addEventListener('beforeinput', event => {
    const { inputType: type } = event
    if (type.startsWith('format')) {
      event.preventDefault()
      return say('Only the text can be changed here, not how it looks.')
    }
    if (/^(insertFromDrop|deleteByDrag|insertOrderedList|insertUnorderedList|insertHorizontalRule|insertLink)$/.test(type)) return event.preventDefault()
    for (const range of event.getTargetRanges()) {
      const [start, end] = [place(range.startContainer), place(range.endContainer)]
      if (start.container === end.container && start.after === end.after) continue
      event.preventDefault()
      if (!getSelection().isCollapsed) say('Change the text of one cell at a time.')
      return
    }
    if (type === 'insertFromPaste') {
      event.preventDefault()
      const text = event.dataTransfer?.getData('text/plain') || ''
      text.replace(/\n$/, '').split(/\r\n?|\n/).forEach((line, i) => {
        if (i) document.execCommand('insertParagraph')
        if (line) document.execCommand('insertText', false, line)
      })
    }
  })
  page.addEventListener('dragstart', event => event.preventDefault())
  page.addEventListener('input', touched)

  /** The changed places: { old, now }, both lists of paragraphs that stand next to each other. */
  function changes() {
    const all = []
    hosts.forEach((host, i) => {
      const current = segments(host)
      for (const segment of origin[i]) {
        const now = current.find(other => other.container === segment.container && other.after === segment.after)?.paragraphs || []
        // Paragraphs that are still there keep the parts in between apart.
        const groups = []
        let next = 0
        for (const paragraph of now) {
          const at = segment.paragraphs.findIndex((old, k) => k >= next && old.id === paragraph.id && old.half === paragraph.half)
          if (at >= 0) {
            const missed = segment.paragraphs.slice(next, at)
            if (groups.length) groups.at(-1).old.push(...missed)
            groups.push({ old: groups.length ? [segment.paragraphs[at]] : [...missed, segment.paragraphs[at]], now: [paragraph] })
            next = at + 1
          } else if (groups.length) groups.at(-1).now.push(paragraph)
          else groups.push({ old: [], now: [paragraph] })
        }
        const rest = segment.paragraphs.slice(next)
        if (groups.length) groups.at(-1).old.push(...rest)
        else groups.push({ old: rest, now: [{ list: [], runs: [] }] })
        // What was written before the first known paragraph belongs to it.
        while (groups.length > 1 && !groups[0].old.length) {
          const [first, second] = groups
          groups.splice(0, 2, { old: second.old, now: [...first.now, ...second.now] })
        }
        // Text may have moved between neighbours, so those that changed are looked at together.
        let open
        for (const group of groups) {
          const changed = group.old.length !== group.now.length || group.old.some((paragraph, k) => !same(paragraph.list, group.now[k].list))
          if (!changed) open = undefined
          else if (open) {
            open.old.push(...group.old)
            open.now.push(...group.now)
          } else all.push(open = group)
        }
      }
    })
    return all
  }
  return {
    state: () => hosts.map(host => segments(host).map(({ paragraphs }) => paragraphs.map(({ list }) => list.join('')).join('\n')).join('\f')).join('\f'),
    apply(xml) {
      const document = contents(xml)
      for (const { old, now } of changes()) rewrite(document, old, now)
    },
  }
}

const same = (a, b) => a.length === b.length && a.every((token, i) => token === b[i])

/* The XML */

const FAR = 3000 // changes; the search takes memory for the square of them

/** The pairs of places in two lists that belong together, with as few changes as possible (Myers), or null. */
function shortest(old, now) {
  const trail = [] // for each number of changes how far into `old` every diagonal got
  const reach = (step, line) => trail[step][line + step + 1]
  const down = (step, line) => line === -step || (line !== step && reach(step - 1, line - 1) < reach(step - 1, line + 1))
  const start = (step, line) => (!step ? 0 : down(step, line) ? reach(step - 1, line + 1) : reach(step - 1, line - 1) + 1)
  for (let far = 0; far <= Math.min(FAR, old.length + now.length); far++) {
    trail.push(new Int32Array(2 * far + 3))
    for (let line = -far; line <= far; line += 2) {
      let at = start(far, line)
      while (at < old.length && at - line < now.length && old[at] === now[at - line]) at++
      trail[far][line + far + 1] = at
      if (at < old.length || at - line < now.length) continue
      const pairs = []
      for (let step = far, k = line; step >= 0; step--) {
        for (let i = reach(step, k); i > start(step, k); i--) pairs.push([i - 1, i - 1 - k])
        if (step) k += down(step, k) ? 1 : -1
      }
      return pairs
    }
  }
  return null
}

/** For every token of `now` its place in `old`, or -1 when it is new. */
export function align(old, now) {
  const kept = new Int32Array(now.length).fill(-1)
  const part = (from, to, start, stop, last) => {
    while (from < to && start < stop && old[from] === now[start]) kept[start++] = from++
    while (from < to && start < stop && old[to - 1] === now[stop - 1]) kept[--stop] = --to
    if (from === to || start === stop) return
    const pairs = shortest(old.slice(from, to), now.slice(start, stop))
    if (pairs) for (const [i, k] of pairs) kept[start + k] = from + i
    else if (!last) {
      // Too much has changed. At least what is no text finds its place, so that no picture is lost.
      for (let k = start; k < stop; k++) {
        const at = /^a\d/.test(now[k]) ? old.indexOf(now[k], from) : -1
        if (at < 0 || at >= to) continue
        kept[k] = at
        part(from, at, start, k, true)
        from = at + 1
        start = k + 1
      }
      part(from, to, start, stop, true)
    }
  }
  part(0, old.length, 0, now.length, false)
  return kept
}

function takeSection(paragraph) {
  const properties = property(paragraph, 'pPr')
  const section = properties && property(properties, 'sectPr')
  section?.remove()
  return section
}

/** The second paragraph becomes the end of the first. */
function join(first, second) {
  const section = takeSection(second)
  if (section) {
    takeSection(first)
    let properties = property(first, 'pPr')
    if (!properties) first.prepend(properties = create(first, 'pPr'))
    properties.insertBefore(section, property(properties, 'pPrChange') || null)
  }
  for (const child of [...second.childNodes]) if (!named(child, 'pPr')) first.append(child)
  second.remove()
}

/** Everything after `last` goes to a new paragraph, which is the answer. */
function split(paragraph, last) {
  const other = paragraph.cloneNode(false)
  for (const { name } of [...other.attributes]) if (/(^|:)(paraId|textId)$/.test(name)) other.removeAttribute(name)
  const properties = property(paragraph, 'pPr')
  if (properties) other.append(properties.cloneNode(true))
  if (!last) {
    takeSection(other)
    paragraph.before(other)
    return paragraph
  }
  takeSection(paragraph)
  paragraph.after(other)
  let piece
  for (let child = last; child !== paragraph; child = child.parentNode) {
    const parent = child.parentNode
    const holder = parent === paragraph ? other : parent.cloneNode(false)
    const look = named(parent, 'r') && property(parent, 'rPr')
    if (look) holder.append(look.cloneNode(true))
    if (piece) holder.append(piece)
    while (child.nextSibling) holder.append(child.nextSibling)
    piece = [...holder.children].some(node => !named(node, 'rPr')) && holder
  }
  return other
}

/** Makes the paragraphs of `old` hold what `now` does, which is a list of paragraphs from the page, too. */
export function rewrite({ paragraphs, items }, old, now) {
  const was = []
  const about = [] // for each old token its item, or the number of the paragraph that a break begins
  // The same letters in two runs are not the same.
  const key = (token, run) => (run ? token + '\0' + run : token)
  old.forEach(({ list, from, runs }, i) => {
    if (i) {
      was.push('\n')
      about.push(i)
    }
    list.forEach((token, k) => {
      was.push(key(token, runs[k]))
      about.push(items[from[k]])
    })
  })
  const next = now.flatMap(({ list }, i) => (i ? ['\n', ...list] : list))
  const places = now.flatMap(({ runs }, i) => (i ? ['', ...runs] : runs))
  const kept = align(was, next.map((token, i) => key(token, places[i])))
  const runOf = new Map() // the number that the page gives to the run of a text
  old.forEach(({ from, runs }) => from.forEach((item, k) => { if (runs[k]) runOf.set(items[item].node, runs[k]) }))
  const stays = new Set(kept)

  // The second half of a paragraph begins after its page break, wherever a change of the first half has put that.
  let turn = null
  if (old[0].half) {
    const first = about.find(item => item?.node)
    for (const item of items) {
      if (item === first) break
      if (item.paragraph === old[0].id && named(item.node, 'br')) turn = item.node
    }
  }

  // First what is gone.
  const owners = old.map(({ id }) => paragraphs[id])
  for (let node = turn; node; node = node.parentNode) if (named(node, 'p')) owners[0] = node
  was.forEach((token, i) => {
    if (stays.has(i)) return
    if (token === '\n') {
      const at = about[i]
      join(owners[at - 1], owners[at])
      paragraphs[old[at].id] = owners[at] = owners[at - 1]
    } else if (about[i] && !about[i].text) about[i].node.remove()
  })

  // Then the text, from the start on. `last` is what was written last into `paragraph`.
  const texts = new Map()
  about.forEach(item => { if (item?.text) texts.set(item.node, '') })
  const rest = new Map() // where a text goes on that was cut in two
  const source = new Map()
  const holder = item => rest.get(item.node) || item.node
  let paragraph = owners[0]
  let last = turn
  let behind = -1 // the old token before this place
  const write = (node, letter) => {
    texts.set(node, (texts.get(node) || '') + letter)
    last = node
  }
  const coming = i => {
    for (let k = i + 1; k < next.length && next[k] !== '\n'; k++) if (kept[k] >= 0 && about[kept[k]]) return about[kept[k]]
  }
  const cut = i => {
    if (!last || !texts.has(last)) return
    const origin = source.get(last) || last
    let k = i + 1
    while (k < next.length && (kept[k] < 0 || next[k] === '\n' || !about[kept[k]])) k++
    if (k === next.length || about[kept[k]].node !== origin) return
    const other = create(last, 't')
    last.after(other)
    texts.set(other, '')
    rest.set(origin, other)
    source.set(other, origin)
  }
  const newRun = () => {
    const run = create(paragraph, 'r')
    const properties = property(paragraph, 'pPr')
    const look = properties && property(properties, 'rPr')
    if (look) {
      const copy = look.cloneNode(true)
      for (const child of [...copy.children]) if (/^(ins|del|moveFrom|moveTo|rPrChange)$/.test(child.localName)) child.remove()
      run.append(copy)
    }
    return run
  }
  /** The old text that begins right here, but is gone from the page. What replaces it looks like it. */
  const replaced = () => {
    const item = !stays.has(behind + 1) && about[behind + 1]
    const node = item?.text && holder(item)
    return node && paragraph.contains(node) && (!last || last.compareDocumentPosition(node) & 4) ? node : null
  }
  /** Puts a new thing after the last one, so that it looks the same. */
  const put = (node, i) => {
    const following = !last && coming(i)
    const gone = !last && !following && replaced()
    if (last && inRun(last)) last.after(node)
    else if (gone) gone.before(node)
    else if (following && inRun(holder(following))) holder(following).before(node)
    else {
      const run = newRun()
      run.append(node)
      if (last) last.after(run)
      else if (following) following.node.before(run)
      else { // Nothing of the paragraph was written yet, and some of it may still move on to the next.
        const properties = property(paragraph, 'pPr')
        if (properties) properties.after(run)
        else paragraph.prepend(run)
      }
    }
  }
  next.forEach((token, i) => {
    const at = kept[i]
    if (at >= 0) {
      behind = at
      if (token === '\n') {
        paragraph = owners[about[at]]
        last = null
      } else if (about[at]?.text) write(holder(about[at]), token)
      else if (about[at]) last = about[at].node
      return
    }
    if (token === '\n') {
      cut(i)
      paragraph = split(paragraph, last)
      last = null
      return
    }
    if (token === '\v') {
      cut(i)
      const line = create(paragraph, 'br')
      put(line, i)
      last = line
      return
    }
    if (token.length > 2) return // A copy of something that is no text.
    const following = !last && coming(i)
    const hosts = [replaced(), last && texts.has(last) && last, following?.text && holder(following)].filter(Boolean)
    const host = hosts.find(node => places[i] && runOf.get(source.get(node) || node) === places[i]) || hosts[0]
    if (host) return write(host, token)
    const text = create(paragraph, 't')
    put(text, i)
    write(text, token)
  })

  for (const [node, text] of texts) {
    if (text === node.textContent && text) continue
    if (text) {
      node.textContent = text
      node.setAttributeNS(SPACE, 'xml:space', 'preserve')
      continue
    }
    const run = node.parentNode
    node.remove()
    if (run && [...run.children].every(child => named(child, 'rPr'))) run.remove()
  }
}
