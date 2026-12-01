#!/usr/bin/env node
import { build } from 'esbuild'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

process.env.HARNESS_EVENTS_FILE = join(mkdtempSync(join(tmpdir(), 'restart-digest-ev-')), 'events.jsonl')
const out = join(process.cwd(), 'node_modules', '.cache', `restart-digest-${process.pid}.cjs`)
await build({ entryPoints: ['scripts/restart-digest-entry.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: out, packages: 'external', logLevel: 'error' })
const { restartDigest, taskEnded } = await import(pathToFileURL(out).href)

const dir = mkdtempSync(join(tmpdir(), 'restart-digest-data-'))
const before = new Date(Date.now() - 600_000).toISOString()
const id = (n) => `${n}0000000-0000-4000-8000-000000000000`
const P = id('a'), Q = id('b'), A = id('1'), B = id('2'), C = id('3'), D = id('4')
const chat = (cid, name, extra = {}) => ({ id: cid, title: name, cwd: dir, agentName: name, archived: false, createdAt: before, ...extra })
writeFileSync(join(dir, 'chats.json'), JSON.stringify({ chats: [chat(P, 'Halo CTO', { role: 'coordinator' }), chat(Q, 'Old lead', { role: 'coordinator', archived: true }), chat(A, 'Rudolf', { coordinator: P }), chat(B, 'Watts', { coordinator: P }), chat(C, 'Ada', { coordinator: P }), chat(D, 'Kip', { coordinator: Q })] }))
const task = (tid, parent, title) => ({ id: tid, coordinator: parent, title, brief: title, cwd: dir, state: 'running', createdAt: before, updatedAt: before, last: null, log: [{ at: before, state: 'running', why: 'Started' }], version: 1 })
writeFileSync(join(dir, 'tasks.json'), JSON.stringify({ tasks: [task(A, P, 'Halo framework smoke run'), task(B, P, 'HALO rules + strategy docs'), task(C, P, 'Untouched worker'), task(D, Q, 'Child of a closed parent')] }))

const bootAt = Date.now()
const running = [A, B, C, D]
taskEnded(dir, A, 'stopped', '')
taskEnded(dir, D, 'stopped', '')
mkdirSync(join(dir, 'lanes', B), { recursive: true })
writeFileSync(join(dir, 'lanes', B, 'cut-resumed'), new Date().toISOString())

const sent = []
const stub = (_c, to, text, _a, _r, _f, also) => sent.push({ to, text, hold: also?.hold })
restartDigest({ dir }, bootAt, running, stub)
restartDigest({ dir }, bootAt, [], stub)

const fail = (m) => { console.error(`FAIL: ${m}`); process.exit(1) }
if (sent.length !== 1) fail(`expected 1 digest, got ${sent.length}`)
const [d] = sent
if (d.to !== P) fail('digest went to the wrong parent')
if (d.hold !== 'digest') fail('digest is not held for batching')
if (!d.text.includes('10000000') || !d.text.includes('20000000')) fail('a cut child is missing')
if (d.text.includes('30000000') || d.text.includes('40000000')) fail('an uncut child or a closed parent\'s child is listed')
console.log(`OK: 1 digest to Halo CTO (hold ${d.hold}); none to the archived parent\n\n${d.text}`)
