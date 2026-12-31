// Diagrams that are written as text, with Mermaid. Loaded only when the first one is on a page.
import mermaid from 'mermaid'

/** The colours of the window (ui/main.css), which Mermaid has to be told as plain values. */
const LOOKS = {
  light: { background: '#fcfdfd', primaryColor: '#e2eef1', primaryBorderColor: '#1f6a80', primaryTextColor: '#14181a',
    secondaryColor: '#f1e9e2', tertiaryColor: '#eef1f1', lineColor: '#566064', textColor: '#14181a' },
  dark: { background: '#0b0d0e', primaryColor: '#16303a', primaryBorderColor: '#83c9dd', primaryTextColor: '#f0f2f3',
    secondaryColor: '#3a2a22', tertiaryColor: '#1b2023', lineColor: '#98a1a6', textColor: '#f0f2f3' },
  ascii: { background: '#18191b', primaryColor: '#373839', primaryBorderColor: '#a5a9ae', primaryTextColor: '#eef2fa',
    secondaryColor: '#323334', tertiaryColor: '#252525', lineColor: '#bec2c8', textColor: '#eef2fa' },
}
let drawn = 0

/** Draws `text` and answers with the node to show. An error says what is wrong with the text. */
globalThis.connectorDiagram = async (text, dark) => {
  const ascii = document.documentElement.dataset.theme === 'ascii'
  const font = ascii ? 'CRT' : 'Lexend'
  // The boxes get the width that the words have in this font, so it has to be there first.
  await Promise.all(['400', '700'].map(weight => document.fonts.load(weight + ' 15px ' + font, text)))
  const { svg, width } = await mermaid.render('connector-diagram-' + ++drawn, text, { config: {
    securityLevel: 'strict', theme: 'base', fontFamily: font + ', sans-serif',
    themeVariables: { darkMode: dark, fontSize: '15px', ...LOOKS[ascii ? 'ascii' : dark ? 'dark' : 'light'] },
  } })
  const node = document.createElement('div')
  node.className = 'markdown-diagram'
  // Its names and styles stay in there, away from those of the window.
  const inside = node.attachShadow({ mode: 'open' })
  inside.innerHTML = svg
  const { style } = inside.querySelector('svg') // It holds the colours, too.
  style.display = 'block'
  style.margin = '0 auto'
  style.height = 'auto'
  // At first it fits the page. Larger text makes it larger, too, and then it can be scrolled.
  style.maxWidth = 'none'
  style.width = `min(${width}px, 820px, calc(100% * max(1, var(--text-size, 1))))`
  return node
}
