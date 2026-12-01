const MAX_CHARS = 400_000

export function keepable(value: unknown, max = MAX_CHARS): string | null {
  if (value == null) return null
  const text = JSON.stringify(value)
  return text.length <= max ? text : null
}
