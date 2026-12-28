// Building blocks of pages that are made of nodes. Text from a computer only ever enters as textContent.
import { createElement } from 'lucide'

export function element(tag, className, label) {
  const item = document.createElement(tag)
  if (className) item.className = className
  if (label !== undefined) item.textContent = label
  return item
}

export function box(tag, className, ...children) {
  const item = element(tag, className)
  item.append(...children.filter(Boolean))
  return item
}

export function icon(symbol) {
  const graphic = createElement(symbol)
  graphic.setAttribute('aria-hidden', 'true')
  return graphic
}

export function fact(label, value) {
  return box('div', 'fact', element('span', '', label), element('span', '', value))
}

/** A bar that is filled up to `part`, from 0 to 1. */
export function meter(part) {
  const bar = box('span', 'meter', element('i'))
  bar.style.setProperty('--part', part.toFixed(3))
  return bar
}

export function bytes(n) {
  const i = Math.min(4, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024)))
  return (n / 1024 ** i).toFixed(i ? 1 : 0) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][i]
}

/** A path as one word for the shell of a machine. Windows has its own way to write both. */
export function word(host, path) {
  if (host.platform !== 'windows') return /^[\p{L}\p{N}_@%+=:,./-]+$/u.test(path) ? path : "'" + path.replaceAll("'", "'\\''") + "'"
  const own = path.replace(/^\/(?=[a-z]:)/i, '').replaceAll('/', '\\').replace(/^[a-z]:$/i, '$&\\')
  if (/^[\p{L}\p{N}_@+=:.\\-]+$/u.test(own)) return own
  // PowerShell fills in what follows a $ between double quotes, and cmd knows no single ones.
  return /[$`]/.test(own) ? "'" + own.replaceAll("'", "''") + "'" : '"' + own + '"'
}

/** Text that is safe to paste: control characters could end the paste early and run the rest as if it had been typed. */
export const pasteable = text => text.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
