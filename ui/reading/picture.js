// A picture that can be made larger and smaller around any place, and moved by hand.
import { t } from '../i18n.js'
import { box, element } from '../nodes.js'

const EDGE = 14
const MOST = 40
const STEP = 1.25

/** `wide` and `high` are the size of `drawing` itself. */
export function picture(drawing, wide, high) {
  const frame = box('div', 'viewer-picture', drawing)
  frame.tabIndex = 0
  const label = Object.assign(element('input', 'viewer-zoom'), { type: 'text', inputMode: 'numeric' })
  label.setAttribute('aria-label', t('Zoom in percent'))
  label.title = t('Type a percentage')
  drawing.style.width = wide + 'px'
  drawing.style.height = high + 'px'
  let scale = 1
  let x = 0
  let y = 0
  let fitted = true

  const fit = () => Math.min(1, Math.max(1, frame.clientWidth - 2 * EDGE) / wide, Math.max(1, frame.clientHeight - 2 * EDGE) / high)
  const larger = () => wide * scale > frame.clientWidth + 1 || high * scale > frame.clientHeight + 1
  function draw() {
    // What is smaller than the window stands in its middle; the rest cannot be pushed out of it.
    const hold = (at, size, room) => (size <= room ? (room - size) / 2 : Math.min(EDGE, Math.max(room - size - EDGE, at)))
    x = hold(x, wide * scale, frame.clientWidth)
    y = hold(y, high * scale, frame.clientHeight)
    drawing.style.transform = `translate(${x}px, ${y}px) scale(${scale})`
    drawing.style.setProperty('--scale', scale)
    frame.classList.toggle('larger', larger())
    frame.classList.toggle('dots', scale >= 4)
    if (document.activeElement !== label) label.value = +(scale * 100).toFixed(scale < .1 ? 1 : 0) + '%'
  }
  /** Changes the size so that the place at `left`, `top` of the frame stays where it is. */
  function zoom(next, left = frame.clientWidth / 2, top = frame.clientHeight / 2, smooth = false) {
    next = Math.min(MOST, Math.max(Math.min(.05, fit()), next))
    x = left - (left - x) / scale * next
    y = top - (top - y) / scale * next
    scale = next
    fitted = false
    frame.classList.toggle('smooth', smooth)
    draw()
  }
  function whole(smooth = false) {
    zoom(fit(), undefined, undefined, smooth)
    fitted = true
  }
  const place = event => {
    const { left, top } = frame.getBoundingClientRect()
    return [event.clientX - left, event.clientY - top]
  }

  frame.addEventListener('wheel', event => {
    event.preventDefault()
    // A pinch on a touchpad arrives as a wheel with Ctrl, in smaller steps.
    const turn = event.deltaY * (event.deltaMode ? 33 : 1) * (event.ctrlKey && Math.abs(event.deltaY) < 50 ? .01 : .0018)
    zoom(scale * Math.exp(-Math.max(-.5, Math.min(.5, turn))), ...place(event))
  }, { passive: false })
  frame.addEventListener('dblclick', event => (fitted || !larger() ? zoom(fit() < .99 ? 1 : 2, ...place(event), true) : whole(true)))

  const fingers = new Map()
  const middle = () => {
    const [a, b = a] = fingers.values()
    return { at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], apart: Math.hypot(a[0] - b[0], a[1] - b[1]) }
  }
  frame.addEventListener('pointerdown', event => {
    if (event.button) return
    fingers.set(event.pointerId, place(event))
    frame.setPointerCapture(event.pointerId)
    frame.classList.remove('smooth')
    frame.classList.add('held')
  })
  frame.addEventListener('pointermove', event => {
    if (!fingers.has(event.pointerId)) return
    const before = middle()
    fingers.set(event.pointerId, place(event))
    const now = middle()
    if (!larger() && fingers.size < 2) return
    x += now.at[0] - before.at[0]
    y += now.at[1] - before.at[1]
    if (fingers.size > 1 && before.apart) zoom(scale * now.apart / before.apart, ...now.at)
    else draw()
  })
  for (const type of ['pointerup', 'pointercancel']) frame.addEventListener(type, event => {
    fingers.delete(event.pointerId)
    if (!fingers.size) frame.classList.remove('held')
  })
  drawing.addEventListener('dragstart', event => event.preventDefault())

  label.addEventListener('focus', () => label.select())
  label.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    const percent = parseFloat(label.value.replace(',', '.'))
    frame.focus({ preventScroll: true })
    if (event.key === 'Enter' && percent > 0) zoom(percent / 100, undefined, undefined, true)
    else draw()
  })
  label.addEventListener('blur', () => draw())

  const step = by => zoom(scale * STEP ** by, undefined, undefined, true)
  const keys = {
    '+': () => step(1), '=': () => step(1), '-': () => step(-1), _: () => step(-1), 0: () => whole(true), 1: () => zoom(1, undefined, undefined, true),
  }
  const moves = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] }
  new ResizeObserver(() => {
    if (!frame.clientWidth) return
    if (fitted) whole()
    else draw()
  }).observe(frame)
  return {
    node: frame, label, step, whole: () => whole(true),
    /** Whether the key was for the picture. */
    key(name) {
      if (moves[name] && larger()) {
        x += moves[name][0]
        y += moves[name][1]
        frame.classList.add('smooth')
        draw()
      } else if (Object.hasOwn(keys, name)) keys[name]()
      else return false
      return true
    },
  }
}
