import { spawn } from 'node:child_process'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { ContextBreakdown, ContextCategory } from '../shared/agent'

export interface Measured {
  breakdown: ContextBreakdown
  logSize: number
  key: string
}

const file = (dir: string) => join(dir, 'context.json')

export function readMeasured(dir: string): Record<string, Measured> {
  try {
    return JSON.parse(readFileSync(file(dir), 'utf8')) as Record<string, Measured>
  } catch {
    return {}
  }
}

export function writeMeasured(dir: string, chat: string, m: Measured): void {
  const all = { ...readMeasured(dir), [chat]: m }
  const p = file(dir)
  writeFileSync(`${p}.tmp`, JSON.stringify(all))
  renameSync(`${p}.tmp`, p)
}

const KINDS = new Set(['used', 'deferred', 'buffer', 'free'])

function breakdownOf(r: any): ContextBreakdown {
  if (!Array.isArray(r?.categories) || typeof r.maxTokens !== 'number') throw new Error('Claude Code’s answer had no context categories')
  const categories: ContextCategory[] = r.categories
    .filter((c: any) => typeof c?.name === 'string' && typeof c.tokens === 'number')
    .map((c: any) => ({ id: typeof c.id === 'string' ? c.id : c.name, name: c.name, tokens: c.tokens, kind: KINDS.has(c.kind) ? c.kind : c.isDeferred ? 'deferred' : 'used' }))
  return {
    categories,
    total: typeof r.totalTokens === 'number' ? r.totalTokens : categories.filter((c) => c.kind === 'used').reduce((n, c) => n + c.tokens, 0),
    window: r.maxTokens,
    windowSource: typeof r.autocompactSource === 'string' ? r.autocompactSource : 'model-default',
    compactAt: r.isAutoCompactEnabled === false ? null : typeof r.autoCompactThreshold === 'number' ? r.autoCompactThreshold : null,
    at: new Date().toISOString()
  }
}

export function measureContext(command: string, args: string[], cwd: string): Promise<ContextBreakdown> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ['pipe', 'pipe', 'ignore'] })
    let settled = false
    const finish = (e: Error | null, b?: ContextBreakdown) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.kill()
      if (e) reject(e)
      else resolve(b!)
    }
    const timer = setTimeout(() => finish(new Error('Claude Code didn’t answer in time')), 45_000)
    child.on('error', (e) => finish(new Error(`Couldn’t start Claude Code: ${e.message}`)))
    child.on('close', () => finish(new Error('Claude Code exited without measuring the context')))
    child.stdin.on('error', () => undefined)
    for (const [id, subtype] of [['neurath-init', 'initialize'], ['neurath-context', 'get_context_usage']])
      child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: id, request: { subtype } })}\n`)
    createInterface({ input: child.stdout }).on('line', (line) => {
      let o: any
      try {
        o = JSON.parse(line)
      } catch {
        return
      }
      if (o.type !== 'control_response' || o.response?.request_id !== 'neurath-context') return
      if (o.response.subtype === 'error') return finish(new Error(o.response.error ?? 'Claude Code couldn’t measure the context'))
      try {
        finish(null, breakdownOf(o.response.response))
      } catch (e) {
        finish(e as Error)
      }
    })
  })
}
