import { build } from 'esbuild'
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { readers } from './readers.mjs'
const outdir = 'app/src/main/assets'
const target = 'chrome95'
await build({
  entryPoints: ['ui/main.js'],
  bundle: true,
  alias: { shell: './ui/shell.js' },
  outdir,
  minify: true,
  target,
  loader: { '.woff': 'empty', '.woff2': 'file', '.png': 'dataurl', '.webp': 'dataurl' },
  assetNames: '[name]',
  legalComments: 'eof',
})
// The WebView of a phone may be older than this PDF.js, which has an edition for that.
const pdf = 'pdfjs-dist/legacy/'
/** It still takes round() of CSS for granted, which came with Chrome 125. Without it no page has a height. */
const sizes = {
  name: 'sizes',
  setup(work) {
    work.onLoad({ filter: /legacy[\\/]build[\\/]pdf\.mjs$/ }, ({ path }) => {
      let found = 0
      const contents = readFileSync(path, 'utf8').replace(/`round\(down, (var\(--total-scale-factor\) \* \$\{\w+\}px), var\(--scale-round-\w\)\)`/g, (whole, size) => {
        found++
        return `(CSS.supports('width: round(down, 2px, 1px)') ? ${whole} : \`calc(${size})\`)`
      })
      if (found !== 2) throw new Error('PDF.js gives its pages their size in another way now. Look at tools/bundle.mjs.')
      return { contents, loader: 'js' }
    })
  },
}
await readers(outdir, { target, plugins: [sizes], alias: {
  'pdfjs-dist/build/pdf.worker.mjs': pdf + 'build/pdf.worker.mjs',
  'pdfjs-dist/web/pdf_viewer.mjs': pdf + 'web/pdf_viewer.mjs',
  'pdfjs-dist/web/pdf_viewer.css': pdf + 'web/pdf_viewer.css',
  'pdfjs-dist': pdf + 'build/pdf.mjs',
} })
copyFileSync('ui/index.html', outdir + '/index.html')
writeFileSync(
  outdir + '/licenses.txt',
  ['@xterm/xterm', '@xterm/addon-fit', 'jsqr', 'lucide', '@fontsource/lexend', '@fontsource-variable/doto', '@fontsource/fira-code',
    'marked', 'dompurify', 'mermaid', 'pdfjs-dist', 'docx-preview', 'jszip', 'hyparquet', 'hyparquet-compressors', 'libheif-js', 'xlsx']
    .map((name) => {
      const folder = 'node_modules/' + name + '/'
      return name + '\n' + readFileSync(folder + readdirSync(folder).find((file) => /^license/i.test(file)), 'utf8')
    })
    .concat('slf4j-api\n' + readFileSync('tools/licenses/slf4j.txt', 'utf8')) // The other Java parts bring theirs along.
    .join('\n\n'),
)
