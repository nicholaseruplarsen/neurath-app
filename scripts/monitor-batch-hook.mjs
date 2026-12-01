#!/usr/bin/env node

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const sq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`

export function wrap(command, node = process.execPath, coalescer = join(dirname(fileURLToPath(import.meta.url)), 'monitor-coalesce.mjs')) {
  if (typeof command !== 'string' || !command.trim() || command.includes('monitor-coalesce.mjs')) return null
  const quiet = Number(process.env.NEURATH_MONITOR_QUIET_S) || 15
  const max = Number(process.env.NEURATH_MONITOR_MAX_S) || 120
  return `{ ${command}\n} | ELECTRON_RUN_AS_NODE=1 ${sq(node)} ${sq(coalescer)} ${quiet} ${max}`
}

function main() {
  let ev
  try {
    ev = JSON.parse(readFileSync(0, 'utf8') || '{}')
  } catch {
    return
  }
  if (ev.tool_name !== 'Monitor' || process.env.NEURATH_MONITOR_BATCH === '0') return
  const command = wrap(ev.tool_input?.command)
  if (!command) return
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { ...ev.tool_input, command } } }))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main()
  } catch {}
}
