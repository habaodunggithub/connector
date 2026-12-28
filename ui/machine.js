// Pure HTML for the page about the computer: its parts, how busy they are, and its programs.
import { ArrowLeft, Power, RefreshCw } from 'lucide'
import { btn, bytes, elapsed, esc, host } from './dom.js'
import { t } from './i18n.js'
import { hasTerminals } from './parts.js'

const share = (part, whole) => (whole ? Math.min(1, Math.max(0, part / whole)) : 0)
const percent = (part) => Math.round(100 * part)
const round = (n, digits = 0) => Number(n).toFixed(digits)
const degrees = (n) => (n == null ? '' : `${round(n)} °C`)
const list = (...parts) => parts.filter(Boolean).join(', ')
const tag = (text) => (text ? `<span class="tag">${text}</span>` : '')
const figure = (n, unit, cls) => `<b class="dot ${cls}">${n}<small>${unit}</small></b>`
const meter = (part) => `<div class="meter"><i style="--part:${part.toFixed(3)}"></i></div>`
/** Both sizes, with their unit once when it is the same: 10.1 / 16 GB. */
const outOf = (used, total) => {
  const [a, b] = [used, total].map((n) => bytes(n).replace('.0 ', ' ').split(' '))
  return a[1] === b[1] ? `${a[0]} / ${b.join(' ')}` : `${a.join(' ')} / ${b.join(' ')}`
}
const speed = (n) => bytes(n) + '/s'
/** Disks and memory are sold in round numbers. */
const sold = (n) => (n >= 1e12 ? round(n / 1e12, 1).replace('.0', '') + ' TB' : round(n / 1e9) + ' GB')

/** The load since the page was opened, newest at the right. */
function trace(trail, most) {
  if (trail.length < 3) return ''
  const room = Math.min(most, Math.max(12, trail.length)) // It fills its place soon, and then moves on.
  const points = trail.map((v, i) => `${(100 * (i + room - trail.length)) / (room - 1)} ${(98 - 0.96 * v).toFixed(1)}`)
  return `<svg class="trace" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="area" d="M${points[0].split(' ')[0]} 100L${points.join('L')}V100Z"/><path class="line" d="M${points.join('L')}"/></svg>`
}

const mean = (values) => (values.length ? values.reduce((a, b) => a + b) / values.length : 0)
export const cpuLoad = (machine) => Math.round(mean(machine?.cpu?.threads || []))

function processor(cpu, trail, room) {
  const { threads = [], cores = [], fast } = cpu
  const [first, second] = cores
  const kinds = second
    ? [t('{n} fast cores', { n: first }), t('{n} efficient cores', { n: second })]
    : [first ? t('{n} cores', { n: first }) : '', t('{n} threads', { n: threads.length })]
  return `<section class="aura sea card">
    <div class="between"><h2>CPU</h2>${tag(degrees(cpu.temp))}</div>
    ${figure(Math.round(mean(threads)), '%', 'large')}${trace(trail, room)}
    <div class="threads ${threads.length > 32 ? 'many' : ''}" role="img" aria-label="${t('Load of each thread')}">${threads.map((v, i) => `<i class="${i === fast ? 'other' : ''}" style="--part:${v / 100}"></i>`).join('')}</div>
    <div class="between"><small>${kinds[0]}</small><small>${kinds[1]}</small></div>
    <div class="between model"><span>${esc(cpu.name)}</span>${cpu.clock ? `<span class="keep">${round(cpu.clock, 1)} GHz</span>` : ''}</div>
  </section>`
}

const isCard = (g) => g.asleep || g.use != null

const graphics = (g) => `<section class="aura h3 card">
    <h2><span class="clip">${esc(g.name)}</span></h2>
    ${
      g.asleep
        ? `<p>${t('Asleep to save power')}</p>`
        : `${figure(round(g.use), '%', 'medium')}
    ${g.total ? `<small>VRAM ${outOf(g.memory || 0, g.total)}</small>${meter(share(g.memory, g.total))}` : ''}
    <small>${list(degrees(g.temp), g.power == null ? '' : `${round(g.power)} W`)}</small>`
    }
  </section>`

function memory(m, wide) {
  const part = share(m.used, m.total),
    filled = m.sticks?.length
  return `<section class="aura h0 card ${wide ? 'wide' : ''}">
    <h2 class="${part >= 0.9 ? 'high' : ''}">${t('Memory')}</h2>
    ${figure(percent(part), '%', 'medium')}
    <small>${outOf(m.used, m.total)}</small>
    ${
      filled
        ? `<div class="slots">${Array.from({ length: Math.max(m.slots, filled) }, (_, i) => `<i class="${i < filled ? 'in' : ''}" style="--part:${part.toFixed(3)}"></i>`).join('')}</div>
    <small>${t('{n} of {all} slots in use', { n: filled, all: Math.max(m.slots, filled) })}</small>`
        : meter(part)
    }
  </section>`
}

