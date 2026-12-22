// Pure HTML for the two dashboard pages. All state comes in as arguments.
import {
  ArrowLeft,
  Ellipsis,
  ExternalLink,
  Laptop,
  Monitor,
  Plug,
  Plus,
  RefreshCw,
  Settings2,
  Smartphone,
  SquareTerminal,
  Unplug,
} from 'lucide'
import logo from './logo.webp'
import { active, btn, bytes, elapsed, esc, host, icon, options, row } from './dom.js'

export const peerOf = (net) => net?.peers.find((p) => p.current)
const routeName = (p) =>
  !p?.active ? '' : p.direct ? 'Trực tiếp' : p.relay ? 'Qua ' + p.relay.toUpperCase() : ''
const STATUS = {
  ready: 'Đã kết nối',
  loading: 'Đang kết nối…',
  off: 'Đã ngắt SSH',
  error: 'Mất kết nối',
}

/** CPU load over the last 15, 5 and 1 minutes, the three averages Linux keeps. */
function loadCurve(load) {
  const top = Math.max(25, ...load) * 1.15
  const xs = [58, 170, 282],
    ys = [load[2], load[1], load[0]].map((v) => 108 - (92 * v) / top)
  const bend = (i) => {
    const mid = (xs[i] + xs[i + 1]) / 2
    return `C${mid} ${ys[i]} ${mid} ${ys[i + 1]} ${xs[i + 1]} ${ys[i + 1]}`
  }
  const labels = ['15′', '5′', '1′']
  return `<svg class="curve" viewBox="0 0 340 166" role="img" aria-label="Tải CPU trung bình: 15 phút ${load[2]}%, 5 phút ${load[1]}%, 1 phút ${load[0]}%">
    <path class="dots" d="M0 108H340M0 ${ys[0]}H${xs[0]}M${xs[2]} ${ys[2]}H340M${xs[2]} ${ys[2]}V126"/>
    <path class="line" d="M${xs[0]} ${ys[0]}${bend(0)}${bend(1)}"/>
    <circle class="lens" cx="${xs[2]}" cy="${ys[2]}" r="13"/><circle class="core" cx="${xs[2]}" cy="${ys[2]}" r="2.6"/>
    ${xs.map((x, i) => `<g class="${i === 2 ? 'now' : ''}"><circle class="tab" cx="${x}" cy="142" r="16"/><text x="${x}" y="146">${labels[i]}</text></g>`).join('')}
  </svg>`
}

const stat = (label, value, note = '') =>
  value == null
    ? ''
    : `<div><dt class="${label !== 'Pin' && value >= 90 ? 'high' : ''}">${label}</dt><dd>${value}<small>%${note}</small></dd></div>`

function hero(net, system) {
  const route = routeName(peerOf(net))
  const load = system?.load
  return `<button class="hero aura sea" data-act="link" aria-label="Chi tiết kết nối">
    <span class="between"><span class="live">${STATUS.ready}</span>${route ? `<span class="tag">${esc(route)}</span>` : ''}</span>
    ${load ? `<span class="reading"><span>Tải CPU</span><b class="dot">${load[0]}<small>%</small></b></span>${loadCurve(load)}` : ''}
    ${system ? `<dl>${stat('RAM', system.memory)}${stat('Ổ đĩa', system.disk)}${stat('Pin', system.battery, system.charging ? ' ⚡︎' : '')}</dl>` : `<span class="quiet">${esc(host.user)}@${esc(host.ip)}</span>`}
  </button>`
}

function offline(state, error) {
  return `<section class="hero aura ${state === 'error' ? 'ember' : 'mist'} ${state === 'loading' ? 'breathe' : ''}">
    <h2>${STATUS[state]}</h2>
    <p>${esc(error || (state === 'off' ? 'Các phiên tmux vẫn chạy trên máy chủ.' : 'Đang tìm máy chủ qua Tailscale.'))}</p>
    ${state === 'loading' ? '' : `<div class="between">${btn('refresh', Plug, 'Kết nối lại', 'solid')}${btn('tailscale', ExternalLink, 'Tailscale', 'outline')}</div>`}
  </section>`
}

/** Sessions keep the colour of their tmux id, so each one stays recognisable. */
const hue = (s) => 'h' + (Number(s.id?.slice(1)) % 5 || 0)

