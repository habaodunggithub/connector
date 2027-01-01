// The network as a model that can be turned. The machines stand on the squares of a floor,
// and a square that is left over is where the next one goes. It is drawn as plain SVG.
import { calm, still } from './motion.js'
import { createTape, MARGIN, UNIT } from './tape.js'

const NS = 'http://www.w3.org/2000/svg'
export function svg(tag, attributes = {}, ...children) {
  const node = document.createElementNS(NS, tag)
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value)
  node.append(...children)
  return node
}

const TILT = .56  // how flat the floor looks
const RISE = .84  // how high what stands on it looks
const STEP = 4.3  // from one square to the next
const RIM = 1.3  // half a platform
// Half the width of what stands on a platform, and its height.
const TALL = { laptop: [.95, 1.35], server: [1.05, 1.35], tower: [.96, 1.2], phone: [.45, 1.62] }

/** `amount` percent of one colour in another. The WebView of an older phone has no color-mix(). */
const blend = (color, amount, other) => '#' + [1, 3, 5].map(i => Math.round(
  (parseInt(color.slice(i, i + 2), 16) * amount + parseInt(other.slice(i, i + 2), 16) * (100 - amount)) / 100).toString(16).padStart(2, '0')).join('')

const points = list => list.map(q => q.map(v => v.toFixed(1)).join()).join(' ')
const stroke = (list, color, width, extra = {}) => svg('polyline', {
  points: points(list), fill: 'none', stroke: color, 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...extra,
})

