// How much of the plans of the coding agents is left: Claude Code, Codex and Antigravity, wherever they are installed.
// The machines ask the tools themselves (quota() in host/connector.py), which takes some seconds, so it is done rarely.
import { RefreshCw } from 'lucide'
import { touch } from 'shell'
import { locale, t } from './i18n.js'
import { keyed, redraw, runMeters } from './motion.js'
import { box, element, meter } from './nodes.js'
import { hasTerminals, iconButton, labelOf, request, state } from './parts.js'

const NAMES = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }
const PACE = 5 * 60000
const DAY = 1440

function span(minutes) {
  if (!minutes) return t('Limit')
  if (minutes < DAY) return t('{n} h', { n: Math.round(minutes / 60) })
  const days = Math.round(minutes / DAY)
  return days === 1 ? t('Day') : days === 7 ? t('Week') : days >= 28 && days <= 31 ? t('Month') : t('{n} days', { n: days })
}

function starts(reset) {
  if (!reset) return ''
  const date = new Date(1000 * reset)
  const language = touch ? locale() : []
  const time = date.toLocaleTimeString(language, { hour: 'numeric', minute: '2-digit' })
  const days = (new Date(date).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5
  return t('resets {time}', { time: days < 1 ? time : days < 7 ? date.toLocaleDateString(language, { weekday: 'short' }) + ' ' + time
    : date.toLocaleDateString(language, { day: 'numeric', month: 'short' }) })
}

export function quotaPanel() {
  const node = element('section', 'panel quota aura h0')
  const answers = new Map() // machine id → { agents, old, time }
  const asking = new Map() // machine id → the question that is on its way
  const head = box('div', 'between', element('h2', '', t('Quota left')), iconButton(RefreshCw, t('Update the quota'), update))
  let drawn = ''

  /** One row for each account. Two machines that are signed in to the same one tell the same limits. */
  function accounts() {
    const found = new Map()
    for (const { id } of state.machines) {
      const { agents = [], time } = answers.get(id) || {}
      for (const item of agents) {
        const limits = item.limits || []
        const key = JSON.stringify([item.agent, item.plan, limits.length ? limits.map(one => [one.minutes, one.model, Math.round((one.reset || 0) / 600)]) : id])
        const twin = found.get(key)
        found.set(key, { ...(twin && twin.time > time ? twin : { ...item, limits, time }), key, machines: [...(twin?.machines || []), id] })
      }
    }
    const order = Object.keys(NAMES)
    return [...found.values()].sort((a, b) => order.indexOf(a.agent) - order.indexOf(b.agent))
  }

  function limitNode(one, all) {
    const left = Math.round(100 - one.used)
    const same = all.filter(other => other.minutes === one.minutes).length > 1
    const until = starts(one.reset)
    const name = span(one.minutes) + (same && one.model ? ' · ' + one.model : '')
    const item = box('div', 'stat', box('div', 'between', element('span', 'clip', name), element('b', one.used >= 90 ? 'high' : '', left + '%')),
      meter(1 - one.used / 100), until ? element('small', 'clip', until) : null)
    item.title = [name, t('{n}% left', { n: left }), until].filter(Boolean).join(' · ')
    return item
  }

  function empty() {
    const hosts = state.machines.filter(hasTerminals)
    if (hosts.some(host => asking.has(host.id))) return t('Looking…')
    if (hosts.some(host => answers.get(host.id)?.old)) return t('Update Connector on your machines to see this.')
    return t('Claude Code, Codex and Antigravity show here how much of their plans is left.')
  }

  function draw() {
    const rows = accounts()
    const next = JSON.stringify([rows.map(({ time, ...row }) => row), rows.length ? '' : empty(), state.machines.map(host => host.label), new Date().getDate()])
    if (next === drawn && node.children.length) return
    drawn = next
    runMeters(node, () => redraw(node, [head,
      ...(rows.length ? rows.map(row => {
        const twins = rows.filter(other => other.agent === row.agent).length > 1
        const where = twins ? row.machines.map(labelOf).join(', ') : ''
        const plan = row.plan ? row.plan[0].toUpperCase() + row.plan.slice(1) : ''
        return keyed(box('div', 'agent',
          box('div', 'between', element('h3', 'clip', NAMES[row.agent] || row.agent), element('small', twins ? 'clip' : 'clip plan', [plan, where].filter(Boolean).join(' · '))),
          row.limits.length ? box('div', 'limits', ...row.limits.map(one => limitNode(one, row.limits)))
            : element('small', '', t('Nothing to show. Check that it is signed in on {name}.', { name: row.machines.map(labelOf).join(', ') }))), 'quota:' + row.key)
      }) : [element('p', 'none', empty())]),
    ]))
  }

  function ask(host) {
    if (!asking.has(host.id)) asking.set(host.id, question(host).finally(() => { asking.delete(host.id); draw() }))
    return asking.get(host.id)
  }

  async function question(host) {
    try {
      const { quota } = await request(host.id, 'quota')
      answers.set(host.id, { agents: quota || [], time: Date.now() })
    } catch (error) {
      // A helper from before this page takes the request for one about a session. A machine that is off keeps what it told last.
      if (/session has changed|Unknown request/.test(error.message)) answers.set(host.id, { old: true, time: Date.now() })
    }
  }

  /** Asks the machines whose last answer is older than `age`. */
  async function read(age = PACE) {
    const late = state.machines.filter(host => hasTerminals(host) && Date.now() - (answers.get(host.id)?.time || 0) >= age)
    const all = late.map(ask)
    draw()
    await Promise.all(all)
  }

  /** The button. It turns until every machine has answered or given up. */
  async function update() {
    const start = Date.now()
    await read(0)
    if (!state.machines.some(host => answers.get(host.id)?.time >= start)) throw new Error(t('No machine answered. The quota is as old as before.'))
  }

  /** Keeps itself up to date for as long as `open()` holds. */
  async function watch(open) {
    while (open()) {
      if (!document.hidden) await read()
      await new Promise(resolve => setTimeout(resolve, 30000))
    }
  }

  return { node, draw, read, watch }
}
