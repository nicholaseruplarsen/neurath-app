import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { applyPaperOps, checkLayers, emptyPaper, type PaperDoc, type PaperOp } from '../shared/paper'

const file = (dir: string) => join(dir, 'paper.json')

export function readPaper(dir: string): PaperDoc {
  try {
    const v = JSON.parse(readFileSync(file(dir), 'utf8')) as PaperDoc
    return { ...emptyPaper(), ...v, items: checkLayers(Array.isArray(v.items) ? v.items : []) }
  } catch {
    return emptyPaper()
  }
}

function writePaper(dir: string, doc: PaperDoc): void {
  const tmp = `${file(dir)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(doc))
  renameSync(tmp, file(dir))
}

export function paperDocument(dir: string, since?: number): PaperDoc | { rev: number; unchanged: true } {
  const doc = readPaper(dir)
  return typeof since === 'number' && since === doc.rev ? { rev: doc.rev, unchanged: true } : doc
}

export function paperEdit(dir: string, operations: unknown, actor: unknown, opts?: { strict?: boolean }) {
  const ops = (typeof operations === 'string' ? JSON.parse(operations) : operations) as PaperOp[]
  const who = typeof actor === 'string' && actor.trim() ? actor.trim().slice(0, 60) : 'An agent'
  const doc = readPaper(dir)
  const { doc: next, skipped } = applyPaperOps(doc, ops, { actor: who, at: new Date().toISOString(), strict: opts?.strict !== false, newId: () => randomUUID().slice(0, 8) })
  if (next !== doc) writePaper(dir, next)
  return { rev: next.rev, items: next.items, ...(skipped.length ? { skipped } : {}) }
}
