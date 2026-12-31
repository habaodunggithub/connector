// The page of the network: every machine with what it has to give, who may open whom, one folder,
// and the files on their way. It is built once and keeps itself up to date while it is open.
import { ArrowLeft, DoorOpen, KeyRound, Plus, RefreshCw, Settings2, SquareTerminal, Trash2, X } from 'lucide'
import { call, changeDialog, logo, message, openSheet, stored, touch } from 'shell'
import { createFolder, dropZone, homeOf } from './folder-panel.js'
import { t } from './i18n.js'
import { createModel } from './model.js'
import { arrange, countUp, enter, placeRing, runMeters, still } from './motion.js'
import { box, element, icon, meter } from './nodes.js'
import { button, count, go, hasTerminals, iconButton, itemRow, leave, machine, machineBy, named, record, request, run, size, state, uptime } from './parts.js'
import { quotaPanel } from './quota.js'
import { backupPanel, collect, queuePanel, send, trayPanel } from './tray.js'

const HUES = [['h3', '#7f8df0'], ['h0', '#52c98c'], ['h1', '#e07bc6'], ['h2', '#f09a5c'], ['h4', '#a99cf0'], ['sea', '#54bcd6'], ['plum', '#b58ae0'], ['mist', '#8d9aa1']]
const GUEST = '#8d9aa1'
const GB = 2 ** 30

/** What was seen of a machine before, so that it keeps its shape and its place while it is off. */
const memory = JSON.parse(stored.get('network') || '{}')
const remember = (id, facts) => {
  memory[id] = { ...memory[id], ...facts }
  // New readings come every few seconds. They need not all be written down.
  writing ||= setTimeout(() => { writing = 0; stored.set('network', JSON.stringify(memory)) }, 10000)
}
let writing = 0

const share = (part, whole) => (whole ? Math.min(1, part / whole) : 0)
const mean = values => Math.round(values.reduce((a, b) => a + b, 0) / values.length)
const speed = n => size(Math.round(n)) + '/s'
const amount = n => (n >= 100 * GB ? Math.round(n / GB) : (n / GB).toFixed(1).replace('.0', ''))

function kindOf(host, parts) {
  if (host.platform === 'android') return 'phone'
  if (host.platform === 'termux') return 'server'
  if (!parts) return memory[host.id]?.kind || 'laptop'
  return parts.battery ? 'laptop' : (parts.gpus || []).some(gpu => gpu.asleep || gpu.use != null) ? 'tower' : 'server'
}

function lastSeen(time) {
  if (!time) return t('Offline')
  const minutes = (Date.now() - time) / 6e4
  if (minutes < 60) return t('Off · seen {n} min ago', { n: Math.max(1, Math.round(minutes)) })
  return minutes < 1440 ? t('Off · seen {n} h ago', { n: Math.round(minutes / 60) }) : t('Off · seen {n} d ago', { n: Math.round(minutes / 1440) })
}

