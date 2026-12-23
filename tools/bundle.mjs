import { build } from 'esbuild'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
const outdir = 'app/src/main/assets'
await build({
  entryPoints: ['ui/main.js'],
  bundle: true,
  outdir,
  minify: true,
  target: 'chrome95',
  loader: { '.woff': 'empty', '.woff2': 'file', '.png': 'dataurl', '.webp': 'dataurl' },
  assetNames: '[name]',
  legalComments: 'eof',
})
copyFileSync('ui/index.html', outdir + '/index.html')
writeFileSync(
  outdir + '/licenses.txt',
  ['@xterm/xterm', '@xterm/addon-fit', 'jsqr', 'lucide', '@fontsource/lexend', '@fontsource-variable/doto', '@fontsource/fira-code']
    .map((name) => name + '\n' + readFileSync('node_modules/' + name + '/LICENSE', 'utf8'))
    .join('\n\n'),
)
