// English is the language of the source. vi.js maps each sentence to Vietnamese.
import vi from './vi.js'

let words = {}
export function speak(language) {
  words = language === 'vi' ? vi : {}
  document.documentElement.lang = language === 'vi' ? 'vi' : 'en'
}
/** The sentence in the chosen language, with {name} filled in. Unknown text stays as it is. */
export function t(text, values) {
  const said = Object.hasOwn(words, text) ? words[text] : text
  return values ? said.replace(/\{(\w+)\}/g, (_, key) => values[key]) : said
}
export const locale = () => (words === vi ? 'vi-VN' : 'en-GB')
