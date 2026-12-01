import type { ToolFile } from './tools'

export interface GitGraphCommit {
  sha: string
  parents: string[]
  subject: string
  time: number
  refs: string[]
}

export interface GitGraphWorktree {
  path: string
  head: string | null
  branch: string | null
  dirty: number
}

export interface GitGraph {
  commits: GitGraphCommit[]
  worktrees: GitGraphWorktree[]
}

export interface GitChange {
  files: ToolFile[]
  base: string | null
}
