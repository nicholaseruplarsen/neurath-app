export const RESERVED_KINDS = {
  spend: 'spending above the existing caps, or a new recurring cost',
  money: 'money or trading',
  delete: 'deleting data that has no backup',
  publish: 'publishing publicly (a release, a post, a public repo push, a public link)',
  credentials: 'sharing credentials off his machines'
} as const

export type ReservedKind = keyof typeof RESERVED_KINDS

export const isReservedKind = (v: unknown): v is ReservedKind => typeof v === 'string' && Object.hasOwn(RESERVED_KINDS, v)

export const RESERVED_ARG = {
  type: 'string',
  enum: Object.keys(RESERVED_KINDS),
  description: `Which item reserved for Owner this is: ${Object.entries(RESERVED_KINDS).map(([k, v]) => `${k} (${v})`).join('; ')}`
}

export const reservedTitle = (k: ReservedKind): string =>
  ({ spend: 'Needs you: spending', money: 'Needs you: money', delete: 'Needs you: deletion', publish: 'Needs you: publishing', credentials: 'Needs you: credentials' })[k]
