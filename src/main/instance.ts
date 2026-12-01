import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const instanceFile = (dir = join(homedir(), '.neurath')) => join(dir, 'dev-main')

export function recordInstance(checkout: string, file = instanceFile(), pid = process.pid): void {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(`${file}.tmp`, `${pid}\n${checkout}\n`)
  renameSync(`${file}.tmp`, file)
}

export function forgetInstance(file = instanceFile(), pid = process.pid): void {
  try {
    if (readFileSync(file, 'utf8').split('\n')[0] === String(pid)) unlinkSync(file)
  } catch {
  }
}
