// How the pages about the whole network talk to Android and to the person. desktop/app.js is the same
// for the desktop app, so that both apps can share those pages.
import { $, host as paired, tick, toast } from './dom.js'
import { t } from './i18n.js'
import picture from './logo.webp'
import { box, element } from './nodes.js'
import { button, clean, run } from './parts.js'
import { hide, isOpen, show } from './sheet.js'

export const logo = picture
/** A finger drags the page, not files, and there are no keys to tell about. */
export const touch = true
export const withKey = label => label

/** The name of a paired machine among all of them. */
export const idOf = machine => machine.here ? 'here' : machine.ip + ':' + (machine.port || 22)

/* Hub.java answers wishes in any order, so each has a number. */

const wishes = new Map()
let numbers = 0
export async function call(op, args = {}) {
  if (own[op]) return own[op](args)
  return ask(op, args)
}
function ask(op, args) {
  return new Promise((resolve, reject) => {
    wishes.set(++numbers, { resolve, reject })
    Connector.call(JSON.stringify({ n: numbers, op, args }))
  })
}

/* Open files (Viewing.java). Their bytes go to the page as text, in both directions. */

const TOO_MUCH = 'The phone cannot show this kind of file. Save it on the phone and open it with another app.'
const refuse = () => { throw new Error(TOO_MUCH) }
function packed(bytes) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return btoa(text)
}
/** What needs no machine, or is said in another way than on the desktop. */
const own = {
  copy: ({ text }) => Connector.copy?.(text),
  openLink: ({ url }) => Connector.browse(url),
  async openFile(args) {
    const found = await ask('openFile', args)
    return { ...found, url: new URL(found.url, location.href).href, head: Uint8Array.from(atob(found.head), (letter) => letter.charCodeAt(0)) }
  },
  saveFile: ({ data, ...args }) => ask('saveFile', { ...args, data: packed(data) }),
  tidy() {},
  // There is no LibreOffice and no FFmpeg here.
  calculate: () => null,
  pdfOf: refuse,
  pictureOf: refuse,
  mediaOf: refuse,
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
  // Before every machine had pins, those of the paired computer were kept in a place of their own.
  get: name => Connector.note?.(name) || (name === 'pins-' + idOf(paired) && Connector.folders?.()) || '',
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
