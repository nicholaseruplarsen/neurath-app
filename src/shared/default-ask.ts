import { RESERVED_KINDS, type ReservedKind } from './reserved'

export const DEFAULT_AFTER_MS = 30 * 60_000
export const TYPED_QUIET_MS = 2 * 60 * 60_000

const DEFAULT_LINE = /^[\s>*_`-]*default(?:\s+if\s+no(?:\s+one)?\s+answers?)?[*_`]*\s*[:：]\s*(.+?)[\s*_`]*$/i
const WAITS_LINE = /^[\s>*_`-]*waits?(?:\s+for\s+(?:owner|you|the\s+user))?[*_`]*\s*[:：]\s*(.+?)[\s*_`]*$/i
const INLINE_DEFAULT = /\?[\s*_`)]*[(—–-]?\s*default\s*[:：]\s*(.+?)[\s*_`)]*$/i
const ENDS_ASKING = /\?\s*[*_`)]*\s*$/

export interface ParsedAsk {
  asks: boolean
  default?: string
  waits?: string
}

export function parseAsk(reply: string): ParsedAsk {
  const lines = reply.trim().split('\n').map((l) => l.trim()).filter(Boolean)
  let def: string | undefined
  let waits: string | undefined
  for (let k = 0; k < 2 && lines.length; k++) {
    const last = lines[lines.length - 1]
    const d = DEFAULT_LINE.exec(last)
    const w = d ? null : WAITS_LINE.exec(last)
    if (!d && !w) break
    if (d) def ??= d[1]
    if (w) waits ??= w[1]
    lines.pop()
  }
  const tail = lines.slice(-3)
  if (!def && !waits && tail.length) {
    const inline = INLINE_DEFAULT.exec(tail[tail.length - 1])
    if (inline) {
      def = inline[1]
      tail[tail.length - 1] = tail[tail.length - 1].slice(0, inline.index + 1)
    }
  }
  const asks = ENDS_ASKING.test(tail.join(' '))
  return { asks, ...(asks && def && !waits ? { default: def.replace(/\s+/g, ' ').slice(0, 300) } : {}), ...(asks && waits ? { waits: waits.replace(/\s+/g, ' ').slice(0, 120) } : {}) }
}

export function waitsReserved(waits: string | undefined): ReservedKind | undefined {
  const w = waits?.trim().toLowerCase().split(/[\s:;,.(—–-]+/)[0]
  return w && Object.hasOwn(RESERVED_KINDS, w) ? (w as ReservedKind) : undefined
}

export const DEFAULT_PROMPT = `A turn ending with a question names your default as its last line: "Default: <what you will do if no one answers>". Jarvis may answer first; after 30 minutes with no answer Neurath sends "Proceeding with default: <it>" and you carry on (not while Owner typed in your chat in the last 2 hours). Only a reserved item or a product or taste call only he can make waits instead, with the last line "Waits: spend", "Waits: money", "Waits: delete", "Waits: publish", "Waits: credentials" or "Waits: taste"; it goes on his Status to-do list. A question naming neither is sent back once.`
