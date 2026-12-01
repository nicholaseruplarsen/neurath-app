import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { accessSync, constants } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { awayCall, awayHost } from './away'
import { backward, forward, loadSynctex } from './synctex'
import type { SyncSource, SyncSpot, TexBuild, TexExport, TexProblem } from '../shared/tex'

const HERE: 'mac' | 'devbox' = process.platform === 'darwin' ? 'mac' : 'devbox'
const CACHE = join(homedir(), '.cache', 'neurath', 'tex')
const KEEP_MS = 30 * 24 * 3600 * 1000
const BUILD_TIMEOUT = 120_000

function tectonic(): string | null {
  const dirs = [...(process.env.PATH ?? '').split(':').filter(Boolean), join(homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin']
  for (const d of dirs) {
    try {
      accessSync(join(d, 'tectonic'), constants.X_OK)
      return join(d, 'tectonic')
    } catch {
    }
  }
  return null
}

function texPath(path: unknown): string {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('the .tex file must be an absolute path')
  if (!/\.tex$/i.test(path)) throw new Error('only .tex files are built')
  return resolve(path)
}

export const cacheDirOf = (tex: string): string => join(CACHE, createHash('sha1').update(tex).digest('hex').slice(0, 16))

async function rootOf(tex: string): Promise<string> {
  const head = (await readFile(tex, 'utf8').catch(() => '')).split('\n', 20).join('\n')
  const m = /^\s*%\s*!\s*TEX\s+root\s*=\s*(.+?\.tex)\s*$/im.exec(head)
  return m ? resolve(dirname(tex), m[1]) : tex
}

export function parseProblems(out: string, log: string, root: string): TexProblem[] {
  const seen = new Set<string>()
  const found: TexProblem[] = []
  const add = (p: TexProblem) => {
    const k = `${p.severity}:${p.file}:${p.line}:${p.message}`
    if (seen.has(k)) return
    seen.add(k)
    found.push(p)
  }
  for (const m of out.matchAll(/^(error|warning): (.+?\.(?:tex|sty|cls|bib|ltx)):(\d+): (.+)$/gm)) {
    add({ severity: m[1] as 'error' | 'warning', file: resolve(dirname(root), m[2]), line: Number(m[3]), message: m[4].trim() })
  }
  const lines = log.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('! ')) continue
    const at = lines.slice(i + 1, i + 12).find((l) => /^l\.\d+/.test(l))
    if (!at) continue
    add({ severity: 'error', file: root, line: Number(/^l\.(\d+)/.exec(at)![1]), message: lines[i].slice(2).replace(/\.$/, '') })
  }
  for (const m of log.matchAll(/^LaTeX Warning: ([^\n]+?) on input line (\d+)\./gm)) add({ severity: 'warning', file: root, line: Number(m[2]), message: m[1] })
  if (!found.some((p) => p.severity === 'error')) {
    const general = /^error: (?!.*:\d+:)(.+)$/m.exec(out)
    if (general && !/something bad happened|unrecoverable error/.test(general[1])) add({ severity: 'error', file: root, line: 0, message: general[1].trim() })
  }
  return found
}

async function prune(keep: string): Promise<void> {
  const now = Date.now()
  for (const d of await readdir(CACHE).catch(() => [] as string[])) {
    const dir = join(CACHE, d)
    if (dir === keep) continue
    const src = (await readFile(join(dir, 'source.txt'), 'utf8').catch(() => '')).trim()
    const used = (await stat(dir).catch(() => null))?.mtimeMs ?? 0
    const gone = !src || !(await stat(src).catch(() => null))
    if (gone || now - used > KEEP_MS) await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

function run(bin: string, args: string[], cwd: string): Promise<{ code: number; out: string }> {
  return new Promise((done) => {
    execFile(bin, args, { cwd, timeout: BUILD_TIMEOUT, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number' ? Number((err as { code: number }).code) : 1) : 0
      done({ code, out: `${stdout}\n${stderr}${err && (err as { killed?: boolean }).killed ? '\nerror: the build took longer than 2 minutes and was stopped' : ''}` })
    })
  })
}

const running = new Map<string, { now: Promise<TexBuild>; next: Promise<TexBuild> | null }>()

async function buildOnce(tex: string): Promise<TexBuild> {
  const started = Date.now()
  const bin = tectonic()
  if (!bin) return { ok: false, ms: 0, pdf: null, problems: [], error: `Tectonic isn’t installed on ${HERE} (looked on PATH, ~/.local/bin and /opt/homebrew/bin)` }
  const root = await rootOf(tex)
  if (!(await stat(root).catch(() => null))) return { ok: false, ms: 0, pdf: null, problems: [], error: `${root} isn’t there` }
  const dir = cacheDirOf(root)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'source.txt'), `${root}\n`)
  const name = basename(root).replace(/\.tex$/i, '')
  const r = await run(bin, ['--synctex', '--keep-logs', '-o', dir, basename(root)], dirname(root))
  const log = await readFile(join(dir, `${name}.log`), 'utf8').catch(() => '')
  const pdf = join(dir, `${name}.pdf`)
  const made = await stat(pdf).catch(() => null)
  const fresh = made !== null && made.mtimeMs >= started - 1000
  const now = new Date()
  await utimes(dir, now, now).catch(() => undefined)
  void prune(dir)
  const problems = parseProblems(r.out, log, root)
  return {
    ok: r.code === 0 && fresh,
    ms: Date.now() - started,
    pdf: made ? pdf : null,
    fresh,
    root,
    problems,
    error: r.code === 0 ? undefined : problems.find((p) => p.severity === 'error')?.message ?? 'the build failed; see the log',
    logTail: r.code === 0 ? undefined : r.out.split('\n').filter((l) => l.trim()).slice(-12).join('\n')
  }
}

