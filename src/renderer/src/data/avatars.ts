import { useEffect, useSyncExternalStore } from 'react'
import { agentIcon } from '../../../shared/avatar-icons'

interface View {
  icons: string[]
  picks: Record<string, string>
}

let view: View | null = null
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

async function load(): Promise<void> {
  try {
    view = await window.neurath.call<View>('avatars.view')
  } catch {
    view = { icons: [], picks: {} }
  }
  emit()
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  if (!loading) {
    loading = load()
    window.addEventListener('focus', () => void load())
  }
  return () => listeners.delete(l)
}

export function useAvatars(): View | null {
  return useSyncExternalStore(subscribe, () => view)
}

export const reloadAvatars = load

export const iconFor = (v: View | null, name: string): string | null => (v ? agentIcon(v.icons, v.picks, name) : null)

export const iconLabel = (icon: string) => icon.replace(/^BTN/, '').replace(/_/g, ' ').replace(/([a-z])([A-Z0-9])/g, '$1 $2')

export async function pickIcon(name: string, icon: string | null): Promise<void> {
  const picks = await window.neurath.call<Record<string, string>>('avatars.set', name, icon)
  view = { icons: view?.icons ?? [], picks }
  emit()
}

const urls = new Map<string, string | null>()
const wanted = new Set<string>()
const imageListeners = new Set<() => void>()
let queued = false

function flush(): void {
  queued = false
  const names = [...wanted]
  wanted.clear()
  for (let i = 0; i < names.length; i += 200) {
    const part = names.slice(i, i + 200)
    window.neurath
      .call<Record<string, string>>('avatars.icons', part)
      .then((got) => {
        for (const n of part) urls.set(n, got[n] ?? null)
      })
      .catch(() => {
        for (const n of part) urls.delete(n)
      })
      .finally(() => imageListeners.forEach((l) => l()))
  }
}

function want(names: string[]): void {
  for (const n of names) if (!urls.has(n)) (urls.set(n, null), wanted.add(n))
  if (wanted.size && !queued) {
    queued = true
    queueMicrotask(flush)
  }
}

const subscribeImages = (l: () => void) => (imageListeners.add(l), () => imageListeners.delete(l))
let version = 0
imageListeners.add(() => version++)

export function useAgentIconUrl(agent: string): string | null {
  const icon = useSyncExternalStore(subscribe, () => iconFor(view, agent))
  const url = useSyncExternalStore(subscribeImages, () => (icon ? (urls.get(icon) ?? null) : null))
  useEffect(() => {
    if (icon) want([icon])
  }, [icon])
  return url
}

export function useIconUrls(names: string[]): (name: string | null) => string | null {
  useSyncExternalStore(subscribeImages, () => version)
  const key = names.join('|')
  useEffect(() => want(names), [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return (n) => (n ? (urls.get(n) ?? null) : null)
}

let mine: string | null | undefined
const mineListeners = new Set<() => void>()
let askedMine = false

export function useMyPicture(): string | null {
  const got = useSyncExternalStore((l) => (mineListeners.add(l), () => mineListeners.delete(l)), () => mine)
  useEffect(() => {
    if (askedMine) return
    askedMine = true
    window.neurath.call<string | null>('avatars.me').then(
      (url) => {
        mine = url
        mineListeners.forEach((l) => l())
      },
      () => {
        askedMine = false
      }
    )
  }, [])
  return got ?? null
}
