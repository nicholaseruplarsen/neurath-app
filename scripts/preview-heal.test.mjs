import { test } from 'node:test'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const tmp = mkdtempSync(join(tmpdir(), 'heal-'))
process.env.HARNESS_DEPS_DIR = join(tmp, 'deps.noindex')
process.env.HARNESS_PREVIEW_FILE = join(tmp, 'preview.json')
process.env.HARNESS_OVERLAY_FILE = join(tmp, 'window-overlay.json')
const { healPlan, healState, isDepsFailure, previewCode, RESTART_GAP_MS } = await import('./preview-heal.mjs')
const { checkWindowFix, windowFixClaim } = await import('./proof.mjs')

const OLD = '778743d3cf6126f3'
const NEW = '390991414fb423d8'
const now = 1_800_000_000_000
const base = (extra = {}) => ({ now, preview: { pid: 7, deps: OLD, code: 'c1' }, handing: false, servedGone: false, linked: OLD, linkedReady: true, code: 'c1', overlay: null, memory: null, ...extra })

test('a healthy preview is left alone', () => {
  assert.equal(healPlan(base()).do, null)
})
test('the deleted deps folder restarts the preview', () => {
  const p = healPlan(base({ servedGone: true }))
  assert.equal(p.do, 'restart')
  assert.match(p.why, /778743d3cf6126f3 was deleted/)
})
test('node_modules relinked under a running Vite restarts it', () => {
  assert.equal(healPlan(base({ linked: NEW })).do, 'restart')
  assert.equal(healPlan(base({ linked: NEW, linkedReady: false })).do, null)
})
test('a preview from before self-heal (no deps field) is restarted once onto the new code', () => {
  assert.equal(healPlan(base({ preview: { pid: 7 } })).do, 'restart')
})
test('a changed preview.mjs restarts the preview, so fixes to it run', () => {
  assert.equal(healPlan(base({ code: 'c2' })).do, 'restart')
})
test('an import-failure overlay restarts it; a code error only alerts after a minute', () => {
  const katex = { pid: 7, at: now - 1000, message: '[plugin:vite:import-analysis] Failed to resolve entry for package "katex". The package may have incorrect main/module/exports specified in its package.json.' }
  assert.equal(healPlan(base({ overlay: katex })).do, 'restart')
  const syntax = { pid: 7, at: now - 1000, message: 'Transform failed: Unexpected token' }
  assert.equal(healPlan(base({ overlay: syntax })).do, null)
  assert.equal(healPlan(base({ overlay: { ...syntax, at: now - 61_000 } })).do, 'alert')
  assert.equal(healPlan(base({ overlay: { ...katex, pid: 99 } })).do, null)
})
test('a handover under way is never interrupted', () => {
  assert.equal(healPlan(base({ servedGone: true, handing: true })).do, null)
})
test('restarts are spaced, then Harness is alerted once', () => {
  let s = base({ servedGone: true })
  const a = healPlan(s)
  assert.equal(a.do, 'restart')
  assert.equal(healPlan({ ...s, now: now + 5000, memory: a.memory }).do, null)
  const b = healPlan({ ...s, now: now + RESTART_GAP_MS, memory: a.memory })
  assert.equal(b.do, 'restart')
  const c = healPlan({ ...s, now: now + 2 * RESTART_GAP_MS, memory: b.memory })
  assert.equal(c.do, 'alert')
  assert.match(c.why, /restarted 2 times/)
  assert.equal(healPlan({ ...s, now: now + 3 * RESTART_GAP_MS, memory: c.memory }).do, null)
  assert.equal(healPlan({ ...base(), now: now + 3 * RESTART_GAP_MS, memory: c.memory }).memory.alerted, null)
})
test('deps failures are told apart from code errors', () => {
  assert.ok(isDepsFailure('Failed to resolve import "katex" from "src/renderer/src/components/LiveMarkdown.tsx". Does the file exist?'))
  assert.ok(isDepsFailure('Failed to resolve import "@codemirror/view" from "x.tsx"'))
  assert.ok(!isDepsFailure('Failed to resolve import "./missing" from "x.tsx"'))
  assert.ok(!isDepsFailure('Failed to resolve import "@/data/gone" from "x.tsx"'))
  assert.ok(isDepsFailure("ENOENT: no such file or directory, open '/Users/n/.neurath/deps.noindex/778743d3cf6126f3/node_modules/katex/package.json'"))
})

test('simulated: the folder the running preview serves is deleted, and healState sees it', () => {
  const root = join(tmp, 'dev')
  const store = process.env.HARNESS_DEPS_DIR
  for (const k of [OLD, NEW]) mkdirSync(join(store, k, 'node_modules'), { recursive: true })
  mkdirSync(join(root, 'scripts'), { recursive: true })
  symlinkSync(join(store, OLD, 'node_modules'), join(root, 'node_modules'))
  writeFileSync(process.env.HARNESS_PREVIEW_FILE, JSON.stringify({ branch: 'dev', root, pid: process.pid, deps: OLD, code: previewCode(root) }))
  assert.equal(healPlan(healState(root, null, now)).do, null)
  rmSync(join(store, OLD), { recursive: true, force: true })
  const plan = healPlan(healState(root, null, now))
  assert.equal(plan.do, 'restart')
  assert.match(plan.why, /deleted/)
})

test('a "fixed" claim about the window needs a clean npm run screen', () => {
  assert.ok(windowFixClaim('Hotfix: the katex overlay is gone'))
  assert.ok(windowFixClaim('Fix: Failed to resolve entry for package katex'))
  assert.ok(!windowFixClaim('Fix the settings popover position'))
  const pic = join(tmp, 'win.jpg')
  writeFileSync(pic, 'jpeg bytes')
  const sha256 = createHash('sha256').update('jpeg bytes').digest('hex')
  const body = `Fixed the import overlay.\n![his window](${pic})`
  assert.throws(() => checkWindowFix('Window fix', body, tmp, []), /npm run screen/)
  assert.throws(() => checkWindowFix('Window fix', body, tmp, [{ by: 'screen', overlay: true, sha256 }]), /npm run screen/)
  assert.throws(() => checkWindowFix('Window fix', body, tmp, [{ by: 'shot', overlay: false, sha256 }]), /npm run screen/)
  assert.deepEqual(checkWindowFix('Window fix', body, tmp, [{ by: 'screen', overlay: false, sha256 }]), [pic])
  assert.deepEqual(checkWindowFix('Notes: wrap titles', 'no claim', tmp, []), [])
})
