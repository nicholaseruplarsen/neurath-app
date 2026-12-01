export interface MenuItem {
  label: string
  run?: () => unknown
  action?: `ui.${string}` | 'local'
  disabled?: string
  checked?: boolean
  key?: string
  danger?: boolean
  separator?: boolean
  hint?: string
  items?: MenuItem[]
  heading?: boolean
}

export type ContextItem = MenuItem

export const pickable = (i: MenuItem): boolean => !i.heading && !i.disabled && (!!i.run || !!i.items?.length)

export function shortcuts(items: MenuItem[]): Map<string, number> {
  const keys = new Map<string, number>()
  items.forEach((item, i) => {
    const k = item.key?.toLowerCase()
    if (k && !item.heading && !keys.has(k)) keys.set(k, i)
  })
  return keys
}

const ERROR_EVENT = 'neurath:menu-error'
const NAME_EVENT = 'neurath:menu-name'

export function menuError(e: unknown): void {
  window.dispatchEvent(new CustomEvent(ERROR_EVENT, { detail: e instanceof Error ? e.message : String(e) }))
}

export function onMenuError(run: (message: string) => void): () => void {
  const on = (e: Event) => run((e as CustomEvent<string>).detail)
  window.addEventListener(ERROR_EVENT, on)
  return () => window.removeEventListener(ERROR_EVENT, on)
}

export interface NameAsk {
  title: string
  value: string
  note?: string
  allowEmpty?: boolean
  save: (name: string) => void | Promise<void>
}

export function askName(ask: NameAsk): void {
  window.dispatchEvent(new CustomEvent(NAME_EVENT, { detail: ask }))
}

export function onAskName(run: (ask: NameAsk) => void): () => void {
  const on = (e: Event) => run((e as CustomEvent<NameAsk>).detail)
  window.addEventListener(NAME_EVENT, on)
  return () => window.removeEventListener(NAME_EVENT, on)
}

const CONFIRM_EVENT = 'neurath:menu-confirm'

export interface ConfirmAsk {
  title: string
  note: string
  action: string
  run: () => void | Promise<void>
}

export function askConfirm(ask: ConfirmAsk): void {
  window.dispatchEvent(new CustomEvent(CONFIRM_EVENT, { detail: ask }))
}

export function onAskConfirm(run: (ask: ConfirmAsk) => void): () => void {
  const on = (e: Event) => run((e as CustomEvent<ConfirmAsk>).detail)
  window.addEventListener(CONFIRM_EVENT, on)
  return () => window.removeEventListener(CONFIRM_EVENT, on)
}
