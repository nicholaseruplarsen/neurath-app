import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { BOOT, newSpanNumber, record, store, traceEnabled } from './tracer'

type EndedRun = { id: string; name: string; exp: string; status: string; start: number; end: number; steps: [number, number][] }

const LOOK_BACK_MS = 7 * 86_400_000
const MAX_STEPS = 20_000

export class RunIngest {
  private done: Set<string>
  private file: string
  private busy = false

  constructor(
    private readonly runs: (sinceMs: number) => Promise<EndedRun[]>,
    dir = store.dir
  ) {
    this.file = join(dir, 'py-runs.json')
    try {
      this.done = new Set(JSON.parse(readFileSync(this.file, 'utf8')) as string[])
    } catch {
      this.done = new Set()
    }
  }

  start(everyMs = 300_000): void {
    if (!traceEnabled()) return
    setTimeout(() => void this.tick(), 90_000).unref()
    setInterval(() => void this.tick(), everyMs).unref()
  }

  async tick(now = Date.now()): Promise<number> {
    if (this.busy) return 0
    this.busy = true
    let spans = 0
    try {
      for (const r of await this.runs(now - LOOK_BACK_MS)) {
        if (this.done.has(r.id)) continue
        this.done.add(r.id)
        spans += this.emit(r)
      }
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(this.file, JSON.stringify([...this.done]))
    } catch (e) {
      console.error(`${new Date().toISOString()} trace runs: ${(e as Error).message}`)
    } finally {
      this.busy = false
    }
    return spans
  }

  private emit(r: EndedRun): number {
    const root = newSpanNumber()
    let prev = r.start
    let n = 0
    for (const [step, at] of r.steps.slice(0, MAX_STEPS)) {
      if (at < prev) continue
      record('py', `step ${step}`, prev * 1000, (at - prev) * 1000, { step }, { parent: root, root })
      prev = at
      n++
    }
    store.add([{ n: root, boot: BOOT, parent: 0, root, kind: 'py', ok: r.status === 'FINISHED', name: `${r.exp} / ${r.name}`, start: r.start * 1000, dur: (r.end - r.start) * 1000, attrs: { run: r.id, status: r.status, steps: r.steps.length } }])
    return n + 1
  }
}
