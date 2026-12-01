export const step = (key: string, i: number, n: number, prev: string, next: string) =>
  key === next ? Math.min(i + 1, n - 1) : key === prev ? Math.max(i - 1, 0) : key === 'Home' ? 0 : key === 'End' ? n - 1 : -1
