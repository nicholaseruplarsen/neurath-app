import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { checkQaPatch, isSection, seedItems, type QaItem, type QaView } from '../shared/app-qa'

const root = (dir: string) => join(dir, 'applications')
const file = (dir: string) => join(root(dir), 'qa.json')

function write(dir: string, items: QaItem[]): void {
  mkdirSync(root(dir), { recursive: true })
  const tmp = `${file(dir)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ version: 1, items }, null, 1))
  renameSync(tmp, file(dir))
}

function read(dir: string): QaItem[] {
  if (!existsSync(file(dir))) {
    const items = seedItems(new Date().toISOString(), () => randomUUID())
    write(dir, items)
    return items
  }
  try {
    return (JSON.parse(readFileSync(file(dir), 'utf8')) as { items: QaItem[] }).items
  } catch (e) {
    throw new Error(`Can’t read ${file(dir)}: ${e instanceof Error ? e.message : String(e)}`)
  }
}

const view = (dir: string, items: QaItem[]): QaView => ({ items, store: file(dir) })

export async function listQa(dir: string): Promise<QaView> {
  return view(dir, read(dir))
}

export async function updateQa(dir: string, id: string, patch: unknown): Promise<QaView> {
  const p = checkQaPatch(patch)
  const items = read(dir)
  const i = items.findIndex((q) => q.id === id)
  if (i < 0) throw new Error(`No question with id ${id}`)
  items[i] = { ...items[i], ...p, updatedAt: new Date().toISOString() }
  write(dir, items)
  return view(dir, items)
}

export async function addQa(dir: string, input: unknown): Promise<QaView> {
  const p = checkQaPatch(input)
  if (!p.question?.trim()) throw new Error('A new question needs its text')
  const section = p.section && isSection(p.section) ? p.section : 'interview'
  const items = read(dir)
  items.push({ id: randomUUID(), section, question: p.question.trim(), asks: p.asks ?? [], answer: p.answer ?? '', short: p.short ?? '', updatedAt: new Date().toISOString() })
  write(dir, items)
  return view(dir, items)
}

export async function removeQa(dir: string, id: string): Promise<QaView> {
  const items = read(dir)
  const next = items.filter((q) => q.id !== id)
  if (next.length === items.length) throw new Error(`No question with id ${id}`)
  write(dir, next)
  return view(dir, next)
}