function sessionBlob(s, now) {
  const w = active(s.windows)
  const [n, unit] = elapsed(now - s.activity)
  const cmd = active(w.panes).cmd
  return `<article class="blob aura ${hue(s)}">
    <button class="hit" data-act="open:${esc(s.token)}" data-hold="more:${esc(s.token)}" aria-label="Mở ${esc(s.name)}">
      <b class="name">${esc(s.name)}</b>
      <span class="quiet clip">${esc(cmd)}${s.windows.length > 1 ? ` · ${s.windows.length} cửa sổ` : ''}</span>
      <span class="idle">${n === null ? `<span>${unit}</span>` : `<b class="dot">${n}</b><small>${unit}</small>`}</span>
    </button>
    ${btn('more:' + s.token, Ellipsis, '', 'circle', 'Quản lý ' + s.name)}
  </article>`
}

export function home({ state, error, sessions, net, system, now }) {
  return `<header class="hello"><img class="logo" src="${logo}" alt="" /><div class="grow"><span>${esc(host.user)}</span><h1 class="clip">${esc(net?.host || host.host)}</h1></div>
    ${btn('link', Settings2, '', 'circle', 'Kết nối và cài đặt')}</header>
    ${
      state === 'ready'
        ? `${hero(net, system)}<section class="grid" aria-label="Phiên tmux">${sessions.map((s) => sessionBlob(s, now)).join('')}
          <button class="blob add ${sessions.length ? '' : 'wide'}" data-act="create" aria-label="Phiên mới">${icon(Plus)}${sessions.length ? '' : '<span>Tạo phiên đầu tiên</span>'}</button></section>`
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
    <span class="between"><span class="live">${STATUS.ready}</span>${routeName(p) ? `<span class="tag">${esc(routeName(p))}</span>` : ''}</span>
    <div class="wire">${node(Smartphone, p?.name || 'Điện thoại', p?.ip || '—')}${node(Laptop, net.host, net.ip || host.ip)}</div>
    ${p ? `<div class="between flow"><span>Máy chủ gửi <b>${bytes(p.tx)}</b></span><span>Nhận <b>${bytes(p.rx)}</b></span></div>` : ''}
  </section>`
}

function devices(net) {
  const others = net.peers.filter((p) => !p.current)
  return others.length
    ? `<h3>Thiết bị khác</h3><section class="panel">${others
        .map(
          (d) => `<div class="item">${icon(/android|ios/i.test(d.os) ? Smartphone : Monitor)}
          <span class="grow"><span class="clip">${esc(d.name)}</span><small>${esc(d.ip)}</small></span>
          <small class="${d.online ? 'live' : ''}">${d.online ? 'Online' : 'Offline'}</small></div>`,
        )
        .join('')}</section>`
    : ''
}

export function link({ state, error, net }) {
  const ready = state === 'ready'
  return `<header class="bar">${btn('home', ArrowLeft, '', 'circle', 'Quay lại')}<h1>Kết nối</h1>${btn('refresh', RefreshCw, '', 'circle', 'Làm mới')}</header>
    ${ready ? connection(net) : offline(state, error)}
    ${ready ? net.health.map((h) => `<p class="warning">${esc(h.includes('MagicDNS') ? 'MagicDNS trên máy Linux có thể không hoạt động. Connector dùng thẳng IP Tailscale nên không bị ảnh hưởng.' : h)}</p>`).join('') : ''}
    <h3>Giao diện</h3>
    <div class="segment" role="group" aria-label="Giao diện">${[
      ['auto', 'Tự động'],
      ['light', 'Sáng'],
      ['dark', 'Tối'],
    ]
      .map(
        ([id, label]) =>
          `<button data-act="theme:${id}" aria-pressed="${options.theme === id}">${label}</button>`,
      )
      .join('')}</div>
    ${ready ? devices(net) : ''}
    <h3>Máy chủ</h3>
    <section class="panel">${fact('SSH', `${host.user}@${host.ip}:${host.port}`)}${fact('Khóa đăng nhập', 'Android Keystore')}${fact('Khóa máy chủ', 'ECDSA P-256')}</section>
    <section class="panel">${row('tailscale', ExternalLink, 'Mở Tailscale')}${row('termux', SquareTerminal, 'Mở Termux')}${ready ? row('disconnect', Unplug, 'Ngắt SSH', 'Phiên vẫn chạy', 'red') : ''}</section>`
}
