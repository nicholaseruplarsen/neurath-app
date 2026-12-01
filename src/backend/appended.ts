import { closeSync, fstatSync, openSync, readSync } from 'node:fs'

export interface Appended {
  offset: number
  ino: number
}

export function appendedLines(path: string, at: Appended | null): { lines: string[]; at: Appended; fresh: boolean } | null {
  let fd: number
  try {
    fd = openSync(path, 'r')
  } catch {
    return null
  }
  try {
    const st = fstatSync(fd)
    const fresh = !at || st.ino !== at.ino || st.size < at.offset
    const start = fresh ? 0 : at.offset
    if (st.size === start) return { lines: [], at: { offset: start, ino: st.ino }, fresh }
    const buf = Buffer.allocUnsafe(st.size - start)
    let got = 0
    while (got < buf.length) {
      const n = readSync(fd, buf, got, buf.length - got, start + got)
      if (!n) break
      got += n
    }
    const end = buf.lastIndexOf(10, got - 1)
    if (end < 0) return { lines: [], at: { offset: start, ino: st.ino }, fresh }
    const lines = buf.toString('utf8', 0, end).split('\n')
    return { lines, at: { offset: start + end + 1, ino: st.ino }, fresh }
  } finally {
    closeSync(fd)
  }
}
