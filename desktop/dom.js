// Building blocks shared by the desktop pages. Text from a computer only ever enters as textContent.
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
