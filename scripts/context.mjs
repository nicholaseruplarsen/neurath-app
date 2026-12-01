#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const R = 'src/renderer/src'
const BUDGET = 110_000
const MAX_FILES = 14
const CAP = 25_000
const WHOLE = 20_000
const LONG = 300
const KEEP = 2

export function sourceFiles(dir = root) {
  const out = []
  const walk = (rel) => {
    for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const p = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (e.name === 'vendor' || e.name === 'node_modules' || e.name.startsWith('.')) continue
        walk(p)
      } else if (/\.(tsx?|mjs|css)$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(p)
    }
  }
  walk('src')
  for (const e of readdirSync(join(dir, 'scripts'), { withFileTypes: true })) if (e.isFile() && e.name.endsWith('.mjs')) out.push(`scripts/${e.name}`)
  return out
}

export function words(s) {
  return s
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map(stem)
}
const STOP = new Set(['the', 'a', 'an', 'of', 'to', 'in', 'on', 'and', 'or', 'is', 'it', 'its', 'for', 'by', 'as', 'at', 'be', 'with', 'from', 'that', 'this', 'what', 'one', 'not', 'are', 'so', 'when', 'if', 'all', 'no', 'src', 'ts', 'tsx', 'mjs', 'index', 'renderer', 'export', 'import', 'const', 'function', 'type', 'return'])
const stem = (w) => (w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)

function featureLabels(dir) {
  const labels = new Map()
  let text = ''
  try {
    text = readFileSync(join(dir, 'docs/feature-map.md'), 'utf8')
  } catch {
    return labels
  }
  let file = null
  for (const line of text.split('\n')) {
    const h = line.match(/^### (.+\.tsx?)$/)
    if (h) file = `${R}/${h[1]}`
    else if (line.startsWith('## ')) file = null
    else if (file && line.startsWith('- ')) labels.set(file, `${labels.get(file) ?? ''} ${line.replace(/^- [a-z ]+:/, '')}`)
  }
  let app = ''
  try {
    app = readFileSync(join(dir, `${R}/App.tsx`), 'utf8')
  } catch {}
  for (const m of text.matchAll(/^\| ([^|]+?) \| `#\/([\w-]+)` \|/gm)) {
    const [, tab, route] = m
    const r = app.match(new RegExp(`['"]${route}['"][^\\n]{0,160}?<(\\w+)`))
    const screen = r && sourceFiles(dir).find((f) => f.endsWith(`/${r[1]}.tsx`))
    if (screen) labels.set(screen, `${labels.get(screen) ?? ''} ${tab} tab`)
  }
  return labels
}

function describe(dir, file, labels) {
  const text = readFileSync(join(dir, file), 'utf8')
  const lines = text.split('\n')
  const head = []
  for (const l of lines.slice(0, 60)) {
    const t = l.trim()
    if (/^(\/\/|\/\*|\*)/.test(t)) head.push(t.replace(/^(\/\/+|\/\*+|\*+\/?)/, ''))
  }
  const exports = [...text.matchAll(/^export (?:default )?(?:async )?(?:function\*?|const|let|class|interface|type|enum) ([\w$]+)/gm)].map((m) => m[1])
  const decls = [...text.matchAll(/^(?:export )?(?:default )?(?:async )?(?:function\*?|const|let|class|interface|type|enum) ([\w$]+)/gm)].map((m) => m[1])
  const parts = file.replace(/\.[a-z]+$/, '').split('/')
  return {
    file,
    tokens: Math.round(text.length / 3.6),
    name: new Set(words(parts.at(-1))),
    dir: new Set(words(parts.at(-2) ?? '')),
    exports,
    exportWords: new Set(exports.flatMap(words)),
    decl: decls.flatMap(words),
    head: words(head.join(' ')),
    label: new Set(words(labels.get(file) ?? '')),
    imports: [...text.matchAll(/from '((?:\.{1,2}|@)\/[^']+)'/g)].map((m) => m[1]),
    importNames: [...text.matchAll(/import\s+(?:type\s+)?\{([^}]+)\}\s+from '((?:\.{1,2}|@)\/[^']+)'/g)].map((m) => [m[2], m[1].split(',').map((s) => s.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]).filter(Boolean)]),
  }
}

let cache = null
export function index(dir = root) {
  if (cache?.dir === dir) return cache.docs
  const labels = featureLabels(dir)
  const docs = sourceFiles(dir).filter((f) => !f.endsWith('.css')).map((f) => describe(dir, f, labels))
  cache = { dir, docs }
  return docs
}

