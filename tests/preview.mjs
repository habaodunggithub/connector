// The real page with invented data, for a desktop browser: npm run preview
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2', webp: 'image/webp', png: 'image/png', wasm: 'application/wasm' }
createServer((req, res) => {
  const name = req.url.split('?')[0].slice(1) || 'index.html'
  try {
    if (!/^((reading|pdf\/\w+)\/)?[\w-]+\.(html|js|css|woff2|webp|png|wasm|bcmap|pfb|ttf|icc)$/.test(name)) throw 0
    let body = readFileSync(name === 'fixture.js' ? 'tests/phone/fixture.js' : 'app/src/main/assets/' + name)
    if (name === 'index.html')
      body = body.toString().replace('<script defer', '<script defer src="fixture.js"></script><script defer')
    res.writeHead(200, { 'content-type': types[name.split('.').pop()] || 'application/octet-stream', 'cache-control': 'no-store' })
    res.end(body)
  } catch {
    res.writeHead(404).end()
  }
}).listen(4173, '127.0.0.1', () => console.log('http://127.0.0.1:4173'))
