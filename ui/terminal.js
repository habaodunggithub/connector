import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ClipboardPaste,
  Ellipsis,
  Keyboard,
  Plus,
  X,
} from 'lucide'
import { $, active, animate, btn, esc, icon, options, remember, tick, toast } from './dom.js'
import { t } from './i18n.js'
import { historyReader } from './history.js'
import { linkAt } from './links.js'
import { mobileKeyboard } from './keyboard.js'
import { pasteable } from './nodes.js'
import { cutRows, dressTerminal, terminalFont, terminalTheme } from './theme.js'
import { touchScroll } from './scroll.js'

const KEYS = [
  [Keyboard, 'keyboard', 'Keyboard'],
  ['Esc', '\x1b'],
  ['Tab', '\t'],
  ['Ctrl', 'ctrl'],
  ['^C', '\x03'],
  [ArrowUp, '\x1b[A', 'Up'],
  [ArrowDown, '\x1b[B', 'Down'],
  [ArrowLeft, '\x1b[D', 'Left'],
  [ArrowRight, '\x1b[C', 'Right'],
  [ClipboardPaste, 'paste', 'Paste'],
  ['/', '/'],
  ['-', '-'],
  ['|', '|'],
  ['~', '~'],
  ['^D', '\x04'],
]

/** The full-screen terminal: xterm, its key row and the state of one attachment. */
export function terminalScreen({ request, step, hold, follow }) {
  const screen = $('#console'),
    box = $('#terminal'),
    newest = $('#latest'),
    banner = $('#lost')
  let term = null,
    fit = null,
    keyboard = null,
    swipe = null,
    reader = null, // history laid over the live screen
    token = null,
    attached = false,
    lost = '', // the connection is 'gone', or 'back' and the terminal is on its way
    ctrl = false,
    scrolled = false, // tmux itself is in copy mode, started by another device
    leaving = false, // waiting for tmux to leave copy mode
    pasting = false,
    queued = '',
    first = '', // to paste as soon as the terminal shows something
    tabs = ''

  newest.onpointerdown = (e) => e.preventDefault()
  new ResizeObserver(() => fit?.fit()).observe(box)

  function setCtrl(on) {
    ctrl = on
    $('#ctrl')?.classList.toggle('on', on)
  }

  function paste(text) {
    setCtrl(false)
    pasting = true
    term?.paste(pasteable(text))
    pasting = false
  }

  /** What the person types or pastes. It always lands at the live end. */
  function send(data) {
    if (!attached) return
    if (ctrl) {
      const first = data.toUpperCase().charCodeAt(0)
      if (/^\x1b\[[A-D]$/.test(data)) data = '\x1b[1;5' + data[2]
      else if (first >= 64 && first <= 95) data = String.fromCharCode(first - 64) + data.slice(1)
      setCtrl(false)
    }
    reader.close()
    if (scrolled || leaving) leaveCopyMode(data)
    else Connector.send(data)
  }

  // Keys typed while a pane is in copy mode would be taken as its commands.
  // Leave it on the server first, then deliver what was typed.
  function leaveCopyMode(data = '') {
    queued += data
    scrolled = false
    newest.hidden = true
    if (leaving) return
    leaving = true
    request('scrollEnd', { token })
  }
  function latest() {
    swipe?.stop()
    reader?.close()
    if (scrolled) leaveCopyMode()
  }

  /** What the finger points at on the live screen, unless it is the row being typed on. */
  function tap(col, row) {
    const { active } = term.buffer
    if (row === active.cursorY) return false
    const cellsOf = (y) => {
      const line = y >= 0 && y < term.rows && active.getLine(active.viewportY + y)
      return line ? Array.from({ length: term.cols }, (_, x) => {
        const cell = line.getCell(x)
        return cell?.getWidth() === 0 ? '' : cell?.getChars() || ' '
      }) : undefined
    }
    const link = linkAt(cellsOf, col, row, term.cols)
    if (!link) return false
    follow(link, { col, row }, () => {
      if (!term) return
      // It was an ordinary tap after all. Programs that read the mouse get theirs.
      if (attached && term.modes.mouseTrackingMode !== 'none') {
        const at = `${col + 1};${row + 1}`
        Connector.send(`\x1b[<0;${at}M\x1b[<0;${at}m`)
      }
      keyboard.focus()
    })
    return true
  }

  function setLost(state) {
    lost = state
    banner.hidden = !state
    banner.textContent = t('Reconnecting…')
    box.classList.toggle('still', !!state)
  }

  function setFont(size) {
    size = Math.min(22, Math.max(8, Math.round(size)))
    if (!term || size === options.font) return
    remember({ font: size })
    term.options.fontSize = size
    fit.fit()
  }

  function press(key) {
    if (key === 'keyboard') keyboard.focus()
    else if (key === 'paste') Connector.paste?.()
    else if (key === 'ctrl') {
      setCtrl(!ctrl)
      keyboard.focus()
    } else keyboard.special(key)
  }

  // Built once: every key keeps the phone keyboard open, and arrows repeat when held.
  for (const [face, key, label] of KEYS) {
    const b = document.createElement('button')
    if (typeof face === 'string') b.textContent = face
    else b.innerHTML = icon(face)
    if (label) b.dataset.label = label
    if (key === 'ctrl') b.id = 'ctrl'
    let timer,
      repeated = false
    const stop = () => clearInterval(timer)
    b.onpointerdown = (e) => {
      e.preventDefault()
      repeated = false
      stop()
      if (!key.startsWith('\x1b[')) return
      timer = setTimeout(() => {
        repeated = true
        timer = setInterval(() => (term ? press(key) : stop()), 65)
      }, 380)
    }
    b.onpointerup = b.onpointercancel = b.onpointerleave = stop
    b.onclick = () => {
      if (!repeated && term) press(key)
    }
    $('#keys').append(b)
  }

  return {
    get token() {
      return token
    },
    get isOpen() {
      return !!term
    },
    get isAttached() {
      return attached
    },
    get isLost() {
      return lost === 'gone'
    },

    recolor() {
      if (term) dressTerminal(term, 'phone')
    },
    open(session, text = '') {
      token = session.token
      first = text
      newest.innerHTML = icon(ArrowDown) + t('Latest')
      for (const b of document.querySelectorAll('#keys [data-label]')) b.setAttribute('aria-label', t(b.dataset.label))
      screen.hidden = false
      animate(screen, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], 220)
      term = new XTerm({
        cursorBlink: true,
        fontSize: options.font,
        fontFamily: terminalFont(), // see main.css
        scrollback: 0, // The history lives in tmux.
        theme: terminalTheme('phone'),
      })
      fit = new FitAddon()
      term.loadAddon(fit)
      cutRows(term)
      term.open(box)
      // xterm itself reports clicks and answers questions from tmux. Those are not typing
      // and must not end reading the history.
      term.onData((data) => {
        if (pasting) send(data)
        else if (attached) Connector.send(data)
      })
      keyboard = mobileKeyboard(term, send, paste)
      // tmux passes on what is copied in it, also by programs such as Claude Code.
      // A question for the phone's clipboard (?) stays unanswered.
      term.parser.registerOscHandler(52, (data) => {
        const packed = data.slice(data.indexOf(';') + 1)
        if (packed && packed !== '?')
          try {
            const text = new TextDecoder().decode(Uint8Array.from(atob(packed), (c) => c.charCodeAt(0)))
            Connector.copy?.(text)
            toast(t('Copied to the phone'))
          } catch {
            // Not base64, so nothing was copied.
          }
        return true
      })
      let pinched = 0
      reader = historyReader(term, {
        ask: (col, row) => request('history', { token, col, row }),
        wheel: (dy, place) => swipe.wheel(dy, place),
        tap(rows, col, row, cols, place) {
          const link = linkAt(rows, col, row, cols)
          if (link) follow(link, place, () => keyboard?.focus())
          else keyboard.focus()
        },
        changed(open, copyMode) {
          if (open) {
            swipe.attach(reader.view)
            scrolled = copyMode
          }
          newest.hidden = !open && !scrolled
        },
      })
      swipe = touchScroll(term, {
        reader,
        send: (data) => {
          if (attached) Connector.send(data)
        },
        hold() {
          tick()
          hold()
        },
        tap,
        canStep: () => tabs.split('data-act="window:').length > 2,
        step(direction) {
          tick()
          step(direction)
        },
        pinch(ratio, begin) {
          if (begin) {
            pinched = options.font
            reader.close()
          }
          setFont(pinched * ratio)
        },
      })
      term.onResize(({ cols, rows }) => {
        if (attached) Connector.resize(cols, rows)
      })
      this.paint(session)
      fit.fit()
      request('attach', { token, rows: term.rows, cols: term.cols })
    },

    /** Header: session name, then its windows as tabs. */
    paint(session) {
      if (!term || !session) return
      const { panes } = active(session.windows)
      if (panes.length === 1) reader.expect(panes[0])
      const html =
        btn('detach', ArrowLeft, '', 'circle', t('Leave the terminal, keep the session')) +
        `<b class="clip">${esc(session.name)}</b><div class="tabs">${
          session.windows.length > 1
            ? session.windows
                .map(
                  (w) =>
                    `<span class="chip ${w.active ? 'on' : ''} ${w.waiting && !w.active ? 'rang' : ''}"><button data-act="window:${esc(w.id)}" aria-pressed="${w.active}">${w.index} ${esc(w.name)}</button>${w.active ? btn('closeWindow:' + esc(w.id), X, '', '', t('Close this window')) : ''}</span>`,
                )
                .join('')
            : ''
        }${btn('newWindow', Plus, '', 'chip', t('New window'))}</div>` +
        btn('tools', Ellipsis, '', 'circle', t('Tools'))
      if (html === tabs) return
      tabs = html
      $('#terminalBar').innerHTML = html
      $('#terminalBar .chip.on')?.scrollIntoView({ inline: 'center', block: 'nearest' })
    },

    attached() {
      if (!term) return false
      if (lost) {
        // tmux draws everything again, on a terminal that knows nothing.
        reader.close()
        reader.printed()
        term.reset()
        setLost('')
      }
      attached = true
      Connector.resize(term.cols, term.rows)
      return true
    },
    /** The network is gone. What is on the screen stays there, to be read. */
    pause() {
      if (!term) return
      attached = scrolled = leaving = false
      queued = ''
      newest.hidden = !reader.view
      setLost('gone')
    },
    resume() {
      setLost('back')
      request('attach', { token, rows: term.rows, cols: term.cols })
    },
    output(data) {
      if (!attached) return
      reader.printed()
      term.write(Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0)))
      if (first) {
        const text = first
        first = ''
        setTimeout(() => paste(text), 250) // tmux tells by then how it wants to be pasted into.
      }
    },
    paste,
    /** tmux is back at the live end of the pane: deliver what was typed meanwhile. */
    scrollEnded() {
      leaving = false
      const data = queued
      queued = ''
      if (data && attached) Connector.send(data)
    },
    history(answer, from) {
      if (term && from === token) reader.arrived(answer)
    },
    /** History and copy mode belong to one window, so leave them before showing another. */
    settle() {
      latest()
      reader?.printed()
      reader?.expect({ program: false })
    },
    latest,
    setFont,

    close() {
      if (!term) return
      Connector.hideKeyboard()
      swipe.stop()
      reader.close()
      setCtrl(false)
      attached = scrolled = leaving = false
      queued = tabs = first = ''
      setLost('')
      newest.hidden = true
      term.dispose()
      term = fit = swipe = reader = keyboard = token = null
      box.replaceChildren()
      screen.hidden = true
    },
  }
}