/** `onPress` gets the id of a machine, or "add" for the free square. */
export function createModel({ label, addLabel, onPress }) {
  const node = svg('svg', { class: 'scene', role: 'group', 'aria-label': label })
  const scene = { yaw: Math.PI / 4, lift: {}, fall: {}, trace: 1, dawn: 1, ripple: 1, spin: 0, hover: null, focus: null }
  // [from, to]: "from" holds a key that opens "to".
  let machines = []
  let links = []
  let selected = ''
  let running = 0
  let clock
  let turn = null
  let drawing = false
  const layer = svg('g')
  // In the ASCII theme the shapes only take the pointer. What is seen is a recording of them.
  const tape = createTape(() => draw())
  const film = svg('foreignObject', { x: -MARGIN, y: -MARGIN, 'pointer-events': 'none' }, tape.canvas)
  tape.canvas.style.display = 'block'
  node.append(film, layer)
  const machine = id => machines.find(item => item.id === id)

  function seats() {
    const n = machines.length
    const wide = Math.max(1, Math.ceil(Math.sqrt(n)))
    // One machine alone still leaves room to add another.
    const deep = Math.max(1, Math.ceil(n / wide))
    const middle = (x, y) => wide === 3 && deep === 3 && x === 1 && y === 1
    const columns = n === 1 ? 2 : wide
    const cells = []
    for (let x = 0; x < columns; x++) for (let y = 0; y < deep; y++) cells.push([x, y])
    // From the back to the front; the middle of nine is filled last, so that lines have room to cross.
    cells.sort((a, b) => middle(...a) - middle(...b) || a[0] + a[1] - b[0] - b[1] || a[0] - b[0])
    const at = cells.map(([x, y]) => [(x - (columns - 1) / 2) * STEP, (y - (deep - 1) / 2) * STEP])
    const placed = machines.map((item, i) => ({ item, id: item.id, at: at[i] }))
    if (at[n]) placed.push({ id: 'add', at: at[n] })
    return { placed, wide: columns, deep }
  }

  function draw() {
    const width = node.clientWidth
    const height = node.clientHeight
    if (!width || !height || !machines.length) return
    const { placed, wide, deep } = seats()
    const reach = Math.hypot(wide - 1, deep - 1) / 2 * STEP
    const s = Math.min(width / (2 * reach + 3.5), (height - 34) / (2 * reach * TILT + 2.75), 74)
    const cx = width / 2
    const cy = height / 2 + .46 * s - 6
    const cos = Math.cos(scene.yaw)
    const sin = Math.sin(scene.yaw)
    const { theme } = document.documentElement.dataset
    const night = theme !== 'light'
    const crt = theme === 'ascii'
    const bold = crt ? 1.6 : 1  // a thin line is lost on the tape
    const tint = item => crt ? '#ffffff' : item.glow
    const ink = (color, amount) => crt ? blend('#ffffff', amount, '#000000') : blend(color, amount, night ? '#15191d' : '#2c3a55')
    const glass = crt ? '#050505' : night ? '#0a0d11' : '#101a30'
    const turned = (x, y) => [x * cos - y * sin, x * sin + y * cos]
    const project = (x, y, z = 0) => {
      const [a, b] = turned(x, y)
      return [cx + a * s, cy + b * s * TILT - z * s * RISE]
    }
    // How much light a side gets that looks towards (x, y), or nothing when it looks away from the viewer.
    const light = (x, y) => {
      const [a, b] = turned(x, y)
      return b > .001 ? crt ? 42 - 30 * a : 35 - 12 * a : null
    }
    const out = []
    const names = []

    const floor = svg('g', { opacity: crt ? .27 : night ? .12 : .18 })
    const ex = (wide - 1) / 2 * STEP + 1.75
    const ey = (deep - 1) / 2 * STEP + 1.75
    const squares = n => Math.round(n * 2 / 1.1)
    for (let i = 0; i <= squares(ex); i++) {
      const x = -ex + 2 * ex * i / squares(ex)
      floor.append(stroke([project(x, -ey), project(x, ey)], '#fff', 1))
    }
    for (let i = 0; i <= squares(ey); i++) {
      const y = -ey + 2 * ey * i / squares(ey)
      floor.append(stroke([project(-ex, y), project(ex, y)], '#fff', 1))
    }
    out.push(floor)

    // Who may open whom. The arrow points at the machine that lets the other one in.
    const spot = Object.fromEntries(placed.map(seat => [seat.id, seat.at]))
    const crowded = new Set()
    const pairs = new Map()
    for (const [from, to] of links) {
      if (!spot[from] || !spot[to] || from === to) continue
      const key = [from, to].sort().join()
      if (!pairs.has(key)) pairs.set(key, [])
      pairs.get(key).push([from, to])
    }
    const chosen = ways => ways[0].includes(selected)
    for (const ways of [...pairs.values()].sort((a, b) => chosen(a) - chosen(b))) {
      const [from, to] = ways[0]
      const a = spot[from]
      const b = spot[to]
      const length = Math.hypot(b[0] - a[0], b[1] - a[1])
      // Straight when the way is free, otherwise bent through the aisle between the platforms.
      const route = bend => Array.from({ length: 61 }, (_, i) => {
        const t = i / 60
        const side = 2 * t * (1 - t) * bend
        return [a[0] + (b[0] - a[0]) * t - (b[1] - a[1]) / length * side, a[1] + (b[1] - a[1]) * t + (b[0] - a[0]) / length * side]
      })
      const cost = line => line.filter(q => placed.some(({ id, at }) => id !== 'add' && id !== from && id !== to &&
        Math.max(Math.abs(q[0] - at[0]), Math.abs(q[1] - at[1])) < 1.4)).length
      const line = [0, 4.4, -4.4].map(route).reduce((best, next) => (cost(next) < cost(best) ? next : best))
      const outside = (q, at) => Math.max(Math.abs(q[0] - at[0]), Math.abs(q[1] - at[1])) > 1.46 && Math.hypot(q[0] - at[0], q[1] - at[1]) > 1.62
      // The end that lies behind a machine stops where the machine no longer hides it.
      const seen = (q, id) => {
        const [x, y] = turned(q[0] - spot[id][0], q[1] - spot[id][1])
        const [w, h] = TALL[machine(id).kind]
        return y > 0 || Math.abs(x) > w + .1 || -y * TILT > h * RISE + .3
      }
      let part = line.filter(q => outside(q, a) && outside(q, b))
      const open = part.filter(q => seen(q, from) && seen(q, to))
      if (open.length > 9) part = open
      if (part.length < 4) continue
      const lit = chosen(ways)
      const off = ways[0].some(id => machine(id).off)
      // A line of the chosen machine grows out of it; the arrows come when it has arrived.
      const grown = lit ? scene.trace : scene.dawn
      const count = Math.round(part.length * Math.max(0, grown))
      if (count < 2) continue
      const drawn = (to === selected ? part.slice(-count) : part.slice(0, count)).map(q => project(...q))
      const group = svg('g', { opacity: lit ? 1 : crt ? .45 : .32 })
      if (lit && !crt) group.append(stroke(drawn, '#fff', 7, { opacity: .16 }))
      group.append(stroke(drawn, '#fff', (lit ? 2 : 1.5) * bold, off ? { 'stroke-dasharray': '2 6' } : {}))
      if (grown > .97) {
        for (const [, target] of ways) {
          const path = target === to ? part : [...part].reverse()
          const [x, y] = path.at(-1)
          const [px, py] = path.at(-4)
          const l = Math.hypot(x - px, y - py)
          const ux = (x - px) / l
          const uy = (y - py) / l
          group.append(stroke([project(x - ux * .3 + uy * .2, y - uy * .3 - ux * .2), project(x, y),
            project(x - ux * .3 - uy * .2, y - uy * .3 + ux * .2)], '#fff', (lit ? 2.2 : 1.5) * bold))
        }
      }
      out.push(group)
      // A line that leaves towards the viewer runs where the name would be.
      for (const [id, q] of [[from, part[0]], [to, part.at(-1)]]) {
        const [x, y] = turned(q[0] - spot[id][0], q[1] - spot[id][1])
        if (y > 0 && Math.abs(x) < .85) crowded.add(id)
      }
    }

    // One soft ring runs over the floor from the machine that was just chosen.
    if (scene.ripple < 1 && spot[selected]) {
      const [x, y] = spot[selected]
      const t = 1 - (1 - scene.ripple) ** 3
      const size = 1.3 + t * 1.9
      const wave = Array.from({ length: 49 }, (_, i) => {
        const angle = i / 24 * Math.PI
        const c = Math.cos(angle)
        const d = Math.sin(angle)
        const k = size / (Math.abs(c) ** 4 + Math.abs(d) ** 4) ** .25
        return project(x + c * k, y + d * k)
      })
      out.push(stroke(wave, tint(machine(selected)), 7, { opacity: (1 - t) * .4 }), stroke(wave, '#fff', 1.5, { opacity: (1 - t) * .8 }))
    }

    const depth = seat => turned(...seat.at)[1]
    for (const { id, item, at: [X, Y] } of placed.sort((a, b) => depth(a) - depth(b))) {
      const up = scene.lift[id]?.at || 0
      const drop = scene.fall[id]
      const z = .16 + up * .26 + (drop?.at || 0)
      const glow = item && tint(item)
      const p = (u, v, h = 0) => project(X + u, Y + v, z + h)
      /** `list` begins with a corner and the next one, and ends with the one before. */
      const face = (list, fill, line = '#ffffff80') => {
        const corners = list.map(q => p(...q))
        const side = svg('polygon', { points: points(corners), fill, stroke: line, 'stroke-linejoin': 'round' })
        if (crt && line !== 'none') {
          const [xs, ys] = [0, 1].map(k => corners.map(q => q[k]))
          side.setAttribute('data-from', [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(v => v.toFixed(1)).join(' '))
          // Where the marble of the tape lies: along two edges, and on every side another part of it.
          const [o, a, b] = list.length > 4 ? [[-RIM, -RIM], [RIM, -RIM], [-RIM, RIM]].map(q => [...q, list[0][2]]) : [list[0], list[1], list.at(-1)]
          const [from, ...ends] = [o, a, b].map(q => p(...q))
          const axes = ends.flatMap(([x, y], i) => {
            const long = Math.hypot(...[a, b][i].map((v, k) => v - o[k])) * UNIT
            return [(x - from[0]) / long, (y - from[1]) / long]
          })
          const slide = [37 * (X + o[1] + o[2]), 53 * (Y + o[0])]
          side.setAttribute('data-plane', [...axes, from[0] + axes[0] * slide[0] + axes[2] * slide[1], from[1] + axes[1] * slide[0] + axes[3] * slide[1]].map(v => v.toFixed(3)).join(' '))
        }
        return side
      }
      const plate = (r, h) => [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]].flatMap(([a, b, q]) => Array.from({ length: 7 }, (_, i) => {
        const t = (q + i / 6) * Math.PI / 2
        const round = crt ? 0 : .42
        return [a * (r - round) + Math.cos(t) * round, b * (r - round) + Math.sin(t) * round, h]
      }))
      const group = svg('g', { class: 'device', tabindex: 0, role: 'button', 'data-id': id, 'aria-label': item?.name || addLabel })
      if (item) group.setAttribute('aria-pressed', String(id === selected))
      if (drop) group.setAttribute('opacity', Math.min(1, Math.max(0, 1 - drop.at / 2.2)))
      out.push(group)
      const title = (text, top) => {
        const above = crowded.has(id)
        const [ax, ay] = turned(X, Y)
        const name = svg('text', { x: cx + ax * s, y: above ? cy + ay * s * TILT - (z + top) * s * RISE - 11 : cy + (ay + 1.66) * s * TILT + 20 })
        name.textContent = text.length > 22 ? text.slice(0, 21) + '…' : text
        if (drop) name.setAttribute('opacity', Math.min(1, Math.max(0, 1 - drop.at)))
        names.push(name)
      }
      if (!item) {
        const [a, b] = [[.24, 0], [0, .34]].map(([x, y]) => [x * cos + y * sin, y * cos - x * sin])
        if (crt) {
          // The next machine is only aimed at.
          group.append(svg('polygon', { points: points([[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([a, b]) => p(a * 1.12, b * 1.12, -z))), fill: '#ffffff1f' }),
            ...[[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([a, b]) => stroke([p(a * 1.12, b * .62, -z), p(a * 1.12, b * 1.12, -z), p(a * .62, b * 1.12, -z)], '#fff', 2.4)),
            ...[a, b].map(([u, v]) => stroke([p(-u, -v, -z), p(u, v, -z)], '#fff', 3.2)))
          title(addLabel, 0)
          continue
        }
        group.append(svg('polygon', { points: points(plate(1.05, -z).map(q => p(...q))), fill: '#ffffff14', stroke: '#ffffffa6', 'stroke-dasharray': '4 5' }),
          ...[a, b].map(([u, v]) => stroke([p(-u, -v, -z), p(u, v, -z)], '#fff', 2)))
        title(addLabel, 0)
        continue
      }
      const solid = (u, v, w, h, low, high) => [
        ...[[1, 0], [0, 1], [-1, 0], [0, -1]].flatMap(([a, b]) => {
          const amount = light(a, b)
          if (amount === null) return []
          const ends = a ? [[u + a * w, v - h], [u + a * w, v + h]] : [[u - w, v + b * h], [u + w, v + b * h]]
          return [face([[...ends[0], low], [...ends[1], low], [...ends[1], high], [...ends[0], high]], ink(glow, amount))]
        }),
        face([[u - w, v - h, high], [u + w, v - h, high], [u + w, v + h, high], [u - w, v + h, high]], ink(glow, crt ? 92 : 72))]
      const front = light(0, 1) !== null
      const onV = (u0, u1, v, low, high, fill) => face([[u0, v, low], [u1, v, low], [u1, v, high], [u0, v, high]], fill, 'none')

      const shade = svg('polygon', { points: points(plate(1.36 + up * .16, -z).map(q => p(...q))), fill: crt ? blend('#ffffff', 26 * Math.max(0, Math.min(1, up)), '#000000') : up > .5 ? glow : '#0b1526', opacity: crt ? 1 : Math.min(.7, .2 + Math.max(0, up) * .4) })
      if (!crt) shade.style.filter = 'blur(7px)'
      group.append(shade)
      const rim = plate(RIM, 0)
      rim.forEach(([u, v], i) => {
        const [u2, v2] = rim[(i + 1) % rim.length]
        const l = Math.hypot(u2 - u, v2 - v)
        if (l < .001) return
        const amount = light((v2 - v) / l, (u - u2) / l)
        if (amount !== null) group.append(face([[u, v, 0], [u2, v2, 0], [u2, v2, -.16], [u, v, -.16]], ink(glow, amount), ink(glow, amount)))
      })
      const lifted = Math.max(0, Math.min(1, up))
      group.append(face(rim, ink(glow, crt ? (item.off ? 16 : 36 + 34 * lifted) : item.off ? 34 : 60), up > .5 ? '#fffffff2' : '#ffffff66'))
      if (crt) {
        // What stands there keeps the light from the floor behind it.
        const [w, h] = { laptop: [.85, .95], server: [.95, .8], tower: [.65, .95] }[item.kind] || [.6, .24]
        const [u, v] = [.16 * cos + .12 * sin, .12 * cos - .16 * sin]
        group.append(svg('polygon', { points: points([[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([a, b]) => p(a * w + u, b * h + v))), fill: '#000', opacity: .6 }))
      }

      let top = 1.9
      if (item.kind === 'laptop') {
        const lid = (v, h) => [-.52 - .4 * h, v, .1 + 1.12 * h]
        group.append(...solid(.12, 0, .62, .86, 0, .09),
          face([[-.32, -.68, .092], [.24, -.68, .092], [.24, .68, .092], [-.32, .68, .092]].map(([u, v, h]) => crt ? [u * 1.06 + .02, v * 1.08, h] : [u, v, h]), crt ? glass : '#ffffff38', 'none'),
          ...(crt ? [-.24, -.09, .06, .21].map(u => stroke([p(u, -.68, .092), p(u, .68, .092)], '#ffffff', s * .075, { 'stroke-dasharray': `${s * .07} ${s * .05}`, 'stroke-linecap': 'butt', opacity: .8 })) : []),
          face([[.36, -.24, .092], [.62, -.24, .092], [.62, .24, .092], [.36, .24, .092]], crt ? '#00000066' : '#ffffff4d', 'none'))
        const corners = [lid(-.86, 0), lid(.86, 0), lid(.86, 1), lid(-.86, 1)]
        const q = corners.map(c => p(...c))
        const looks = q.reduce((sum, [x, y], i) => sum + x * q[(i + 1) % 4][1] - q[(i + 1) % 4][0] * y, 0) > 0
        group.append(face(corners, ink(glow, looks ? 78 : 48), '#ffffffa6'))
        if (looks) {
          group.append(face([lid(-.77, .07), lid(.77, .07), lid(.77, .93), lid(-.77, .93)], glass, 'none'))
          if (!item.off) for (const [h, l] of [[.76, .55], [.56, .85], [.36, .4]]) group.append(stroke([p(...lid(.6, h)), p(...lid(.6 - l * 1.2, h))], glow, s * .035))
        }
      } else if (item.kind === 'server') {
        for (let i = 0; i < 3; i++) {
          const low = i * .46
          group.append(...solid(0, 0, .8, .68, low, low + .39))
          if (!front) continue
          group.append(onV(-.7, .7, .682, low + (crt ? .06 : .09), low + (crt ? .33 : .3), glass))
          const [lx, ly] = p(-.54, .684, low + .195)
          group.append(svg('circle', { cx: lx, cy: ly, r: s * (crt ? .065 : .045), fill: item.off ? '#ffffff59' : crt ? '#f4f8fc' : '#b6ffd6' }),
            stroke([p(-.24, .684, low + .195), p(.54, .684, low + .195)], crt ? '#ffffff' : '#ffffff80', s * (crt ? .07 : .03), { 'stroke-dasharray': `${s * (crt ? .04 : .02)} ${s * .09}` }))
        }
        top = 1.75
      } else if (item.kind === 'tower') {
        group.append(...solid(0, 0, .52, .84, 0, 1.3))
        if (light(1, 0) !== null) {
          const ring = (v, h, r) => Array.from({ length: 25 }, (_, i) => p(.522, v + Math.cos(i / 12 * Math.PI) * r, h + Math.sin(i / 12 * Math.PI) * r))
          group.append(face([[.522, -.7, .12], [.522, .7, .12], [.522, .7, 1.18], [.522, -.7, 1.18]], glass, 'none'),
            stroke(ring(0, .65, .36), glow, s * .045), stroke(ring(0, .65, .12), glow, s * .045))
        }
      } else {
        group.append(...solid(0, 0, .5, .09, 0, 1.62))
        if (front) {
          group.append(onV(-.43, .43, .092, .08, 1.54, glass))
          if (!item.off) {
            for (const [h, w] of [[1.3, .5], [1.12, .32]]) group.append(stroke([p(-.3, .094, h), p(-.3 + w, .094, h)], glow, s * .04))
            for (const u of [-.32, -.08, .16]) for (const h of [.26, .5]) group.append(onV(u, u + .16, .094, h, h + .16, glow))
          }
        } else group.append(face([[.12, -.092, 1.2], [.36, -.092, 1.2], [.36, -.092, 1.48], [.12, -.092, 1.48]], glass, '#ffffff66'))
        top = 1.75
      }
      title(item.name, top)
    }
    node.setAttribute('viewBox', `0 0 ${width} ${height}`)
    const shapes = svg('g', {}, ...out)
    // The points of the tape are finer when the model is small. Without the tape its shapes are shown as they are, in grey.
    const taped = crt && tape.show(shapes, width, height, Math.max(.55, Math.min(1, s / 60)))
    film.style.display = taped ? '' : 'none'
    if (taped) {
      shapes.setAttribute('opacity', 0)
      shapes.replaceChildren(...out.filter(shape => shape.matches('.device')))
      film.setAttribute('width', width + 2 * MARGIN)
      film.setAttribute('height', height + 2 * MARGIN)
    }
    const focused = node.contains(document.activeElement) && document.activeElement.dataset.id
    drawing = true
    layer.replaceChildren(shapes, svg('g', { 'pointer-events': 'none' }, ...names))
    if (focused) node.querySelector(`[data-id='${CSS.escape(focused)}']`)?.focus({ preventScroll: true })
    drawing = false
  }

  const height = id => id === selected ? 1 : id === scene.hover || id === scene.focus ? .34 : 0

  /* One loop moves the whole model, and it sleeps as soon as nothing moves any more. */

  function wake() {
    if (running) return
    clock = performance.now()
    running = requestAnimationFrame(tick)
  }

  function tick(time) {
    const dt = Math.min(.032, Math.max(0, (time - clock) / 1000))
    let busy = false
    clock = time
    const spring = (body, goal, k, c) => {
      body.speed += ((goal - body.at) * k - body.speed * c) * dt
      body.at += body.speed * dt
      if (Math.abs(goal - body.at) + Math.abs(body.speed) * .1 < .004) {
        body.at = goal
        body.speed = 0
      } else busy = true
    }
    for (const { id } of machines) spring(scene.lift[id] ||= { at: 0, speed: 0 }, height(id), 300, 19)
    for (const [id, body] of Object.entries(scene.fall)) {
      if (time < body.from) { busy = true; continue }
      spring(body, 0, 210, 17)
      if (body.at === 0 && !body.speed) delete scene.fall[id]
    }
    for (const [name, seconds] of [['trace', .34], ['ripple', .7], ['dawn', .5]]) {
      if (scene[name] >= 1) continue
      scene[name] = Math.min(1, scene[name] + dt / seconds)
      busy = true
    }
    // After a throw the model turns on and slows down by itself.
    if (!turn && Math.abs(scene.spin) > .02) {
      scene.yaw += scene.spin * dt
      scene.spin *= Math.exp(-3.6 * dt)
      busy = true
    }
    draw()
    // A page that is no longer shown has nothing to move.
    running = busy && node.isConnected ? requestAnimationFrame(tick) : 0
  }

  function rest() {
    for (const { id } of machines) scene.lift[id] = { at: height(id), speed: 0 }
    Object.assign(scene, { trace: 1, ripple: 1, dawn: 1, fall: {}, spin: 0 })
    draw()
  }

  node.addEventListener('pointerdown', event => {
    if (event.button) return
    scene.spin = 0
    turn = { x: event.clientX, yaw: scene.yaw, id: event.target.closest('.device')?.dataset.id, moved: false, last: event.clientX, time: event.timeStamp, speed: 0 }
  })
  addEventListener('pointermove', event => {
    if (!turn) return
    const distance = event.clientX - turn.x
    if (!turn.moved && Math.abs(distance) < 5) return
    turn.moved = true
    node.classList.add('turning')
    const dt = Math.max(1, event.timeStamp - turn.time) / 1000
    turn.speed = turn.speed * .6 - (event.clientX - turn.last) * .008 / dt * .4
    turn.last = event.clientX
    turn.time = event.timeStamp
    scene.yaw = turn.yaw - distance * .008
    if (!running) draw()
  })
  addEventListener('pointerup', event => {
    const ended = turn
    turn = null
    node.classList.remove('turning')
    if (!ended) return
    if (!ended.moved) {
      if (ended.id) onPress(ended.id)
    } else if (!calm.matches && event.timeStamp - ended.time < 60) {
      scene.spin = Math.max(-5, Math.min(5, ended.speed))
      wake()
    }
  })
  addEventListener('pointercancel', () => {
    turn = null
    node.classList.remove('turning')
  })
  const hover = id => {
    if (id === scene.hover || calm.matches) return
    scene.hover = id
    wake()
  }
  node.addEventListener('pointerover', event => hover(event.pointerType === 'mouse' && !turn ? event.target.closest('.device')?.dataset.id || null : null))
  node.addEventListener('pointerleave', () => hover(null))
  // The shapes of the ASCII theme cannot be seen, so the machine that has the keyboard rises as under the pointer.
  const focus = id => {
    if (drawing || id === scene.focus) return
    scene.focus = id
    if (calm.matches) rest()
    else wake()
  }
  node.addEventListener('focusin', event => focus(document.documentElement.dataset.theme === 'ascii' && event.target.matches(':focus-visible') ? event.target.dataset.id : null))
  node.addEventListener('focusout', () => focus(null))
  node.addEventListener('keydown', event => {
    if (['Enter', ' '].includes(event.key) && event.target.dataset.id) {
      event.preventDefault()
      onPress(event.target.dataset.id)
    }
    if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault()
      scene.yaw += event.key === 'ArrowLeft' ? .15 : -.15
      draw()
    }
  })
  new ResizeObserver(draw).observe(node)
  document.fonts.ready.then(draw)

  return {
    node,
    draw,
    /** What stands there. It is drawn only when something changed. */
    set(nextMachines, nextLinks, nextSelected) {
      const same = JSON.stringify([machines, links, selected]) === JSON.stringify([nextMachines, nextLinks, nextSelected])
      const moved = selected !== nextSelected
      machines = nextMachines
      links = nextLinks
      selected = nextSelected
      if (same) return
      if (still() || !node.isConnected || (running && !moved)) return running ? undefined : rest()
      if (moved) Object.assign(scene, { trace: 0, ripple: 0 })
      wake()
    },
    /** The machines come down onto the floor one after the other, then the lines run between them. */
    arrive() {
      rest()
      if (still()) return
      const now = performance.now()
      seats().placed.forEach(({ id }, i) => { scene.fall[id] = { at: 2.2, speed: 0, from: now + 120 + i * 95 } })
      scene.trace = scene.dawn = -(.12 + machines.length * .095 + .25) / .34
      wake()
    },
  }
}
