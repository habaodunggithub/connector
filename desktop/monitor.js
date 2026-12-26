// What the computer is doing: its parts, its programs and its web servers.
// The cards follow the page about the computer on the phone (ui/machine.js).
import { Power } from 'lucide'
import { box, element, icon } from './dom.js'

const ROOM = 60 // measurements in a curve

const share = (part, whole) => (whole ? Math.min(1, Math.max(0, part / whole)) : 0)
const percent = part => Math.round(100 * part)
const degrees = n => (n == null ? '' : Math.round(n) + ' °C')
const list = (...parts) => parts.filter(Boolean).join(' · ')
const mean = values => (values.length ? values.reduce((a, b) => a + b) / values.length : 0)

export function bytes(n) {
  const i = Math.min(4, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024)))
  return (n / 1024 ** i).toFixed(i ? 1 : 0) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][i]
}
const speed = n => bytes(n) + '/s'
const outOf = (used, total) => bytes(used).replace('.0 ', ' ') + ' of ' + bytes(total).replace('.0 ', ' ')
/** Disks and memory are sold in round numbers. */
const sold = n => (n >= 1e12 ? (n / 1e12).toFixed(1).replace('.0', '') + ' TB' : Math.round(n / 1e9) + ' GB')

export function uptime(seconds) {
  if (!seconds) return ''
  const [amount, unit] = seconds < 3600 ? [seconds / 60, 'min']
    : seconds < 86400 ? [seconds / 3600, 'hour'] : [seconds / 86400, 'day']
  const whole = Math.floor(amount)
  return 'up ' + whole + ' ' + unit + (whole > 1 && unit !== 'min' ? 's' : '')
}

/** A new reading of the parts, added to the curves of the ones before. */
export function record(reading, result) {
  const machine = result.machine
  return {
    machine,
    programs: result.programs || reading?.programs,
    load: machine ? [...(reading?.load || []), Math.round(mean(machine.cpu?.threads || []))].slice(-ROOM) : [],
  }
}

/** The values since the page was opened, newest at the right. Only numbers go into this markup. */
function trace(values, most) {
  if (values.length < 3) return null
  const room = Math.max(12, values.length)
  const points = values.map((v, i) =>
    (100 * (i + room - values.length) / (room - 1)).toFixed(2) + ' ' + (98 - 96 * share(v, most)).toFixed(1))
  const holder = element('template')
  holder.innerHTML = `<svg class="trace" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="area" d="M${points[0].split(' ')[0]} 100L${points.join('L')}V100Z"/><path class="line" d="M${points.join('L')}"/></svg>`
  return holder.content.firstChild
}

function meter(part) {
  const fill = element('i')
  fill.style.setProperty('--part', part.toFixed(3))
  return box('div', 'meter', fill)
}

const between = (...children) => box('div', 'between', ...children)
const note = (text, className = '') => (text ? element('small', className, text) : null)

/** One part of the computer: its name, its reading, and what belongs to it. */
function part(title, value, ...children) {
  return box('div', 'part', between(element('h2', 'clip', title), element('span', 'keep', value)), ...children)
}

function processor(cpu, reading, averages) {
  const { threads = [], cores = [], fast } = cpu
  const [first, second] = cores
  const bars = box('div', 'threads' + (threads.length > 32 ? ' many' : ''), ...threads.map((value, i) => {
    const bar = element('i', i === fast ? 'other' : '')
    bar.style.setProperty('--part', value / 100)
    return bar
  }))
  bars.setAttribute('role', 'img')
  bars.setAttribute('aria-label', 'Load of each thread')
  return box('div', 'part cpu',
    between(
      box('div', '', element('h2', '', 'CPU'), box('b', 'dot', document.createTextNode(Math.round(mean(threads))), element('small', '', '%'))),
      trace(reading.load, 100)),
    bars,
    note(list(cpu.name, cpu.clock ? cpu.clock.toFixed(1) + ' GHz' : '')),
    note(list(second ? first + ' fast + ' + second + ' efficient cores' : threads.length + ' threads',
      averages?.length === 3 ? 'load ' + averages.join('% ') + '%' : '')))
}