export function rank(query, dir = root) {
  const q = [...new Set(words(query))]
  if (!q.length) return []
  const docs = index(dir)
  const has = (d, w) => d.name.has(w) || d.dir.has(w) || d.exportWords.has(w) || d.label.has(w) || d.head.includes(w) || d.decl.includes(w)
  const idf = Object.fromEntries(q.map((w) => [w, Math.log((docs.length + 1) / (docs.filter((d) => has(d, w)).length + 1)) + 0.1]))
  const scored = []
  for (const d of docs) {
    let s = 0
    let hit = 0
    for (const w of q) {
      let ws = 0
      if (d.name.has(w)) ws += 10
      if (d.dir.has(w)) ws += 3
      if (d.exportWords.has(w)) ws += 3
      if (d.label.has(w)) ws += 3
      ws += Math.min(3, d.head.filter((h) => h === w).length) * 1.5
      ws += Math.min(4, d.decl.filter((h) => h === w).length)
      if (ws) hit++
      s += ws * idf[w]
    }
    if (!s) continue
    scored.push({ file: d.file, tokens: d.tokens, score: s * (hit / q.length) ** 2 })
  }
  return scored.sort((a, b) => b.score - a.score)
}

export function areaFiles(query, dir = root) {
  const r = rank(query, dir)
  if (!r.length) return []
  const top = r[0].score
  const out = []
  let tokens = 0
  for (const x of r) {
    if (x.score < top * 0.35 || out.length >= MAX_FILES) break
    if (out.length && tokens + x.tokens > BUDGET) continue
    out.push(x.file)
    tokens += x.tokens
  }
  return out
}

export function termFiles(term, dir = root) {
  const r = spawnSync('git', ['grep', '--untracked', '-c', '-w', '-F', '-e', term, '--', 'src', 'scripts', ':!**/vendor/**', ':!scripts/*-reference/**', ':!*.md'], { cwd: dir, encoding: 'utf8' })
  const hits = (r.stdout || '').trim().split('\n').filter(Boolean).map((l) => {
    const i = l.lastIndexOf(':')
    return { file: l.slice(0, i), n: Number(l.slice(i + 1)) }
  })
  const esc = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const def = new RegExp(`(function\\*?|const|let|var|class|interface|type|enum)\\s+${esc}\\b|^\\s*(async\\s+)?${esc}\\s*\\(|['"]${esc}['"]\\s*:`, 'm')
  for (const h of hits) h.def = def.test(readFileSync(join(dir, h.file), 'utf8'))
  return hits.sort((a, b) => Number(b.def) - Number(a.def) || b.n - a.n).map((h) => h.file)
}

export const isTerm = (s) => /^[\w$.]+$/.test(s) && /[A-Z_.$]/.test(s.replace(/^[A-Z]/, ''))

function resolveImport(dir, from, spec) {
  const base = spec.startsWith('@/') ? join(R, spec.slice(2)) : join(dirname(from), spec)
  for (const ext of ['', '.ts', '.tsx', '.mjs', '/index.ts', '/index.tsx']) {
    const p = base + ext
    if (existsSync(join(dir, p)) && statSync(join(dir, p)).isFile()) return relative('.', p)
  }
  return null
}

