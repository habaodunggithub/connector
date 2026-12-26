const { mkdirSync, writeFileSync } = require('node:fs')
const { homedir } = require('node:os')
const path = require('node:path')

const directory = path.join(process.env.XDG_DATA_HOME || path.join(homedir(), '.local/share'), 'applications')
const executable = require('electron')
const quote = value => '"' + value.replace(/%/g, '%%').replace(/[\\`"$]/g, '\\$&') + '"'
const entry = path.join(directory, 'connector.desktop')
mkdirSync(directory, { recursive: true })
writeFileSync(entry, [
  '[Desktop Entry]',
  'Type=Application',
  'Name=Connector',
  'Comment=Open your machines over Tailscale',
  'Exec=env -u ELECTRON_RUN_AS_NODE ' + quote(executable) + ' ' + quote(path.join(__dirname, 'main.cjs')),
  'Icon=' + path.join(__dirname, '../.github/readme/logo.png'),
  'Terminal=false',
  'Categories=Network;',
  '',
].join('\n'))
console.log(entry)
