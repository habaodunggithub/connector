// One file that is open: its bytes, the place it is shown in, and the changes that are not saved yet.
// The window over the page (viewer.js) and the files beside a terminal (desktop/desk.js) both show these.
import { FileQuestion, Minus, Plus } from 'lucide'
import { call, message, touch } from 'shell'
import { t } from '../i18n.js'
import { box, element, icon } from '../nodes.js'
import { button, clean, iconButton, size } from '../parts.js'
import { kindOf } from './kinds.js'
import { readers } from './readers.js'
import { Source } from './source.js'

const all = new Set()
addEventListener('beforeunload', event => {
  if ([...all].some(file => file.dirty)) event.preventDefault()
})

/** Some seconds after the last file was closed, so that going through many pictures stays quick. */
let tidying
function tidy() {
  clearTimeout(tidying)
  tidying = setTimeout(() => call('tidy'), 3000)
}

export class Reading {
  /**
   * `file` is { name, path, size } on `host`. `told()` is called when there is something new to say about it:
   * `about`, or whether it is `dirty`. `download()` saves it on this computer. `follow(path)` opens another file
   * of the machine that this one has a link to.
   */
  constructor(host, file, { told = () => {}, download, follow }) {
    Object.assign(this, { host, file: { ...file }, told, download, follow, note: '', edit: null, key: null, text: null, question: null })
    this.ending = new AbortController()
    this.signal = this.ending.signal
    this.stage = element('div', 'viewer-stage')
    this.stage.tabIndex = -1
    this.tools = element('div', 'viewer-tools')
    this.answers = new Map()
    this.asked = 0
    all.add(this)
  }

  get about() {
    return [size(this.file.size), this.host.label, this.note].filter(Boolean).join(' · ')
  }

  get dirty() {
    return !!this.edit?.dirty
  }

  describe(note = this.note) {
    this.note = note
    this.told()
  }

  /** Ends when the file is on the stage, or when the stage says why it cannot be. */
  async open() {
    this.waiting(t('Opening {name}…', { name: this.file.name }))
    try {
      const found = await call('openFile', { id: this.host.id, path: this.file.path })
      if (this.signal.aborted) return void call('closeFile', { token: found.token })
      this.token = found.token
      this.stamp = found.stamp
      this.file.size = found.size
      this.source = new Source(found, this.signal)
      this.describe()
      const kind = this.kind = kindOf(this.file.name, found.head)
      this.stage.dataset.kind = kind
      if (!kind) return this.sorry(t('Connector has no reader for this kind of file.'))
      await readers[kind](this)
      this.shown = true
    } catch (error) {
      if (!this.signal.aborted) this.sorry(error.message)
    }
  }

  close() {
    all.delete(this)
    if (this.signal.aborted) return
    this.ending.abort(new DOMException('Closed', 'AbortError'))
    this.rest()
    this.question?.close()
    if (this.token) call('closeFile', { token: this.token }).catch(() => {})
    this.stage.remove()
    this.tools.remove()
    tidy()
  }

  /* The worker. Each file has its own: a large one keeps it busy and its memory full until it is closed. */

  ask(job, values, transfer = []) {
    if (!this.worker) {
      const worker = this.worker = new Worker('reading/worker.js')
      worker.addEventListener('message', ({ data: { id, result, error, piece, start, end } }) => {
        if (piece) return void this.source.slice(start, end).then(
          bytes => worker.postMessage({ piece, bytes }, [bytes]), problem => worker.postMessage({ piece, error: problem.message }))
        const answer = this.answers.get(id)
        this.answers.delete(id)
        if (error) answer?.reject(new Error(error))
        else answer?.resolve(result)
      })
      this.worker.addEventListener('error', () => {
        for (const { reject } of this.answers.values()) reject(new Error('The reader stopped. Open the file again.'))
        this.rest()
      })
    }
    return new Promise((resolve, reject) => {
      this.answers.set(++this.asked, { resolve, reject })
      this.worker.postMessage({ id: this.asked, job, ...values }, transfer)
    })
  }

  rest() {
    this.worker?.terminate()
    this.worker = undefined
    this.answers.clear()
  }

  /* What the stage says */

  /** The answer moves the bar: it is told which part is done, from 0 to 1. */
  waiting(text) {
    const bar = element('i')
    const node = box('div', 'viewer-wait', element('p', '', text), box('span', 'viewer-bar', bar))
    this.stage.replaceChildren(node)
    return part => {
      node.classList.add('known')
      bar.style.transform = `scaleX(${part})`
    }
  }

  sorry(text) {
    this.stage.replaceChildren(box('div', 'viewer-wait', icon(FileQuestion), element('p', '', clean(text)),
      this.download && button(t(touch ? 'Save on this phone' : 'Download'), () => this.download(), 'solid')))
  }

  zoomTools(out, on, label) {
    this.tools.append(iconButton(Minus, t('Smaller'), out), label, iconButton(Plus, t('Larger'), on))
  }

