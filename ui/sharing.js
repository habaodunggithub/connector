// The door of this phone: whether other machines may open it, what Android still has to allow for that,
// who may come in, and letting in one more.
import { Bell, Copy, FolderKey, KeyRound, Moon, QrCode, Trash2, X } from 'lucide'
import { $ } from './dom.js'
import { t } from './i18n.js'
import { box, element, fact } from './nodes.js'
import { button, iconButton, itemRow, size } from './parts.js'
import { picture } from './qr.js'
import { call, changeDialog, closeSheet, message, openSheet } from './shell.js'

const PORT = 8823
/** What Android has to allow: [name for Connector.allow, icon, words, why]. */
const NEEDS = () => [
  ['files', FolderKey, t('Allow access to all files'), t('Without it nobody sees the files here')],
  ['steady', Moon, t('Let it run in the background'), t('Otherwise Android closes the door while the phone rests')],
  ['notices', Bell, t('Allow notifications'), t('They show the copies on their way')],
]

/** The sheet follows the state only while it is this one that is open. */
const isShown = () => $('#sheet').open && !!$('#sharing')
export const refreshSharing = () => { if (isShown()) return showSharing() }

export async function showSharing() {
  draw(await call('sharing'))
}

function draw(now) {
  const choose = on => async () => draw(await call('share', { on }))
  const segment = box('div', 'segment', ...[[true, t('On')], [false, t('Off')]].map(([on, label]) => {
    const item = button(label, choose(on))
    item.setAttribute('aria-pressed', String(now.on === on))
    return item
  }))
  segment.setAttribute('role', 'group')
  segment.setAttribute('aria-label', t('Let other machines in'))
  const missing = NEEDS().filter(([what]) => !now[what])
  const door = !now.address ? t('Tailscale is off on this phone. Open it and turn it on first.')
    : now.problem ? t(now.problem) : ''
  const content = box('div', '', segment,
    ...(now.on ? [
      door ? element('p', 'warning', door) : fact(t('Address'), now.address + ':' + PORT),
      !now.address && button(t('Open Tailscale'), () => Connector.openApp('tailscale'), 'outline full'),
      ...missing.map(([what, symbol, words, why]) => {
        const row = itemRow(symbol, '', () => Connector.allow(what), '', 'need')
        row.querySelector('.grow').append(element('span', '', words), element('small', '', why))
        return row
      }),
      element('h3', '', t('Allowed in')),
      ...(now.allowed.length ? now.allowed.map(guest => box('div', 'line',
        itemRow(KeyRound, guest.name, () => {}, guest.ip),
        iconButton(X, t('Remove the access of {name}', { name: guest.name }), () => askRemove(guest))))
        : [element('p', '', t('Nobody yet'))]),
      itemRow(QrCode, t('Pair a machine'), letIn, '', 'strong'),
    ] : []),
    now.trash > 0 && itemRow(Trash2, t('Empty the trash of this phone'), () => askEmpty(now.trash), size(now.trash), 'red'))
  content.id = 'sharing'
  openSheet(t('Let other machines in'), t('Machines that you pair can see and change the files of this phone, through Tailscale only.'), content)
}

const askRemove = guest => changeDialog(t('Remove the access of {name}?', { name: guest.name }),
  t('{name} cannot open {machine} any more, until it is paired again. Its open connections end now.', { name: guest.name, machine: t('This phone') }),
  t('Remove access'), async () => {
    await call('request', { id: 'here', body: { op: 'revoke', ip: guest.ip } })
    setTimeout(showSharing)
  }, undefined, true)

const askEmpty = bytes => changeDialog(t('Empty the trash of this phone?'), t('{size} are deleted for good. This cannot be undone.', { size: size(bytes) }),
  t('Empty it'), async () => {
    await call('emptyTrash')
    setTimeout(showSharing)
  }, undefined, true)

/* Letting one in: a code, the machine that knows it, and the answer of the person. */

let waiting = false
async function letIn() {
  if (waiting) return
  waiting = true
  try {
    const joined = await call('letIn')
    if (joined) message(t('Paired. It can open this phone now.'))
    if (joined || $('#sheet').open) await showSharing()
  } finally {
    waiting = false
  }
}

function step(title, note, ...rows) {
  const content = box('div', '', ...rows)
  content.id = 'letting'
  openSheet(title, note, content)
}
// Leaving the sheet, in whatever way, ends the pairing.
$('#sheet').addEventListener('close', () => { if (waiting && $('#letting')) call('stopLettingIn') })

export function showCode(code) {
  const image = picture('connector:' + code)
  image.className = 'qr'
  image.setAttribute('role', 'img')
  image.setAttribute('aria-label', t('The code'))
  step(t('Pair a machine'), t('In Connector on the other machine, add a machine and scan this code or type it.'),
    image, element('p', 'code', code),
    button(t('Copy the code'), () => {
      Connector.copy?.(code)
      message(t('Copied'))
    }, 'outline full'))
}

export function askGuest({ name, ip }) {
  const decide = ok => () => {
    $('#letting').id = ''
    call('answerGuest', { ok })
    closeSheet()
  }
  step(t('Let {name} in?', { name }), t('{ip} knows the code. It can then see, change and delete the files of this phone.', { ip }),
    box('div', 'between', button(t('Refuse'), decide(false), 'outline grow'), button(t('Let it in'), decide(true), 'solid grow')))
}
