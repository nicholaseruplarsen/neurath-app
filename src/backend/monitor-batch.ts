import { homedir } from 'node:os'
import { join } from 'node:path'

const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

export const monitorBatchScript = (home: string = homedir()) => join(home, '.neurath', 'tasks.noindex', 'dev', 'scripts', 'monitor-batch-hook.mjs')

export function withMonitorBatch(settings: string, node: string = process.env.HARNESS_ELECTRON_BIN || process.execPath, script: string = monitorBatchScript()): string {
  const s = JSON.parse(settings) as { hooks?: Record<string, { matcher?: string; hooks: { type: string; command: string; timeout?: number }[] }[]> }
  const pre = ((s.hooks ??= {}).PreToolUse ??= [])
  if (pre.some((h) => h.hooks.some((c) => c.command.includes('monitor-batch-hook.mjs')))) return settings
  const command = `test -f ${sq(script)} && ELECTRON_RUN_AS_NODE=1 ${sq(node)} ${sq(script)}; true`
  pre.push({ matcher: 'Monitor', hooks: [{ type: 'command', command, timeout: 10 }] })
  return JSON.stringify(s)
}
