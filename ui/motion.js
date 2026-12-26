// How the app moves. Nothing here decides what is shown: a panel is drawn anew,
// and this file bridges the old picture to the new one.
const OUT = 'cubic-bezier(.23, 1, .32, 1)'
const BOTH = 'cubic-bezier(.77, 0, .175, 1)'
const SETTLE = 'cubic-bezier(.25, 1.22, .4, 1)'
export const calm = matchMedia('(prefers-reduced-motion: reduce)')
let byKey = false
addEventListener('keydown', () => { byKey = true }, true)
addEventListener('pointerdown', () => { byKey = false }, true)

/** What the keyboard starts happens at once. Who asked for less motion only gets fades. */
export const still = () => byKey || calm.matches

export const keyed = (node, key) => {
  node.dataset.key = key
  return node
}

/** Slides or fades a node in. Under reduced motion only the fade is left. */
export function enter(node, { x = 0, y = 0, delay = 0, duration = 240 } = {}) {
  const from = { opacity: 0 }
  if (!calm.matches) from.transform = `translate(${x}px, ${y}px)`
  return node.animate([from, { opacity: 1, transform: 'none' }], { duration, delay, easing: OUT, fill: 'backwards' })
}

/** A node glides from where it was to where it is now. */
function glide(node, dy, duration = 260) {
  if (Math.abs(dy) > 1) node.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration, easing: OUT })
}

/** Rows that stay glide to their new place, new ones come in, lost ones fade where they were. */
export function rearrange(panel, change, { delay = 0 } = {}) {
  if (still() || !panel.isConnected) return change()
  const frame = panel.getBoundingClientRect()
  const before = new Map([...panel.querySelectorAll('[data-key]')].map(node => [node.dataset.key, { node, place: node.getBoundingClientRect() }]))
  change()
  let fresh = 0
  for (const node of panel.querySelectorAll('[data-key]')) {
    const old = before.get(node.dataset.key)
    before.delete(node.dataset.key)
    if (old) glide(node, old.place.top - node.getBoundingClientRect().top)
    else enter(node, { y: 8, delay: delay + Math.min(fresh++, 6) * 35 })
  }
  for (const { node, place } of before.values()) {
    if (place.bottom < frame.top || place.top > frame.bottom) continue
    const ghost = node.cloneNode(true)
    delete ghost.dataset.key
    Object.assign(ghost.style, { position: 'absolute', left: place.left - frame.left + 'px',
      top: place.top - frame.top + panel.scrollTop + 'px', width: place.width + 'px', pointerEvents: 'none' })
    ghost.inert = true
    panel.append(ghost)
    ghost.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateX(-14px)' }], { duration: 150, easing: OUT })
      .finished.catch(() => {}).then(() => ghost.remove())
  }
}
export const redraw = (panel, nodes, options) => rearrange(panel, () => panel.replaceChildren(...nodes), options)

/** Moves whole panels from where they were, after something above them grew or shrank. */
export function follow(panels, change) {
  const tops = panels.map(panel => panel.getBoundingClientRect().top)
  change()
  if (!still()) panels.forEach((panel, i) => glide(panel, tops[i] - panel.getBoundingClientRect().top, 280))
}

/** The ring around the chosen card is one thing that travels, not one per card. */
export function placeRing(grid, jump) {
  const ring = grid.ring ||= Object.assign(document.createElement('i'), { className: 'ring' })
  const from = ring.isConnected ? getComputedStyle(ring).transform : ''
  const card = grid.querySelector("[aria-current='true']")
  if (!card) return ring.remove()
  const to = `translate(${card.offsetLeft + 7}px, ${card.offsetTop + 7}px)`
  Object.assign(ring.style, { width: card.offsetWidth - 14 + 'px', height: card.offsetHeight - 14 + 'px', transform: to })
  if (!ring.isConnected) grid.append(ring)
  if (from && from !== 'none' && !jump && !still()) {
    ring.getAnimations().forEach(animation => animation.cancel())
    ring.animate([{ transform: from }, { transform: to }], { duration: 420, easing: SETTLE })
  }
}

