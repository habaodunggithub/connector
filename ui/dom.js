import { createElement } from 'lucide'
import { locale, speak, t } from './i18n.js'

export const $ = (sel) => document.querySelector(sel)
/** The paired computer: user, ip, host, port, home. Empty before pairing. */
export const host = JSON.parse(Connector.config())
export const icon = (i) => createElement(i).outerHTML
export const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
export const btn = (act, i, txt = '', cls = 'circle', label = txt) =>
  `<button class="${cls}" data-act="${esc(act)}" aria-label="${esc(label)}">${i ? icon(i) : ''}${txt ? `<span class="clip">${esc(txt)}</span>` : ''}</button>`
export const row = (act, i, txt, note = '', cls = '') =>
  `<button class="item ${cls}" data-act="${esc(act)}">${icon(i)}<span class="grow">${esc(txt)}</span>${note ? `<small class="clip">${esc(note)}</small>` : ''}</button>`

export const active = (list) => list.find((x) => x.active) || list[0]
/** What a session wants the person to know, as [kind, words]. Nothing while it simply runs. */
export function news(s) {
  const ended = s.windows.flatMap((w) => w.panes).filter((p) => p.dead)
  const failed = ended.find((p) => p.code !== 0)
  if (s.windows.some((w) => w.waiting)) return ['waiting', t('Waiting for you')]
  if (failed) return ['failed', failed.code ? t('Failed ({n})', { n: failed.code }) : t('Stopped')]
  if (ended.length) return ['done', t('Finished')]
}
export const basename = (path) => path.split('/').pop() || '/'
/** Lets a long path wrap after a slash instead of in the middle of a name. */
export const wrapPath = (path) => esc(path).replaceAll('/', '/<wbr>')

export const bytes = (n) => {
  const i = Math.min(4, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024)))
  return (n / 1024 ** i).toFixed(i ? 1 : 0) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][i]
}
export const when = (timestamp) =>
  new Date(timestamp * 1000).toLocaleString(locale(), {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  })
export const windows = (n) => t(n === 1 ? '{n} window' : '{n} windows', { n })
/** Elapsed time as [number, unit]. The number is null within the first minute. */
export const elapsed = (seconds) =>
  seconds < 60
    ? [null, t('Just now')]
    : seconds < 3600
      ? [Math.floor(seconds / 60), t('min')]
      : seconds < 86400
        ? [Math.floor(seconds / 3600), t('hours')]
        : [Math.floor(seconds / 86400), t('days')]

export function shortPath(path) {
  const { home } = host
  return home && (path === home || path.startsWith(home + '/')) ? '~' + path.slice(home.length) : path
}

const NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_ -]{0,39}$/u
/** Returns what is wrong with a session name, or nothing when tmux will take it. */
export function nameProblem(name, sessions) {
  if (!NAME.test(name)) return t('Use letters, digits, spaces, _ or -. Start with a letter, a digit or _.')
  if (sessions.some((s) => s.name === name)) return t('A session with this name already exists.')
}
/** A free session name taken from the folder it starts in. */
export function nameFor(path, sessions) {
  const base =
    (path === host.home || path === '~' ? 'home' : basename(path))
      .normalize('NFC')
      .replace(/[^\p{L}\p{N}_-]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'terminal'
  let name = base
  for (let i = 2; sessions.some((s) => s.name === name); i++) name = base + '-' + i
  return name
}

let letter
/** Makes the text of a pane that is `cols` wide fit its box, as far as it can still be read. */
export function fitText(box, cols) {
  if (!cols) return // an older connector.py
  if (!letter) {
    const pen = document.createElement('canvas').getContext('2d')
    pen.font = '100px monospace'
    letter = pen.measureText('W').width / 100
  }
  const { paddingLeft, paddingRight } = getComputedStyle(box)
  const room = box.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight) - 1
  box.style.fontSize = Math.min(11.5, Math.max(7.5, room / cols / letter)) + 'px'
}

/** Makes `box` show `html` by changing only what differs, so what is there keeps its focus and transitions. */
export function blend(box, html) {
  const next = document.createElement('template')
  next.innerHTML = html
  match(box, next.content)
}
function match(old, next) {
  const wanted = [...next.childNodes]
  wanted.forEach((b, i) => {
    const a = old.childNodes[i]
    if (!a) old.append(b)
    else if (a.nodeName !== b.nodeName) a.replaceWith(b)
    else if (a.nodeType !== Node.ELEMENT_NODE) {
      if (a.data !== b.data) a.data = b.data
    } else {
      for (const { name } of [...a.attributes]) if (!b.hasAttribute(name)) a.removeAttribute(name)
      for (const { name, value } of b.attributes) if (a.getAttribute(name) !== value) a.setAttribute(name, value)
      match(a, b)
    }
  })
  while (old.childNodes.length > wanted.length) old.lastChild.remove()
}

const calm = matchMedia('(prefers-reduced-motion: reduce)')
export function animate(el, frames, ms) {
  if (!calm.matches) el.animate(frames, { duration: ms, easing: 'cubic-bezier(.2,.8,.2,1)' })
}

let toastTimer
/** A short message, with a button when there is something to do about it. */
export function toast(msg, act, label) {
  const box = $('#toast')
  clearTimeout(toastTimer)
  box.textContent = msg
  if (act) box.insertAdjacentHTML('beforeend', btn(act, null, label, 'undo'))
  box.classList.add('on')
  toastTimer = setTimeout(() => box.classList.remove('on'), act ? 7000 : 2600)
}

// What the phone remembers between launches.
export const options = { theme: 'light', lang: 'en', lock: true, font: 12, ...JSON.parse(Connector.options?.() || '{}') }
speak(options.lang)
export function remember(change) {
  Object.assign(options, change)
  Connector.saveOptions?.(JSON.stringify(options))
}
export const tick = () => Connector.tick?.()
