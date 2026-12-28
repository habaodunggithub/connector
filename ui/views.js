// Pure HTML for the two dashboard pages. All state comes in as arguments.
import {
  ArrowLeft,
  ChevronRight,
  Copy,
  Database,
  DoorOpen,
  Ellipsis,
  ExternalLink,
  Folder,
  Globe,
  HardDriveDownload,
  Laptop,
  Monitor,
  Network,
  Plug,
  Plus,
  RefreshCw,
  Settings2,
  Smartphone,
  SquareTerminal,
  Trash2,
  Unplug,
} from 'lucide'
import logo from './logo.webp'
import { active, btn, bytes, elapsed, esc, host, icon, news, options, row, when, windows } from './dom.js'
import { t } from './i18n.js'
import { hasTerminals } from './parts.js'
import { loadCurve } from './load-curve.js'

export const peerOf = (net) => net?.peers.find((p) => p.current)
const routeName = (p) =>
  !p?.active ? '' : p.direct ? t('Direct') : p.relay ? t('Through {place}', { place: p.relay.toUpperCase() }) : ''
const status = (state) =>
  ({
    ready: t('Connected'),
    loading: t('Connecting…'),
    off: t('Disconnected'),
    error: t('No connection'),
  })[state]


const stat = (label, value, limited, note = '') =>
  value == null
    ? ''
    : `<div><dt class="${limited && value >= 90 ? 'high' : ''}">${label}</dt><dd>${value}<small>%${note}</small></dd></div>`

function hero(net, system) {
  const route = routeName(peerOf(net))
  const load = system?.load
  return `<button class="hero aura sea" data-act="${system ? 'machine' : 'link'}" aria-label="${system ? t('Parts and programs of the computer') : t('Connection details')}">
    <span class="between"><span class="live">${host.here ? t('This phone') : status('ready')}</span>${route ? `<span class="tag">${esc(route)}</span>` : ''}</span>
    ${load ? `<span class="reading"><span>${t('CPU load')}</span><b class="dot">${load[0]}<small>%</small></b></span>${loadCurve(load, ([c, b, a]) => t('Average CPU load: {a}% over 15 minutes, {b}% over 5, {c}% over 1', { a, b, c }))}` : ''}
    ${system ? `<dl>${stat(t('Memory'), system.memory, true)}${stat(t('Disk'), system.disk, true)}${stat(t('Battery'), system.battery, false, system.charging ? ' ⚡︎' : '')}</dl>` : `<span class="quiet">${esc(host.user)}@${esc(host.ip)}</span>`}
  </button>`
}

export function offline(state, error) {
  return `<section class="hero aura ${state === 'error' ? 'ember' : 'mist'} ${state === 'loading' ? 'breathe' : ''}">
    <h2>${host.here ? t('This phone') : status(state)}</h2>
    <p>${esc(error || (host.here ? '' : state === 'off' ? t('Your sessions keep running on the computer.') : t('Looking for the computer through Tailscale.')))}</p>
    ${state === 'loading' ? '' : `<div class="between">${btn('refresh', Plug, t('Reconnect'), 'solid')}${btn('tailscale', ExternalLink, 'Tailscale', 'outline')}</div>`}
  </section>`
}

/** Sessions keep the colour of their tmux id, so each one stays recognisable. */
export const hue = (s) => 'h' + (Number(s.id?.slice(1)) % 5 || 0)

function sessionBlob(s, now) {
  const w = active(s.windows)
  // Windows does not tell when something last happened in a session.
  const [n, unit] = s.activity ? elapsed(now - s.activity) : [null, '']
  const cmd = active(w.panes).cmd
  const [kind, words] = news(s) || []
  return `<article class="blob aura ${hue(s)}">
    <button class="hit" data-act="open:${esc(s.token)}" data-hold="more:${esc(s.token)}" aria-label="${esc(t('Open {name}', { name: s.name }))}">
      <b class="name">${esc(s.name)}</b>
      <span class="quiet clip">${esc(cmd)}${s.windows.length > 1 ? ` · ${windows(s.windows.length)}` : ''}</span>
      <span class="idle">${n === null ? `<span>${unit}</span>` : `<b class="dot">${n}</b><small>${unit}</small>`}</span>
    </button>
    ${kind ? `<button class="news ${kind}" data-act="open:${esc(s.token)}"><span>${words}</span></button>` : ''}
    ${btn('more:' + s.token, Ellipsis, '', 'circle', t('Manage {name}', { name: s.name }))}
  </article>`
}

