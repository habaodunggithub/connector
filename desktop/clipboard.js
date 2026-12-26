// Copying and pasting in terminals. All tabs share the clipboard of this computer, so what is copied
// on one machine can be pasted on another. Selecting is copying, as it is inside tmux.
import { ClipboardPaste, Copy } from 'lucide'
import { call, leave, message, openSheet, run } from './app.js'
import { pasteable } from '../ui/nodes.js'

const names = tab => tab.name + ' · ' + tab.host.label

/** What is marked in a tab: by the browser in the history, by xterm in the live terminal. */
const marked = tab => (tab.history ? String(getSelection()) : tab.term.getSelection())

async function copy(text) {
  if (!text) return
  await call('copy', { text })
  message('Copied. Paste it in any terminal with Ctrl+Shift+V.')
}

export async function paste(tab, text) {
  if (!tab) return
  if (tab.closed) throw new Error('This terminal is closed. Open the session again.')
  const found = text || await call('clipboard')
  if (!found) return message('The clipboard has no text.')
  tab.term.paste(pasteable(found))
  tab.term.focus()
}

/** `others()` lists the other open tabs, `activate(tab)` shows one, with its history put away. */
export function bindClipboard(tab, { isActive, others, activate }) {
  const { pane, term } = tab
  const pasteInto = (target, text) => {
    activate(target)
    return paste(target, text)
  }

  // tmux tells the terminal what is copied in it. Only the one in use may change the clipboard, and
  // a question for what is in there (?) stays unanswered.
  term.parser.registerOscHandler(52, data => {
    const packed = data.slice(data.indexOf(';') + 1)
    if (!packed || packed === '?' || !isActive() || !document.hasFocus()) return true
    try {
      const text = new TextDecoder().decode(Uint8Array.from(atob(packed), letter => letter.charCodeAt(0)))
      run(() => copy(text))
    } catch {
      // Not base64, so nothing was copied.
    }
    return true
  })

  // With Shift, or in the history, the text is marked here instead of in tmux.
  pane.addEventListener('mousedown', event => {
    if (event.button === 2) return event.stopPropagation() // tmux would open a menu of its own below ours.
    if (event.button) return
    const before = marked(tab)
    // The button may be let go outside the terminal.
    document.addEventListener('mouseup', () => setTimeout(() => {
      const text = pane.isConnected && isActive() ? marked(tab) : ''
      if (text !== before) run(() => copy(text))
    }), { once: true })
  }, true)
  pane.addEventListener('mouseup', event => { if (event.button === 2) event.stopPropagation() }, true)

  pane.addEventListener('contextmenu', event => {
    event.preventDefault()
    event.stopPropagation()
    const text = marked(tab)
    openSheet(tab.name, tab.host.label,
      text && leave(Copy, 'Copy', () => copy(text), 'strong'),
      leave(ClipboardPaste, 'Paste here', () => pasteInto(tab), text ? '' : 'strong'),
      ...others().map(other => leave(ClipboardPaste, (text ? 'Copy into ' : 'Paste into ') + names(other), () => pasteInto(other, text))))
  }, true)
}

/** Ctrl+C and Ctrl+V belong to the programs in the terminal, so these two take Shift as well. */
export function clipboardKey(event, tab, pasteHere) {
  const letter = event.key.toLowerCase()
  const both = event.ctrlKey && event.shiftKey && !event.altKey
  if ((both && letter === 'v') || (event.shiftKey && !event.ctrlKey && event.key === 'Insert')) run(pasteHere)
  else if ((both && letter === 'c') || (event.ctrlKey && !event.shiftKey && event.key === 'Insert')) {
    const text = marked(tab)
    if (text) run(() => copy(text))
    else message('Select some text first.')
  } else return false
  return true
}
