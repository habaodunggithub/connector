// How the network page moves. Nothing here decides what is shown: a panel is drawn anew,
// and this file bridges the old picture to the new one.
const OUT = 'cubic-bezier(.23, 1, .32, 1)', BOTH = 'cubic-bezier(.77, 0, .175, 1)', LIQUID = 'cubic-bezier(.25, 1.22, .4, 1)'
const calm = matchMedia('(prefers-reduced-motion: reduce)')
let byKey = false, opened = false
addEventListener('keydown', () => { byKey = true }, true)
addEventListener('pointerdown', () => { byKey = false }, true)
/** What the keyboard starts happens at once. Who asked for less motion only gets fades. */
const still = () => !opened || byKey || calm.matches
const keyed = (node, key) => { node.dataset.key = key; return node }

/** Slides or fades a node in. Under reduced motion only the fade is left. */
function enter(node, { x = 0, y = 0, delay = 0, duration = 240 } = {}) {
  const from = { opacity: 0 }
  if (!calm.matches) from.transform = `translate(${x}px, ${y}px)`
  return node.animate([from, { opacity: 1, transform: 'none' }], { duration, delay, easing: OUT, fill: 'backwards' })
}

/** Draws a panel again. Rows that stay glide to their new place, new ones come in, lost ones fade where they were. */
function redraw(panel, nodes, { delay = 0 } = {}) {
  const frame = panel.getBoundingClientRect()
  const before = new Map([...panel.querySelectorAll('[data-key]')].map(node => [node.dataset.key, { node, box: node.getBoundingClientRect() }]))
  panel.replaceChildren(...nodes)
  if (still()) return
  let fresh = 0
  for (const node of panel.querySelectorAll('[data-key]')) {
    const old = before.get(node.dataset.key)
    before.delete(node.dataset.key)
    if (!old) { enter(node, { y: 8, delay: delay + Math.min(fresh++, 6) * 35 }); continue }
    const now = node.getBoundingClientRect(), dy = old.box.top - now.top
    if (Math.abs(dy) > 1) node.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 260, easing: OUT })
  }
  for (const { node, box: old } of before.values()) {
    if (old.bottom < frame.top || old.top > frame.bottom) continue
    const ghost = node.cloneNode(true)
    delete ghost.dataset.key
    Object.assign(ghost.style, { position: 'absolute', left: old.left - frame.left + 'px', top: old.top - frame.top + panel.scrollTop + 'px', width: old.width + 'px', pointerEvents: 'none' })
    ghost.inert = true
    panel.append(ghost)
    ghost.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateX(-14px)' }], { duration: 150, easing: OUT }).finished.finally(() => ghost.remove())
  }
}

/** Moves a whole panel from where it was, after something above it grew or shrank. */
function follow(panel, change) {
  const top = panel.getBoundingClientRect().top
  change()
  const dy = top - panel.getBoundingClientRect().top
  if (!still() && Math.abs(dy) > 1) panel.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 280, easing: OUT })
}

/** The ring around the chosen card is one thing that travels, not one per card. */
function placeRing(grid, jump) {
  const ring = grid.ring ||= Object.assign(document.createElement('i'), { className: 'ring' })
  const from = ring.isConnected ? getComputedStyle(ring).transform : ring.last
  const card = grid.querySelector("[aria-current='true']")
  ring.remove()
  if (!card) return
  const to = `translate(${card.offsetLeft + 7}px, ${card.offsetTop + 7}px)`
  Object.assign(ring.style, { width: card.offsetWidth - 14 + 'px', height: card.offsetHeight - 14 + 'px', transform: to })
  grid.append(ring)
  if (from && from !== 'none' && !jump && !still()) ring.animate([{ transform: from }, { transform: to }], { duration: 420, easing: LIQUID })
}

