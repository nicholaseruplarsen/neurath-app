export type DiagramState = 'working' | 'needs_you' | 'idle' | 'done' | 'failed'

export interface DiagramNode {
  id: string
  kind: 'you' | 'jarvis' | 'orchestrator' | 'chat' | 'task' | 'judge'
  name: string
  doing?: string
  role?: string
  parent: string | null
  state: DiagramState
  open?: boolean
  waiting?: true
  scope: string | null
  cwd: string | null
  at: string | null
}

export interface DiagramFlow {
  id: string
  at: string
  from: string
  to: string
  kind: 'message' | 'task' | 'update'
  text: string
}

export interface DiagramView {
  nodes: DiagramNode[]
  flows: DiagramFlow[]
}