  /** Ctrl with +, - or 0 changes how large the file is shown, also while the person writes in it. */
  zoomKey(event) {
    return (event.ctrlKey || event.metaKey) && !event.altKey && /^[-+=_0]$/.test(event.key) && !!this.key?.(event.key)
  }

  /** The password of a PDF. */
  password(again) {
    this.stage.querySelector('.viewer-password')?.remove()
    return new Promise(resolve => {
      const field = Object.assign(element('input'), { type: 'password', autocomplete: 'off', required: true })
      field.setAttribute('aria-label', t('Password'))
      const form = box('form', 'viewer-password', element('p', '', again ? t('That was not the password. Try again.') : t('This document has a password.')),
        field, element('button', 'solid', t('Open')))
      form.addEventListener('submit', event => {
        event.preventDefault()
        form.hidden = true
        resolve(field.value)
      })
      this.stage.append(form)
      field.focus()
    })
  }

  /* Changing the file */

  /** Why the file can only be read, or nothing when it can be changed. */
  readOnly() {
    if (this.stamp) return ''
    if (this.stamp === null) return t('You may not change this file on {machine}.', { machine: this.host.label })
    if (this.host.platform === 'android') return t('Files in the Connector app of a phone can only be read here.')
    return t('To change files, update Connector on {machine} first: run install.sh there again, or install.cmd on Windows.', { machine: this.host.label })
  }

  /** Says so next to the buttons, for a file that people would expect to change. */
  justReading(why) {
    const note = element('button', 'viewer-only', t('Read only'))
    note.type = 'button'
    note.title = why
    note.addEventListener('click', () => message(why))
    this.tools.prepend(note)
  }

  /**
   * Adds the button that saves. `build()` answers with { data, done }: the new bytes, and what to do once they
   * are in place. The answer is a function that is told whether there is something to save.
   */
  editing(build) {
    const control = button(t('Save'), () => this.save(), 'solid viewer-save')
    control.title = 'Ctrl+S'
    control.disabled = true
    this.tools.append(control)
    const edit = this.edit = { build, control, dirty: false, busy: null }
    return dirty => {
      const news = edit.dirty !== dirty
      edit.dirty = dirty
      control.disabled = !dirty || !!edit.busy
      if (news) this.told()
    }
  }

  /** What is still being typed in a table belongs to the file, too. */
  finish() {
    this.stage.querySelector('.table-frame')?.table.finish()
  }

  /** Whether the file has all changes now. */
  save() {
    const { edit } = this
    if (!edit) return true
    this.finish()
    if (edit.busy) return edit.busy
    if (!edit.dirty) return true
    return edit.busy = this.store(edit)
  }

  async store(edit) {
    edit.control.disabled = true
    edit.control.textContent = t('Saving…')
    try {
      const { data, done, note } = await edit.build()
      const args = { token: this.token, data }
      let answer = await call('saveFile', args)
      if (answer.changed) {
        const choice = await this.askPerson(t('The file changed on {machine} while it was open here.', { machine: this.host.label }),
          t('Your version would replace that change.'), [t('Keep editing'), t('Replace it')])
        if (choice !== 1) {
          message()
          return false
        }
        answer = await call('saveFile', { ...args, force: true })
      }
      this.saved = true
      this.stamp = answer.stamp
      this.file.size = answer.size
      this.source.replace(data)
      if (!this.signal.aborted) {
        await done()
        this.describe()
      }
      message(note || t('Saved'))
      return true
    } catch (error) {
      message(error.message, true)
      return false
    } finally {
      edit.busy = null
      edit.control.textContent = t('Save')
      edit.control.disabled = !edit.dirty
    }
  }

  /** Asks in a small window over the page. The answer is the number of the button; leaving it is the first. */
  askPerson(text, note, names) {
    return new Promise(resolve => {
      let answer = 0
      const asking = this.question = element('dialog', 'viewer-question')
      asking.append(box('div', 'body', element('h2', '', text), note && element('p', '', note), box('div', 'viewer-answers', ...names.map((name, i) =>
        button(name, () => {
          answer = i
          asking.close()
        }, i === names.length - 1 ? 'solid' : 'outline')))))
      asking.addEventListener('close', () => {
        this.question = null
        asking.remove()
        resolve(answer)
      })
      document.body.append(asking)
      asking.showModal()
      asking.querySelector('.solid').focus()
    })
  }

  /** Whether the file may be closed: nothing in it is unsaved, or the person does not want it. */
  async free() {
    this.finish()
    if (this.edit?.busy) await this.edit.busy
    if (!this.dirty) return true
    if (this.question) return false
    const choice = await this.askPerson(t('Save the changes to {name}?', { name: this.file.name }), '', [t('Keep editing'), t('Discard'), t('Save')])
    return choice === 1 || (choice === 2 && this.save())
  }
}
