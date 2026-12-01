import { execFile } from 'node:child_process'
import { open, readdir, readFile as readWhole, rename, stat, writeFile } from 'node:fs/promises'
import { accessSync, constants } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { DirListing, FileContent, FileEntry, FileSearch, FileWrite, GitInfo } from '../shared/files'
import type { AttachmentData } from '../shared/attachments'
import { inspect } from './attachments'

const MAX_BYTES = 512 * 1024

function inside(root: string, rel: string): string {
  if (!isAbsolute(root)) throw new Error('the folder must be an absolute path')
  const base = resolve(root)
  const full = resolve(base, rel || '.')
  const r = relative(base, full)
  if (r.startsWith('..') || isAbsolute(r)) throw new Error(`${rel} is outside ${root}`)
  return full
}

const message = (e: unknown) => {
  const err = e as NodeJS.ErrnoException
  if (err.code === 'ENOENT') return 'not found'
  if (err.code === 'EACCES' || err.code === 'EPERM') return 'permission denied'
  return err.message ?? String(e)
}

export async function listDir(root: string, rel: string): Promise<DirListing> {
  try {
    const full = inside(root, rel)
    const entries: FileEntry[] = []
    for (const d of await readdir(full, { withFileTypes: true })) {
      if (d.name === '.DS_Store') continue
      let dir = d.isDirectory()
      if (d.isSymbolicLink()) dir = await stat(join(full, d.name)).then((s) => s.isDirectory(), () => false)
      entries.push({ name: d.name, path: rel ? `${rel}/${d.name}` : d.name, dir })
    }
    entries.sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })))
    return { ok: true, entries }
  } catch (e) {
    return { ok: false, error: message(e) }
  }
}

export interface ReadOptions {
  offset?: number
  length?: number
  tail?: number
}

const bytesOpt = (v: unknown, name: string): number | undefined => {
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error(`${name} must be a non-negative number of bytes`)
  return Math.floor(v)
}

export async function readFile(root: string, rel: string, opts: ReadOptions = {}): Promise<FileContent> {
  const t0 = performance.now()
  try {
    const tail = bytesOpt(opts?.tail, 'tail')
    const length = Math.min(bytesOpt(opts?.length, 'length') ?? MAX_BYTES, MAX_BYTES)
    const fh = await open(inside(root, rel), 'r')
    try {
      const { size, mtimeMs } = await fh.stat()
      const mtime = Math.round(mtimeMs)
      const srvMs = () => Math.round(performance.now() - t0)
      const want = tail !== undefined ? Math.min(tail, MAX_BYTES, size) : length
      const start = tail !== undefined ? size - want : Math.min(bytesOpt(opts?.offset, 'offset') ?? 0, size)
      const buf = Buffer.alloc(Math.min(want, size - start))
      const { bytesRead } = await fh.read(buf, 0, buf.length, start)
      const bytes = buf.subarray(0, bytesRead)
      if (bytes.subarray(0, 8000).includes(0)) return { ok: true, kind: 'binary', size, mtime, srvMs: srvMs() }
      return { ok: true, kind: 'text', text: bytes.toString('utf8'), size, offset: start, truncated: start > 0 || start + bytesRead < size, mtime, srvMs: srvMs() }
    } finally {
      await fh.close()
    }
  } catch (e) {
    return { ok: false, error: message(e) }
  }
}

export function gitInfo(root: string): Promise<GitInfo | null> {
  return new Promise((done) => {
    execFile('git', ['status', '--porcelain=v1', '-b', '-z', '--untracked-files=normal', '--', '.'], { cwd: inside(root, ''), maxBuffer: 8 * 1024 * 1024 }, (err, out) => {
      if (err) return done(null)
      execFile('git', ['rev-parse', '--show-prefix'], { cwd: inside(root, '') }, (err2, prefixOut) => {
        const prefix = err2 ? '' : prefixOut.trim()
        const info: GitInfo = { branch: null, changes: {} }
        const records = out.split('\0')
        for (let i = 0; i < records.length; i++) {
          const rec = records[i]
          if (!rec) continue
          if (rec.startsWith('## ')) {
            info.branch = rec.slice(3).split('...')[0].replace(/^No commits yet on /, '')
            continue
          }
          const code = rec.slice(0, 2)
          let path = rec.slice(3)
          if (code[0] === 'R' || code[0] === 'C') i++
          if (prefix && path.startsWith(prefix)) path = path.slice(prefix.length)
          else if (prefix) continue
          info.changes[path.replace(/\/$/, '').split(sep).join('/')] = code === '??' ? 'untracked' : 'modified'
        }
        done(info)
      })
    })
  })
}

