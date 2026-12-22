import { X } from 'lucide'
import { $, btn, esc } from './dom.js'
import { t } from './i18n.js'

const sheet = $('#sheet')

/** The one bottom sheet. Showing another replaces its content in place. */
export function show(title, body) {
  sheet.style.transform = ''
  sheet.innerHTML = `<div class="grab"><i></i><h2 class="grow">${esc(title)}</h2>${btn('cancel', X, '', 'circle', t('Close'))}</div><div class="body">${body}</div>`
  sheet.classList.toggle('night', !$('#console').hidden)
  if (!sheet.open) sheet.showModal()
}
export const hide = () => sheet.close()
export const isOpen = () => sheet.open

/** A sheet with one text field. `accept` returns a message to refuse the value. */
export function ask(title, { value = '', placeholder = '', keyboard = 'text', submit, accept }) {
  show(
    title,
    `<form><input inputmode="${keyboard}" aria-label="${esc(title)}" spellcheck="false" autocomplete="off" autocapitalize="off" value="${esc(value)}" placeholder="${esc(placeholder)}">
    <p class="problem"></p><button class="solid full" type="submit">${esc(submit)}</button></form>`,
  )
  const form = sheet.querySelector('form'),
    field = form.querySelector('input')
  field.focus()
  field.select()
  form.onsubmit = (e) => {
    e.preventDefault()
    const message = accept(field.value)
    if (message) form.querySelector('.problem').textContent = message
    else {
      hide()
      Connector.hideKeyboard()
    }
  }
}

sheet.addEventListener('click', (e) => {
  if (e.target === sheet && e.clientY < sheet.getBoundingClientRect().top) hide()
})

// Drag the top of the sheet down to dismiss it.
let from = null,
  dy = 0,
  at = 0
sheet.addEventListener(
  'touchstart',
  (e) => {
    from = e.touches.length === 1 && e.target.closest('.grab') ? e.touches[0].clientY : null
    dy = 0
    at = e.timeStamp
  },
  { passive: true },
)
sheet.addEventListener(
  'touchmove',
  (e) => {
    if (from === null) return
    dy = Math.max(0, e.touches[0].clientY - from)
    sheet.style.transition = 'none'
    sheet.style.transform = `translateY(${dy}px)`
  },
  { passive: true },
)
function release(e) {
  if (from === null) return
  from = null
  sheet.style.transition = ''
  const speed = dy / Math.max(1, e.timeStamp - at)
  if (e.type === 'touchend' && (dy > sheet.offsetHeight / 3 || (dy > 24 && speed > 0.5))) hide()
  sheet.style.transform = ''
}
sheet.addEventListener('touchend', release, { passive: true })
sheet.addEventListener('touchcancel', release, { passive: true })