function signatures(dir, file, only, numbered = false) {
  const lines = readFileSync(join(dir, file), 'utf8').split('\n')
  const out = []
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^export (?:default )?(?:declare )?(?:async )?(function\*?|const|let|class|interface|type|enum) ([\w$]+)/) ?? (numbered ? lines[i].match(/^(?:async )?(function\*?|class|interface|enum) ([\w$]+)/) : null)
    if (!m || (only && !only.has(m[2]))) continue
    let doc = []
    for (let j = i - 1; j >= 0 && j >= i - 8 && /^\s*(\/\*\*|\*|\/\/)/.test(lines[j]); j--) doc.unshift(lines[j])
    if (doc.length && !/^\s*(\/\*\*|\/\/)/.test(doc[0])) doc = []
    let sig = [lines[i]]
    if (m[1] === 'interface' || m[1] === 'enum' || (m[1] === 'type' && /[{(]\s*$/.test(lines[i]))) {
      let depth = 0
      for (let j = i; j < lines.length && j < i + 25; j++) {
        if (j > i) sig.push(lines[j])
        depth += (lines[j].match(/[{(]/g) || []).length - (lines[j].match(/[})]/g) || []).length
        if (depth <= 0) break
      }
    } else if (m[1].startsWith('function')) {
      let depth = 0
      for (let j = i; j < lines.length && j < i + 12; j++) {
        if (j > i) sig.push(lines[j])
        depth += (lines[j].match(/\(/g) || []).length - (lines[j].match(/\)/g) || []).length
        if (depth <= 0 && /\{\s*$/.test(lines[j])) break
      }
      sig[sig.length - 1] = sig[sig.length - 1].replace(/\s*\{\s*$/, '')
    } else if (sig[0].length > 220) sig = [`${sig[0].slice(0, 220)} …`]
    out.push([...(numbered ? [`// line ${i + 1}`] : []), ...doc, ...sig].join('\n'))
  }
  return out
}

function importSignatures(dir, files, skip = [], budget = Infinity) {
  const packed = new Set([...files, ...skip])
  const want = new Map()
  for (const f of files) {
    if (!/\.(tsx?|mjs)$/.test(f)) continue
    const text = readFileSync(join(dir, f), 'utf8')
    for (const m of text.matchAll(/import\s+(type\s+)?(?:([\w$]+)\s*,?\s*)?(?:\{([^}]+)\})?\s*from '((?:\.{1,2}|@)\/[^']+)'/g)) {
      const target = resolveImport(dir, f, m[4])
      if (!target || packed.has(target) || target.endsWith('.css')) continue
      const names = want.get(target) ?? new Set()
      for (const n of (m[3] || '').split(',')) {
        const name = n.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]
        if (name) names.add(name)
      }
      if (m[2]) names.add('default')
      want.set(target, names)
    }
  }
  const parts = []
  for (const [file, names] of [...want].sort()) {
    const sigs = signatures(dir, file, names.has('default') ? null : names)
    const part = `### ${file}\n\n\`\`\`ts\n${sigs.join('\n\n')}\n\`\`\``
    if (!sigs.length || (budget -= part.length + 2) < 0) continue
    parts.push(part)
  }
  return parts.length ? `\n\n## Signatures of their direct imports (not packed whole)\n\n${parts.join('\n\n')}\n` : ''
}

