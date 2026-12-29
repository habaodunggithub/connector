// What both apps bundle: the readers for files, and the licenses.
// The readers are large, so each is a file of its own, loaded when it is first needed.
import { build } from 'esbuild'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { cp } from 'node:fs/promises'

export async function readers(outdir, options) {
  await build({
    entryPoints: ['pdf', 'pdf-worker', 'word', 'book', 'markdown', 'diagram', 'worker'].map(name => `ui/reading/${name}.js`),
    bundle: true,
    minify: true,
    outdir: outdir + '/reading',
    loader: { '.svg': 'dataurl', '.gif': 'dataurl' },
    // The parts of these libraries that are meant for Node.js.
    external: ['fs', 'path', 'crypto', 'stream', 'module', 'url'],
    logOverride: { 'empty-import-meta': 'silent' },
    legalComments: 'eof',
    ...options,
  })
  for (const name of ['cmaps', 'standard_fonts', 'wasm', 'iccs'])
    await cp('node_modules/pdfjs-dist/' + name, outdir + '/pdf/' + name, { recursive: true })
}

/** The license texts of everything that is bundled into both apps. */
export function licenses(outdir, ...more) {
  const texts = ['@xterm/xterm', '@xterm/addon-fit', 'jsqr', 'lucide', '@fontsource/lexend', '@fontsource-variable/doto', '@fontsource/fira-code',
    'marked', 'dompurify', 'mermaid', 'pdfjs-dist', 'docx-preview', 'jszip', 'hyparquet', 'hyparquet-compressors', 'libheif-js', 'xlsx']
    .map(name => {
      const folder = 'node_modules/' + name + '/'
      return name + '\n' + readFileSync(folder + readdirSync(folder).find(file => /^license/i.test(file)), 'utf8')
    })
  writeFileSync(outdir + '/licenses.txt', [...texts, ...more].join('\n\n'))
}
