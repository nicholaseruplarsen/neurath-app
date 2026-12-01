import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

const LEDGER = join(homedir(), '.neurath', 'shots.jsonl')
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

export function recordShot(path, by, what, extra = {}) {
  try {
    mkdirSync(dirname(LEDGER), { recursive: true })
    appendFileSync(LEDGER, JSON.stringify({ at: new Date().toISOString(), by, what, path: resolve(path), sha256: hash(path), ...extra }) + '\n')
  } catch {}
}

const ledger = () => {
  try {
    return readFileSync(LEDGER, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  } catch {
    return []
  }
}
const recorded = () => new Set(ledger().map((r) => r.sha256))

const FIX_WORD = /\b(fix(es|ed)?|hotfix|resolved?|works again|no longer|no more|gone|cleared?|repaired?)\b/i
const WINDOW_BREAK = /((error|vite|katex|import) overlay|overlay (shows?|showed|came back|is back|returns?)|failed to resolve|import (fails?|failure|error)|blank (window|screen)|white screen|window (is )?(broken|crash(es|ed)?|failed|won'?t load))/i
export const windowFixClaim = (text) => FIX_WORD.test(text) && WINDOW_BREAK.test(text)

export function cleanScreenFor(body, root, entries = ledger()) {
  const clean = new Set(entries.filter((r) => r.by === 'screen' && r.overlay === false).map((r) => r.sha256))
  return pictures(body).filter((p) => !/^https?:/.test(p)).map((p) => onDisk(p, root)).filter((path) => existsSync(path) && statSync(path).isFile() && clean.has(hash(path)))
}

export function checkWindowFix(title, body, root, entries) {
  if (!windowFixClaim(`${title}\n${body}`)) return []
  const clean = cleanScreenFor(body, root, entries)
  if (clean.length) return clean
  throw new Error(
    'This PR says a window break (overlay, import failure, blank window) is fixed, so show his window without it: run `npm run screen -- /tmp/<name>.png` (it records whether a Vite error overlay is up and fails when one is), put `![his window](/tmp/<name>.jpg)` in the PR body, and ship again. If you cannot capture his window, the fix is not shown: say "not fixed on screen yet" instead of claiming it, and leave the ticket open.'
  )
}

export const isUiChange = (files) => files.some((f) => f.startsWith('src/renderer/') && !f.includes('/vendor/') && /\.(tsx|css)$/.test(f))

const NOT_CHECKED = /not checked:\s*\S/i
const pictures = (body) => [...body.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g), ...body.matchAll(/^\s*screenshot:\s*(\S+\.(?:png|jpe?g))\s*$/gim)].map((m) => m[1])

function onDisk(p, root) {
  const path = isAbsolute(p) ? p : p.startsWith('~/') ? join(homedir(), p.slice(2)) : resolve(root, p)
  const jpg = path.replace(/\.png$/i, '.jpg')
  return !existsSync(path) && jpg !== path && existsSync(jpg) ? jpg : path
}

export function proofFor(files, body, root) {
  if (!isUiChange(files)) return []
  const named = pictures(body)
  const local = named.filter((p) => !/^https?:/.test(p))
  const ours = recorded()
  const resolved = local.map((p) => ({ p, path: onDisk(p, root) }))
  const bad = resolved.filter(({ path }) => !existsSync(path) || !statSync(path).isFile() || !ours.has(hash(path)))
  if (bad.length)
    throw new Error(`The PR body names pictures that npm run shot or npm run screen didn't take (or that are gone): ${bad.map((b) => b.p).join(', ')}. Take them with one of those, and ship again.`)
  if (named.length || NOT_CHECKED.test(body)) return [...new Set(resolved.map((r) => r.path))]
  throw new Error(
    'This changes the UI: show it. Take a picture with `npm run shot -- /tmp/<name>.png \'#/route\' --snapshot \'<css selector of the changed element>\'` (it also records the live before/after ship needs) (or `npm run screen -- /tmp/<name>.png [selector]` for his window), put `![what it shows](/tmp/<name>.png)` in the PR body (--body-file), and ship again; ship uploads it. If you couldn\'t look, write "not checked: <what>" instead.'
  )
}

export function uploadShots(root, branch, body, paths) {
  if (!paths.length) return body
  const git = (args, input) => execFileSync('git', args, { cwd: root, encoding: 'utf8', input }).trim()
  const names = new Map()
  const entries = paths.map((path, i) => {
    const name = `${i + 1}-${basename(path).replace(/[^\w.-]/g, '_')}`
    names.set(path, name)
    return `100644 blob ${git(['hash-object', '-w', path])}\t${name}`
  })
  const tree = git(['mktree'], entries.join('\n') + '\n')
  const commit = git(['commit-tree', tree, '-m', `Screenshots for ${branch}`])
  git(['push', '-q', 'origin', `+${commit}:refs/shots/${branch}`])
  const repo = git(['remote', 'get-url', 'origin']).replace(/^.*github\.com[:/]/, '').replace(/\.git$/, '')
  let out = body
  for (const local of pictures(body).filter((p) => !/^https?:/.test(p))) {
    const name = names.get(onDisk(local, root))
    if (!name) continue
    const link = `https://github.com/${repo}/blob/${commit}/${name}?raw=true`
    out = out.replace(new RegExp(`^(\\s*screenshot:\\s*)${local.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'gim'), `$1![${name}](${link})`).split(`](${local})`).join(`](${link})`)
  }
  return out
}