function code2prompt() {
  for (const c of ['code2prompt', join(homedir(), '.cargo/bin/code2prompt'), '/opt/homebrew/bin/code2prompt', '/usr/local/bin/code2prompt']) {
    if (spawnSync(c, ['--version'], { stdio: 'ignore' }).status === 0) return c
  }
  return null
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'context'

export function resolve(argv, dir = root) {
  const flags = argv.filter((a) => a.startsWith('-'))
  const rest = argv.filter((a) => !a.startsWith('-'))
  const query = rest.join(' ').trim()
  if (!query) return { mode: 'none', query, files: [], all: 0 }
  const paths = rest.filter((a) => a.includes('/') || a.includes('*'))
  let mode = flags.includes('--term') ? 'term' : flags.includes('--area') ? 'area' : paths.length === rest.length ? 'paths' : rest.length === 1 && isTerm(rest[0]) ? 'term' : 'area'
  let files = mode === 'paths' ? paths : mode === 'term' ? termFiles(query, dir) : areaFiles(query, dir)
  if (!files.length && mode === 'area' && rest.length === 1) {
    mode = 'term'
    files = termFiles(query, dir)
  }
  const all = files.length
  if (mode === 'term' && files.length > 30) files = files.slice(0, 30)
  return { mode, query, files, all }
}

function main(argv) {
  const flags = argv.filter((a) => a.startsWith('-'))
  const rest = argv.filter((a) => !a.startsWith('-'))
  const query = rest.join(' ').trim()
  if (flags.includes('--list') || !query) {
    const docs = index()
    const filter = query ? new Set(areaFiles(query)) : null
    for (const d of docs) if (!filter || filter.has(d.file)) console.log(`${d.file.padEnd(52)} ${[...d.name].join(' ')}${d.label.size ? ` · ${[...d.label].slice(0, 12).join(' ')}` : ''}`)
    if (!query) console.log('\nnpm run context -- <area words | Name | path…>   packs it into .c2p/ and prints the path: read it whole')
    return 0
  }
  const { mode, files, all } = resolve(argv)
  if (!files.length) {
    console.error(`Nothing matches "${query}". Try other words (npm run context -- --list shows each file's), a name, or paths.`)
    return 1
  }
  if (all > files.length) console.error(`"${query}" is in ${all} files; packing the ${files.length} that define it or use it most.`)
  if (flags.includes('--dry')) {
    for (const f of files) console.log(f)
    return 0
  }
  const c2p = code2prompt()
  if (!c2p) {
    console.error('code2prompt is not installed: cargo install code2prompt (or brew install code2prompt)')
    return 1
  }
  mkdirSync(join(root, '.c2p'), { recursive: true })
  const out = `.c2p/context-${slug(query)}.md`
  const globbed = mode === 'paths' && files.some((f) => f.includes('*'))
  const { whole, cut } = globbed || flags.includes('--whole') ? { whole: files, cut: [] } : capped(files)
  const pass = flags.filter((f) => !['--term', '--area', '--dry', '--whole'].includes(f))
  if (whole.length) {
    const r = spawnSync(c2p, ['.', '-i', whole.join(','), '-e', `${R}/vendor/**`, '-O', out, ...pass], { cwd: root, encoding: 'utf8' })
    if (r.status) {
      console.error(r.stderr || r.stdout)
      return 1
    }
  } else writeFileSync(join(root, out), `Project Path: ${relative(dirname(root), root)}\n`)
  const room = () => CAP - statSync(join(root, out)).size
  if (cut.length) appendFileSync(join(root, out), cutSection(cut, mode === 'term' ? query : null, room()))
  const sigs = globbed ? '' : importSignatures(root, whole, cut.map((c) => c.file), room())
  if (sigs) appendFileSync(join(root, out), sigs)
  const bytes = statSync(join(root, out)).size
  console.log(`${mode === 'term' ? `Every file defining or using ${query}` : `Area "${query}"`}: ${whole.length} files whole${cut.length ? `, ${cut.length} as signatures only` : ''}${sigs ? ' + their imports’ signatures' : ''}, ${Math.round(bytes / 1000)} KB, ~${Math.round(bytes / 3600)}K tokens`)
  for (const f of whole) console.log(`  ${f}`)
  if (cut.length) {
    console.log(`Cut to signatures to keep the pack near ${CAP / 1000} KB:`)
    for (const c of cut) console.log(`  ${c.file}  (${c.lines} lines, ${Math.round(c.bytes / 1000)} KB)`)
    console.log(`Their signatures carry line numbers: Read those lines with offset/limit (allowed once this pack is printed). Need one whole? npm run context -- --whole ${cut[0].file}`)
  }
  console.log(`\nRead it whole now (Read with allow_large): ${join(root, out)}`)
  return 0
}

function capped(files) {
  const whole = []
  const cut = []
  let total = 0
  files.forEach((file, i) => {
    const text = readFileSync(join(root, file), 'utf8')
    const f = { file, bytes: Buffer.byteLength(text), lines: text.split('\n').length }
    if (total + f.bytes <= WHOLE && (i < KEEP || f.lines <= LONG)) {
      whole.push(file)
      total += f.bytes
    } else cut.push(f)
  })
  return { whole, cut }
}

function cutSection(cut, term, budget) {
  const esc = term?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const parts = cut.map(({ file, lines }) => {
    const brief = `### ${file} (${lines} lines; its signatures with line numbers: npm run context -- ${file})`
    if (budget < 2000) return brief
    const sigs = signatures(root, file, null, true)
    let uses = ''
    if (term) {
      const hits = readFileSync(join(root, file), 'utf8').split('\n').map((l, n) => [n + 1, l]).filter(([, l]) => new RegExp(`\\b${esc}\\b`).test(l))
      if (hits.length) uses = `\n\nLines using ${term}:\n\n\`\`\`\n${hits.slice(0, 12).map(([n, l]) => `${n}: ${l.trim().slice(0, 200)}`).join('\n')}${hits.length > 12 ? `\n… ${hits.length - 12} more` : ''}\n\`\`\``
    }
    const part = `### ${file} (${lines} lines; whole: npm run context -- --whole ${file})\n\n\`\`\`ts\n${sigs.join('\n\n') || '// no exports'}\n\`\`\`${uses}`
    if (part.length > budget - brief.length * (cut.length - 1)) return brief
    budget -= part.length
    return part
  })
  return `\n\n## Cut to signatures to keep this pack near ${CAP / 1000} KB\n\nRead the lines you need with Read offset/limit (or sed -n): slices of these files go through now that this pack is printed.\n\n${parts.join('\n\n')}\n`
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)))
