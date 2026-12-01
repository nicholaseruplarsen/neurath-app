export interface WatchdogProblem {
  kind: 'runner-busy' | 'stuck-message'
  chat: string
  title: string | null
  pid: number | null
  since: string
  text: string
}