export function home({ state, error, sessions, net, system, now }) {
  return `<header class="hello"><img class="logo" src="${logo}" alt="" /><div class="grow"><span>${esc(hasTerminals(host) ? host.user : 'Android')}</span><h1 class="clip">${esc(net?.host || host.host)}</h1></div>
    ${btn('network', Network, '', 'circle', t('My network'))}
    ${btn('link', Settings2, '', 'circle', t('Connection and settings'))}</header>
    ${
      state === 'ready' && !hasTerminals(host)
        ? `${hero(net, system)}<section class="panel">${row('folders', Folder, t('Folders'))}${host.here ? row('share', DoorOpen, t('Let other machines in')) : ''}</section>
          <p class="none">${t('A phone has files, but no terminals. Choose a computer in My network to see its sessions.')}</p>`
        : state === 'ready'
        ? `${hero(net, system)}<section class="grid" aria-label="${t('tmux sessions')}">${sessions.map((s) => sessionBlob(s, now)).join('')}
          <button class="blob add ${sessions.length ? '' : 'wide'}" data-act="create" aria-label="${t('New session')}">${icon(Plus)}${sessions.length ? '' : `<span>${t('Start your first session')}</span>`}</button></section>
          <button class="web aura dusk" data-act="ports">${icon(Globe)}<span class="grow">${t('Localhost ports')}</span>${icon(ChevronRight)}</button>`
        : offline(state, error)
    }`
}

const fact = (label, value) =>
  `<div class="fact"><span>${esc(label)}</span><span>${esc(value)}</span></div>`

function connection(net) {
  const p = peerOf(net)
  const node = (i, name, ip) =>
    `<div class="node"><i>${icon(i)}</i><b class="clip">${esc(name)}</b><small>${esc(ip)}</small></div>`
  return `<section class="hero aura dusk">
    <span class="between"><span class="live">${status('ready')}</span>${routeName(p) ? `<span class="tag">${esc(routeName(p))}</span>` : ''}</span>
    <div class="wire">${node(Smartphone, p?.name || t('Phone'), p?.ip || '—')}${node(hasTerminals(host) ? Laptop : Smartphone, net.host, net.ip || host.ip)}</div>
    ${p ? `<div class="between flow"><span>${t('Computer sent')} <b>${bytes(p.tx)}</b></span><span>${t('Received')} <b>${bytes(p.rx)}</b></span></div>` : ''}
  </section>`
}

function devices(net) {
  const others = net.peers.filter((p) => !p.current)
  return others.length
    ? `<h3>${t('Other devices')}</h3><section class="panel">${others
        .map(
          (d) => `<div class="item">${icon(/android|ios/i.test(d.os) ? Smartphone : Monitor)}
          <span class="grow"><span class="clip">${esc(d.name)}</span><small>${esc(d.ip)}</small></span>
          <small class="${d.online ? 'live' : ''}">${d.online ? t('Online') : t('Offline')}</small></div>`,
        )
        .join('')}</section>`
    : ''
}

const choice = (title, act, chosen, list) =>
  `<h3>${title}</h3><div class="segment" role="group" aria-label="${title}">${list
    .map(([id, label]) => `<button data-act="${act}:${id}" aria-pressed="${chosen === id}">${label}</button>`)
    .join('')}</div>`
/** Each language under its own name, so it can be found from the other one. */
export const languages = () =>
  choice(t('Language'), 'lang', options.lang, [
    ['en', 'English'],
    ['vi', 'Tiếng Việt'],
  ])

export function link({ state, error, net }) {
  const canLock = Connector.canLock?.() ?? true
  const ready = state === 'ready'
  return `<header class="bar">${btn('home', ArrowLeft, '', 'circle', t('Back'))}<h1>${t('Settings')}</h1>${btn('refresh', RefreshCw, '', 'circle', t('Refresh'))}</header>
    ${!ready ? offline(state, error) : host.here ? '' : connection(net)}
    ${ready ? net.health.map((h) => `<p class="warning">${esc(h.includes('MagicDNS') ? t('MagicDNS on the computer may not work. Connector uses the Tailscale address itself, so it is not affected.') : t(h))}</p>`).join('') : ''}
    ${choice(t('Appearance'), 'theme', options.theme, [
      ['light', t('Light')],
      ['dark', t('Dark')],
      ['auto', t('Automatic')],
    ])}
    ${languages()}
    ${choice(t('Ask for the fingerprint or screen lock'), 'lock', options.lock && canLock ? 'on' : 'off', [
      ['on', t('On')],
      ['off', t('Off')],
    ])}
    ${canLock ? '' : `<p class="warning">${t('Set a screen lock on this phone first. Without one, anyone who holds it can use the computer.')}</p>`}
    ${ready ? devices(net) : ''}
    ${host.here ? '' : `<h3>${hasTerminals(host) ? t('Computer') : t('Phone')}</h3>
    <section class="panel">${fact('SSH', `${host.user}@${host.ip}:${host.port}`)}${fact(t('Login key'), 'Android Keystore')}${fact(t('Host key'), 'ECDSA P-256')}${ready && hasTerminals(host) ? row('databasePage', Database, t('Database')) : ''}</section>`}
    <section class="panel">${row('share', DoorOpen, t('Let other machines in'))}${row('tailscale', ExternalLink, t('Open Tailscale'))}${row('termux', SquareTerminal, t('Open Termux'))}${ready && !host.here ? row('disconnect', Unplug, t('Disconnect'), hasTerminals(host) ? t('Sessions keep running') : '') : ''}${host.here ? '' : row('forget', Trash2, hasTerminals(host) ? t('Forget this computer') : t('Forget this machine'), '', 'red')}</section>`
}

