import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { MAP, writeFeatureMap } from './feature-map.mjs'
import { controlGaps } from './control-parity.mjs'
import { INDEX, writeMethodIndex } from './method-index.mjs'

const PERSIST = /\b(?:usePersistentState|updatePersistent|loadPersistent|usePersistentSelect|clearPersistent)\s*(?:<(?:[^<>]|<[^<>]*>)*>)?\(\s*(?:'([^']+)'|`([^`]*)`|([A-Z][A-Z0-9_]*)\b)/g
const CONST = /\b(?:export\s+)?const\s+([A-Z][A-Z0-9_]*)\s*=\s*'([^']+)'/g

export function tree(root, ref) {
  if (!ref) {
    const walk = (dir) => readdirSync(join(root, dir)).flatMap((n) => {
      const p = join(dir, n)
      if (n === 'vendor' || n === 'node_modules') return []
      return statSync(join(root, p)).isDirectory() ? walk(p) : [p]
    })
    return { files: (dir) => walk(dir), read: (p) => readFileSync(join(root, p), 'utf8') }
  }
  const git = (args, input) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 << 20, input })
  const text = new Map()
  const paths = git(['ls-tree', '-r', '--name-only', ref, 'src']).split('\n').filter((f) => f && !f.includes('/vendor/'))
  const want = paths.filter((p) => /\.tsx?$/.test(p))
  const raw = execFileSync('git', ['cat-file', '--batch'], { cwd: root, maxBuffer: 256 << 20, input: want.map((p) => `${ref}:${p}`).join('\n') + '\n' })
  for (let i = 0, at = 0; at < raw.length; i++) {
    const nl = raw.indexOf(10, at)
    const size = Number(raw.subarray(at, nl).toString().split(' ')[2])
    text.set(want[i], raw.subarray(nl + 1, nl + 1 + size).toString('utf8'))
    at = nl + 1 + size + 1
  }
  return {
    files: (dir) => paths.filter((f) => f.startsWith(`${dir}/`)),
    read: (p) => text.get(p) ?? git(['show', `${ref}:${p}`])
  }
}

export function gaps(t) {
  const out = []
  const backend = t.read('src/shared/backend.ts')
  const body = backend.slice(backend.indexOf('export interface BackendMethods'))
  const control = t.read('src/shared/control.ts')
  for (const m of body.slice(0, body.indexOf('\n}')).matchAll(/^  '?([\w.]+)'?: \(/gm))
    if (!control.includes(`'${m[1]}'`)) out.push(`backend method ${m[1]}: sort it in src/shared/control.ts (READ, ACT, CONFIRM_WHY, LEFT_OUT or INTERNAL)`)
  const settings = t.read('src/shared/window-settings.ts')
  const known = new Set([...settings.matchAll(/(?:key:\s*|^\s*)'([^']+)'/gm)].map((m) => m[1]))
  const files = t.files('src/renderer/src').filter((f) => /\.tsx?$/.test(f))
  const texts = files.map((f) => [f, t.read(f)])
  const consts = new Map()
  for (const [, text] of texts) for (const m of text.matchAll(CONST)) consts.set(m[1], m[2])
  const seen = new Set()
  for (const [f, text] of texts) {
    for (const m of text.matchAll(PERSIST)) {
      const ownFileConst =m[3] ? [...text.matchAll(CONST)].find((c) => c[1] === m[3])?.[2] : undefined
      let key = m[1] ?? ownFileConst ?? (m[3] ? consts.get(m[3]) : undefined)
      if (m[2] !== undefined) {
        const prefix = m[2].split('${')[0]
        if (!m[2].includes('${')) key = m[2]
        else if (!prefix) continue
        else key = `${prefix}*`
      }
      if (!key || seen.has(key)) continue
      seen.add(key)
      if (!known.has(key)) out.push(`persisted key '${key}' (${f}): add it to src/shared/window-settings.ts, as a SETTING agents can set or in WINDOW_STATE with why not`)
    }
  }
  return [...out, ...controlGaps(t)]
}

export function checkParity(root, base = 'origin/dev') {
  const mine = gaps(tree(root))
  let theirs = new Set()
  try {
    theirs = new Set(gaps(tree(root, base)))
  } catch {
  }
  const added = mine.filter((g) => !theirs.has(g))
  if (added.length) throw new Error(`App-action parity (CLAUDE.md): what the window can do, agents can do too.\n${added.map((g) => `  ${g}`).join('\n')}\nSort each, then ship again.`)
  return mine
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = process.cwd()
  const all = gaps(tree(root))
  const g = all.filter((x) => !x.startsWith('control '))
  const controls = all.length - g.length
  console.log(writeFeatureMap(root) ? `${MAP} rewritten.` : `${MAP} is current.`)
  console.log(writeMethodIndex(root) ? `${INDEX} rewritten.` : `${INDEX} is current.`)
  if (process.argv.includes('--controls')) console.log(all.filter((x) => x.startsWith('control ')).join('\n'))
  else if (controls) console.log(`${controls} controls only change window state and say neither their ui.* action nor that they are view-only (npm run parity -- --controls lists them); ship fails on any a branch adds.`)
  console.log(g.length ? g.join('\n') : 'App-action parity: every backend method is tiered and every persisted key is registered.')
  process.exitCode = g.length ? 1 : 0
}
