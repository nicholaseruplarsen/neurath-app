export type TernMode = 'shared' | 'separate'

export type TernStatus =
  | { state: 'off'; reason: string }
  | { state: 'starting' }
  | { state: 'live'; url: string; origin: string; version: string; mode: TernMode }
  | { state: 'unavailable'; reason: string }
  | { state: 'failed'; error: string }

export const TERN_PARTITION = 'persist:tern'
