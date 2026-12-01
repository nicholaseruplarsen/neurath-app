import { open, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { awayCall, awayHost } from './away'
import { listDir, readFile, gitInfo, readImage } from './files'
import type { FileRef, FileRefs } from '../shared/files'
import type { ResearchGroup } from '../shared/research'

const MAX_REFS = 200
const MAX_BASES = 16
const MAX_CHILDREN = 80
const DOC_MAX = 40 * 1024 * 1024
const HERE: FileRef['machine'] = process.platform === 'darwin' ? 'mac' : 'devbox'

const clean = (ref: string): string =>
  ref
    .trim()
    .replace(/(?::\d+(?::\d+)?|#L\d+(?:-L\d+)?)$/, '')
    .replace(/^\.\//, '')

async function kind(path: string): Promise<'file' | 'dir' | null> {
  try {
    const s = await stat(path)
    return s.isDirectory() ? 'dir' : s.isFile() ? 'file' : null
  } catch {
    return null
  }
}

async function childDirs(dir: string): Promise<string[]> {
  try {
    const out: string[] = []
    for (const d of await readdir(dir, { withFileTypes: true })) {
      if (d.name.startsWith('.') || d.name === 'node_modules' || !d.isDirectory()) continue
      out.push(join(dir, d.name))
      if (out.length >= MAX_CHILDREN) break
    }
    return out
  } catch {
    return []
  }
}

async function searchDirs(bases: string[]): Promise<string[]> {
  const home = homedir()
  const out: string[] = []
  const add = (d: string) => !out.includes(d) && out.push(d)
  for (const b of bases) {
    let d = b
    for (let i = 0; i < 3; i++) {
      add(d)
      const up = dirname(d)
      if (up === d || d === home || !up.startsWith(home)) break
      d = up
    }
  }
  for (const b of bases.slice(0, 4)) for (const c of await childDirs(b)) add(c)
  return out
}

async function locateHere(bases: string[], refs: string[]): Promise<Record<string, FileRef | null>> {
  const home = homedir()
  const real = (await Promise.all(bases.map(async (b) => ((await kind(b)) === 'dir' ? b : null)))).filter((b): b is string => !!b)
  const dirs = await searchDirs(real)
  const out: Record<string, FileRef | null> = {}
  await Promise.all(
    refs.map(async (raw) => {
      const ref = clean(raw)
      out[raw] = null
      if (!ref || /^[a-z][a-z\d+.-]*:/i.test(ref)) return
      const abs = ref.startsWith('~/') ? join(home, ref.slice(2)) : isAbsolute(ref) ? ref : null
      const tries = abs ? [[dirname(abs), abs]] : dirs.map((d) => [d, resolve(d, ref)])
      for (const [root, path] of tries) {
        const k = await kind(path)
        if (!k) continue
        out[raw] = { path, root: k === 'dir' && abs ? path : root, dir: k === 'dir', machine: HERE, remote: false }
        return
      }
    })
  )
  return out
}

export async function locateRefs(bases: unknown, refs: unknown): Promise<FileRefs> {
  const b = (Array.isArray(bases) ? bases : []).filter((x): x is string => typeof x === 'string' && isAbsolute(x)).slice(0, MAX_BASES)
  const r = [...new Set((Array.isArray(refs) ? refs : []).filter((x): x is string => typeof x === 'string' && x.length < 400))].slice(0, MAX_REFS)
  const out = await locateHere(b, r)
  const missing = r.filter((x) => !out[x])
  if (HERE === 'mac' && missing.length && awayHost()) {
    const there = (await (awayCall('files.locate', [b, missing], 15_000) as Promise<FileRefs>).catch(() => null))?.hits
    for (const x of missing) {
      const hit = there?.[x]
      if (hit) out[x] = { ...hit, machine: 'devbox', remote: true }
    }
  }
  return { here: HERE, hits: out }
}

export function postFolders(groups: ResearchGroup[], post: unknown): string[] {
  if (typeof post !== 'string' || !post) return []
  const home = homedir()
  const tilde = (d: string) => (d.startsWith('~/') ? join(home, d.slice(2)) : d)
  const owns = (g: ResearchGroup) => Math.max(-1, ...(g.kb ?? []).filter((k) => post === k || post.startsWith(`${k}/`) || post.startsWith(`${k}-`)).map((k) => k.length))
  return groups
    .map((g) => [g, owns(g)] as const)
    .filter(([, n]) => n >= 0)
    .sort((a, b) => b[1] - a[1])
    .flatMap(([g]) => [...(g.repo ? [g.repo.dir] : []), ...(g.extraDirs ?? [])].map(tilde))
}

const AWAY_METHODS = ['list', 'read', 'git', 'image', 'document'] as const

export function onAway(method: string, args: unknown[]): Promise<unknown> {
  if (!AWAY_METHODS.includes(method as (typeof AWAY_METHODS)[number])) throw new Error(`method is one of ${AWAY_METHODS.join(', ')}`)
  if (!Array.isArray(args)) throw new Error('args is an array')
  if (HERE !== 'mac') return local(method, args)
  if (!awayHost()) throw new Error('devbox isn’t connected (no away backend is set)')
  return awayCall(`files.${method}`, args, 30_000)
}

function local(method: string, args: unknown[]): Promise<unknown> {
  const [a, b] = args as [string, string]
  if (method === 'list') return listDir(a, b)
  if (method === 'read') return readFile(a, b)
  if (method === 'git') return gitInfo(a)
  if (method === 'image') return readImage(a)
  return readDocument(a)
}

export async function readDocument(path: string): Promise<{ mediaType: string; data: string; size: number }> {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('not an absolute path')
  if (!/\.pdf$/i.test(path)) throw new Error('only PDFs are shown this way')
  const fh = await open(path, 'r')
  try {
    const { size } = await fh.stat()
    if (size > DOC_MAX) throw new Error(`${Math.round(size / 1024 / 1024)} MB is too large to show here`)
    const buf = Buffer.alloc(size)
    await fh.read(buf, 0, size, 0)
    if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('not a PDF')
    return { mediaType: 'application/pdf', data: buf.toString('base64'), size }
  } finally {
    await fh.close()
  }
}
