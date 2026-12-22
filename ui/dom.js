import { createElement } from 'lucide'

export const $ = (sel) => document.querySelector(sel)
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
export const basename = (path) => path?.split('/').pop() || '/'
/** Lets a long path wrap after a slash instead of in the middle of a name. */
export const wrapPath = (path) => esc(path).replaceAll('/', '/<wbr>')

export const bytes = (n) => {
  const i = Math.min(4, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024)))
  return (n / 1024 ** i).toFixed(i ? 1 : 0) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][i]
}
export const when = (timestamp) =>
  new Date(timestamp * 1000).toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  })
/** Elapsed time as [number, unit]. The number is null within the first minute. */
export const elapsed = (seconds) =>
  seconds < 60
    ? [null, 'Vừa xong']
    : seconds < 3600
      ? [Math.floor(seconds / 60), 'phút']
      : seconds < 86400
        ? [Math.floor(seconds / 3600), 'giờ']
        : [Math.floor(seconds / 86400), 'ngày']

export function shortPath(path) {
  for (const [base, label] of [
    [host.projects, basename(host.projects)],
    [host.home, '~'],
  ])
    if (base && (path === base || path.startsWith(base + '/'))) return label + path.slice(base.length)
  return path
}

const NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_ -]{0,39}$/u
/** Returns what is wrong with a session name, or nothing when tmux will take it. */
export function nameProblem(name, sessions) {
  if (!NAME.test(name)) return 'Dùng chữ, số, dấu cách, _ hoặc -. Bắt đầu bằng chữ, số hoặc _.'
  if (sessions.some((s) => s.name === name)) return 'Đã có phiên mang tên này.'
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

const calm = matchMedia('(prefers-reduced-motion: reduce)')
export function animate(el, frames, ms) {
  if (!calm.matches) el.animate(frames, { duration: ms, easing: 'cubic-bezier(.2,.8,.2,1)' })
}

let toastTimer
export function toast(msg) {
  const box = $('#toast')
  clearTimeout(toastTimer)
  box.textContent = msg
  box.classList.add('on')
  toastTimer = setTimeout(() => box.classList.remove('on'), 2600)
}

// What the phone remembers between launches.
export const options = { theme: 'auto', font: 12, ...JSON.parse(Connector.options?.() || '{}') }
export function remember(change) {
  Object.assign(options, change)
  Connector.saveOptions?.(JSON.stringify(options))
}
export const tick = () => Connector.tick?.()
