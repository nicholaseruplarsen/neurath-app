#!/usr/bin/env node
import { build } from 'esbuild'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'view-budget-'))
const out = join(dir, 'core.mjs')
await build({
  stdin: { contents: "export { present } from './src/backend/sessions/present'\nexport { bundleParts, closeClipped, messageParts } from './src/shared/envelope'", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error'
})
const { present, bundleParts, closeClipped, messageParts } = await import(out)
rmSync(dir, { recursive: true, force: true })

let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failed++
}

const big = 'x'.repeat(40_000)
const items = Array.from({ length: 7000 }, (_, i) =>
  i % 2
    ? { kind: 'tool', id: `t${i}`, name: 'Bash', time: '2026-11-22T00:00:00Z', args: JSON.stringify({ command: big.slice(0, 3000) }), output: big }
    : { kind: 'message', id: `m${i}`, role: i % 4 ? 'assistant' : 'user', time: '2026-11-22T00:00:00Z', text: big.slice(0, 9000) }
)
const t = { sessionId: 's', items }
const KB = (v) => Math.round(JSON.stringify(v).length / 1024)
for (const [limit, span] of [[50], [300], [600], [2000], [7000], [7000, 300], [7000, 6000], [3000, 2999]]) {
  const v = present(t, limit, span)
  const kb = KB(v)
  check(kb < 500, `present(${limit}${span ? `, ${span}` : ''}) = ${kb} KB, ${v.items.length} items`)
  const idx = v.items.filter((i) => i.index >= 0).map((i) => i.index)
  check(idx.every((x, k) => k === 0 || x > idx[k - 1]), `  indexes ascend`)
  const gap = v.items.find((i) => i.gap)
  if (gap) check(v.items[v.items.indexOf(gap) - 1].index === gap.gap.from - 1 && v.items[v.items.indexOf(gap) + 1].index === gap.gap.to, '  gap borders its neighbours')
}
check(present(t, 7000).items.some((i) => i.clipped?.field === 'output'), 'tool outputs are clipped with their full length kept')

const bundle = '<from-jarvis from="Jarvis">\nhello\n</from-jarvis>\nmy own words\n<task-update from="T" title="x">\nbody\n</task-update>'
check(JSON.stringify(messageParts('a', bundle, false)) === JSON.stringify(bundleParts(bundle)), 'messageParts matches bundleParts')
const clippedText = '<from-jarvis from="Jarvis">\nhello\n</from-jarvis>\nmine\n<task-update from="T">\ncut off'
check(JSON.stringify(messageParts('b', clippedText, true)) === JSON.stringify(bundleParts(closeClipped(clippedText))), 'messageParts closes a clipped envelope')
check(messageParts('a', `${bundle}\nmore`, false)?.at(-1) === 'more', 'a changed text under the same id re-parses')
const texts = Array.from({ length: 300 }, (_, i) => `${bundle}\n${'y'.repeat(5000)}${i}`)
const run = () => {
  const s = performance.now()
  for (let k = 0; k < texts.length; k++) messageParts(`id${k}`, texts[k].slice(0), false)
  return performance.now() - s
}
const cold = run()
const warm = run()
check(warm < cold, `300 messages: first parse ${cold.toFixed(1)} ms, again by id ${warm.toFixed(2)} ms`)
process.exit(failed ? 1 : 0)
