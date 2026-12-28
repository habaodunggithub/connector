// What the files of Word and Excel have in common: a zip with XML in it.
import JSZip from 'jszip'

export function parse(text) {
  const xml = new DOMParser().parseFromString(text.replace(/^\ufeff/, ''), 'application/xml')
  if (xml.querySelector('parsererror')) throw new Error('This document could not be read. It may be damaged.')
  return xml
}

export const HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
export function serialize(xml) {
  const text = new XMLSerializer().serializeToString(xml)
  return text.startsWith('<?xml') ? text : HEADER + text
}

const resolve = (from, target) => {
  if (target.startsWith('/')) return target.slice(1)
  const parts = from.split('/').slice(0, -1)
  for (const part of target.split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '.') parts.push(part)
  }
  return parts.join('/')
}

export class Package {
  static async open(bytes) {
    const made = new Package()
    made.zip = await JSZip.loadAsync(bytes)
    return made
  }

  read(path) {
    const file = this.zip.file(path)
    return file ? file.async('string') : Promise.resolve(null)
  }

  write(path, text) {
    this.zip.file(path, text, { createFolders: false })
  }

  /** What a part refers to: { id, type, path }. */
  async links(path) {
    const at = path.lastIndexOf('/') + 1
    const text = await this.read(path.slice(0, at) + '_rels/' + path.slice(at) + '.rels')
    if (!text) return []
    return [...parse(text).documentElement.children].map(link => ({
      id: link.getAttribute('Id'),
      type: link.getAttribute('Type').split('/').at(-1),
      path: link.getAttribute('TargetMode') === 'External' ? '' : resolve(path, link.getAttribute('Target')),
    }))
  }

  async main() {
    const path = (await this.links('')).find(link => link.type === 'officeDocument')?.path
    if (!path || !this.zip.file(path)) throw new Error('This document could not be read. It may be damaged.')
    return path
  }

  bytes(quick) {
    return this.zip.generateAsync({ type: 'uint8array', compression: quick ? 'STORE' : 'DEFLATE' })
  }
}