const isCard = gpu => gpu.asleep || gpu.use != null

function graphics(gpu) {
  if (gpu.asleep) return part(gpu.name, 'Asleep')
  return part(gpu.name, list(Math.round(gpu.use) + '%', degrees(gpu.temp), gpu.power == null ? '' : Math.round(gpu.power) + ' W'),
    meter(share(gpu.use, 100)),
    gpu.total ? note('VRAM ' + outOf(gpu.memory || 0, gpu.total)) : null)
}

function memory(m) {
  const used = share(m.used, m.total)
  const sticks = m.sticks || []
  const kinds = [...new Set(sticks.map(stick => [bytes(stick.size).replace('.0', ''),
    stick.type && stick.speed ? stick.type + '-' + stick.speed : stick.type].filter(Boolean).join(' ')))]
  const warm = sticks.filter(stick => stick.temp != null).map(stick => degrees(stick.temp)).join(', ')
  return part('Memory', percent(used) + '% · ' + outOf(m.used, m.total),
    meter(used),
    m.swap ? between(note('Swap'), note(outOf(m.swapped, m.swap))) : null,
    m.swap ? meter(share(m.swapped, m.swap)) : null,
    note(list(kinds.length ? sticks.length + ' × ' + kinds.join(', ') : '',
      sticks.length && m.slots ? sticks.length + ' of ' + Math.max(m.slots, sticks.length) + ' slots' : '', warm)))
}

function disks(d) {
  const title = d.count === 1 ? (d.kind || 'Disk') + ' ' + sold(d.size) : 'Disks'
  return part(title, degrees(d.temp),
    ...d.places.slice(0, 4).flatMap(place => {
      const used = share(place.used, place.used + place.free)
      return [between(note(place.name), note(bytes(place.free) + ' free', used >= .9 ? 'keep high' : 'keep')), meter(used)]
    }),
    note('Reads ' + speed(d.read) + ' · writes ' + speed(d.write)))
}

function network(net) {
  return part(net.wifi ? 'Wi-Fi' : 'Network', '↓ ' + speed(net.down) + '  ↑ ' + speed(net.up))
}

function power({ battery: b, fans, gpus = [] }) {
  const integrated = gpus.filter(gpu => !isCard(gpu))
  if (!b && !fans?.length && !integrated.length) return null
  return part(b ? 'Battery' : 'Cooling', b ? b.level + '% · ' + (b.charging ? 'plugged in' : 'on battery') : '',
    b ? meter(b.level / 100) : null,
    b?.health ? note(list('Health ' + b.health + '%', b.cycles ? b.cycles + ' charges' : ''), b.health < 50 ? 'high' : '') : null,
    note(list(fans?.length ? (fans.length > 1 ? 'Fans ' : 'Fan ') + fans.map(Math.round).join(', ') + ' rpm' : '',
      ...integrated.map(gpu => list(gpu.name, gpu.clock ? gpu.clock + ' MHz' : '')))))
}

/** The whole computer on one card. */
export function machineCard(reading, averages) {
  const machine = reading.machine
  const card = box('article', 'aura sea machine',
    between(element('span', 'live', 'Connected'),
      machine.cpu?.temp == null ? null : element('span', 'tag', 'CPU ' + degrees(machine.cpu.temp))),
    machine.cpu?.threads ? processor(machine.cpu, reading, averages) : null,
    ...(machine.gpus || []).filter(isCard).map(graphics),
    machine.memory?.total ? memory(machine.memory) : null,
    machine.disks?.places ? disks(machine.disks) : null,
    machine.net ? network(machine.net) : null,
    power(machine))
  card.setAttribute('aria-label', 'Machine health')
  return card
}

