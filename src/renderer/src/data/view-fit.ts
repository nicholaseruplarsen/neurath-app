export const statusFits = (shown: string | null | undefined, next: string | null | undefined): boolean => !shown || !next || shown === next

export function latestOnly(): { ask: () => () => boolean } {
  let seq = 0
  return {
    ask: () => {
      const mine = ++seq
      return () => mine === seq
    }
  }
}
