import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { basename, extname, join } from 'node:path'
import { countByStatus, makeRow, patchRow, checkPatch, SEED, type Application, type ApplicationInput, type ApplicationsView } from '../shared/applications'
import { parseForm, type ProgramForm } from '../shared/app-forms'

const root = (dir: string) => join(dir, 'applications')
const file = (dir: string) => join(root(dir), 'applications.json')
const MAX_MD = 2_000_000

function read(dir: string): Application[] | null {
  try {
    return existsSync(file(dir)) ? (JSON.parse(readFileSync(file(dir), 'utf8')) as { rows: Application[] }).rows : null
  } catch (e) {
    throw new Error(`Can’t read ${file(dir)}: ${e instanceof Error ? e.message : String(e)}`)
  }
}

function write(dir: string, rows: Application[]): void {
  mkdirSync(root(dir), { recursive: true })
  const tmp = `${file(dir)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ version: 1, rows }, null, 1))
  renameSync(tmp, file(dir))
}

function keepCopyInStore(dir: string, id: string, source: string): string {
  if (!existsSync(source) || !statSync(source).isFile()) throw new Error(`No file at ${source}`)
  if (statSync(source).size > MAX_MD) throw new Error(`${basename(source)} is over 2 MB; attach the application text, not a bundle`)
  const ext = extname(source).toLowerCase()
  if (!['.md', '.markdown', '.txt'].includes(ext)) throw new Error('Attach a .md (or .txt) application')
  const to = join(root(dir), 'files', `${id}-${basename(source)}`)
  mkdirSync(join(root(dir), 'files'), { recursive: true })
  copyFileSync(source, to)
  return to
}

function seeded(dir: string): Application[] {
  const at = new Date().toISOString()
  const rows = SEED.map(({ sources, ...s }) => {
    const row = makeRow(s, randomUUID(), at)
    const source = sources?.find((p) => existsSync(p))
    if (source) {
      try {
        row.file = keepCopyInStore(dir, row.id, source)
        row.source = source
      } catch {
        row.file = null
      }
    }
    return row
  })
  write(dir, rows)
  return rows
}

const rowsOf = (dir: string) => read(dir) ?? seeded(dir)
const view = (dir: string, rows: Application[]): ApplicationsView => ({ rows, counts: countByStatus(rows), store: file(dir) })

function find(rows: Application[], id: unknown): number {
  const i = rows.findIndex((r) => r.id === id || (typeof id === 'string' && id.length >= 4 && r.program.toLowerCase() === id.toLowerCase()))
  if (i < 0) throw new Error(`No application ${String(id)}; applications.list has the ids`)
  return i
}

export const listApplications = (dir: string): ApplicationsView => view(dir, rowsOf(dir))

export function addApplication(dir: string, input: ApplicationInput): Application {
  const rows = rowsOf(dir)
  if (input?.id && rows.some((r) => r.id === input.id)) throw new Error(`There is already an application ${input.id}`)
  const program = (input?.program ?? '').trim().toLowerCase()
  if (program && !input.id && rows.some((r) => r.program.toLowerCase() === program)) throw new Error(`${input.program} is already a row; applications.update changes it`)
  const row = makeRow(input ?? {}, randomUUID(), new Date().toISOString())
  if (row.file && !existsSync(row.file)) row.file = null
  write(dir, [...rows, row])
  return row
}

export function updateApplication(dir: string, id: string, patch: unknown): Application {
  const rows = rowsOf(dir)
  const i = find(rows, id)
  rows[i] = patchRow(rows[i], checkPatch(patch), new Date().toISOString())
  write(dir, rows)
  return rows[i]
}

export function removeApplication(dir: string, id: string): Application {
  const rows = rowsOf(dir)
  const i = find(rows, id)
  const [gone] = rows.splice(i, 1)
  write(dir, rows)
  return gone
}

export function attachApplication(dir: string, id: string, path: string | null): Application {
  const rows = rowsOf(dir)
  const i = find(rows, id)
  const at = new Date().toISOString()
  const p = typeof path === 'string' ? path.trim() : ''
  rows[i] = p ? { ...rows[i], file: keepCopyInStore(dir, rows[i].id, p), source: p, updatedAt: at } : { ...rows[i], file: null, source: null, updatedAt: at }
  write(dir, rows)
  return rows[i]
}

export function listForms(dir: string): ProgramForm[] {
  return rowsOf(dir)
    .filter((r) => r.file && existsSync(r.file))
    .map((r) => ({ id: r.id, program: r.program, file: r.file!, entries: parseForm(readFileSync(r.file!, 'utf8')) }))
}

export function readApplication(dir: string, id: string): { id: string; program: string; path: string; source: string | null; text: string } {
  const row = rowsOf(dir)[find(rowsOf(dir), id)]
  if (!row.file) throw new Error(`${row.program} has no application attached`)
  if (!existsSync(row.file)) throw new Error(`${row.program}’s attachment is gone from ${row.file}`)
  return { id: row.id, program: row.program, path: row.file, source: row.source, text: readFileSync(row.file, 'utf8') }
}