export function createNetwork() {
  const status = new Map()  // machine id → { on, ping, allowed }
  let peers = []  // what Tailscale tells about the devices around, when this computer can be asked
  let visit = 0  // which opening of the page the running work belongs to
  let arrived = false
  const of = host => status.get(host.id) || {}
  const parts = host => (of(host).on === false ? null : state.readings.get(host.id)?.machine)
  const known = ip => state.machines.find(host => host.ip === ip)

  const about = element('span', 'about')
  const back = element('span')
  const badge = element('span')
  const header = box('header', 'hello', Object.assign(element('img', 'logo'), { src: logo, alt: '' }),
    box('div', 'grow', about, element('h1', 'clip', t('My network'))),
    box('div', 'actions', badge, back,
      touch ? null : iconButton(RefreshCw, t('Refresh'), refresh), // A finger pulls the page down.
      iconButton(Settings2, t('Connection and settings'), () => go.show('settings'))))

  const model = createModel({
    label: t('A model of the network. Drag sideways or use the arrow keys to turn it.'), addLabel: t('Add a machine'),
    onPress: id => run(() => (id === 'add' ? addMachine() : machineBy(id) ? choose(id) : guestSheet(id))),
  })
  const who = element('div', 'who')
  const facts = element('div', 'facts')
  const line = element('div', 'between')
  const keys = element('div', 'keys')
  const doors = element('div', 'doors')
  const detail = box('div', 'detail', who, facts, line, keys, touch ? doors : null)
  const map = box('section', 'panel map aura sea',
    box('div', 'between', element('h2', '', touch ? t('Map') : 'Network'), iconButton(Plus, t('Add a machine'), addMachine)), model.node, detail)

  const cards = element('div', 'grid')
  cards.setAttribute('aria-label', t('Machines'))
  const column = box('div', 'column', cards)
  const tray = trayPanel({ place: () => folder.place(), below: () => [queue.node, quota.node] })
  const folder = createFolder({ trayNode: () => tray.node, onMove: () => tray.draw() })
  column.append(folder.node)
  const queue = queuePanel()
  const quota = quotaPanel()
  const backups = backupPanel()
  dropZone(tray.node, () => true, collect)
  const board = box('div', 'board', box('div', 'overview', map), column, box('aside', 'side', tray.node, queue.node, quota.node, backups.node))
  new ResizeObserver(() => placeRing(cards, true)).observe(cards)

  /* Machines */

  function addMachine() { go.pair() }

  function choose(id) {
    if (id === state.selected) return
    state.selected = id
    draw(true)
    run(folder.load)
    measure(machine(), visit)
  }

  /** Devices that hold a key to a machine here, but that this computer cannot open itself. */
  function guests() {
    const found = new Map()
    for (const host of state.machines) {
      for (const device of of(host).allowed || []) {
        if (known(device.ip) || found.has(device.ip)) continue
        const peer = peers.find(item => item.ip === device.ip)
        found.set(device.ip, { id: 'guest:' + device.ip, ip: device.ip, name: peer?.name || device.name, glow: GUEST,
          kind: !peer || /android|ios/i.test(peer.os || '') ? 'phone' : 'laptop', off: peer ? !peer.online : false })
      }
    }
    return [...found.values()]
  }

  function guestSheet(id) {
    const guest = guests().find(item => item.id === id)
    if (!guest) return
    const opens = state.machines.filter(host => (of(host).allowed || []).some(device => device.ip === guest.ip))
    openSheet(guest.name, t('{ip} · may open {names}', { ip: guest.ip, names: opens.map(host => host.label).join(', ') }),
      leave(Plus, t('Add it as a machine'), addMachine, 'strong'),
      ...opens.map(host => leave(X, t('Remove its access to {name}', { name: host.label }), () => askRevoke(host, guest), 'red')))
  }

  function askRevoke(host, device) {
    const name = nameFor(device)
    changeDialog(t('Remove the access of {name}?', { name }), t('{name} cannot open {machine} any more, until it is paired again. Its open connections end now.', { name, machine: host.label }),
      t('Remove access'), async () => {
        const { allowed } = await request(host.id, 'revoke', { ip: device.ip })
        status.set(host.id, { ...of(host), allowed })
        draw()
        message(t('{name} cannot open {machine} any more', { name, machine: host.label }))
      }, undefined, true)
  }
  /** On a phone the rest of the app is about the machine that is chosen here. */
  function drawDoors(host) {
    doors.replaceChildren(...[
      host.here ? itemRow(DoorOpen, t('Let other machines in'), () => go.share()) : null,
      hasTerminals(host) ? itemRow(SquareTerminal, t('Open its sessions'), () => go.visit(host)) : null,
      !host.here && !go.isHome(host) ? itemRow(Trash2, t('Forget this machine'), () => askForget(host)) : null,
    ].filter(Boolean))
  }
  const askForget = host => changeDialog(t('Forget {name}?', { name: host.label }),
    t('To use it again you have to pair again. The access of this phone stays until it is removed there.'), t('Forget'), async () => {
      state.machines = await call('remove', { id: host.id })
      status.delete(host.id)
      state.selected = ((touch && state.machines.find(go.isHome)) || state.machines[0]).id
      draw(true)
      run(folder.load)
    }, undefined, true)

  const nameFor = device => known(device.ip)?.label || peers.find(item => item.ip === device.ip)?.name || device.name

  /* Drawing. Numbers change in place, so that bars glide and the focus stays where it is. */

  const presence = host => {
    const { on, ping } = of(host)
    return host.here && on !== false ? t(touch ? 'This phone' : 'This computer') : on === false ? lastSeen(memory[host.id]?.seen) : ping == null ? t('Connecting…') : Math.max(1, Math.round(ping)) + ' ms'
  }

  function drawModel() {
    const machines = state.machines.map((host, i) => ({ id: host.id, name: host.label, kind: kindOf(host, parts(host)), glow: HUES[i % HUES.length][1], off: of(host).on === false }))
    // What serves stands at the back, what visits at the front.
    machines.sort((a, b) => (b.kind === 'server') - (a.kind === 'server'))
    const others = guests()
    const links = state.machines.flatMap(host => (of(host).allowed || []).map(device => [known(device.ip)?.id || 'guest:' + device.ip, host.id]))
    model.set([...machines, ...others.map(({ id, name, glow, kind, off }) => ({ id, name, glow, kind, off }))], links, state.selected)
  }

  let drawnKeys = ''
  function drawDetail(moved) {
    const host = machine()
    const now = parts(host)
    const fact = (title, text, part, high) => {
      const bar = part == null ? null : meter(part)
      return box('div', 'stat', box('div', 'between', element('h3', '', title), element('small', high && part >= .9 ? 'high' : '', text)), bar)
    }
    const home = now?.disks?.home || now?.disks?.places?.at(-1)
    const load = now?.cpu?.threads?.length ? mean(now.cpu.threads) : null
    const heat = now?.cpu?.temp == null ? '' : Math.round(now.cpu.temp) + ' °C'
    const about = now ? [now.model, now.os, uptime(now.up)].filter(Boolean).join(' · ') : memory[host.id]?.about || host.platform
    const where = [about, host.ip].filter(Boolean).join(' · ') // Without Tailscale this phone has no address.
    if (now) remember(host.id, { about })
    who.replaceChildren(box('div', 'between', element('h2', 'clip', host.label), element('small', '', presence(host))),
      Object.assign(element('small', 'clip', where), { title: where }))
    runMeters(facts, () => facts.replaceChildren(...[
      load == null ? (heat ? fact('CPU', heat) : null) : fact('CPU', load + '%' + (heat ? ' · ' + heat : ''), load / 100, true),
      now?.memory?.total ? fact(t('Memory'), amount(now.memory.used) + ' / ' + amount(now.memory.total) + ' GB', share(now.memory.used, now.memory.total), true) : null,
      home ? fact(t('Storage'), t('{size} free', { size: amount(home.free) + ' GB' }), share(home.used, home.used + home.free), true) : null,
      now?.battery ? fact(t('Battery'), now.battery.level + '%' + (now.battery.charging ? ' · ' + t('plugged in') : ''), now.battery.level / 100) : null,
    ].filter(Boolean)))
    facts.hidden = !facts.children.length
    line.hidden = !now?.net
    if (now?.net) line.replaceChildren(element('h3', '', now.net.wifi ? 'Wi-Fi' : t('Network')), element('small', '', '↓ ' + speed(now.net.down) + '   ↑ ' + speed(now.net.up)))

    const { allowed, on, old } = of(host)
    const note = allowed ? (allowed.length ? '' : t('Nobody yet')) : on === false ? '' : t(old ? 'Update Connector there to see' : 'Looking…')
    const rows = (allowed || []).map(device => [device, nameFor(device), device.current ? t('this app') : known(device.ip) ? presence(known(device.ip)) : ''])
    const next = JSON.stringify([host.id, note, rows])
    keys.hidden = !allowed && on === false
    if (next !== drawnKeys) {
      drawnKeys = next
      keys.replaceChildren(box('div', 'between', element('h3', '', t('Allowed in')), element('small', '', note)),
        ...rows.map(([device, name, text]) => box('div', 'line',
          box('div', 'item', icon(KeyRound), element('span', 'grow clip', name), element('small', '', text)),
          // The key of this app itself goes with "Forget this computer" and connector unpair.
          device.current ? null : iconButton(X, t('Remove the access of {name}', { name }), () => askRevoke(host, device)))))
    }
    if (touch && doors.dataset.id !== host.id + (of(host).on === false)) {
      doors.dataset.id = host.id + (of(host).on === false)
      drawDoors(host)
    }
    if (moved && !still()) [...detail.children].filter(part => !part.hidden).forEach((part, i) => enter(part, { y: 6, delay: i * 28, duration: 220 }))
  }

  /** What is worth a glance: [name, number, unit, share, whether much of it is bad]. */
  function glance(host) {
    const now = parts(host)
    if (!now) return []
    const home = now.disks?.home || now.disks?.places?.at(-1)
    const load = now.cpu?.threads?.length ? mean(now.cpu.threads) : null
    return [
      load != null ? ['CPU', load, '%', load / 100, true] : now.cpu?.temp != null ? ['CPU', Math.round(now.cpu.temp), '°C', null] : null,
      now.memory?.total ? [t('Memory'), Math.round(100 * share(now.memory.used, now.memory.total)), '%', share(now.memory.used, now.memory.total), true] : null,
      home ? [t('Free'), home.free >= 10 * GB ? Math.round(home.free / GB) : (home.free / GB).toFixed(1), 'GB', share(home.used, home.used + home.free), true] : null,
      now.battery ? [t('Battery'), now.battery.level, '%', now.battery.level / 100] : null,
    ].filter(Boolean).slice(0, touch ? 3 : 4)
  }

  let drawnCards = ''
  let updates = []
  function card(host, i) {
    const stats = glance(host)
    const text = element('span', 'quiet')
    const hit = button('', () => choose(host.id), 'hit')
    const row = box('span', 'stats')
    const shows = stats.map(([name, , unit, part]) => {
      const title = element('small', '', name)
      const number = element('b', 'dot')
      const bar = part == null ? null : meter(part)
      row.append(box('span', 'stat', title, box('span', 'value', number, element('small', '', unit)), bar))
      return ([, value, , now, limited]) => {
        if (number.dataset.goal !== String(Number(value))) {
          delete number.dataset.goal
          number.textContent = value
        }
        title.classList.toggle('high', !!limited && now >= .9)
        bar?.style.setProperty('--part', now)
      }
    })
    if (!stats.length) row.append(element('small', 'quiet', of(host).on === false ? memory[host.id]?.about || host.ip : t('Looking at the machine…')))
    hit.append(box('span', 'between', element('span', 'name clip', host.label), text), row)
    const item = box('article', 'blob aura ' + HUES[i % HUES.length][0], hit)
    item.classList.toggle('away', of(host).on === false)
    if (!touch) item.addEventListener('dblclick', () => { if (hasTerminals(host)) go.show('sessions') })
    dropZone(item, items => host.id !== state.selected && of(host).on !== false && items.some(file => file.from !== host.id), async items => {
      await send(items.map(file => ({ ...file, cut: false })), host.id, await homeOf(host))
      message(t('Copying {name} to the home folder of {machine}', { name: named(items), machine: host.label }))
    })
    updates.push(() => {
      text.textContent = presence(host)
      const now = glance(host)
      shows.forEach((show, i) => show(now[i]))
      item.setAttribute('aria-current', String(host.id === state.selected))
      hit.setAttribute('aria-label', host.label + ', ' + text.textContent)
    })
    return item
  }

  function drawCards() {
    const next = JSON.stringify(state.machines.map(host => [host.id, host.label, of(host).on, glance(host).map(([name, , unit]) => name + unit)]))
    const fresh = next !== drawnCards
    if (fresh) {
      drawnCards = next
      const focused = [...cards.children].findIndex(item => item.contains(document.activeElement))
      updates = []
      const items = state.machines.map(card)
      // With an odd number of machines the free place in the grid is where the next one goes.
      if (items.length % 2) items.push(iconButton(Plus, t('Add a machine'), addMachine, 'add'))
      const rows = Math.ceil(items.length / 2)
      cards.style.setProperty('--rows', rows)
      column.dataset.rows = rows
      cards.replaceChildren(...items)
      if (focused >= 0) cards.children[focused]?.querySelector('.hit')?.focus()
    }
    updates.forEach(update => update())
    placeRing(cards, fresh)
    return fresh
  }

  let backTo
  function draw(moved = false) {
    if (!machine()) return
    const on = state.machines.filter(host => of(host).on).length
    about.textContent = t('{n} of {all} on · joined by Tailscale', { n: on, all: count(state.machines.length, 'machine') })
    const home = touch ? { label: '', id: 'home' } : hasTerminals(machine()) ? machine() : state.machines.find(hasTerminals)
    if (home?.id !== backTo) back.replaceChildren(...(home ? [touch ? iconButton(ArrowLeft, t('Back'), () => go.show('home'))
      : iconButton(ArrowLeft, t('Back to {name}', { name: home.label }), () => { state.selected = home.id; go.show('sessions') })] : []))
    backTo = home?.id
    drawDetail(moved)
    drawCards()
    drawModel()
  }

  /* Measuring */

  async function measure(host, mine) {
    if (!host) return
    const before = of(host)
    try {
      const ping = await call('latency', { id: host.id })
      const usage = await request(host.id, 'usage').catch(error => { if (/connection|closed|timed/i.test(error.message)) throw error })
      if (mine !== visit) return
      const first = !parts(host)
      if (usage?.machine) state.readings.set(host.id, record(state.readings.get(host.id), usage))
      // One answer may be late because the network was busy; the best of the last three is the distance.
      const pings = [...(of(host).pings || []), ping].slice(-3)
      status.set(host.id, { ...of(host), on: true, pings, ping: Math.min(...pings) })
      remember(host.id, { seen: Date.now(), kind: kindOf(host, usage?.machine) })
      draw()
      if (first && usage?.machine) countUp(cards.children[state.machines.indexOf(host)])
      if (!before.on) askAccess(host, mine)
    } catch {
      if (mine !== visit) return
      status.set(host.id, { ...of(host), on: false, ping: undefined, allowed: of(host).allowed })
      draw()
    }
  }

  async function askAccess(host, mine) {
    try {
      const { allowed } = await request(host.id, 'access')
      if (mine === visit) status.set(host.id, { ...of(host), allowed, old: false })
    } catch {
      if (mine === visit) status.set(host.id, { ...of(host), old: true })
    }
    // Only a computer can ask Tailscale. A phone lets one of its machines do that.
    if (touch ? hasTerminals(host) && !peers.length : host.here) {
      const { net } = await request(host.id, 'status').catch(() => ({}))
      if (net?.peers) peers = net.peers
    }
    if (mine === visit) draw()
  }

  /** Every machine at its own pace: the chosen one often, the others now and then. */
  async function watch(host, mine) {
    for (let round = 0; mine === visit && machineBy(host.id); round++) {
      if (!document.hidden) {
        await measure(host, mine)
        if (round % 8 === 7 && of(host).on) await askAccess(host, mine)
      }
      const pace = of(host).on === false ? 12000 : host.id === state.selected ? 3000 : 7000
      await new Promise(resolve => setTimeout(resolve, pace))
    }
  }

  function start() {
    const mine = ++visit
    for (const host of state.machines) watch(host, mine)
    run(folder.load)
    run(backups.read)
    quota.watch(() => mine === visit)
  }

  function refresh() {
    for (const [id, item] of status) status.set(id, { ...item, on: item.on || undefined })
    draw()
    quota.read(0)
    start()
  }

  return {
    folder,
    refresh,
    /** The nodes of the page. It starts to measure, and goes on until close(). */
    open(terminals) {
      badge.replaceChildren(...(terminals ? [terminals] : []))
      drawnCards = drawnKeys = ''
      draw()
      tray.draw()
      queue.draw()
      quota.draw()
      backups.draw()
      start()
      return [header, board]
    },
    shown() {
      const first = !arrived
      arrived = true
      placeRing(cards, true)
      arrange([map, ...cards.querySelectorAll('.blob, .add'), folder.node, tray.node, queue.node, quota.node, backups.node], { slow: first })
      if (first) model.arrive()
      else model.draw()
    },
    close() { visit++ },
    redrawModel: () => model.draw(),
    added(id) { status.delete(id) },
  }
}
