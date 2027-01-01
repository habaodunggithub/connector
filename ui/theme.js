// Both clients store the choice, including "auto", and paint with the resolved theme.
export const themes = [['light', 'Light'], ['dark', 'Dark'], ['auto', 'Automatic'], ['ascii', 'ASCII']]
const ascii = () => document.documentElement.dataset.theme === 'ascii'

const LETTER = 8.54  // css px, of the face of a strip
const notes = new Map()
const strips = new ResizeObserver(sizes => sizes.forEach(({ target, borderBoxSize: [box] }) => {
  if (!target.isConnected) {
    strips.unobserve(target)
    return notes.delete(target)
  }
  const note = notes.get(target)
  note.width = box.inlineSize
  write(target, note)
}))
/** The note has the dark end of the strip. A longer path loses its first folders, any other text its end. */
function write(node, { name, value, width }) {
  if (!width) return
  const room = Math.max(8, Math.floor((width * .42 - 8) / LETTER) - name.length - 2)
  if (value.length > room) {
    const last = value.slice(1 - room), cut = last.indexOf('/')
    value = value[0] !== '/' ? value.slice(0, room - 1) + '…' : cut < 0 ? '…/' + value.slice(value.lastIndexOf('/') + 1).slice(0, room - 3) + '…' : '…' + last.slice(cut)
  }
  // Figure spaces stay as they are when the line is justified.
  const text = (name + ': ' + value).replaceAll(' ', '\u2007')
  if (node.dataset.note !== text) node.dataset.note = text
}
/** What the ASCII theme writes at the far end of a strip. */
export function stripNote(node, name, value) {
  const note = { name, value, width: notes.get(node)?.width }
  notes.set(node, note)
  strips.observe(node)
  write(node, note)
}

/** Which of the four pictures the ASCII theme shows in a folder. A folder never has the picture of the one it is in. */
export const artOf = path => path.split('/').filter(Boolean)
  .reduce((art, name) => (art + 1 + [...name].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)) % 9973, 7) % 3) % 4, 0)

export function applyTheme(choice, night) {
  const theme = choice === 'auto' ? (night ? 'dark' : 'light') : choice
  document.documentElement.dataset.theme = theme
  return theme
}

/** The sixteen colours as phosphor shows them. A red still says red, and each is readable on the dark tube. */
const PHOSPHOR = {
  black: '#30343a', red: '#f2a39f', green: '#b5d6bd', yellow: '#e8d8a8', blue: '#a9c0dc', magenta: '#cfbedb', cyan: '#b2d5da', white: '#dfe3e6',
  brightBlack: '#979ea3', brightRed: '#ffc4be', brightGreen: '#d2ecd8', brightYellow: '#f8edca', brightBlue: '#cadcf0', brightMagenta: '#e4d7ed', brightCyan: '#d0ebef', brightWhite: '#ffffff',
}

export function terminalTheme(client) {
  const desktop = client === 'desktop'
  if (ascii()) return {
    background: desktop ? '#00000000' : '#17181a',
    foreground: '#eceeef',
    cursor: '#dee4e5',
    selectionBackground: '#97a2a980',
    ...PHOSPHOR,
  }
  return desktop
    ? { background: '#00000000', foreground: '#f0f2f3', cursor: '#83c9dd' }
    : { background: '#0a0b0c', foreground: '#e9edef', cursor: '#8fd0e0', selectionBackground: '#2f6f8680' }
}

/** 'CRT Cell' has the cell of Fira Code (see ascii.css), so a terminal keeps its columns and rows in every theme. */
export const terminalFont = () => (ascii() ? "'CRT Cell', " : '') + "'Fira Code', monospace"
/** The terminal measures its letters once, so they have to be there before it. */
export const terminalFontReady = () => Promise.all([document.fonts.load("13px 'Fira Code'", 'a─'), ascii() && document.fonts.load("13px 'CRT Cell'", 'aạ')])

/** Changes the letters of a terminal once it can be seen. In a hidden one every letter measures 0 wide, and xterm keeps
    no such result: it would measure each cell of the screen anew, which stops the app for seconds. */
export function whenSeen({ element }, change) {
  if (!element || element.offsetWidth) return change()
  new ResizeObserver((_, watch) => {
    if (!element.offsetWidth) return
    watch.disconnect()
    change()
  }).observe(element)
}

/** Makes rows end where a terminal that became narrower ends. On the screen that tmux uses, xterm 5.5 leaves them as long
    as they were, with the old text past the edge, where it is painted and copied along. There is no public way to cut them. */
export function cutRows(term) {
  term.onResize(({ cols }) => {
    const { alternate } = term.buffer
    for (let y = 0; y < alternate.length; y++) {
      const row = alternate.getLine(y)?._line
      if (row?.length > cols) row.resize(cols)
    }
  })
}

/** Gives an open terminal the look of the theme that was just chosen. */
export async function dressTerminal(term, client) {
  term.options.theme = terminalTheme(client)
  await terminalFontReady()
  if (term.element?.isConnected) whenSeen(term, () => { term.options.fontFamily = terminalFont() })
}
