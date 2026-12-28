// The bytes of an open file, from its machine or from this computer.
export const MB = 1 << 20
const LARGE = 'This file is too large to show. Download it instead.'
const LOST = 'The file could not be read. Check the connection and open it again.'

async function load(url, options) {
  const answer = await fetch(url, options).catch(error => { throw options.signal.aborted ? error : new Error(LOST) })
  if (!answer.ok) throw new Error(await answer.text() || LOST)
  return answer
}

export class Source {
  constructor({ token, url, size, head }, signal) {
    Object.assign(this, { token, url, size, head, signal })
  }

  async slice(start, end) {
    if (this.kept) return this.kept.slice(start, end)
    if (this.head && end <= this.head.length) return this.head.slice(start, end).buffer
    const answer = await load(this.url, { headers: { Range: `bytes=${start}-${end - 1}` }, signal: this.signal })
    return answer.arrayBuffer()
  }

  /** What the file holds now that it was saved. */
  replace(bytes) {
    this.kept = bytes.slice().buffer
    this.head = bytes.subarray(0, 65536)
    this.size = bytes.length
  }

  /** All of the file, with a bar for those that take a while. */
  async whole(most, tell) {
    if (this.size > most) throw new Error(LARGE)
    if (this.kept) return this.kept
    if (this.head?.length === this.size) return this.kept = this.head.slice().buffer
    const answer = await load(this.url, { signal: this.signal })
    const all = new Uint8Array(this.size)
    let at = 0
    for await (const chunk of answer.body) {
      all.set(chunk, at)
      at += chunk.length
      tell?.(at / this.size)
    }
    if (at !== this.size) throw new Error('The file transfer was interrupted.')
    return this.kept = all.buffer
  }
}
