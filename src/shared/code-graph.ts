export interface CodeFile {
  path: string
  group: string
  lines: number
  tokens: number | null
  churn: number
  touched: number
  imports: number[]
}

export interface CodeGraph {
  root: string
  head: string
  files: CodeFile[]
  maxChurn: number
  tokenizer?: string | null
  tokenizerError?: string | null
}

export interface CodeCommit {
  sha: string
  at: number
  subject: string
  pr: number | null
  url: string | null
}

export interface CodeEdit {
  path: string
  worktree: string
  branch: string
  chat: string | null
  at: number
}

export interface CodeLive {
  edits: CodeEdit[]
  windowMs: number
}
