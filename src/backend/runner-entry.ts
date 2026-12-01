import { statSync } from 'node:fs'
import { basename, join } from 'node:path'

const RUNNER = 'runner.js'

export function runnerBundle(self: string = __filename): string {
  if (basename(self) === RUNNER) return self
  const slim = join(self, '..', RUNNER)
  try {
    return statSync(slim).mtimeMs >= statSync(self).mtimeMs - 10_000 ? slim : self
  } catch {
    return self
  }
}

export const isRunnerBundle = (entry: string): boolean => basename(entry) === RUNNER

export function ownRunnerEntry(entry: string, self: string = __filename): boolean {
  return entry === self || entry === join(self, '..', RUNNER)
}
