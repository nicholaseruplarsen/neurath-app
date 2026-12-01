import { createContext, useContext, useEffect, useState } from 'react'
import type { Provider } from '../../../shared/sessions'
import type { RunningCall } from '../../../shared/running-calls'
import { everyVisible } from './visible'

export type { RunningCall } from '../../../shared/running-calls'

const POLL_MS = 1500
const last = new Map<string, RunningCall[]>()
const watchers = new Map<string, { count: number; timer: () => void; listeners: Set<(c: RunningCall[]) => void> }>()

function watch(provider: Provider, id: string, listener: (c: RunningCall[]) => void): () => void {
  const key = `${provider}:${id}`
  let w = watchers.get(key)
  if (!w) {
    const listeners = new Set<(c: RunningCall[]) => void>()
    let seen = JSON.stringify(last.get(key) ?? [])
    const load = () =>
      window.neurath.call<RunningCall[]>('sessions.running', provider, id).then(
        (calls) => {
          const json = JSON.stringify(calls)
          if (json === seen) return
          seen = json
          last.set(key, calls)
          for (const l of listeners) l(calls)
        },
        () => undefined
      )
    void load()
    w = { count: 0, timer: everyVisible(() => void load(), POLL_MS), listeners }
    watchers.set(key, w)
  }
  w.count++
  w.listeners.add(listener)
  return () => {
    w.listeners.delete(listener)
    if (--w.count === 0) {
      w.timer()
      watchers.delete(key)
    }
  }
}

export function useRunningCalls(provider: Provider | undefined, id: string | null | undefined, on: boolean): RunningCall[] {
  const key = provider && id ? `${provider}:${id}` : null
  const [state, setState] = useState<{ key: string | null; calls: RunningCall[] }>(() => ({ key, calls: key && on ? (last.get(key) ?? []) : [] }))
  useEffect(() => {
    if (!key || !on || provider !== 'claude-code') {
      setState({ key, calls: [] })
      return
    }
    setState({ key, calls: last.get(key) ?? [] })
    return watch(provider, id!, (calls) => setState({ key, calls }))
  }, [key, on])
  if (!on || !key) return []
  return state.key === key ? state.calls : (last.get(key) ?? [])
}

export function progressOf(line: string | undefined): number | null {
  if (!line) return null
  const pct = [...line.matchAll(/(\d{1,3}(?:\.\d+)?)\s?%/g)].pop()
  if (pct) {
    const n = Number(pct[1])
    return n >= 0 && n <= 100 ? n : null
  }
  const of = line.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*(k|M|G)i?B\b/i)
  if (of) {
    const [a, b] = [Number(of[1]), Number(of[2])]
    return b > 0 && a <= b ? (a / b) * 100 : null
  }
  return null
}

export function callTitle(c: RunningCall): string {
  return c.description ?? c.command?.split('\n')[0] ?? c.name
}


export const RunningCallsContext = createContext<RunningCall[]>([])

export function useRunningCall(id: string | undefined): RunningCall | null {
  const calls = useContext(RunningCallsContext)
  return id ? (calls.find((c) => c.id === id) ?? null) : null
}

export function useForegroundCall(): boolean {
  return useContext(RunningCallsContext).some((c) => !c.background)
}

export function useBackgroundCalls(): RunningCall[] {
  return useContext(RunningCallsContext).filter((c) => c.background)
}
