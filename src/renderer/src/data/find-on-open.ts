import type { Provider } from '../../../shared/sessions'

let pending: { provider: Provider; id: string; query: string } | null = null

export function findOnOpen(provider: Provider, id: string, query: string): void {
  pending = { provider, id, query }
}

export function takeFindOnOpen(provider: Provider, id: string): string | null {
  if (!pending || pending.provider !== provider || pending.id !== id) return null
  const { query } = pending
  pending = null
  return query
}
