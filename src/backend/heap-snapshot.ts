import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { HEAP_DIR, HEAP_LAST, HEAP_REQUEST, type HeapDiff, type HeapSnapshotTaken, type HeapSummary } from '../shared/heap-snapshot'

const dir = (): string => join(homedir(), HEAP_DIR)
const WAIT_MS = 180_000
const NO_MAIN = 'The window’s main process doesn’t take heap snapshots yet: that arrives with the first release after this change (T-5229). Until then, ui.memory measures from inside the page.'

function last(): HeapSnapshotTaken | null {
  try {
    return JSON.parse(readFileSync(join(dir(), HEAP_LAST), 'utf8')) as HeapSnapshotTaken
  } catch {
    return null
  }
}

export async function takeHeapSnapshot(): Promise<HeapSnapshotTaken> {
  const before = last()?.at ?? ''
  const request = join(dir(), HEAP_REQUEST)
  mkdirSync(dir(), { recursive: true })
  writeFileSync(request, new Date().toISOString())
  const start = Date.now()
  while (Date.now() - start < WAIT_MS) {
    await new Promise((r) => setTimeout(r, 1000))
    const now = last()
    if (now && now.at !== before) return now
    if (Date.now() - start > 10_000 && existsSync(request)) {
      rmSync(request, { force: true })
      throw new Error(NO_MAIN)
    }
  }
  throw new Error(`No heap snapshot within ${WAIT_MS / 1000} s`)
}

export function heapSnapshots(): { path: string; at: string; mb: number }[] {
  try {
    return readdirSync(dir())
      .filter((f) => f.endsWith('.heapsnapshot'))
      .map((f) => {
        const s = statSync(join(dir(), f))
        return { path: join(dir(), f), at: s.mtime.toISOString(), mb: Math.round(s.size / 1048576) }
      })
      .sort((a, b) => a.at.localeCompare(b.at))
  } catch {
    return []
  }
}

const SUMMARIZE = String.raw`
const fs = require('fs')
const s = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'))
const f = s.snapshot.meta.node_fields, types = s.snapshot.meta.node_types[0], n = f.length
const iT = f.indexOf('type'), iN = f.indexOf('name'), iS = f.indexOf('self_size')
const groups = new Map()
let total = 0, nodes = 0, scripts = 0, srcCount = 0, srcBytes = 0
for (let i = 0; i < s.nodes.length; i += n) {
  const t = types[s.nodes[i + iT]], name = s.strings[s.nodes[i + iN]] || '', size = s.nodes[i + iS]
  total += size; nodes++
  if (name === 'system / Script') scripts++
  let key
  if (t === 'string' || t === 'concatenated string' || t === 'sliced string') {
    if (size > 2048 && (name.includes('$RefreshReg$') || name.includes('import.meta') || name.includes('/@vite/') || name.includes('sourceMappingURL='))) { key = 'module source text'; srcCount++; srcBytes += size }
    else key = 'string'
  } else if (t === 'number' || t === 'code' || t === 'bigint') key = t
  else key = t + ':' + name.slice(0, 60)
  const g = groups.get(key) || [0, 0]
  g[0]++; g[1] += size
  groups.set(key, g)
}
const out = { totalMb: Math.round(total / 104857.6) / 10, nodes, scripts, groups: [...groups].sort((a, b) => b[1][1] - a[1][1]).slice(0, 400).map(([name, [count, bytes]]) => ({ name, count, kb: Math.round(bytes / 1024) })) }
process.stdout.write(JSON.stringify(out))
`

function summarize(path: string): Promise<HeapSummary> {
  const bin = process.env.HARNESS_ELECTRON_BIN || process.execPath
  return new Promise((done, fail) =>
    execFile(bin, ['--max-old-space-size=6144', '-e', SUMMARIZE, path], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, maxBuffer: 64 * 1024 * 1024, timeout: 300_000 }, (e, out) => {
      if (e) return fail(new Error(`summarizing ${path}: ${e.message}`))
      done({ path, ...(JSON.parse(out) as Omit<HeapSummary, 'path'>) })
    })
  )
}

export async function heapDiff(a?: unknown, b?: unknown): Promise<HeapDiff> {
  const all = heapSnapshots()
  const pick = (p: unknown, fallback: number) => (typeof p === 'string' && p ? all.find((x) => x.path === p || x.path.endsWith(p)) : all.at(fallback))
  const first = pick(a, -2)
  const second = pick(b, -1)
  if (!first || !second || first.path === second.path) throw new Error(`Two heap snapshots are needed (${all.length} kept); take them with journal.heapSnapshot minutes apart`)
  const [x, y] = [await summarize(first.path), await summarize(second.path)]
  const before = new Map(x.groups.map((g) => [g.name, g]))
  const grew = y.groups
    .map((g) => ({ name: g.name, count: g.count - (before.get(g.name)?.count ?? 0), kb: g.kb - (before.get(g.name)?.kb ?? 0) }))
    .sort((p, q) => q.kb - p.kb)
    .slice(0, 25)
  const strip = ({ groups: _g, ...rest }: HeapSummary) => rest
  return { before: strip(x), after: strip(y), minutes: Math.round((Date.parse(second.at) - Date.parse(first.at)) / 6000) / 10, grew }
}
