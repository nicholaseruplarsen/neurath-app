import { homedir } from 'node:os'
import { join } from 'node:path'

const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

export const exploreHookScript = (home: string = homedir()) => join(home, '.neurath', 'tasks.noindex', 'dev', 'scripts', 'explore-hook.mjs')

export function withExploreHook(settings: string, node: string = process.env.HARNESS_ELECTRON_BIN || process.execPath, script: string = exploreHookScript()): string {
  const s = JSON.parse(settings) as { hooks?: Record<string, { matcher?: string; hooks: { type: string; command: string; timeout?: number }[] }[]> }
  const hooks = (s.hooks ??= {})
  const command = `test -f ${sq(script)} && ELECTRON_RUN_AS_NODE=1 ${sq(node)} ${sq(script)}; true`
  ;(hooks.PreToolUse ??= []).push({ matcher: 'Bash|Read|Grep', hooks: [{ type: 'command', command, timeout: 10 }] })
  return JSON.stringify(s)
}