function buildHere(path: unknown): Promise<TexBuild> {
  const tex = texPath(path)
  const cur = running.get(tex)
  if (cur) {
    cur.next ??= cur.now.then(() => buildHere(tex)).catch(() => buildHere(tex))
    return cur.next
  }
  const entry = { now: buildOnce(tex), next: null as Promise<TexBuild> | null }
  running.set(tex, entry)
  entry.now.finally(() => {
    if (running.get(tex) === entry) running.delete(tex)
  }).catch(() => undefined)
  return entry.now
}

async function exportHere(path: unknown, to?: unknown): Promise<TexExport> {
  const tex = texPath(path)
  const root = await rootOf(tex)
  const name = basename(root).replace(/\.tex$/i, '')
  const pdf = join(cacheDirOf(root), `${name}.pdf`)
  if (!(await stat(pdf).catch(() => null))) throw new Error('nothing built yet: save the file first')
  const dest = typeof to === 'string' && to ? resolve(dirname(root), to) : join(dirname(root), `${name}.pdf`)
  if (!/\.pdf$/i.test(dest)) throw new Error('export to a .pdf path')
  await copyFile(pdf, dest)
  return { path: dest, size: (await stat(dest)).size }
}

const there = (machine: unknown) => machine === 'devbox' && HERE === 'mac'

function away<T>(method: string, args: unknown[]): Promise<T> {
  if (!awayHost()) throw new Error('devbox isn’t connected (no away backend is set)')
  return awayCall(method, args, BUILD_TIMEOUT + 10_000) as Promise<T>
}

async function synctexHere(path: unknown, query: unknown): Promise<SyncSpot | SyncSource | null> {
  const tex = texPath(path)
  const q = (query ?? {}) as Record<string, unknown>
  const root = await rootOf(tex)
  const name = basename(root).replace(/\.tex$/i, '')
  const map = await loadSynctex(join(cacheDirOf(root), `${name}.synctex.gz`), root)
  if (!map) throw new Error('nothing built yet: save the file first')
  if (typeof q.line === 'number') return forward(map, typeof q.file === 'string' && isAbsolute(q.file) ? q.file : tex, q.line)
  if (typeof q.page === 'number' && typeof q.x === 'number' && typeof q.y === 'number') return backward(map, q.page, q.x, q.y)
  throw new Error('ask with { line } for the PDF spot, or { page, x, y } (PDF points from the page’s top left) for the source line')
}

export const texSynctex = (path: unknown, query: unknown, machine?: unknown): Promise<SyncSpot | SyncSource | null> => (there(machine) ? away('tex.synctex', [path, query]) : synctexHere(path, query))
export const texBuild =(path: unknown, machine?: unknown): Promise<TexBuild> => (there(machine) ? away('tex.build', [path]) : buildHere(path))
export const texExport = (path: unknown, to?: unknown, machine?: unknown): Promise<TexExport> => (there(machine) ? away('tex.export', [path, to]) : exportHere(path, to))

const INPUT_EXT = /\.(pdf|png|jpe?g|eps|svg|tex|bib|sty|cls|csv|dat|tikz|pgf)$/i

async function inputsHere(path: unknown): Promise<number> {
  const tex = texPath(path)
  const main = await rootOf(tex)
  const root = dirname(main)
  const skip = new Set([tex, main, join(root, `${basename(main, '.tex')}.pdf`)])
  let newest = 0
  let seen = 0
  const walk = async (dir: string, depth: number): Promise<void> => {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (++seen > 4000) return
      if (e.name.startsWith('.') || e.name === 'node_modules') continue
      const p = join(dir, e.name)
      if (e.isDirectory()) {
        if (depth < 3) await walk(p, depth + 1)
      } else if (INPUT_EXT.test(e.name) && !skip.has(p)) {
        const m = (await stat(p).catch(() => null))?.mtimeMs ?? 0
        if (m > newest) newest = m
      }
    }
  }
  await walk(root, 0)
  return Math.round(newest)
}

export const texInputs = (path: unknown, machine?: unknown): Promise<number> => (there(machine) ? away('tex.inputs', [path]) : inputsHere(path))
