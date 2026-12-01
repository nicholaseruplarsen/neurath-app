export { isClosed, settleClosed, type ClosedCards } from '../../../shared/cards'

export const CLOSED_CARDS_KEY = 'harness.grid.closed'

export type CardOwner = 'running' | 'neurath' | 'outside'

export const CONTEXT_ITEMS_EVENT = 'neurath:context-items'

export type { ContextItem } from './menu'
