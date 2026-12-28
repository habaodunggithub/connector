// How the desktop app talks to its main process and to the person. ui/parts.js holds what the phone has, too.
import { clean, run } from '../ui/parts.js'
export * from '../ui/parts.js'

export const api = window.connectorDesktop
export const $ = selector => document.querySelector(selector)
export const call = (operation, args) => api.call(operation, args)
export const onTransfers = action => api.transfers(action)
export const stored = {
  get: name => localStorage.getItem(name),
  set: (name, text) => localStorage.setItem(name, text),
}
/** A window has a keyboard and a mouse that can drag things, and this computer has files to upload. */
export const touch = false
export const logo = 'logo.webp'
export const withKey = (label, keys) => label + ' (' + keys + ')'
export const platformName = host => ({ termux: 'Termux', android: 'Android', windows: 'Windows' })[host.platform] || 'Linux'
/** What the person can do about an error, as a button. Here they can only try again. */
export const remedy = () => null

/** Right click does what the three dots do. */
export function onMenu(target, action) {
  target.addEventListener('contextmenu', event => {
    event.preventDefault()
    run(action)
  })
}

let toastTimer
export function message(text = '', error = false) {
  const item = $('#toast')
  clearTimeout(toastTimer)
  if (!text) return item.classList.remove('on')
  item.textContent = clean(text)
  item.classList.toggle('error', error)
  item.setAttribute('role', error ? 'alert' : 'status')
  item.classList.add('on')
  // Work that is still going on stays until its result replaces it.
  if (!text.endsWith('…')) toastTimer = setTimeout(() => item.classList.remove('on'), error ? 8000 : 4000)
}

export function form(id, action) {
  const target = $(id)
  const submit = target.querySelector('[type=submit]')
  target.addEventListener('submit', event => {
    event.preventDefault()
    if (submit.disabled) return
    const data = Object.fromEntries(new FormData(target))
    run(() => action(data, target), submit, target.querySelector('.inline-error'))
  })
}

export function dialog(selector) {
  const item = $(selector)
  item.querySelector('.inline-error').hidden = true
  if (!item.open) item.showModal()
}

let applyChange
export function changeDialog(title, description, submit, action, field, danger = false) {
  $('#item-dialog').close()
  $('#change-title').textContent = title
  $('#change-description').textContent = description
  const label = $('#change-label')
  const input = label.querySelector('input')
  label.hidden = input.disabled = !field
  if (field) {
    label.firstElementChild.textContent = field.label
    input.value = field.value ?? ''
    input.maxLength = field.maxLength ?? 4096
    input.required = true
  }
  const send = $('#change [type=submit]')
  send.textContent = submit
  send.className = danger ? 'danger' : 'solid'
  applyChange = action
  dialog('#change-dialog')
  if (field) {
    input.focus()
    input.select()
  }
}
form('#change', async ({ value }, target) => {
  const action = applyChange
  await action(value)
  if (applyChange === action) target.closest('dialog').close()
})

export function openSheet(title, location, ...rows) {
  $('#item-title').textContent = title
  $('#item-location').textContent = location
  $('#item-location').hidden = !location
  $('#item-actions').replaceChildren(...rows.filter(Boolean))
  dialog('#item-dialog')
}

export const closeSheet = () => $('#item-dialog').close()
