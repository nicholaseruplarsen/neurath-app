import { test } from 'node:test'
import assert from 'node:assert/strict'
import { frontier, scriptsIn } from './warm.mjs'

test('scriptsIn keeps the page’s own scripts', () => {
  const html = '<script src="/last-frame.js"></script><script type="module" src="/src/main.tsx"></script><script src="https://x.io/a.js"></script><script src="//cdn/b.js"></script>'
  assert.deepEqual(scriptsIn(html), ['/last-frame.js', '/src/main.tsx'])
})

test('frontier returns each import once across batches', () => {
  const seen = new Set(['/src/main.tsx'])
  assert.deepEqual(frontier([['/src/App.tsx', '/src/main.tsx'], ['/src/App.tsx', '/src/a.ts']], seen), ['/src/App.tsx', '/src/a.ts'])
  assert.deepEqual(frontier([['/src/a.ts']], seen), [])
})
