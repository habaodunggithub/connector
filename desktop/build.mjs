import { build } from 'esbuild'
import { copyFile, mkdir } from 'node:fs/promises'
import { readers } from '../tools/readers.mjs'

await mkdir('desktop/dist', { recursive: true })
await build({
  entryPoints: ['desktop/renderer.js'],
  bundle: true,
  alias: { shell: './desktop/app.js' },
  outdir: 'desktop/dist',
  loader: { '.woff': 'file', '.woff2': 'file', '.png': 'dataurl' },
  assetNames: '[name]',
  legalComments: 'eof',
})
await readers('desktop/dist')
await copyFile('desktop/index.html', 'desktop/dist/index.html')
await copyFile('ui/logo.webp', 'desktop/dist/logo.webp')
