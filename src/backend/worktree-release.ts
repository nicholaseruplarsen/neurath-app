import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const SETTLE_SECONDS = 120

export function releaseTaskWorktrees(taskId: string): void {
  const bin = join(homedir(), '.local', 'bin', 'worktrees')
  if (!taskId || !existsSync(bin)) return
  try {
    spawn(process.execPath, [bin, 'release', '--owner', taskId, '--apply', '--delay', String(SETTLE_SECONDS)], { detached: true, stdio: 'ignore', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).unref()
  } catch {}
}