const IMAGE_MAX = 20 * 1024 * 1024

export async function readImage(path: string): Promise<AttachmentData & { width?: number; height?: number }> {
  if (!isAbsolute(path)) throw new Error('not an absolute path')
  if (!/\.(png|jpe?g|gif|webp)$/i.test(path)) throw new Error('only PNG, JPEG, GIF or WebP files are shown')
  const fh = await open(path, 'r').catch((e) => {
    throw new Error(message(e))
  })
  try {
    const { size } = await fh.stat()
    if (size > IMAGE_MAX) throw new Error(`${Math.round(size / 1024 / 1024)} MB is too large to show here`)
    const buf = Buffer.alloc(size)
    await fh.read(buf, 0, size, 0)
    const meta = inspect(path.split('/').pop() ?? 'image', buf)
    if (meta.kind !== 'image') throw new Error('not a PNG, JPEG, GIF or WebP image')
    return { mediaType: meta.mediaType, data: buf.toString('base64'), width: meta.width, height: meta.height }
  } finally {
    await fh.close()
  }
}

export async function writeText(root: string, rel: string, text: string, was: string): Promise<FileWrite> {
  try {
    const full = inside(root, rel)
    const now = await readWhole(full, 'utf8').catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return null
      throw e
    })
    if (now === null) return { ok: false, error: 'it has been moved or deleted since you opened it' }
    if (now !== was) return { ok: false, error: 'it changed on disk since you opened it; your edit is kept here, copy it before reloading' }
    const bytes = Buffer.byteLength(text)
    if (bytes > MAX_BYTES) return { ok: false, error: `it would be ${Math.round(bytes / 1024)} KB; files over ${MAX_BYTES / 1024} KB can't be edited here` }
    const tmp = `${full}.neurath-${process.pid}.tmp`
    await writeFile(tmp, text, { mode: (await stat(full)).mode })
    await rename(tmp, full)
    return { ok: true, size: bytes }
  } catch (e) {
    return { ok: false, error: message(e) }
  }
}

function fsearchBin(env: NodeJS.ProcessEnv): string | null {
  for (const d of [...(env.PATH ?? '').split(':').filter(Boolean), join(env.HOME || homedir(), '.local/bin')]) {
    try {
      accessSync(join(d, 'fsearch'), constants.X_OK)
      return join(d, 'fsearch')
    } catch {
    }
  }
  return null
}

export function searchFiles(query: string, limit = 40, env: NodeJS.ProcessEnv = process.env): Promise<FileSearch> {
  const q = query.trim()
  if (!q) return Promise.resolve({ ok: true, hits: [] })
  const bin = fsearchBin(env)
  if (!bin) return Promise.resolve({ ok: false, error: 'fsearch isn’t installed (looked on PATH and in ~/.local/bin)' })
  return new Promise((done) =>
    execFile(bin, [`${q} limit:${limit}`, '--json'], { timeout: 10_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      try {
        const out = JSON.parse(stdout) as { ok: boolean; error?: string; hits?: { kind: string; path: string; size: number; mtime: number }[] }
        if (!out.ok) return done({ ok: false, error: out.error ?? 'fsearch failed' })
        done({ ok: true, hits: (out.hits ?? []).map((h) => ({ path: h.path, dir: h.kind === 'dir', size: h.size, mtime: h.mtime })) })
      } catch {
        done({ ok: false, error: err ? `fsearch failed: ${err.message.split('\n')[0]}` : 'fsearch answered with something that isn’t JSON' })
      }
    })
  )
}

export async function revealFolder(path: string): Promise<void> {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('That isn’t an absolute path')
  const s = await stat(path).catch(() => null)
  if (!s) throw new Error(`${path} isn’t on this Mac (it may be only on devbox)`)
  if (process.platform !== 'darwin') throw new Error('Finder is only on a Mac')
  await new Promise<void>((done, fail) => execFile('open', s.isDirectory() ? [path] : ['-R', path], (e) => (e ? fail(new Error(`Finder couldn’t open ${path}`)) : done())))
}
