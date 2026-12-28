// A file in a window over the page, with the others of its folder a step away.
import { ChevronLeft, ChevronRight, Download, Ellipsis, X } from 'lucide'
import { touch } from 'shell'
import { t } from '../i18n.js'
import { box, element } from '../nodes.js'
import { iconButton, run } from '../parts.js'
import { Reading } from './reading.js'

const sheet = element('dialog', 'viewer')
sheet.setAttribute('aria-labelledby', 'viewer-title')
const title = element('h2', 'clip')
title.id = 'viewer-title'
const about = element('small', 'clip')
const toast = document.querySelector('#toast')
let before
let after
let save
let more
document.body.append(sheet)
/** Each time it opens, as the person may have chosen another language. */
function furnish() {
  before = iconButton(ChevronLeft, t('Previous file'), () => step(-1))
  after = iconButton(ChevronRight, t('Next file'), () => step(1))
  save = iconButton(Download, t(touch ? 'Save on this phone' : 'Download'), () => now.download())
  more = iconButton(Ellipsis, t('More'), () => from.actions.more(from.files[from.index], now))
  sheet.replaceChildren(box('div', 'grab', box('div', 'grow', title, about), before, after, save, more, iconButton(X, t('Close'), leave)))
}

/** The open file, and what it was opened with: { host, files, index, actions }. */
let now
let from
let changed = false

/**
 * Opens one of `files` ({ name, path, size }) of a machine. `download(host, path)` saves it on this device, if there
 * is any sense in that.
 * `more(file, reading)` shows what else can be done with it, in place of the button that saves it.
 * `closed(changed)` is called when no file is open any more, and tells whether one was saved.
 */
export function view(host, files, index, actions) {
  if (!sheet.open) furnish()
  const held = now?.stage.contains(document.activeElement)
  changed = sheet.open && (changed || !!now?.saved)
  now?.close()
  const file = files[index]
  from = { host, files, index, actions }
  const mine = now = new Reading(host, file, {
    told: describe, download: actions.download && (() => actions.download(host, file.path)),
    // The button for the previous file leads back.
    follow: async path => { if (await mine.free()) return view(host, [file, { name: path.replace(/\/+$/, '').split('/').at(-1), path }], 1, actions) },
  })
  mine.stage.autofocus = true // Not one of the buttons, which would light up.
  before.before(mine.tools)
  sheet.append(mine.stage)
  title.textContent = title.title = file.name
  describe()
  before.disabled = !index
  after.disabled = index === files.length - 1
  before.hidden = after.hidden = files.length < 2
  more.hidden = !actions.more
  save.hidden = !more.hidden || !actions.download
  if (!sheet.open) {
    sheet.showModal()
    sheet.append(toast) // Behind the sheet nobody would see it.
  } else if (held) mine.stage.focus() // The keyboard goes along to the next file.
  return mine.open()
}

function describe() {
  about.textContent = now.about
  title.classList.toggle('changed', now.dirty)
}

const step = async by => {
  if (now && from.files[from.index + by] && await now.free()) return view(from.host, from.files, from.index + by, from.actions)
}
/** Closes the file, unless the person still wants to do something with what is not saved. */
export async function leave() {
  if (!now) return true
  const mine = now
  if (!(await mine.free()) || now !== mine) return false
  await new Promise(resolve => {
    sheet.addEventListener('close', resolve, { once: true })
    sheet.close()
  })
  return true
}
export const viewing = () => !!now
/** The step back of a phone: out of the question, or out of the file. */
export function back() {
  if (now.question) now.question.close()
  else run(leave)
}

sheet.addEventListener('close', () => {
  changed ||= !!now?.saved
  now?.close()
  now = undefined
  document.body.append(toast)
  from.actions.closed?.(changed)
})
sheet.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault() // Not before asking about what is not saved.
    return run(leave)
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault()
    return run(() => now.save())
  }
  if (now?.zoomKey(event)) return event.preventDefault()
  if (event.ctrlKey || event.altKey || event.metaKey || event.target.matches('input, textarea, video, audio') || event.target.isContentEditable) return
  if (now?.key?.(event.key)) return event.preventDefault()
  const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
  // In a table or a page that is wider than the window these scroll.
  if (!by || !['picture', 'sound', 'film', undefined, ''].includes(now?.kind)) return
  event.preventDefault()
  run(() => step(by))
})