/** Copied files hop from their rows into the tray. Tells how long the tray should wait for them. */
export function hop(rows, picture, tray, wait = 0) {
  const end = tray.getBoundingClientRect()
  if (still() || !rows.length || !end.width) return 0
  const x = end.left + Math.min(64, end.width / 2)
  const y = end.top + Math.min(70, end.height / 2)
  rows.slice(0, 5).forEach((row, i) => {
    const start = row.querySelector('.pick').getBoundingClientRect()
    const dx = x - start.left
    const dy = y - start.top
    const outer = document.createElement('div')
    const inner = picture(row)
    outer.className = 'hop'
    Object.assign(outer.style, { left: start.left - 8 + 'px', top: start.top - 8 + 'px' })
    outer.append(inner)
    document.body.append(outer)
    const timing = { duration: 460, delay: wait + i * 45, fill: 'both' }
    // Sideways at an even pace, upwards with a throw: together that is an arc.
    outer.animate([{ transform: 'none' }, { transform: `translateX(${dx}px)` }], { ...timing, easing: 'cubic-bezier(.45, .05, .55, .95)' })
    inner.animate([
      { transform: 'scale(.8)', opacity: 0 },
      { transform: `translateY(${Math.min(dy, 0) * .75 - 46}px) scale(1)`, opacity: 1, offset: .5 },
      { transform: `translateY(${dy}px) scale(.45)`, opacity: .2 },
    ], { ...timing, easing: 'ease-in-out' }).finished.catch(() => {}).then(() => outer.remove())
  })
  setTimeout(() => tray.animate([{ transform: 'none' }, { transform: 'scale(1.018)' }, { transform: 'none' }], { duration: 300, easing: OUT }), wait + 390)
  return wait + 360
}

const BARS = '.meter, .threads > i'
const value = bar => Number(bar.style.getPropertyValue('--part')) || 0
function run(bar, from, timing) {
  const to = value(bar)
  const upright = !bar.classList.contains('meter')
  const at = part => (upright ? `translateY(${(100 - part * 100).toFixed(2)}%)` : `translateX(${(part * 100 - 100).toFixed(2)}%)`)
  const frames = [{ transform: at(from) }, { transform: at(to) }]
  const options = { easing: OUT, fill: 'backwards', ...timing }
  if (upright) bar.animate(frames, { ...options, pseudoElement: '::before' })
  else bar.firstChild.animate(frames, options)
}
/** Bars that are drawn anew run from the values that the old ones had. */
export function runMeters(root, change, duration = 420) {
  const before = [...root.querySelectorAll(BARS)].map(value)
  change()
  if (calm.matches) return
  root.querySelectorAll(BARS).forEach((bar, i) => {
    if (Math.abs((before[i] ?? 0) - value(bar)) > .004) run(bar, before[i] ?? 0, { duration })
  })
}

/** The other theme opens like a lens from the button that was pressed. */
export function lens(button, change) {
  if (still() || !document.startViewTransition) return change()
  const frame = button.getBoundingClientRect()
  const x = frame.left + frame.width / 2
  const y = frame.top + frame.height / 2
  const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
  document.startViewTransition(change).ready.then(() => document.documentElement.animate(
    { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] },
    { duration: 620, easing: BOTH, pseudoElement: '::view-transition-new(root)' })).catch(() => {})
}

/** Another page comes in part by part. Everything can be clicked while it plays. */
export function arrange(parts, { slow = false } = {}) {
  if (byKey) return
  parts.forEach((part, i) => part.animate([
    { opacity: 0, transform: calm.matches ? 'none' : `translateY(${slow ? 16 : 10}px) scale(${slow ? .985 : .995})` },
    { opacity: 1, transform: 'none' },
  ], { duration: slow ? 480 : 280, delay: Math.min(i, 12) * (slow ? 45 : 22), easing: OUT, fill: 'backwards' }))
}

/** The first time numbers are there, they count up, and their bars run along. */
export function countUp(root) {
  if (still()) return
  root.querySelectorAll('.stat').forEach((stat, i) => {
    const number = stat.querySelector('b')
    const text = number.textContent
    const goal = Number(text)
    const start = performance.now() + i * 22
    if (stat.querySelector('.meter')) run(stat.querySelector('.meter'), 0, { duration: 700, delay: i * 22 })
    const count = time => {
      if (number.dataset.goal !== String(goal)) return  // A newer reading came in between.
      const t = Math.min(1, Math.max(0, (time - start) / 700))
      number.textContent = t < 1 ? Math.round(goal * (1 - (1 - t) ** 4)) : text
      if (t < 1 && number.isConnected) requestAnimationFrame(count)
      else delete number.dataset.goal
    }
    if (!Number.isFinite(goal)) return
    number.dataset.goal = goal
    number.textContent = 0
    requestAnimationFrame(count)
  })
}