/** Copied files hop from their rows into the tray. */
function hop(rows, picture, tray, wait = 0) {
  if (still() || !rows.length) return 0
  const end = tray.getBoundingClientRect(), x = end.left + Math.min(64, end.width / 2), y = end.top + Math.min(70, end.height / 2)
  rows.slice(0, 5).forEach((row, i) => {
    const start = row.querySelector('.pick').getBoundingClientRect(), dx = x - start.left, dy = y - start.top
    const outer = document.createElement('div'), inner = picture(row)
    outer.className = 'hop'
    Object.assign(outer.style, { left: start.left - 8 + 'px', top: start.top - 8 + 'px' })
    outer.append(inner)
    document.body.append(outer)
    const timing = { duration: 460, delay: wait + i * 45, fill: 'both' }
    // Sideways at an even pace, upwards with a throw: together that is an arc.
    outer.animate([{ transform: 'none' }, { transform: `translateX(${dx}px)` }], { ...timing, easing: 'cubic-bezier(.45, .05, .55, .95)' })
    inner.animate([{ transform: 'scale(.8)', opacity: 0 }, { transform: `translateY(${Math.min(dy, 0) * .75 - 46}px) scale(1)`, opacity: 1, offset: .5 }, { transform: `translateY(${dy}px) scale(.45)`, opacity: .2 }], { ...timing, easing: 'ease-in-out' })
      .finished.finally(() => outer.remove())
  })
  setTimeout(() => tray.animate([{ transform: 'none' }, { transform: 'scale(1.018)' }, { transform: 'none' }], { duration: 300, easing: OUT }), wait + 390)
  return wait + 360
}

/** The bars of the machine that was chosen before run to the values of this one. */
function runMeters(root, change) {
  const read = () => [...root.querySelectorAll('.stat')].map(node => [node.querySelector('h3')?.textContent, node.querySelector('.meter')])
  const before = new Map(read().map(([name, bar]) => [name, Number(bar.style.getPropertyValue('--part'))]))
  change()
  if (still()) return
  for (const [name, bar] of read()) fill(bar, before.get(name) ?? 0, 420)
}
function fill(bar, from, duration, delay = 0) {
  const to = Number(bar.style.getPropertyValue('--part')), at = part => `translateX(${(part * 100 - 100).toFixed(2)}%)`
  bar.firstChild.animate([{ transform: at(from) }, { transform: at(to) }], { duration, delay, easing: OUT, fill: 'backwards' })
}

/** The other theme opens like a lens from the button that was pressed. */
function lens(button, change) {
  if (still() || !document.startViewTransition) return change()
  const frame = button.getBoundingClientRect(), x = frame.left + frame.width / 2, y = frame.top + frame.height / 2
  const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
  document.startViewTransition(change).ready.then(() => document.documentElement.animate(
    { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] },
    { duration: 620, easing: BOTH, pseudoElement: '::view-transition-new(root)' })).catch(() => {})
}

/** Once, when the page opens. Everything can be clicked while it plays. */
function overture({ panels, cards }) {
  opened = true
  panels.forEach((panel, i) => panel.animate([{ opacity: 0, transform: calm.matches ? 'none' : 'translateY(16px) scale(.985)' }, { opacity: 1, transform: 'none' }], { duration: 480, delay: i * 45, easing: OUT, fill: 'backwards' }))
  cards.ring?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: 420, easing: OUT, fill: 'backwards' })
  if (calm.matches) return
  cards.querySelectorAll('.stat').forEach((stat, i) => {
    const number = stat.querySelector('b'), goal = Number(number.textContent), start = performance.now() + 120 + i * 22
    fill(stat.querySelector('.meter'), 0, 700, 120 + i * 22)
    const count = time => {
      const t = Math.min(1, Math.max(0, (time - start) / 700))
      number.textContent = Math.round(goal * (1 - (1 - t) ** 4))
      if (t < 1 && number.isConnected) requestAnimationFrame(count)
    }
    number.textContent = 0
    requestAnimationFrame(count)
  })
}
