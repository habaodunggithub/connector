// Folders that the person pinned, for each machine, the newest first.
import { message, stored } from 'shell'
import { t } from './i18n.js'

const known = new Map()
const listeners = new Set()

export function pinsOf(id) {
  if (!known.has(id)) known.set(id, JSON.parse(stored.get('pins-' + id) || '[]'))
  return known.get(id)
}
function keep(id, pins) {
  known.set(id, pins)
  stored.set('pins-' + id, JSON.stringify(pins))
  listeners.forEach(action => action(id))
}

/** `action(id)` hears that the pins of a machine are others now. The answer ends that. */
export function onPins(action) {
  listeners.add(action)
  return () => listeners.delete(action)
}

export const isPinned = (id, path) => pinsOf(id).includes(path)
export function togglePin(id, path) {
  const there = isPinned(id, path)
  keep(id, there ? pinsOf(id).filter(pin => pin !== path) : [path, ...pinsOf(id)])
  message(t(there ? 'Unpinned' : 'Pinned'))
}

/** A folder has another place now, or none without `to`. Pins in it go along. Answers with those that are gone. */
export function movePins(id, from, to) {
  const inside = pin => pin === from || pin.startsWith(from + '/')
  const lost = pinsOf(id).filter(inside)
  if (!lost.length) return []
  keep(id, to ? [...new Set(pinsOf(id).map(pin => (inside(pin) ? to + pin.slice(from.length) : pin)))] : pinsOf(id).filter(pin => !inside(pin)))
  return to ? [] : lost
}
export const putBack = (id, pins) => { if (pins.length) keep(id, [...new Set([...pinsOf(id), ...pins])]) }

/** Each pin with a short name. Folders with the same name also tell which folder they are in. */
export function namedPins(id) {
  const last = (path, n) => path.split('/').filter(Boolean).slice(-n).join('/') || '/'
  const names = pinsOf(id).map(path => last(path, 1))
  return pinsOf(id).map((path, i) => ({ path, name: names.filter(name => name === names[i]).length > 1 ? last(path, 2) : names[i] }))
}
