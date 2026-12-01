import { readFileSync } from 'node:fs'
import { isPlumbing } from './sessions/claude'
import { eachLine, parse } from './sessions/jsonl'
import type { Rewind } from './chats'

interface Rec {
  uuid: string
  parent: string | null
  prompt: boolean
}

function rec(o: any): Rec | null {
  if (!o || typeof o.uuid !== 'string' || o.isSidechain) return null
  const parent = typeof o.parentUuid === 'string' ? o.parentUuid : typeof o.logicalParentUuid === 'string' ? o.logicalParentUuid : null
  let prompt = false
  if (o.type === 'user' && !o.isMeta && !o.isCompactSummary) {
    const c = o.message?.content
    prompt = typeof c === 'string' ? !isPlumbing(c) : Array.isArray(c) && c.some((b: any) => (b?.type === 'text' && typeof b.text === 'string' && !isPlumbing(b.text)) || b?.type === 'image' || b?.type === 'document')
  } else if (o.type === 'attachment' && o.attachment?.type === 'queued_command') prompt = true
  return { uuid: o.uuid, parent, prompt }
}

export function dropper(rewinds: Rewind[]): (o: any) => boolean {
  const cuts = rewinds.map((r) => ({ drop: new Set([r.from]), end: r.end, past: false }))
  return (o) => {
    const uuid = typeof o?.uuid === 'string' ? o.uuid : null
    if (!uuid || o.isSidechain) return false
    const parent = typeof o.parentUuid === 'string' ? o.parentUuid : typeof o.logicalParentUuid === 'string' ? o.logicalParentUuid : null
    let out = false
    for (const c of cuts) {
      if (c.past) continue
      if (c.drop.has(uuid) || (parent && c.drop.has(parent))) {
        c.drop.add(uuid)
        out = true
      }
      if (uuid === c.end) c.past = true
    }
    return out
  }
}

async function locate(log: string, id: string, rewinds: Rewind[]): Promise<{ recs: Rec[]; i: number }> {
  const recs: Rec[] = []
  const sources = new Map<string, string>()
  const dropped = dropper(rewinds)
  await eachLine(log, (line) => {
    const o = parse(line)
    if (line.includes('"queued_command"') && o?.uuid && o.attachment?.source_uuid) sources.set(o.uuid, o.attachment.source_uuid)
    const r = rec(o)
    if (r && !dropped(o)) recs.push(r)
  })
  let i = recs.findIndex((r) => r.uuid === id)
  if (i < 0) i = recs.findIndex((r) => sources.get(r.uuid) === id)
  if (i < 0) throw new Error('That message isn’t in this chat’s log')
  return { recs, i }
}

export async function rewindPoint(log: string, id: string, rewinds: Rewind[]): Promise<Rewind> {
  const { recs, i } = await locate(log, id, rewinds)
  const at = recs[i].parent
  if (!at) throw new Error('Nothing comes before this chat’s first message; start a new chat to change it')
  return { from: recs[i].uuid, at, end: recs[recs.length - 1].uuid }
}

export async function lastPoint(log: string, rewinds: Rewind[]): Promise<string> {
  const dropped = dropper(rewinds)
  let last = ''
  await eachLine(log, (line) => {
    const o = parse(line)
    const r = rec(o)
    if (r && !dropped(o)) last = r.uuid
  })
  if (!last) throw new Error('This chat has nothing in it to fork yet')
  return last
}

export async function forkPoint(log: string, id: string, rewinds: Rewind[]): Promise<{ at: string; last: boolean }> {
  const { recs, i } = await locate(log, id, rewinds)
  const next = recs.slice(i + 1).find((r) => r.prompt)
  if (next?.parent) return { at: next.parent, last: false }
  return { at: recs[recs.length - 1].uuid, last: true }
}

export function pendingRewind(log: string | null, rewinds: Rewind[] | undefined): Rewind | null {
  const r = rewinds?.at(-1)
  if (!r || r.done) return null
  if (!log) return r
  let text = ''
  try {
    text = readFileSync(log, 'utf8')
  } catch {
    return r
  }
  const end = text.indexOf(`"uuid":"${r.end}"`)
  return end >= 0 && text.indexOf(`"parentUuid":"${r.at}"`, end) >= 0 ? null : r
}
