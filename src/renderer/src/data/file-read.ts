import type { FileContent } from '../../../shared/files'
import { KEEP, emptyState, freshKept, joinOrStart, readKey, remember, settle, type Content } from './file-read-core'

type Reader = { read: (root: string, path: string) => Promise<FileContent> }

const state = emptyState<Promise<Content>>()

export type Read = { content: Content; ms: number; joined: boolean; kept: boolean; backend: 'mac' | 'devbox' }

export function lastRead(remote: boolean, root: string, path: string): Content | undefined {
  return state.last.get(readKey(remote, root, path))
}

export function readOnce(src: Reader, remote: boolean, root: string, path: string, allowFresh = false): Promise<Read> {
  const key = readKey(remote, root, path)
  const t = performance.now()
  const backend = remote ? 'devbox' : 'mac'
  const fresh = allowFresh ? freshKept(state, key, t) : undefined
  if (fresh) return Promise.resolve({ content: fresh, ms: 0, joined: false, kept: true, backend })
  const { promise, started } = joinOrStart(state, key, () => src.read(root, path) as Promise<Content>)
  if (started) promise.then(() => settle(state, key, promise), () => settle(state, key, promise))
  return promise.then((c) => ({ content: remember(state, key, c, KEEP, performance.now()), ms: performance.now() - t, joined: !started, kept: false, backend }))
}

export function prefetchRead(src: Reader, remote: boolean, root: string, path: string): void {
  void readOnce(src, remote, root, path, true).catch(() => undefined)
}
