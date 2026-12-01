import { createReadStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { createInterface } from 'node:readline'

export async function eachLine(path: string, onLine: (line: string) => boolean | void, range: { start?: number; end?: number } = {}): Promise<void> {
  const stream = createReadStream(path, { flags: 'r', encoding: 'utf8', ...range })
  const rl = createInterface({ input: stream, crlfDelay: Infinity })
  let skip = (range.start ?? 0) > 0
  try {
    for await (const line of rl) {
      if (skip) skip = false
      else if (line && onLine(line) === false) break
    }
  } finally {
    rl.close()
    stream.destroy()
  }
}

const CHUNK = 4 * 1024 * 1024

export async function readLines(path: string, start: number, onLine: (line: string) => boolean | void): Promise<number> {
  const fh = await open(path, 'r')
  try {
    const buf = Buffer.allocUnsafe(CHUNK)
    let pos = start
    let carry: Buffer | null = null
    let at = start
    for (;;) {
      const { bytesRead } = await fh.read(buf, 0, CHUNK, pos)
      if (!bytesRead) return at
      pos += bytesRead
      const data: Buffer = carry ? Buffer.concat([carry, buf.subarray(0, bytesRead)]) : buf.subarray(0, bytesRead)
      let from = 0
      for (let nl = data.indexOf(10); nl >= 0; nl = data.indexOf(10, from)) {
        const end = nl > from && data[nl - 1] === 13 ? nl - 1 : nl
        const line = data.toString('utf8', from, end)
        from = nl + 1
        if (line && onLine(line) === false) return at + from
      }
      at += from
      carry = from < data.length ? Buffer.from(data.subarray(from)) : null
    }
  } finally {
    await fh.close()
  }
}

export async function startsLine(path: string, offset: number): Promise<boolean> {
  if (offset === 0) return true
  const fh = await open(path, 'r')
  try {
    const b = Buffer.alloc(1)
    const { bytesRead } = await fh.read(b, 0, 1, offset - 1)
    return bytesRead === 1 && b[0] === 10
  } finally {
    await fh.close()
  }
}

export function parse(line: string): any {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

export function wholeLines(data: Buffer, fromStart: boolean): string[] {
  const out: string[] = []
  let from = fromStart ? 0 : data.indexOf(10) + 1
  if (!fromStart && from === 0) return out
  while (from < data.length) {
    const nl = data.indexOf(10, from)
    const stop = nl < 0 ? data.length : nl
    const end = stop > from && data[stop - 1] === 13 ? stop - 1 : stop
    if (end > from) out.push(data.toString('utf8', from, end))
    if (nl < 0) break
    from = nl + 1
  }
  return out
}

const TAIL_FIRST = 256 * 1024
const TAIL_MAX = 16 * 1024 * 1024

export async function readTail<T>(path: string, size: number, take: (lines: string[], whole: boolean) => T | null): Promise<T | null> {
  const fh = await open(path, 'r')
  try {
    for (let want = TAIL_FIRST; ; want *= 4) {
      const start = Math.max(0, size - want)
      const buf = Buffer.allocUnsafe(size - start)
      const { bytesRead } = await fh.read(buf, 0, buf.length, start)
      const got = take(wholeLines(buf.subarray(0, bytesRead), start === 0), start === 0)
      if (got !== null || start === 0 || want >= TAIL_MAX) return got
    }
  } finally {
    await fh.close()
  }
}

export function tail<T>(items: T[], max: number): { items: T[]; omitted: number } {
  return items.length > max ? { items: items.slice(-max), omitted: items.length - max } : { items, omitted: 0 }
}
