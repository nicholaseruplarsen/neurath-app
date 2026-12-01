import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export type MemFile = { sha: string; mtime: number; data?: string }
export type MemSyncRequest = { projects: string[]; files: Record<string, MemFile> }
export type MemSyncReply = {
  projects: string[]
  want: string[]
  writes: { key: string; data: string; mtime: number }[]
  deletes: string[]
  backup: string
  firstBackup: string | null
}

const PROJECTS = join(homedir(), '.claude', 'projects')
const STATE = join(homedir(), '.neurath', 'memory-sync.json')
const BACKUP = join(homedir(), '.neurath', 'memory-sync-backup')
const INDEX = 'MEMORY.md'

type State = { base: Record<string, string>; index: Record<string, string>; firstBackup: string | null; at?: string; last?: unknown }

const readState = (): State => {
  try {
    const s = JSON.parse(readFileSync(STATE, 'utf8'))
    return { base: s.base ?? {}, index: s.index ?? {}, firstBackup: s.firstBackup ?? null }
  } catch {
    return { base: {}, index: {}, firstBackup: null }
  }
}

export const mirroredProjects = (): string[] => {
  try {
    return readdirSync(PROJECTS, { withFileTypes: true })
      .filter((e) => e.isDirectory() && new RegExp(`^${homedir().replace(/[^A-Za-z0-9]/g, '-')}(-|$)`).test(e.name))
      .map((e) => e.name)
  } catch {
    return []
  }
}

export function scanMemory(projects: string[]): Record<string, MemFile & { path: string }> {
  const out: Record<string, MemFile & { path: string }> = {}
  for (const p of projects) {
    const root = join(PROJECTS, p, 'memory')
    const walk = (dir: string, rel: string) => {
      let entries: import('node:fs').Dirent[] = []
      try {
        entries = readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        if (e.name.startsWith('.')) continue
        const path = join(dir, e.name)
        const r = rel ? `${rel}/${e.name}` : e.name
        if (e.isDirectory()) walk(path, r)
        else if (e.isFile()) {
          const buf = readFileSync(path)
          out[`${p}/${r}`] = { sha: createHash('sha1').update(buf).digest('hex'), mtime: statSync(path).mtimeMs, path }
        }
      }
    }
    walk(root, '')
  }
  return out
}

const pathOf = (key: string) => {
  const i = key.indexOf('/')
  return join(PROJECTS, key.slice(0, i), 'memory', key.slice(i + 1))
}

const lineKey = (line: string) => line.match(/\]\(([^)]+)\)/)?.[1] ?? line.trim()

export function mergeIndex(newer: string, older: string, base: string): string {
  const keys = (t: string) => new Set(t.split('\n').filter((l) => l.trim()).map(lineKey))
  const baseKeys = keys(base)
  const newerKeys = keys(newer)
  const olderKeys = keys(older)
  const removedByOlder = new Set([...baseKeys].filter((k) => !olderKeys.has(k)))
  const kept = newer.split('\n').filter((l) => !l.trim() || !removedByOlder.has(lineKey(l)))
  const added = older.split('\n').filter((l) => l.trim() && !baseKeys.has(lineKey(l)) && !newerKeys.has(lineKey(l)))
  while (kept.length && !kept[kept.length - 1].trim()) kept.pop()
  return [...kept, ...added].join('\n') + '\n'
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-')

function keep(side: string, key: string, why: string, at: string) {
  const to = join(BACKUP, why, at, side, key)
  mkdirSync(dirname(to), { recursive: true })
  return to
}

export function memorySync(req: MemSyncRequest): MemSyncReply {
  const state = readState()
  const projects = mirroredProjects().filter((p) => (req.projects ?? []).includes(p))
  const at = stamp()
  if (!state.firstBackup && projects.length) {
    const dir = join(BACKUP, `first-${at}`, 'mac')
    for (const p of projects) if (existsSync(join(PROJECTS, p, 'memory'))) cpSync(join(PROJECTS, p, 'memory'), join(dir, p), { recursive: true })
    state.firstBackup = dirname(dir)
  }
  const inScope = (k: string) => projects.includes(k.slice(0, k.indexOf('/')))
  const mine = scanMemory(projects)
  const theirs = Object.fromEntries(Object.entries(req.files ?? {}).filter(([k]) => inScope(k) && !k.split('/').includes('..')))
  const keys = new Set([...Object.keys(mine), ...Object.keys(theirs), ...Object.keys(state.base).filter(inScope)])
  const want = [...keys].filter((k) => theirs[k] && theirs[k].sha !== mine[k]?.sha && theirs[k].data === undefined)
  const reply: MemSyncReply = { projects, want, writes: [], deletes: [], backup: BACKUP, firstBackup: state.firstBackup }
  if (want.length) {
    writeFileSync(STATE, JSON.stringify({ ...state, at: new Date().toISOString() }, null, 2) + '\n')
    return reply
  }
  const writeMine = (key: string, buf: Buffer, mtime: number) => {
    const p = pathOf(key)
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, buf)
    utimesSync(p, new Date(), new Date(mtime))
  }
  const done: string[] = []
  for (const key of keys) {
    const l = mine[key]
    const r = theirs[key]
    const b = state.base[key]
    if (l?.sha === r?.sha) {
      if (l) {
        state.base[key] = l.sha
        if (key.endsWith(`/${INDEX}`)) state.index[key] = readFileSync(l.path, 'utf8')
      } else {
        delete state.base[key]
        delete state.index[key]
      }
      continue
    }
    const rBuf = r?.data !== undefined ? Buffer.from(r.data, 'base64') : null
    const toThem = () => {
      if (l) reply.writes.push({ key, data: readFileSync(l.path).toString('base64'), mtime: l.mtime })
      else reply.deletes.push(key)
    }
    const toMe = () => {
      if (r && rBuf) writeMine(key, rBuf, r.mtime)
      else if (l) renameSync(l.path, keep('mac', key, 'deleted', at))
    }
    if (r?.sha === b) toThem()
    else if (l?.sha === b) toMe()
    else if (!l || !r) {
      if (l) toThem()
      else toMe()
    } else if (key.endsWith(`/${INDEX}`) && rBuf) {
      const lText = readFileSync(l.path, 'utf8')
      const rText = rBuf.toString('utf8')
      const merged = l.mtime >= r.mtime ? mergeIndex(lText, rText, state.index[key] ?? '') : mergeIndex(rText, lText, state.index[key] ?? '')
      const now = Math.max(l.mtime, r.mtime)
      writeMine(key, Buffer.from(merged), now)
      reply.writes.push({ key, data: Buffer.from(merged).toString('base64'), mtime: now })
    } else if (rBuf) {
      if (l.mtime >= r.mtime) {
        writeFileSync(keep('devbox', key, 'conflicts', at), rBuf)
        toThem()
      } else {
        writeFileSync(keep('mac', key, 'conflicts', at), readFileSync(l.path))
        toMe()
      }
    }
    done.push(key)
  }
  writeFileSync(STATE, JSON.stringify({ ...state, at: new Date().toISOString(), last: { at, changed: done, writes: reply.writes.map((w) => w.key), deletes: reply.deletes } }, null, 2) + '\n')
  return reply
}
