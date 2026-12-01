export const isTex = (path: string): boolean => /\.(tex|ltx)$/i.test(path)

export interface EditorProblem {
  line: number
  severity: 'error' | 'warning'
  message: string
}
