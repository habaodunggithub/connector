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
  if (!text) {
    const found = await call('clipboard')
    if (found.picture) return pastePicture(tab)
    if (!found.text) return message('The clipboard has no text or picture.')
    text = found.text
  }
  tab.term.paste(pasteable(text))
  tab.term.focus()
}

/** A terminal takes only text, so the picture is saved on its machine and the path is pasted. */
async function pastePicture(tab) {
  message('Sending the picture to ' + tab.host.label + '…')
  const { saved, text } = await call('sendPicture', { id: tab.host.id })
  if (tab.closed) throw new Error('This terminal is closed. The picture was saved as ' + saved)
  tab.term.paste(text + ' ')
  tab.term.focus()
  message('Picture saved as ' + saved)
}

/** These turn the path of a picture into the picture, and take Ctrl+V for one. */
const TAKES_PICTURES = /^(claude|codex)$/

async function wantsPicture(tab) {
  if (!(await call('clipboard')).picture) return false
  const { sessions } = await call('request', { id: tab.host.id, body: { op: 'targets' } })
  const session = sessions.find(item => item.token === tab.token)
  const pane = session?.windows.find(item => item.active)?.panes.find(item => item.active)
  return !!pane && TAKES_PICTURES.test(pane.cmd)
}

/** Claude Code looks for the picture on its own machine, where the clipboard of this one is not. */
async function controlV(tab) {
  if (tab.held) return tab.held.push('\x16')
  // What is typed until the answer is there has to come after this key.
  tab.held = []
  const picture = await wantsPicture(tab).catch(() => false)
  const { held } = tab
  tab.held = null
  if (!picture) tab.send('\x16')
  held.forEach(tab.send)
  if (picture) await pastePicture(tab)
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

/**
 * Ctrl+C and Ctrl+V belong to the programs in the terminal, so these two take Shift as well.
 * Only a picture for a program that takes one goes with Ctrl+V alone.
 */
export function clipboardKey(event, tab, pasteHere) {
  const letter = event.key.toLowerCase()
  const both = event.ctrlKey && event.shiftKey && !event.altKey
  if ((both && letter === 'v') || (event.shiftKey && !event.ctrlKey && event.key === 'Insert')) run(pasteHere)
  else if ((both && letter === 'c') || (event.ctrlKey && !event.shiftKey && event.key === 'Insert')) {
    const text = marked(tab)
    if (text) run(() => copy(text))
    else message('Select some text first.')
  } else if (event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && letter === 'v' &&
      event.target === tab.term.textarea && !tab.closed) run(() => controlV(tab))
  else return false
  return true
}
