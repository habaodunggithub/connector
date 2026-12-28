// Run with: node --test tests/word.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { word } from '../ui/nodes.js'

test('a path is one word for the shell of its machine', () => {
  const linux = { platform: 'linux' }, windows = { platform: 'windows' }
  assert.equal(word(linux, '/home/me/a.txt'), '/home/me/a.txt')
  assert.equal(word(linux, "/home/me/it's a.txt"), "'/home/me/it'\\''s a.txt'")
  assert.equal(word(windows, '/C:/Users/me/a.txt'), 'C:\\Users\\me\\a.txt')
  assert.equal(word(windows, '/C:/Test User/ảnh.png'), '"C:\\Test User\\ảnh.png"')
  assert.equal(word(windows, "/D:/it's $5"), "'D:\\it''s $5'")
  assert.equal(word(windows, '/C:'), 'C:\\')
})
