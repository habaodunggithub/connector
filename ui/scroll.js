// Touch on the terminal. A vertical drag reads the history, a sideways swipe moves to the
// next tmux window and a pinch changes the text size. Holding still shows the text to copy.
const WHEEL_UP = 64,
  WHEEL_DOWN = 65,
  BEAT = 50, // ms between wheel events: Claude Code takes a faster stream for a spun wheel and leaps
  SLOP = 8,
  STEP = 64, // sideways travel that switches windows
  HOLD = 480, // ms
  GLIDE = 520 // ms for a fling to lose most of its speed

export function touchScroll(term, { reader, send, hold, canStep, step, pinch }) {
  const live = term.element
  let start = null, // first touch, until the direction is known or while dragging
    at = { col: 1, row: 1 }, // the cell under it, from 1
    height = 1, // of a row
    last = 0,
    rest = 0,
    dragging = false,
    sideways = null, // horizontal travel in px, or null
    span = 0, // distance between two fingers when a pinch began
    samples = [],
    glide = 0,
    stoppedGlide = false,
    holding = 0,
    held = false,
    turns = 0, // of the wheel, not sent yet; positive is up
    sent = 0,
    beat = 0

  function locate(x, y) {
    const r = live.querySelector('.xterm-screen').getBoundingClientRect()
    const clamp = (n, max) => Math.min(max, Math.max(1, n))
    height = r.height / term.rows
    at = {
      col: clamp(Math.floor(((x - r.left) / r.width) * term.cols) + 1, term.cols),
      row: clamp(Math.floor((y - r.top) / height) + 1, term.rows),
    }
  }

  function stopGlide() {
    const was = glide !== 0
    cancelAnimationFrame(glide)
    glide = 0
    return was
  }

  const spread = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)
  const both = () => [live, reader.view].filter(Boolean)
  function slide(x, transition) {
    for (const el of both()) {
      el.style.transition = transition
      el.style.transform = x ? `translateX(${x}px)` : ''
    }
  }
  function slideBack() {
    sideways = null
    slide(0, 'transform .24s cubic-bezier(.2,.8,.2,1)')
  }

  /** `native` marks the history itself: the browser already scrolls it vertically. */
  function attach(el, native) {
    const keep = (e) => {
      if (native) return
      e.preventDefault()
      e.stopPropagation()
    }
    el.addEventListener(
      'touchstart',
      (e) => {
        stoppedGlide = stopGlide()
        if (stoppedGlide) reader.release()
        if (sideways !== null) slideBack()
        clearTimeout(holding)
        held = false
        if (e.touches.length !== 1) {
          start = null
          if (e.touches.length === 2) {
            span = spread(e.touches)
            pinch(1, true)
          }
          return
        }
        span = 0
        const t = e.touches[0]
        start = { x: t.clientX, y: t.clientY }
        last = t.clientY
        rest = 0
        dragging = false
        samples = [{ y: t.clientY, t: e.timeStamp }]
        if (native) return // The browser selects the word itself.
        if (!stoppedGlide)
          holding = setTimeout(() => {
            start = null
            held = true
            hold()
          }, HOLD)
        locate(t.clientX, t.clientY)
        reader.prepare(at.col - 1, at.row - 1)
      },
      { capture: true, passive: true },
    )

    el.addEventListener(
      'touchmove',
      (e) => {
        if (span && e.touches.length === 2) {
          keep(e)
          pinch(spread(e.touches) / span)
          return
        }
        if (!start || e.touches.length !== 1) return
        const t = e.touches[0]
        if (sideways !== null) {
          keep(e)
          sideways = t.clientX - start.x
          slide(sideways * (canStep() ? 0.4 : 0.08), 'none')
          return
        }
        if (!dragging) {
          const dx = t.clientX - start.x,
            dy = t.clientY - start.y
          if (Math.abs(dy) < SLOP && Math.abs(dx) < SLOP) return
          clearTimeout(holding)
          if (Math.abs(dx) > Math.abs(dy)) {
            sideways = dx
            return
          }
          if (native) {
            start = null
            return
          }
          dragging = true
          last = t.clientY - Math.sign(dy) // Start from here, without a jump over the slop.
        }
        keep(e)
        reader.move(t.clientY - last)
        last = t.clientY
        samples.push({ y: t.clientY, t: e.timeStamp })
        while (samples.length > 2 && e.timeStamp - samples[0].t > 90) samples.shift()
      },
      { capture: true, passive: native },
    )

    el.addEventListener(
      'touchend',
      (e) => {
        // A drag, or a tap that only stopped a fling, must not open the keyboard.
        clearTimeout(holding)
        if (held || dragging || stoppedGlide || span || sideways !== null) e.preventDefault()
        if (!e.touches.length) span = 0
        if (sideways !== null) {
          const direction = sideways < 0 ? 'next' : 'previous'
          const far = Math.abs(sideways) > STEP && canStep()
          slideBack()
          start = null
          if (far) step(direction)
          return
        }
        const was = dragging && start
        start = null
        dragging = false
        if (was) fling(e.timeStamp)
      },
      { capture: true, passive: false },
    )

    el.addEventListener(
      'touchcancel',
      () => {
        clearTimeout(holding)
        if (dragging) reader.release()
        start = null
        dragging = false
        span = 0
        if (sideways !== null) slideBack()
      },
      { capture: true, passive: true },
    )
  }

  function fling(now) {
    const a = samples[0],
      b = samples.at(-1)
    let v = b.t > a.t ? (b.y - a.y) / (b.t - a.t) : 0 // px per ms
    if (Math.abs(v) < 0.15 || now - b.t > 80) {
      reader.release()
      return
    }
    v = Math.max(-6, Math.min(6, v))
    let before = performance.now()
    const frame = (time) => {
      const dt = Math.min(48, Math.max(0, time - before))
      before = time
      const kept = Math.exp(-dt / GLIDE)
      const going = reader.move(v * GLIDE * (1 - kept))
      v *= kept
      glide = going && Math.abs(v) > 0.02 ? requestAnimationFrame(frame) : 0
      if (!glide) reader.release()
    }
    glide = requestAnimationFrame(frame)
  }

  function turn() {
    beat = 0
    if (!turns) return
    sent = performance.now()
    send(`\x1b[<${turns > 0 ? WHEEL_UP : WHEEL_DOWN};${at.col};${at.row}M`.repeat(Math.abs(turns)))
    turns = 0
  }

  attach(live, false)

  return {
    stop: stopGlide,
    attach: (view) => attach(view, true),
    /** For programs that scroll themselves: px of travel become mouse-wheel events. */
    wheel(dy, rows = 3) {
      rest += dy
      const travel = height * rows
      const n = Math.trunc(rest / travel)
      if (!n) return
      rest -= n * travel
      turns += n
      if (!beat) beat = setTimeout(turn, Math.max(0, sent + BEAT - performance.now()))
    },
  }
}
