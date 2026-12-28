// How large the letters of the terminals are: one size for all of them, that stays for the next time.
import { stored } from './app.js'

const NORMAL = 13 // px
const LEAST = 8
const MOST = 32
const listeners = new Set()

let size = Number(stored.get('terminalSize'))
if (!(size >= LEAST && size <= MOST)) size = NORMAL

export const terminalSize = () => size
/** `action(size, was)` hears of each change. */
export const onTerminalSize = action => listeners.add(action)

/** Makes the letters larger or smaller by some px, or as large as at first with `by` 0. */
export function changeTerminalSize(by) {
  const next = by ? Math.max(LEAST, Math.min(MOST, size + by)) : NORMAL
  if (next === size) return
  const was = size
  size = next
  stored.set('terminalSize', String(size))
  listeners.forEach(action => action(size, was))
}

/** Ctrl with +, - or 0, as in other terminals. Ctrl+Shift+- stays with the shell, where it takes back an edit. */
export function terminalSizeKey(event) {
  if (!event.ctrlKey || event.altKey || event.metaKey) return false
  const by = { '+': 1, '=': 1, '-': -1, 0: 0 }[event.key]
  if (by === undefined) return false
  changeTerminalSize(by)
  return true
}
