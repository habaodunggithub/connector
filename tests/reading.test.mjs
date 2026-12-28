// Run with: node --test tests/reading.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isHeic, kindOf } from '../ui/reading/kinds.js'
import { align } from '../ui/reading/docx.js'
import { slug, split, target } from '../ui/reading/markdown.js'
import { decode, encode, encoding, fields, indent, mend, parseTable, separator, TextTable } from '../ui/reading/text.js'

const bytes = text => Uint8Array.from(text, letter => letter.charCodeAt(0))

test('the name tells the kind, and the bytes when it does not', () => {
  assert.equal(kindOf('A.HEIC', bytes('')), 'picture')
  assert.equal(kindOf('IMG_1.MOV', bytes('')), 'film')
  assert.equal(kindOf('data.parquet', bytes('')), 'parquet')
  assert.equal(kindOf('README.md', bytes('# Hi')), 'markdown')
  assert.equal(kindOf('Makefile', bytes('all:\n')), 'text')
  assert.equal(kindOf('index.ts', bytes('const a = 1')), 'text')
  assert.equal(kindOf('scan', bytes('%PDF-1.7')), 'pdf')
  assert.equal(kindOf('program', bytes('\x7fELF\0\0')), '')
  assert.ok(isHeic(bytes('\0\0\0\x18ftypheic')))
  assert.ok(!isHeic(bytes('\0\0\0\x18ftypisom')))
})

test('quotes may hold separators, lines and quotes', () => {
  assert.deepEqual(parseTable('a,b\r\n"x, ""y""\nz",2\r\n', ','), [['a', 'b'], ['x, "y"\nz', '2']])
  assert.deepEqual(parseTable('a,,\n,b,', ','), [['a', '', ''], ['', 'b', '']])
  assert.deepEqual(parseTable('a\n\nb', ','), [['a'], [''], ['b']])
  assert.deepEqual(parseTable('a,b\n1,"never closed', ','), [['a', 'b'], ['1', 'never closed']])
})

test('a line that was cut off is left out', () => {
  assert.deepEqual(parseTable('a,b\n1,2\n3,', ',', false), [['a', 'b'], ['1', '2']])
})

test('the separator is found', () => {
  assert.equal(separator('a;b;c\n"1,2,3,4,5";2;3', 'x.csv'), ';')
  assert.equal(separator('a,b', 'x.csv'), ',')
  assert.equal(separator('a,b,c\td', 'x.tsv'), '\t')
})

test('JSON is laid out and its values stay as they were', () => {
  assert.equal(indent('{"a":12345678901234567890,"b":[],"c":[1.0,{"d":"x: {,}"}]}').join(''),
    '{\n  "a": 12345678901234567890,\n  "b": [],\n  "c": [\n    1.0,\n    {\n      "d": "x: {,}"\n    }\n  ]\n}')
  assert.throws(() => indent('{"a":'))
})

test('text is read in the encoding it has', () => {
  const vietnamese = new TextEncoder().encode('Tiếng Việt')
  assert.equal(decode(vietnamese, true), 'Tiếng Việt')
  assert.equal(decode(vietnamese.subarray(0, 4), false), 'Ti') // cut inside a letter
  assert.equal(decode(Uint8Array.of(0xff, 0xfe, 0x41, 0), true), 'A')
  assert.equal(decode(Uint8Array.of(0x63, 0xe9), true), 'cé')
})

test('a text is written the way it was read', () => {
  for (const [name, ...codes] of [['utf-8', 0xef, 0xbb, 0xbf, 97], ['utf-16le', 0xff, 0xfe, 97, 0], ['utf-16be', 0xfe, 0xff, 0, 97], ['windows-1252', 0xc0, 0x81, 0x80]]) {
    const old = Uint8Array.from(codes)
    const way = encoding(old, true)
    assert.equal(way.name, name)
    assert.deepEqual([...encode(decode(old, true), way)], codes)
  }
  assert.equal(encode('ở', { name: 'windows-1252' }), null)
  assert.equal(mend('a\r\nb\r\nc', 'a\nX\nc'), 'a\r\nX\r\nc')
  assert.equal(mend('a\nb\r\nc\r\nd', 'a\nb\nc\nnew\nd'), 'a\nb\r\nc\r\nnew\r\nd')
})

test('only the changed lines of a table are written anew', () => {
  const text = 'a;b\r\n"x"; 1\r\n"p;""q""";2'
  const table = new TextTable(text, ';')
  assert.equal(table.toString(), text)
  const back = table.set(1, 1, '9;9')
  assert.equal(table.toString(), 'a;b\r\n"x";"9;9"\r\n"p;""q""";2')
  back()
  assert.equal(table.toString(), text)
  const undo = [table.set(3, 2, 'z'), table.remove(1), table.insert(1)]
  assert.equal(table.toString(), 'a;b;\r\n;;\r\n"p;""q""";2;\r\n;;z')
  undo.reverse().forEach(step => step())
  assert.equal(table.toString(), text)
  assert.deepEqual(fields('"a,""b""",c "d",', ','), ['"a,""b"""', 'c "d"', ''])
})

test('links in Markdown lead to a place, a file or the web', () => {
  const here = '/home/me/my docs/100%.md'
  assert.deepEqual(target('#c%C3%A0i-%C4%91%E1%BA%B7t', here), { place: 'cài-đặt' })
  assert.deepEqual(target('../a%20b.png', here), { path: '/home/me/a b.png' })
  assert.deepEqual(target('ảnh/x.png?raw=true', here), { path: '/home/me/my docs/ảnh/x.png' })
  assert.deepEqual(target('other.md#part', here), { path: '/home/me/my docs/other.md' })
  assert.deepEqual(target('100%25.md#part', here), { place: 'part' })
  assert.deepEqual(target('https://example.com/a', here), { url: 'https://example.com/a' })
  assert.deepEqual(target('//example.com/a', here), { url: 'https://example.com/a' })
  for (const link of ['javascript:alert(1)', 'connector-file://file/x', 'vscode://x']) assert.equal(target(link, here), null)
})

test('headings get the names that GitHub gives them', () => {
  const used = new Map()
  assert.equal(slug('Cài đặt & chạy (v2.0)', used), 'cài-đặt--chạy-v20')
  assert.equal(slug('Notes', used), 'notes')
  assert.equal(slug('Notes', used), 'notes-1')
})

test('the settings above a Markdown text are not part of it', () => {
  assert.deepEqual(split('---\r\nname: x\r\n---\r\n# Hi'), { settings: 'name: x', body: '# Hi' })
  assert.deepEqual(split('# Hi\n\n---\nx\n---\n'), { settings: undefined, body: '# Hi\n\n---\nx\n---\n' })
})

test('a changed text finds the places of what stayed', () => {
  assert.deepEqual([...align([...'abcabba'], [...'cbabac'])].filter(place => place >= 0).length, 4)
  assert.deepEqual([...align(['a', 'b', 'c'], ['a', 'x', 'c'])], [0, -1, 2])
  // More changes than are worth a search: a picture is found all the same.
  const old = Array.from({ length: 5000 }, (_, i) => 'o' + i)
  const now = Array.from({ length: 5000 }, (_, i) => 'n' + i)
  old[1000] = now[4000] = 'a7'
  assert.equal(align(old, now)[4000], 1000)
})
