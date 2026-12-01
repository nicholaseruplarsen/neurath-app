import { posix } from 'node:path'

const EXTS = ['', '.ts', '.tsx', '.mjs', '.js', '/index.ts', '/index.tsx']

export function exportedNames(text) {
  const s = String(text ?? '')
  const names = new Set()
  for (const m of s.matchAll(/^\s*export\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:const|let|var|function\*?|class|type|interface|enum)\s+([\w$]+)/gm)) names.add(m[1])
  for (const m of s.matchAll(/^\s*export\s+(?:type\s+)?\{([^}]*)\}/gm))
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()?.replace(/^type\s+/, '').trim()
      if (name) names.add(name)
    }
  return names
}

export function importsOf(text) {
  const out = []
  for (const m of String(text ?? '').matchAll(/(?:^|\n)\s*(?:import|export)\s+(type\s+)?([\s\S]*?)\s*from\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
    const clause = m[2]
    const braces = clause.match(/\{([^}]*)\}/)
    const names = braces
      ? braces[1]
          .split(',')
          .map((p) => p.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim())
          .filter(Boolean)
      : null
    out.push({ spec: m[3], names: /\*/.test(clause) && !braces ? null : names })
  }
  for (const m of String(text ?? '').matchAll(/(?:^|\n)\s*import\s*['"](\.{1,2}\/[^'"]+)['"]/g)) out.push({ spec: m[1], names: null })
  return out
}

export function resolveImport(from, spec, exists) {
  const base = posix.normalize(posix.join(posix.dirname(from), spec)).replace(/\.js$/, '')
  for (const e of EXTS) if (exists(base + e)) return base + e
  return null
}

export function planMerge({ incoming, restarting, adds = [], open, textAt, headAt, exists, blocked = () => false }) {
  if (!restarting.length) return { mode: 'all-now', deliver: [], wait: [] }
  if (adds.length) return { mode: 'restart-now', deliver: [], wait: [`adds backend methods ${adds.slice(0, 4).join(', ')}: backend restarts now`] }
  if (open) return { mode: 'all-now', deliver: [], wait: [] }
  const held = new Set(restarting)
  const fresh = new Map()
  const newIn = (rel) => {
    if (!fresh.has(rel)) {
      const had = exportedNames(headAt(rel))
      const now = textAt(rel)
      fresh.set(rel, now === null ? null : [...exportedNames(now)].filter((n) => !had.has(n)))
    }
    return fresh.get(rel)
  }
  const candidates = incoming.filter((rel) => rel.startsWith('src/') && !held.has(rel) && !blocked(rel))
  const deliver = []
  const wait = []
  for (const rel of candidates) {
    const text = textAt(rel)
    let needs = null
    if (text !== null)
      for (const { spec, names } of importsOf(text)) {
        const target = resolveImport(rel, spec, exists)
        if (!target || !held.has(target)) continue
        const added = newIn(target)
        if (added === null) needs = `${target} (removed)`
        else if (names === null ? added.length : names.some((n) => added.includes(n))) needs = `${target} (${(names ?? added).filter((n) => added.includes(n)).slice(0, 3).join(', ')})`
        if (needs) break
      }
    if (needs) wait.push(`${rel} needs ${needs}, which reaches the window only with the backend restart`)
    else deliver.push(rel)
  }
  if (wait.length) return { mode: 'split', deliver: [], wait }
  return { mode: 'split', deliver, wait: [`backend restart for ${restarting.slice(0, 4).join(', ')} waits for the gate`] }
}