function disks(d) {
  const title = d.count === 1 ? `${d.kind || t('Disk')} ${sold(d.size)}` : t('Disks')
  return `<section class="aura ember card">
    <div class="between"><h2>${title}</h2>${tag(degrees(d.temp))}</div>
    ${(d.places || [])
      .map((p) => {
        const part = share(p.used, p.used + p.free)
        return `<div class="between"><span class="clip">${esc(t(p.name))}</span><span class="keep ${part >= 0.9 ? 'high' : ''}">${t('{size} free', { size: bytes(p.free) })}</span></div>${meter(part)}`
      })
      .join('')}
    ${d.read == null ? '' : `<small>${t('Reads {a}, writes {b}', { a: speed(d.read), b: speed(d.write) })}</small>`}
  </section>`
}

/** Equal sticks are counted, different ones are named one by one. */
function sticks(all) {
  const kinds = new Map()
  for (const s of all) {
    const kind = [bytes(s.size).replace('.0', ''), s.type && s.speed ? `${s.type}-${s.speed}` : s.type].filter(Boolean).join(' ')
    kinds.set(kind, (kinds.get(kind) || 0) + 1)
  }
  return [...kinds].map(([kind, n]) => `${n} × ${kind}`).join(', ')
}

function rest({ memory: m, gpus = [], battery: b, fans, net, up }) {
  const warm = (m?.sticks || []).filter((s) => s.temp != null)
  const facts = [
    m?.sticks && [t('Memory sticks'), sticks(m.sticks)],
    warm.length && [t('Stick temperature'), warm.map((s) => degrees(s.temp)).join(', ')],
    m?.swap && ['Swap', outOf(m.swapped, m.swap)],
    ...gpus.filter((g) => !isCard(g)).map((g) => [t('Graphics'), list(g.name, g.clock ? `${g.clock} MHz` : '')]),
    b && [t('Battery'), list(`${b.level}%`, b.charging ? t('plugged in') : t('on battery'))],
    b?.health && [t('Battery health'), list(`${b.health}%`, b.cycles ? t('{n} charges', { n: b.cycles }) : ''), b.health < 50],
    fans && [t(fans.length > 1 ? 'Fans' : 'Fan'), `${fans.map((f) => round(f)).join(', ')} rpm`],
    net && [net.wifi ? 'Wi-Fi' : t('Network'), `↓ ${speed(net.down)}  ↑ ${speed(net.up)}`],
    up && [t('Running for'), elapsed(up).filter((x) => x !== null).join(' ')],
  ].filter(Boolean)
  return facts.length
    ? `<h3>${t('More about it')}</h3><section class="panel">${facts.map(([label, value, high]) => `<div class="fact"><span>${esc(label)}</span><span class="${high ? 'high' : ''}">${esc(value)}</span></div>`).join('')}</section>`
    : ''
}

function programList(programs, order) {
  const sort = (id, label) => `<button data-act="order:${id}" aria-pressed="${order === id}">${label}</button>`
  const top = [...programs].sort((a, b) => b[order] - a[order]).slice(0, 10)
  const most = Math.max(order === 'cpu' ? 10 : 1, ...top.map((p) => p[order]))
  if (!top.length) return '' // Android tells no app about the others.
  return `<h3>${t('Programs')}</h3>
    <div class="segment" role="group" aria-label="${t('Programs')}">${sort('cpu', 'CPU')}${sort('memory', t('Memory'))}</div>
    ${top
      .map((p) => {
        const note = [p.count > 1 ? t('{n} processes', { n: p.count }) : '', p.folder].filter(Boolean).join(' · ')
        return `<div class="line"><div class="item use" style="--part:${(p[order] / most).toFixed(3)}"><span class="grow"><span class="clip">${esc(p.name)}</span><small class="clip">${esc(note)}</small></span><b>${order === 'cpu' ? p.cpu.toFixed(1) + '%' : bytes(p.memory)}</b></div>${p.stop ? btn('stopProgram:' + p.pid, Power, '', 'circle', t('Stop {name}', { name: p.name })) : '<span class="circle ghost"></span>'}</div>`
      })
      .join('')}`
}

export const machineBar = (machine) => `<header class="bar">${btn('home', ArrowLeft, '', 'circle', t('Back'))}
    <div class="grow"><h1>${hasTerminals(host) ? t('Computer') : t('Phone')}</h1>${machine ? `<small class="clip">${esc(list(machine.model, machine.os))}</small>` : ''}</div>
    ${btn('refresh', RefreshCw, '', 'circle', t('Refresh'))}</header>`

/** `machine` is missing with an older connector.py on the computer, `programs` before the first answer. */
export function machinePage({ machine, programs, order, trail, room }) {
  if (!programs) return `${machineBar()}<p class="none">${t('Looking at the computer…')}</p>`
  if (!machine)
    return `${machineBar()}<p class="warning">${t('To see the hardware too, update Connector on the computer: run install.sh there again, or install.cmd on Windows.')}</p>${programList(programs, order)}`
  const cards = (machine.gpus || []).filter(isCard)
  return `${machineBar(machine)}<div class="parts">
    ${machine.cpu?.threads ? processor(machine.cpu, trail, room) : ''}
    ${cards.length || machine.memory ? `<div class="grid">${cards.map(graphics).join('')}${machine.memory?.total ? memory(machine.memory, cards.length % 2 === 0) : ''}</div>` : ''}
    ${machine.disks?.places ? disks(machine.disks) : ''}</div>
    ${rest(machine)}${programList(programs, order)}`
}
