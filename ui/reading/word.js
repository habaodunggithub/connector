// Word documents. Loaded only when the first one is opened.
import { renderAsync } from 'docx-preview'
import { editor, mark } from './docx.js'
import { Package, parse, serialize } from './office.js'

/** The styles of a document count for the whole page, so each document that is open has names of its own. */
let opened = 0
const options = () => ({ className: 'word' + ++opened, useBase64URL: true, renderAltChunks: false, renderComments: true })

/** Draws the document. With `edit` ({ touched, say }) it can be written in, and the answer makes the changed file. */
globalThis.connectorWord = async (bytes, container, edit) => {
  if (!edit) {
    await renderAsync(bytes, container, undefined, options())
    return null
  }
  const file = await Package.open(bytes)
  const path = await file.main()
  const text = await file.read(path)
  const marked = parse(text)
  mark(marked)
  file.write(path, serialize(marked))
  await renderAsync(await file.bytes(true), container, undefined, options())
  const words = editor(container, edit.touched, edit.say)
  return {
    state: words.state,
    build() {
      const xml = parse(text)
      words.apply(xml)
      file.write(path, serialize(xml))
      return file.bytes()
    },
  }
}
