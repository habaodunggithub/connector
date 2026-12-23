// A plain text editor over the whole screen, for a quick change to a small file.
import { ArrowLeft } from 'lucide'
import { $, animate, basename, btn, esc, toast } from './dom.js'
import { t } from './i18n.js'
import { hide, show } from './sheet.js'

export function textEditor({ request, closed }) {
  const page = $('#editor')
  let file = null, // { path, stamp }
    saved = '', // the text as the computer has it
    sending = null, // the text on its way
    leaving = false
  const field = () => $('#editor textarea')
  const dirty = () => field().value !== saved
  const mark = () => ($('#editor .solid').disabled = !dirty() || sending !== null)

  function close() {
    const { path } = file
    file = sending = null
    leaving = false
    Connector.hideKeyboard()
    page.hidden = true
    page.replaceChildren()
    closed(path)
  }
  function save() {
    if (sending !== null) return
    sending = field().value
    mark()
    request('write', { path: file.path, stamp: file.stamp, text: sending })
  }

  return {
    get isOpen() {
      return !!file
    },
    open(path, text, stamp) {
      file = { path, stamp }
      page.innerHTML = `<header class="bar">${btn('editor:leave', ArrowLeft, '', 'circle', t('Back'))}<h1 class="clip grow">${esc(basename(path))}</h1>${btn('editor:save', null, t('Save the text'), 'solid')}</header>
        <textarea aria-label="${esc(basename(path))}" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off"></textarea>`
      field().value = text
      saved = field().value
      field().oninput = mark
      page.hidden = false
      field().setSelectionRange(0, 0)
      field().scrollTop = 0
      mark()
      animate(page, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], 220)
    },
    run(what) {
      if (!file) return
      if (what === 'save') save()
      else if (what === 'drop') {
        hide()
        close()
      } else if (what === 'saveAndLeave') {
        hide()
        leaving = true
        save()
      } else if (!dirty() && sending === null) close()
      else
        show(
          t('Save the changes?'),
          `<div class="between">${btn('editor:drop', null, t('Discard'), 'outline grow')}${btn('editor:saveAndLeave', null, t('Save the text'), 'solid grow')}</div>`,
        )
    },
    /** The answer to a save. After an error the text stays where it is. */
    written(result) {
      if (!file) return
      if (result.error) leaving = false
      else {
        saved = sending
        file.stamp = result.stamp
      }
      sending = null
      toast(result.error || t('Saved'))
      if (leaving && !dirty()) close()
      else mark()
    },
  }
}
