// How large text is shown. It is one size for all files, and stays for the next time.
import { Minus, Plus } from 'lucide'
import { stored, withKey } from 'shell'
import { t } from '../i18n.js'
import { box } from '../nodes.js'
import { button, iconButton } from '../parts.js'
import { pinch } from './pinch.js'

const SIZES = [.5, .67, .8, .9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4]
const NORMAL = SIZES.indexOf(1)
const PAGES = '.viewer-text, .viewer-markdown'
const open = new Map() // The files that show text, and what tells their size.

let size = SIZES.indexOf(Number(stored.get('textSize')))
if (size < 0) size = NORMAL
const percent = () => Math.round(SIZES[size] * 100) + '%'
const apply = () => document.documentElement.style.setProperty('--text-size', SIZES[size])
apply()

/** The wheel with Ctrl over a node: `step(by, event)` with 1 for larger and -1 for smaller. What is in the node hears nothing of it. */
export function controlWheel(node, step) {
  let turned = 0
  node.addEventListener('wheel', event => {
    if (!event.ctrlKey) return
    event.preventDefault()
    event.stopPropagation()
    // A pinch on a touchpad arrives as a wheel with Ctrl, in many small steps.
    const turn = event.deltaY * (event.deltaMode ? 33 : 1) * (Math.abs(event.deltaY) < 50 ? 4 : 1)
    turned = turned * turn < 0 ? turn : turned + turn
    if (Math.abs(turned) < 60) return
    step(turned < 0 ? 1 : -1, event)
    turned = 0
  }, { passive: false, capture: true })
}

/** Remembers what is `y` below the top of a page. The answer puts it there again. */
function hold(page, y) {
  const { left, top } = page.getBoundingClientRect()
  const found = page.matches('.viewer-markdown') && document.elementFromPoint(left + page.clientWidth / 2, top + y)
  if (found && page.firstChild !== found && page.firstChild.contains(found)) {
    const part = rect => (top + y - rect.top) / rect.height
    const before = part(found.getBoundingClientRect())
    return () => {
      const now = found.getBoundingClientRect()
      page.scrollTop += (before - part(now)) * now.height
    }
  }
  const before = (page.scrollTop + y) / page.scrollHeight
  return () => { page.scrollTop = before * page.scrollHeight - y }
}

/** `at` is the place in `view` that stays where it is, from the top of its page. */
function change(next, view, at = 0) {
  next = Math.max(0, Math.min(SIZES.length - 1, next))
  if (next === size) return
  const back = [...open.keys()].map(other => {
    const page = other.stage.querySelector(PAGES)
    // At its start a page stays at its start.
    return page?.scrollTop ? hold(page, other === view ? at : 0) : () => {}
  })
  size = next
  stored.set('textSize', String(SIZES[size]))
  apply()
  for (const label of open.values()) label.textContent = percent()
  for (const action of back) action()
}

/** Buttons, keys, two fingers and the wheel with Ctrl for the size of the text in a file. */
export function textSize(view) {
  const { stage, signal } = view
  const step = (by, at) => change(size + by, view, at)
  const normal = () => change(NORMAL, view)
  const label = button(percent(), normal, 'viewer-size-now')
  label.title = withKey(t('Back to the normal size'), 'Ctrl+0')
  const keys = { '+': () => step(1), '=': () => step(1), '-': () => step(-1), _: () => step(-1), 0: normal }
  view.key = name => {
    if (!Object.hasOwn(keys, name)) return false
    keys[name]()
    return true
  }
  if (!open.has(view)) {
    controlWheel(stage, (by, event) => step(by, event.clientY - stage.getBoundingClientRect().top))
    let spread = 1
    pinch(stage, (by, x, y) => {
      spread *= by
      if (spread > 1 / 1.12 && spread < 1.12) return
      change(size + (spread > 1 ? 1 : -1), view, y - stage.getBoundingClientRect().top)
      spread = 1
    })
    signal.addEventListener('abort', () => open.delete(view), { once: true })
  }
  open.set(view, label)
  return box('div', 'viewer-size', iconButton(Minus, withKey(t('Smaller text'), 'Ctrl+-'), () => step(-1)), label,
    iconButton(Plus, withKey(t('Larger text'), 'Ctrl++'), () => step(1)))
}
