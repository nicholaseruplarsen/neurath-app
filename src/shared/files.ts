export interface FileEntry {
  name: string
  path: string
  dir: boolean
}

export type DirListing = { ok: true; entries: FileEntry[] } | { ok: false; error: string }

export type FileContent =
  | { ok: true; kind: 'text'; text: string; size: number; truncated: boolean; offset?: number; mtime?: number; srvMs?: number }
  | { ok: true; kind: 'binary'; size: number; mtime?: number; srvMs?: number }
  | { ok: false; error: string }

export interface GitInfo {
  branch: string | null
  changes: Record<string, 'modified' | 'untracked'>
}

export interface FoundFile {
  path: string
  dir: boolean
  size: number
  mtime: number
}

export type FileSearch = { ok: true; hits: FoundFile[] } | { ok: false; error: string }

export type FileWrite = { ok: true; size: number } | { ok: false; error: string }

export interface FileRef {
  path: string
  root: string
  dir: boolean
  machine: 'mac' | 'devbox'
  remote: boolean
}

export interface FileRefs {
  here: 'mac' | 'devbox'
  hits: Record<string, FileRef | null>
}
