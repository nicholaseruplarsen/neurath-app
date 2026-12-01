import { JOURNAL_KIND, type JEvent } from './journal-format'
import { slowInput } from './slow-input'
import { journalMark, journalWrites, lastManualPin, onJournalFinish, pinLag } from './journal'
import { loadPersistent } from './persist'
import { moduleCopy } from './module-copy'

export const AUTO_PIN_KEY = 'speed.autoPinMs'
export const AUTO_PIN_DEFAULT = 500
const EVERY_MS = 60_000
const PIN_SPAN_MS = 30_000
let lastAt = 0

function onFinish(e: JEvent): void {
  if (document.hidden || Date.now() - Math.max(lastAt, lastManualPin()) < EVERY_MS) return
  const threshold = loadPersistent<number>(AUTO_PIN_KEY, AUTO_PIN_DEFAULT)
  if (!(threshold > 0)) return
  const slow = slowInput(e, threshold)
  const endedInPin = slow && Date.now() - (slow.t + (e.d ?? slow.ms)) <= PIN_SPAN_MS
  if (!slow || !endedInPin) return
  lastAt = Date.now()
  setTimeout(() => {
    pinLag(undefined, slow).then(
      (r) => {
        if (r.capped) return
        journalMark({ t: Date.now(), k: 'h', a: 'slow', s: slow.s, m: `${JOURNAL_KIND[slow.k] ?? slow.k} ${slow.a} took ${slow.ms} ms to paint; auto-pinned for Speed in ${r.path}`, ms: slow.ms })
      },
      (err) => console.warn('auto-pin:', err instanceof Error ? err.message : err)
    )
  }, 0)
}

if (journalWrites) {
  const stop = onJournalFinish(onFinish)
  moduleCopy('auto-pin').onReplace(stop)
}
