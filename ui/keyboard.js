import { t } from './i18n.js'

// Gboard may replace a composing word several times. Forward only the changed
// suffix instead of passing every composition event through xterm's textarea.
export function mobileKeyboard(term, send, paste) {
  const input = document.createElement('textarea')
  input.className = 'ime'
  input.setAttribute('aria-label', t('Type into the terminal'))
  input.autocapitalize = 'off'
  input.autocomplete = 'off'
  input.setAttribute('autocorrect', 'off')
  input.spellcheck = false
  input.inputMode = 'url'
  term.textarea.readOnly = true
  term.textarea.tabIndex = -1
  term.element.append(input)
  let before = ''
  function clear() {
    before = ''
    input.value = ''
  }
  function special(data) {
    clear()
    send(data)
  }
  const keys = {
    Enter: '\r',
    Tab: '\t',
    Escape: '\x1b',
    ArrowUp: '\x1b[A',
    ArrowDown: '\x1b[B',
    ArrowLeft: '\x1b[D',
    ArrowRight: '\x1b[C',
    Delete: '\x1b[3~',
    Backspace: '\x7f',
  }
  input.onkeydown = (e) => {
    if (keys[e.key] && !e.isComposing) {
      e.preventDefault()
      special(keys[e.key])
    } else if (e.ctrlKey && /^[a-z]$/i.test(e.key)) {
      e.preventDefault()
      special(String.fromCharCode(e.key.toUpperCase().charCodeAt(0) - 64))
    }
  }
  input.onbeforeinput = (e) => {
    if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') {
      e.preventDefault()
      special('\r')
    } else if (e.inputType === 'deleteContentBackward' && !input.value) {
      e.preventDefault()
      special('\x7f')
    }
  }
  input.onpaste = (e) => {
    e.preventDefault()
    clear()
    paste(e.clipboardData.getData('text/plain'))
  }
  input.oninput = (e) => {
    const value = input.value
    const old = Array.from(before),
      next = Array.from(value)
    let i = 0
    while (i < old.length && old[i] === next[i]) i++
    const delta = '\x7f'.repeat(old.length - i) + next.slice(i).join('').replace(/\n/g, '\r')
    if (delta) send(delta)
    before = value
    if (!e.isComposing && (/\s$/.test(value) || value.length > 128)) clear()
  }
  input.onblur = clear
  const focus = () => input.focus({ preventScroll: true })
  term.element.addEventListener('click', focus)
  return { focus, special }
}
