/** Two fingers over a node: `action(by, x, y)` hears how much further apart they are now, and the place between them. */
export function pinch(node, action) {
  let apart = 0
  const place = ([a, b]) => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, now: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) })
  const begin = event => { apart = event.touches.length === 2 ? place(event.touches).now : 0 }
  for (const type of ['touchstart', 'touchend', 'touchcancel']) node.addEventListener(type, begin, { passive: true })
  node.addEventListener('touchmove', event => {
    if (!apart || event.touches.length !== 2) return
    event.preventDefault() // Neither finger scrolls.
    const { x, y, now } = place(event.touches)
    if (Math.abs(now / apart - 1) < .01) return
    action(now / apart, x, y)
    apart = now
  }, { passive: false })
}
