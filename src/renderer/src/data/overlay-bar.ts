export interface Thumb {
  top: number
  size: number
}

export function thumbOf(scrollTop: number, scrollHeight: number, clientHeight: number): Thumb | null {
  if (scrollHeight <= clientHeight + 1) return null
  const size = Math.max(32, (clientHeight * clientHeight) / scrollHeight)
  return { size, top: (scrollTop / (scrollHeight - clientHeight)) * (clientHeight - size) }
}