/** Keeps one line per key, so a button stays the same button while its numbers change. */
function keyed(holder, lines, items, key, create, fill) {
  const seen = new Set()
  items.forEach((item, index) => {
    const id = key(item)
    seen.add(id)
    if (!lines.has(id)) lines.set(id, create(item))
    const line = lines.get(id)
    fill(line, item)
    if (holder.children[index] !== line.node) holder.insertBefore(line.node, holder.children[index] || null)
  })
  for (const [id, line] of lines) if (!seen.has(id)) {
    line.node.remove()
    lines.delete(id)
  }
}

function line(stoppable, label, onStop) {
  const name = element('span', 'clip')
  const detail = element('small', 'clip')
  const value = element('b')
  const item = box('div', 'item use', box('span', 'grow', name, detail), value)
  let stop = element('span', 'circle ghost')
  if (stoppable) {
    stop = element('button', 'circle')
    stop.type = 'button'
    stop.append(icon(Power))
    stop.setAttribute('aria-label', 'Stop ' + label)
    stop.title = 'Stop ' + label
    stop.addEventListener('click', onStop)
  }
  return { node: box('div', 'line', item, stop), item, name, detail, value }
}

export function programPanel({ order, onOrder, onStop }) {
  const holder = element('div', 'entries')
  const empty = element('p', 'none', 'Looking at the computer…')
  const lines = new Map()
  let programs
  const sorts = [['cpu', 'CPU'], ['memory', 'Memory']].map(([id, label]) => {
    const item = element('button', '', label)
    item.type = 'button'
    item.addEventListener('click', () => {
      order = id
      onOrder(id)
      draw(true)
    })
    return [id, item]
  })
  const segment = box('div', 'segment', ...sorts.map(([, item]) => item))
  segment.setAttribute('role', 'group')
  segment.setAttribute('aria-label', 'Sort programs by')
  const node = box('section', 'panel programs aura h3', box('div', 'between', element('h2', '', 'Programs'), segment), holder, empty)

  function draw(resort) {
    for (const [id, item] of sorts) item.setAttribute('aria-pressed', String(order === id))
    if (!programs) return
    const top = [...programs].sort((a, b) => b[order] - a[order]).slice(0, 7)
    const key = p => p.pid + ':' + p.start
    // While a pointer or the focus is on the list, it keeps its order: a button must not move away from a click.
    if (!resort && holder.matches(':hover, :focus-within')) {
      const place = [...lines.keys()]
      const where = p => (place.includes(key(p)) ? place.indexOf(key(p)) : place.length)
      top.sort((a, b) => where(a) - where(b))
    }
    const most = Math.max(order === 'cpu' ? 10 : 1, ...top.map(p => p[order]))
    empty.textContent = 'No program is running.'
    empty.hidden = !!top.length
    keyed(holder, lines, top, key, p => line(p.stop, p.name, () => onStop(programs.find(q => key(q) === key(p)) || p)), (row, p) => {
      row.item.style.setProperty('--part', (p[order] / most).toFixed(3))
      row.name.textContent = p.name
      row.detail.textContent = list(p.folder, p.count > 1 ? p.count + ' processes' : '')
      row.value.textContent = order === 'cpu' ? p.cpu.toFixed(1) + '%' : bytes(p.memory)
    })
  }
  draw()
  return { node, update(next) { programs = next; draw() } }
}

export function portPanel({ onStop }) {
  const holder = element('div', 'entries')
  const empty = element('p', 'none', 'Looking for web servers…')
  const lines = new Map()
  const node = box('section', 'panel ports aura h0', element('h2', '', 'Localhost ports'), holder, empty)
  return {
    node,
    update(ports) {
      empty.textContent = 'No web server runs there now.'
      empty.hidden = !!ports.length
      keyed(holder, lines, ports.slice(0, 8), p => p.port + ':' + p.pid,
        p => line(p.pid, 'localhost:' + p.port, () => onStop(p)), (row, p) => {
          row.name.textContent = 'localhost:' + p.port
          row.detail.textContent = list(p.name, p.folder)
        })
    },
  }
}
