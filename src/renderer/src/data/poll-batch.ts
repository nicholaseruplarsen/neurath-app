import { moduleCopy } from './module-copy'
import { openingLeft } from './opening'

type Args = [method: string, args: unknown[], since: string | undefined, mode: string | undefined]
type Answer = { ok: true; value: unknown } | { ok: false; error: string }
type Slot = <R>(run: () => Promise<R>) => Promise<R>
interface Item {
  args: Args
  resolve: (v: unknown) => void
  reject: (e: unknown) => void
}

export const BATCHED_POLL = /^(chat-status|graph):/
const GATHER_MS = 30
const QUIET_AFTER_INPUT_MS = 600
const POLL = 'poll.ifChanged'

let queue: Item[] = []
let timer: ReturnType<typeof setTimeout> | null = null
let plainUntil = 0
let lastInput = 0

const copy = moduleCopy('poll-batch')
const onInput = () => {
  lastInput = performance.now()
  if (!timer) return
  clearTimeout(timer)
  timer = setTimeout(sendBatch, Math.max(QUIET_AFTER_INPUT_MS, openingLeft()))
}
const onOpen = () => {
  if (!timer) return
  clearTimeout(timer)
  timer = setTimeout(sendBatch, Math.max(GATHER_MS, openingLeft()))
}
window.addEventListener('pointerdown', onInput, { capture: true, passive: true })
window.addEventListener('keydown', onInput, { capture: true, passive: true })
window.addEventListener('hashchange', onOpen)
window.addEventListener('neurath:open-chat', onOpen)
copy.onReplace(() => {
  window.removeEventListener('pointerdown', onInput, { capture: true })
  window.removeEventListener('keydown', onInput, { capture: true })
  window.removeEventListener('hashchange', onOpen)
  window.removeEventListener('neurath:open-chat', onOpen)
  if (timer) clearTimeout(timer)
  sendBatch()
})

const one = (it: Item) => window.neurath.call(POLL, ...it.args).then(it.resolve, it.reject)
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
let slotOf: Slot = (run) => run()

export function batchedPoll<T>(args: Args, slot: Slot): Promise<T> {
  if (Date.now() < plainUntil) return slot(() => window.neurath.call<T>(POLL, ...args))
  slotOf = slot
  return new Promise<T>((resolve, reject) => {
    queue.push({ args, resolve: resolve as (v: unknown) => void, reject })
    timer ??= setTimeout(sendBatch, Math.max(GATHER_MS, QUIET_AFTER_INPUT_MS - (performance.now() - lastInput), openingLeft()))
  })
}

function sendBatch(): void {
  timer = null
  const q = queue
  queue = []
  if (!q.length) return
  const slot = slotOf
  if (q.length === 1) return void slot(() => one(q[0]))
  void slot(() => window.neurath.call<Answer[]>('poll.batch', q.map((x) => x.args))).then(
    (out) =>
      q.forEach((x, i) => {
        const a = out?.[i]
        if (a?.ok) x.resolve(a.value)
        else x.reject(new Error(a?.error ?? 'poll.batch gave no answer'))
      }),
    (e: unknown) => {
      if (!/unknown backend method poll\.batch/.test(message(e))) return q.forEach((x) => x.reject(e))
      plainUntil = Date.now() + 60_000
      q.forEach((x) => void slot(() => one(x)))
    }
  )
}
