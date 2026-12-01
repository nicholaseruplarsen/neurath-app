import { useEffect } from 'react'
import type { MenuItem } from './menu'
import { resolveModel } from '../../../shared/inbox'

export const MODEL_MENU_EVENT = 'neurath:model-menu'

export function openModelMenu(chat: string, query = ''): void {
  window.dispatchEvent(new CustomEvent(MODEL_MENU_EVENT, { detail: { chat, query } }))
}

export function useModelMenuRequest(chat: string | null, open: (query: string) => void): void {
  useEffect(() => {
    if (!chat) return
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ chat: string; query?: string }>).detail
      if (d?.chat === chat) open(d.query ?? '')
    }
    window.addEventListener(MODEL_MENU_EVENT, on)
    return () => window.removeEventListener(MODEL_MENU_EVENT, on)
  }, [chat, open])
}

export interface ModelOption {
  id: string
  name: string
}

const FAMILIES = ['opus', 'fable', 'sonnet', 'haiku']

function claudeName(name: string): { family: string; version: number[] } | null {
  const m = name.match(/^(opus|fable|sonnet|haiku)\s+(\d+(?:\.\d+)*)/i)
  return m ? { family: m[1].toLowerCase(), version: m[2].split('.').map(Number) } : null
}

function newer(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (b[i] ?? 0) - (a[i] ?? 0)
  return 0
}

function withKeys(items: MenuItem[]): MenuItem[] {
  const used = new Set<string>()
  return items.map((item) => {
    if (item.heading) return item
    const key = item.label.toLowerCase().match(/[a-z]/)?.[0]
    const free = !!key && !used.has(key)
    if (free) used.add(key)
    return { ...item, key: free ? key : undefined, items: item.items && withKeys(item.items) }
  })
}

export interface ModelMenuArgs {
  options: ModelOption[]
  current: string
  defaultName: string | null
  provider: 'claude' | 'codex'
  reason: string | null
  pick: (id: string) => void
}

export function modelMenuItems({ options, current: raw, defaultName, provider, reason, pick }: ModelMenuArgs): MenuItem[] {
  const disabled = reason ?? undefined
  const current = resolveModel(raw)
  const item = (o: ModelOption): MenuItem => ({ label: o.name, checked: o.id === current, run: () => pick(o.id), disabled })
  const def: MenuItem = {
    label: defaultName ? `Default (${defaultName})` : 'Default',
    hint: provider === 'codex' ? 'Codex CLI’s configured model' : defaultName ? 'Set in Settings for this kind of chat' : 'Claude Code’s default',
    checked: current === '',
    run: () => pick(''),
    disabled
  }
  const known = current && !options.some((o) => o.id === current) ? [{ id: current, name: current }] : []
  if (provider === 'codex') return withKeys([def, { label: 'Codex', heading: true, separator: true }, ...[...known, ...options].map(item)])
  const gemini = options.filter((o) => /^gemini-/.test(o.id))
  const gpt = options.filter((o) => /^gpt-/.test(o.id))
  const claude = [...known, ...options.filter((o) => !/^(gemini|gpt)-/.test(o.id))]
  const latest = new Map<string, ModelOption>()
  for (const o of claude) {
    const n = claudeName(o.name)
    const best = n && latest.get(n.family)
    if (n && (!best || newer(n.version, claudeName(best.name)!.version) < 0)) latest.set(n.family, o)
  }
  const top = claude.filter((o) => !claudeName(o.name) || latest.get(claudeName(o.name)!.family) === o)
  const older = claude
    .filter((o) => !top.includes(o))
    .sort((a, b) => {
      const x = claudeName(a.name)!, y = claudeName(b.name)!
      return FAMILIES.indexOf(x.family) - FAMILIES.indexOf(y.family) || newer(x.version, y.version)
    })
  const olderOn = older.find((o) => o.id === current)
  const items: MenuItem[] = [def, { label: 'Claude', heading: true, separator: true }, ...top.map(item)]
  if (older.length) items.push({ label: 'More models', hint: olderOn ? `Now ${olderOn.name}` : `${older.length} older Claude models`, checked: !!olderOn, items: older.map(item), disabled })
  if (gemini.length) items.push({ label: 'Gemini', heading: true, separator: true }, ...gemini.map(item))
  if (gpt.length) items.push({ label: 'Codex', heading: true, separator: true }, ...gpt.map((o) => item({ ...o, name: o.name.replace(/ \(Codex\)$/, '') })))
  return withKeys(items)
}

export function matchModel(options: ModelOption[], query: string): ModelOption | null {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return null
  return options.find((o) => o.id && o.id.toLowerCase() === query.trim().toLowerCase()) ?? options.find((o) => o.id && words.every((w) => `${o.id} ${o.name}`.toLowerCase().includes(w))) ?? null
}
