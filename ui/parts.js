// What the pages about the whole network share, on the phone and on the desktop: which machines there
// are, their buttons and their numbers. `shell` is desktop/app.js or ui/shell.js: how each app talks.
import { Laptop, Server, Smartphone } from 'lucide'
import { call, closeSheet, message, openSheet } from 'shell'
import { t } from './i18n.js'
import { box, bytes, element, icon } from './nodes.js'
export { bytes }

export const state = {
  machines: [],
  selected: '',
  section: 'sessions',
  /** What was measured last on each machine, by its id. */
  readings: new Map(),
}
/** Steps to other pages. Each app fills these in, so that no part has to import it. */
export const go = {}

export const machine = () => state.machines.find(host => host.id === state.selected)
export const machineBy = id => state.machines.find(host => host.id === id)
export const labelOf = id => machineBy(id)?.label || t('A removed machine')
export const request = (id, op, fields) => call('request', { id, body: { ...fields, op } })
/** Termux and the Connector app itself both run on a phone. The app has files, but no terminals. */
export const hasTerminals = host => host.platform !== 'android'
export const platformIcon = host => (host.platform === 'termux' ? Server : host.platform === 'android' ? Smartphone : Laptop)

/* Numbers */

export const size = n => (typeof n === 'number' ? bytes(n).replace('.0 ', ' ') : '')
const COUNTS = {
  item: n => t(n === 1 ? '{n} item' : '{n} items', { n }),
  file: n => t(n === 1 ? '{n} file' : '{n} files', { n }),
  folder: n => t(n === 1 ? '{n} folder' : '{n} folders', { n }),
  machine: n => t(n === 1 ? '{n} machine' : '{n} machines', { n }),
}
export const count = (n, one) => COUNTS[one](n)
/** One file by its name, more of them as a number. */
export const named = items => (items.length === 1 ? items[0].name : count(items.length, 'item'))

export function uptime(seconds) {
  if (!seconds) return ''
  if (seconds < 3600) return t('up {n} min', { n: Math.floor(seconds / 60) })
  const hours = Math.floor(seconds / 3600)
  if (hours < 24) return t(hours === 1 ? 'up {n} hour' : 'up {n} hours', { n: hours })
  const days = Math.floor(hours / 24)
  return t(days === 1 ? 'up {n} day' : 'up {n} days', { n: days })
}

const ROOM = 60 // measurements in a curve
const mean = values => (values.length ? values.reduce((a, b) => a + b) / values.length : 0)
/** A new reading of the parts, added to the curves of the ones before. */
export function record(reading, result) {
  const machine = result.machine
  return {
    machine,
    programs: result.programs || reading?.programs,
    load: machine ? [...(reading?.load || []), Math.round(mean(machine.cpu?.threads || []))].slice(-ROOM) : [],
  }
}

/* Buttons */

/** What a machine says is English. The phone may know it in the language of the person. */
export const clean = text => t(text.replace(/^Error invoking remote method '[^']+': \w*Error: /, ''))

export async function run(action, control, errorBox) {
  if (control) control.disabled = true
  if (errorBox) errorBox.hidden = true
  try {
    return await action()
  } catch (error) {
    if (errorBox) {
      errorBox.textContent = clean(error.message)
      errorBox.hidden = false
    } else {
      message(error.message, true)
    }
  } finally {
    if (control) control.disabled = false
  }
}

export function button(label, action, className) {
  const item = element('button', className, label)
  item.type = 'button'
  item.addEventListener('click', event => run(() => action(event), item))
  return item
}

export function iconButton(symbol, label, action, className = 'circle') {
  const item = button('', action, className)
  item.setAttribute('aria-label', label)
  item.title = label
  item.append(icon(symbol))
  return item
}

/** A row of a panel or a sheet, the same as on the phone. */
export function itemRow(symbol, label, action, note = '', className = '') {
  const item = button('', action, ('item ' + className).trim())
  item.append(icon(symbol), element('span', 'grow', label))
  if (note) item.append(element('small', 'clip', note))
  return item
}

/** A row that leaves the sheet before it does its work. */
export function leave(symbol, label, action, className) {
  return itemRow(symbol, label, () => {
    closeSheet()
    return action()
  }, '', className)
}

/** One choice of machines, as rows in the sheet. */
export function pickMachine(title, note, machines, action) {
  openSheet(title, note, ...machines.map(host => leave(platformIcon(host), host.label, () => action(host))))
}

export const head = (title, ...rest) => box('div', 'head', element('h2', 'grow', title), ...rest)
