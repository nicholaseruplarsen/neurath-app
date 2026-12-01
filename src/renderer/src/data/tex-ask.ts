import { ChangeSet } from '@codemirror/state'
import { diff } from '@codemirror/merge'

export interface AskSpan {
  from: number
  to: number
  text: string
  lines: [number, number]
}

export interface AskPending {
  base: string
  from: number
  to: number
  lines: [number, number]
  chat: string
  who: string
  applied: number
}

export interface AskIncoming {
  base: string
  next: string
  from: number
  to: number
  n: number
}

export const changesFrom = (a: string, b: string): ChangeSet =>
  ChangeSet.of(
    diff(a, b, { scanLimit: 20000, timeout: 400 }).map((c) => ({ from: c.fromA, to: c.toA, insert: b.slice(c.fromB, c.toB) })),
    a.length
  )

export function rebase(inc: AskIncoming, current: string): { changes: ChangeSet; overlap: boolean } {
  const theirs = changesFrom(inc.base, inc.next)
  const mine = changesFrom(inc.base, current)
  return { changes: theirs.map(mine), overlap: !mine.empty && !!mine.touchesRange(inc.from, inc.to) }
}

export function moveSpan(p: AskPending, next: string): AskPending {
  const m = changesFrom(p.base, next)
  return { ...p, base: next, from: m.mapPos(p.from, -1), to: m.mapPos(p.to, 1) }
}

export const linesLabel = ([a, b]: [number, number]) => (a === b ? `line ${a}` : `lines ${a}–${b}`)

export function askMessage(o: { file: string; machine?: string; span: AskSpan; instruction: string }): string {
  const fence = o.span.text.includes('```') ? '~~~~' : '```'
  return [
    `Edit ${o.file}${o.machine ? ` on ${o.machine}` : ''}, ${linesLabel(o.span.lines)} only. I selected this text in File explorer's editor:`,
    '',
    `${fence}tex`,
    o.span.text,
    fence,
    '',
    o.instruction.trim(),
    '',
    'Change only that span, with your Edit tool on the file as it is on disk now (it is saved). My editor applies your write at once and shows me the diff, so don’t ask first, and reply in a line or two.'
  ].join('\n')
}
