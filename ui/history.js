// Reading earlier output. The history lives in tmux; a compressed copy of it is laid over
// the live screen as ordinary scrolling text, so the phone scrolls it without the network.
import { $ } from './dom.js'
import { blocks, html, plain } from './ansi.js'
import { cells } from './links.js'

const LINES = 40 // per block
const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 16))

async function unpack(data) {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))
  return blocks(await new Response(stream).text(), LINES)
}

/** `ask(col, row)` requests a copy, `wheel(px, place)` scrolls a program that does it itself. */
export function historyReader(term, { ask, wheel, changed, tap }) {
  const box = $('#terminal'),
    screen = term.element.querySelector('.xterm-screen')
  let copy = null, // last answer
    stale = true, // the terminal printed something after it was asked for
    waiting = false,
    dropped = 0, // answers on their way that are no longer wanted
    program = false, // the last answer: it scrolls itself
    pull = 0, // px dragged before the copy arrived; positive shows older lines
    driven = false, // a finger that began on the live screen, or its glide, moves the view
    touching = false,
    view = null,
    line = 0

  const metrics = () => ({
    w: parseFloat(screen.style.width) / term.cols,
    h: parseFloat(screen.style.height) / term.rows,
  })
  const bottom = () => view.scrollHeight - view.clientHeight
  const covers = (col, row) =>
    copy &&
    col >= copy.left &&
    col < copy.left + copy.width &&
    row >= copy.top &&
    row < copy.top + copy.height

  /** A touch may become a scroll, so fetch what it would show right away. */
  function prepare(col, row) {
    pull = 0
    if (view || waiting || (!stale && covers(col, row))) return
    // A program that scrolled itself most likely still does. Ask, but do not wait for it.
    if (!copy?.program || !covers(col, row)) copy = null
    waiting = true
    stale = false
    ask(col, row)
  }

  // Unpacking takes a moment, so answers queue up to be handled in the order they came.
  let order = Promise.resolve()
  const arrived = (answer) => (order = order.then(() => take(answer)))

  async function take(answer) {
    if (answer && !answer.program)
      try {
        answer.text = await unpack(answer.data)
      } catch {
        answer = null
      }
    if (dropped) {
      dropped--
      return
    }
    waiting = false
    program = !!answer?.program
    copy = answer
    if (!answer) {
      reset()
      stale = true
    } else if (pull) apply()
  }

  /** What the list of sessions tells about the only pane in view. */
  function expect(pane) {
    if (pane.program === undefined) return // an older connector.py
    program = pane.program
    if (program) copy = { program, id: pane.id, cmd: pane.cmd, left: 0, top: 0, width: Infinity, height: Infinity }
    else if (copy?.program) copy = null
  }

  function reset() {
    pull = 0
    screen.style.transform = ''
  }

  /** Moves by dy px, now or as soon as it is known who has to scroll. */
  function move(dy) {
    driven = true
    if (view) {
      const top = view.top - dy
      view.top = Math.min(bottom(), Math.max(0, top))
      view.scrollTop = view.top
      return view.top === top
    }
    pull += dy
    if (copy) return apply()
    if (!waiting) return false
    // Until then the live screen follows the finger.
    if (!program) {
      const y = Math.min(Math.max(0, pull), box.clientHeight * 0.9)
      screen.style.transform = y ? `translateY(${y}px)` : ''
    }
    return true
  }

  function apply() {
    if (copy.program) {
      const dy = pull
      reset()
      wheel(dy, copy)
      return true
    }
    if (pull <= 0) {
      reset()
      return false
    }
    open()
    return true
  }

  function open() {
    const { w, h } = metrics(),
      { left, top, width, height, text } = copy
    line = h
    view = document.createElement('div')
    view.className = 'history'
    view.cols = term.cols
    const x = screen.offsetLeft + left * w,
      y = screen.offsetTop + top * h
    Object.assign(view.style, {
      left: x + 'px',
      top: y + 'px',
      width: left + width >= term.cols ? box.clientWidth - x + 'px' : width * w + 'px',
      // Tied to the lower edge, so the keyboard shortens the view like the pane itself.
      bottom: box.clientHeight - y - height * h + 'px',
      fontSize: term.options.fontSize + 'px',
      lineHeight: h + 'px',
    })
    const parts = text.list.map((block) => {
      const el = document.createElement('div')
      el.style.height = block.count * h + 'px'
      el.block = block
      return el
    })
    const probe = document.createElement('span')
    probe.textContent = 'W'.repeat(50)
    view.append(probe)
    box.append(view)
    view.style.letterSpacing = w - probe.getBoundingClientRect().width / 50 + 'px'
    probe.remove()
    view.append(...parts)
    const draw = (el) => {
      if (el) el.innerHTML = html(el.block, term.options.theme)
    }
    const near = Math.ceil((pull + view.clientHeight) / h / LINES) + 1
    for (let i = 0; i < near; i++) draw(parts.pop())
    const mine = view
    const rest = () => {
      if (view !== mine) return
      for (let i = 0; i < 3; i++) draw(parts.pop())
      if (parts.length) idle(rest, { timeout: 120 })
    }
    idle(rest, { timeout: 120 })

    view.top = Math.max(0, bottom() - pull)
    view.scrollTop = view.top
    reset()
    view.addEventListener('touchstart', () => (touching = true), { passive: true })
    for (const type of ['touchend', 'touchcancel'])
      view.addEventListener(type, () => (touching = false), { passive: true })
    let timer
    if ('onscrollend' in window) view.addEventListener('scrollend', settle)
    else
      view.addEventListener('scroll', () => {
        clearTimeout(timer)
        timer = setTimeout(settle, 140)
      }, { passive: true })
    // A tap types without losing the place. Holding a word selects it.
    view.addEventListener('click', (e) => {
      if (!getSelection().isCollapsed) return
      const edge = view.getBoundingClientRect()
      const row = (n) => {
        const block = text.list[Math.floor(n / LINES)]
        const line = block && n >= 0 ? plain(block.text).split('\n')[n % LINES] : null
        return line == null ? undefined : cells(line)
      }
      tap(row, Math.floor((e.clientX - edge.left) / w), Math.floor((e.clientY - edge.top + view.scrollTop) / h), width, { col: left, row: top })
    })
    changed(true, copy.mode)
  }

  /** Back at the end: the live screen takes over again. */
  function settle() {
    if (view && !driven && !touching && bottom() - view.scrollTop < line / 2) close()
  }

  function close() {
    if (waiting) dropped++
    waiting = driven = touching = false
    reset()
    if (!view) return
    view.remove()
    view = null
    changed(false)
  }

  term.onResize(({ cols }) => {
    if (view && cols !== view.cols) close()
  })

  return {
    prepare,
    arrived,
    expect,
    move,
    close,
    get view() {
      return view
    },
    /** The finger, or the glide after it, has come to rest. */
    release() {
      driven = false
      if (!view) {
        // Nothing opened yet: the answer still will, with what was pulled so far.
        if (!waiting) reset()
        return
      }
      settle()
    },
    printed: () => (stale = true),
  }
}
