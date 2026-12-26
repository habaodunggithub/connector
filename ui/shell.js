// How the pages about the whole network talk to Android and to the person. desktop/app.js is the same
// for the desktop app, so that both apps can share those pages.
import { $, tick, toast } from './dom.js'
import { t } from './i18n.js'
import picture from './logo.webp'
import { box, element } from './nodes.js'
import { button, clean, run } from './parts.js'
import { hide, isOpen, show } from './sheet.js'

export const logo = picture
/** A finger drags the page, not files, and there are no keys to tell about. */
export const touch = true
export const withKey = label => label

/* Hub.java answers wishes in any order, so each has a number. */

const wishes = new Map()
let numbers = 0
export function call(op, args = {}) {
  if (op === 'copy') return Connector.copy?.(args.text)
  return new Promise((resolve, reject) => {
    wishes.set(++numbers, { resolve, reject })
    Connector.call(JSON.stringify({ n: numbers, op, args }))
  })
}
const listeners = []
export const onTransfers = action => listeners.push(action)
/** What Hub.java tells. False when the event is not one of its. */
export function heard(event, value) {
  if (event === 'transfers') listeners.forEach(action => action(JSON.parse(value)))
  else if (event === 'answer') {
    const { n, result, error } = JSON.parse(value)
    const wish = wishes.get(n)
    wishes.delete(n)
    if (error) wish?.reject(new Error(error))
    else wish?.resolve(result)
  } else return false
  return true
}

/** The page has no storage of its own, so Android keeps its notes. */
export const stored = {
  get: name => Connector.note?.(name) || '',
  set: (name, text) => Connector.keepNote?.(name, text),
}

export const message = (text = '') => text && toast(clean(text))

/** What the person can do about an error, as a button, or nothing. */
export const remedy = (error, host) => host.here && /may not see the files/.test(error.message)
  ? button(t('Allow access to all files'), () => Connector.allow('files'), 'outline') : null

/** Holding a row does what its three dots do. */
export function onMenu(target, action) {
  let timer, start
  const stop = () => clearTimeout(timer)
  target.addEventListener('pointerdown', event => {
    if (event.target.closest('.circle')) return
    start = event
    timer = setTimeout(() => {
      tick()
      // The finger lifts later, and that must not press the row as well.
      const swallow = event => { event.preventDefault(); event.stopPropagation() }
      addEventListener('click', swallow, { capture: true, once: true })
      addEventListener('pointerup', () => setTimeout(() => removeEventListener('click', swallow, true), 60), { once: true })
      run(action)
    }, 420)
  })
  target.addEventListener('pointermove', event => { if (Math.hypot(event.clientX - start?.clientX, event.clientY - start?.clientY) > 10) stop() })
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) target.addEventListener(type, stop)
  target.addEventListener('contextmenu', event => event.preventDefault())
}

/* Sheets */

const body = () => $('#sheet .body')
export const closeSheet = () => isOpen() && hide()

export function openSheet(title, note, ...rows) {
  show(title, '')
  body().append(...[note && element('p', 'path', note), ...rows].filter(Boolean))
}

/** Asks before something changes: one field, or only yes and no. The sheet stays until it is done. */
export function changeDialog(title, description, submit, action, field, danger = false) {
  show(title, '')
  const problem = element('p', 'problem')
  problem.setAttribute('role', 'alert')
  const send = element('button', (danger ? 'danger' : 'solid') + ' grow', submit)
  const back = button(t('Cancel'), hide, 'outline grow')
  const form = box('form', '', element('p', 'path', description))
  let input
  if (field) {
    input = element('input')
    Object.assign(input, { value: field.value ?? '', maxLength: field.maxLength ?? 4096, required: true, spellcheck: false, autocomplete: 'off', autocapitalize: 'off' })
    input.setAttribute('aria-label', field.label)
    form.append(input)
  }
  form.append(problem, box('div', 'between', back, send))
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (send.disabled) return
    send.disabled = true
    problem.textContent = ''
    try {
      await action(input?.value)
      if (!form.isConnected) return
      hide()
      Connector.hideKeyboard()
    } catch (error) {
      problem.textContent = clean(error.message)
    } finally {
      send.disabled = false
    }
  })
  body().append(form)
  if (input) {
    input.focus()
    input.select()
  }
}
