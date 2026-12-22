import { RefreshCw } from 'lucide'
import { $, icon, tick } from './dom.js'

/** Holding an element with data-hold runs that action instead of its tap. */
export function holdable(run) {
  let timer,
    start,
    fired = false
  const stop = () => clearTimeout(timer)
  document.addEventListener('pointerdown', (e) => {
    fired = false
    const el = e.target.closest('[data-hold]')
    if (!el || e.target.closest('[data-act]') !== el) return
    start = e
    timer = setTimeout(() => {
      fired = true
      tick()
      run(el.dataset.hold)
    }, 420)
  })
  document.addEventListener('pointermove', (e) => {
    if (start && Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > 10) stop()
  })
  for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, stop)
  document.addEventListener('contextmenu', (e) => {
    if (e.target.closest('[data-hold]')) e.preventDefault()
  })
  document.addEventListener(
    'click',
    (e) => {
      if (!fired) return
      fired = false
      e.preventDefault()
      e.stopPropagation()
    },
    true,
  )
}

/** Pull the page down from its top to refresh. */
export function pullToRefresh(page, run) {
  const orb = $('#pull')
  const LIMIT = 76
  let from = null,
    pull = 0
  orb.innerHTML = icon(RefreshCw)
  const place = (y) => {
    orb.style.transform = `translate(-50%, ${y}px) rotate(${y * 3}deg)`
    orb.style.opacity = Math.min(1, y / 40)
  }
  page.addEventListener(
    'touchstart',
    (e) => {
      from = scrollY <= 0 && e.touches.length === 1 ? e.touches[0] : null
      pull = 0
    },
    { passive: true },
  )
  page.addEventListener(
    'touchmove',
    (e) => {
      if (!from) return
      const t = e.touches[0],
        dy = t.clientY - from.clientY
      if (scrollY > 0 || (!pull && Math.abs(t.clientX - from.clientX) > Math.abs(dy))) {
        from = null
        settle()
        return
      }
      const before = pull
      pull = Math.max(0, Math.min(LIMIT + 14, dy * 0.45))
      if (before < LIMIT && pull >= LIMIT) tick()
      orb.classList.add('drag')
      place(pull)
    },
    { passive: true },
  )
  function settle() {
    orb.classList.remove('drag')
    place(0)
  }
  page.addEventListener('touchend', () => {
    if (from && pull >= LIMIT) {
      orb.classList.remove('drag')
      orb.classList.add('spin')
      place(64)
      run()
    } else settle()
    from = null
  })
  page.addEventListener('touchcancel', () => {
    from = null
    settle()
  })
  return {
    done() {
      if (!orb.classList.contains('spin')) return
      orb.classList.remove('spin')
      settle()
    },
  }
}
