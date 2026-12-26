/** CPU load over the last 15, 5 and 1 minutes, the three averages Linux keeps. */
export function loadCurve(load, describe, compact = false) {
  const top = Math.max(25, ...load) * 1.15
  const xs = [58, 170, 282],
    ys = [load[2], load[1], load[0]].map((v) => 108 - (92 * v) / top)
  const bend = (i) => {
    const mid = (xs[i] + xs[i + 1]) / 2
    return `C${mid} ${ys[i]} ${mid} ${ys[i + 1]} ${xs[i + 1]} ${ys[i + 1]}`
  }
  if (compact) {
    return `<svg class="curve" viewBox="46 0 248 114" role="img" aria-label="${describe(load)}">
      <path class="line" d="M${xs[0]} ${ys[0]}${bend(0)}${bend(1)}"/>
      <circle class="core" cx="${xs[2]}" cy="${ys[2]}" r="4"/>
    </svg>`
  }
  const labels = ['15′', '5′', '1′']
  return `<svg class="curve" viewBox="0 0 340 166" role="img" aria-label="${describe(load)}">
    <path class="dots" d="M0 108H340M0 ${ys[0]}H${xs[0]}M${xs[2]} ${ys[2]}H340M${xs[2]} ${ys[2]}V126"/>
    <path class="line" d="M${xs[0]} ${ys[0]}${bend(0)}${bend(1)}"/>
    <circle class="lens" cx="${xs[2]}" cy="${ys[2]}" r="13"/><circle class="core" cx="${xs[2]}" cy="${ys[2]}" r="2.6"/>
    ${xs.map((x, i) => `<g class="${i === 2 ? 'now' : ''}"><circle class="tab" cx="${x}" cy="142" r="16"/><text x="${x}" y="146">${labels[i]}</text></g>`).join('')}
  </svg>`
}
