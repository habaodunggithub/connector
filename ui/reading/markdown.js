// Markdown as a page. Loaded only when the first one is opened. What such a file holds may come from anybody,
// so only the plain elements of a text stay, and nothing is fetched from the web.
import purifier from 'dompurify'
import { marked } from 'marked'

const TAGS = `a abbr b blockquote br caption center code dd del details div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i img
  input ins kbd li mark ol p pre q rp rt ruby s samp small span strike strong sub summary sup table tbody td tfoot th thead tr tt u ul var`
const ATTRIBUTES = 'href src alt title align width height colspan rowspan start type checked open id name class'

/** The settings that some files begin with, between two lines of dashes. */
const FRONT = /^\ufeff?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

/** The parts of a file: its settings and its text. */
export function split(text) {
  const [all, settings] = FRONT.exec(text) || ['']
  return { settings, body: text.slice(all.length) }
}

/** The name that GitHub gives a heading, for links to it. `used` counts the names that are taken. */
export function slug(text, used) {
  const name = text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replaceAll(' ', '-')
  const times = used.get(name) || 0
  used.set(name, times + 1)
  return times ? name + '-' + times : name
}

const decoded = text => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text // A lone % stands for itself.
  }
}

/** Where a link in the file at `path` goes: { place } in the same file, { path } on its machine, { url }, or nothing. */
export function target(link, path) {
  if (link.startsWith('#')) return { place: decoded(link.slice(1)) }
  const base = 'file://' + path.split('/').map(encodeURIComponent).join('/')
  if (!URL.canParse(link, base)) return null
  const url = new URL(link, base)
  if (/^(https?|mailto):$/.test(url.protocol)) return { url: url.href }
  if (url.protocol !== 'file:') return null
  if (url.host) return { url: 'https://' + url.host + url.pathname + url.search + url.hash } // It began with //.
  const goal = decoded(url.pathname)
  return goal === path && url.hash ? { place: decoded(url.hash.slice(1)) } : { path: goal }
}

/**
 * Fills `page` with the text of the file at `path`. `picture(path)` answers with an address for a picture on
 * the machine, and `diagram(text, dark)` with a node that shows a diagram. `follow({ path } or { url })` is called
 * for a link that leaves the file, and `say` translates. The answer is a promise that ends when all pictures and
 * diagrams are there.
 */
globalThis.connectorMarkdown = (page, text, { path, picture, diagram, follow, say }) => {
  const { settings, body } = split(text)
  const clean = purifier.sanitize(marked.parse(body, { async: false }), {
    ALLOWED_TAGS: TAGS.split(/\s+/), ALLOWED_ATTR: ATTRIBUTES.split(' '), ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
  })
  // In a document of its own nothing is loaded before the addresses are right.
  const made = new DOMParser().parseFromString(clean, 'text/html')
  const create = (tag, className, label = '') => Object.assign(made.createElement(tag), { className, textContent: label })

  // Names would get in the way of those that the window itself uses, so they are only kept here.
  const places = new Map()
  const used = new Map()
  for (const node of made.body.querySelectorAll('h1, h2, h3, h4, h5, h6')) places.set(slug(node.textContent, used), node)
  for (const node of made.body.querySelectorAll('[id], [name]')) {
    for (const name of ['id', 'name']) {
      if (node.getAttribute(name)) places.set(node.getAttribute(name), node)
      node.removeAttribute(name)
    }
  }
  // The same goes for classes. They only tell the language of a code.
  const diagrams = [...made.body.querySelectorAll('pre > code.language-mermaid')].map(node => node.parentNode)
  for (const node of made.body.querySelectorAll('[class]')) node.removeAttribute('class')
  for (const node of made.body.querySelectorAll('input')) {
    if (node.type === 'checkbox') node.disabled = true
    else node.remove()
  }
  for (const node of made.body.querySelectorAll('table')) {
    const frame = create('div', 'markdown-wide')
    node.replaceWith(frame)
    frame.append(node)
  }

  const pictures = []
  for (const node of made.body.querySelectorAll('img')) {
    const source = node.getAttribute('src') || ''
    if (/^data:image\//i.test(source)) continue
    node.removeAttribute('src')
    const goal = target(source, path)
    if (goal?.path) {
      pictures.push([node, goal.path])
      continue
    }
    // Fetching it would tell a stranger that the file was opened. It can be looked at in the browser.
    const words = create(goal?.url && !node.closest('a') ? 'a' : 'span', 'markdown-picture', node.alt || say('Picture'))
    if (words.matches('a')) words.setAttribute('href', goal.url)
    node.replaceWith(words)
  }
  for (const node of made.body.querySelectorAll('a[href]')) {
    const goal = target(node.getAttribute('href'), path)
    if (!goal) node.removeAttribute('href')
    else if (!node.title) node.title = goal.url || goal.path || ''
  }

  const sheet = create('article', '')
  if (settings) sheet.append(create('pre', 'markdown-settings', settings))
  sheet.append(...made.body.childNodes)
  if (!sheet.textContent.trim() && !sheet.querySelector('img, hr')) sheet.append(create('p', 'none', say('This file is empty.')))
  page.replaceChildren(sheet)

  page.onclick = event => {
    // The path also has what is inside of a diagram.
    const link = event.composedPath().find(node => node.localName === 'a' && node.hasAttribute('href'))
    if (!link) return
    event.preventDefault()
    const goal = target(link.getAttribute('href'), path)
    if (!goal) return
    if (goal.place === undefined) return follow(goal)
    const place = places.get(goal.place) || places.get(goal.place.toLowerCase())
    if (place) place.scrollIntoView({ block: 'start' })
    else if (!goal.place || goal.place === 'top') page.scrollTop = 0
  }
  const draw = async () => {
    if (!diagrams.length) return
    await new Promise(resolve => setTimeout(resolve)) // The page gets its colours when it is in its place.
    const [red, green, blue] = getComputedStyle(page).color.match(/[\d.]+/g) || [0, 0, 0]
    const dark = +red + +green + +blue > 380
    for (const node of diagrams) {
      if (!page.contains(node)) return
      try {
        node.replaceWith(await diagram(node.textContent, dark))
      } catch (error) {
        // The text stays, as it still says what was meant.
        const why = document.createElement('p')
        why.className = 'markdown-problem'
        why.textContent = say('This diagram could not be drawn.') + ' ' + (error?.message || '')
        node.after(why)
      }
    }
  }
  // One after the other: a machine takes only a few requests at once.
  const load = async () => {
    for (const [node, source] of pictures) {
      if (!page.contains(node)) return // The page shows another version by now.
      const url = await picture(source).catch(() => '')
      if (url) node.src = url
      if (!url || !(await node.decode().then(() => true, () => false))) node.replaceWith(Object.assign(document.createElement('span'),
        { className: 'markdown-picture', textContent: node.alt || say('Picture'), title: say('{name} could not be shown.', { name: source }) }))
    }
  }
  return Promise.all([load(), draw()])
}