export function databasePage({ state, error, data, localPort, backup, pending, problem }) {
  const title = `<header class="bar">${btn('link', ArrowLeft, '', 'circle', t('Back'))}<h1>${t('Database')}</h1>${btn('refresh', RefreshCw, '', 'circle', t('Refresh'))}</header>`
  if (state !== 'ready') return title + offline(state, error)
  const statusText = {
    missing: 'Install PostgreSQL and the Connector host helper on this machine.',
    uninitialized: 'Run connector-db setup on this machine.',
    stopped: 'PostgreSQL is stopped on this machine.',
    ready: 'PostgreSQL is running.',
  }
  const pendingText = {
    database: 'Checking PostgreSQL…',
    databaseStart: 'Starting PostgreSQL…',
    databaseTunnel: 'Opening the local tunnel…',
    closeDatabaseTunnel: 'Closing the local tunnel…',
    databaseBackup: 'Creating backup…',
    saveDatabaseBackup: 'Saving the backup…',
  }
  const statusMessage = data ? t(statusText[data.state] || 'The database is unavailable.') : ''
  const running = data?.state === 'ready'
  const details = running && localPort ? [
    [t('Host'), '127.0.0.1'],
    [t('Local port'), localPort],
    [t('Database'), data.database],
    [t('User'), data.user],
  ].map(([label, value]) => fact(label, value)).join('') : ''
  const actions = data?.state === 'stopped'
    ? row('databaseStart', Plug, t('Start PostgreSQL'))
    : running
      ? row(localPort ? 'closeDatabaseTunnel' : 'databaseTunnel', Plug, t(localPort ? 'Close local tunnel' : 'Open local tunnel')) +
        (localPort ? row('copyDatabase', Copy, t('Copy connection details')) : '') +
        row('databaseBackup', Database, t('Create backup'))
      : ''
  const archive = data?.backups
  const canShowArchive = archive && (running || data.state === 'stopped' || archive.entries.length)
  return title + `<h3>PostgreSQL · ${esc(host.host || host.ip)}</h3>
    <section class="panel">${statusMessage ? fact(t('Status'), statusMessage) : ''}${details}
    ${localPort ? fact(t('Local tunnel'), t('Use the displayed values in a SQL client while Connector is running.')) : ''}
    ${pending ? `<p class="warning" role="status">${t(pendingText[pending])}</p>` : actions}</section>
    ${canShowArchive ? backupArchive(archive, pending) : backup ? `<h3>${t('Latest backup')}</h3><section class="panel">
      ${fact(t('On the host'), backup)}${pending ? '' : row('saveDatabaseBackup', HardDriveDownload, t('Save backup on this phone'))}</section>` : ''}
    ${problem ? `<p class="warning" role="alert">${esc(problem)}</p>` : ''}`
}

function backupArchive(archive, pending) {
  const entries = archive.entries.map((backup, index) => {
    const size = bytes(backup.size)
    const detail = [when(backup.modified), size, backup.downloadable ? '' : t('Over 200 MB')].filter(Boolean).join(' · ')
    return backup.downloadable && !pending
      ? row('saveDatabaseBackup:' + index, HardDriveDownload, backup.name, detail)
      : fact(backup.name, detail)
  }).join('')
  const pageButtons = pending ? '' : [
    [archive.previous, t('Newer backups')],
    [archive.next, t('Older backups')],
  ].map(([offset, title]) => offset == null ? '' : row('databaseBackupsPage:' + offset, Database, title)).join('')
  return `<h3>${t('Backups')}</h3><section class="panel backup-entries">
    ${entries || fact(t('No database backups yet.'), '')}${pageButtons}</section>`
}
