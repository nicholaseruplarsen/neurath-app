export const NOTEBOOK_VENV = '~/.venvs/marimo'
export const NOTEBOOK_TOKEN_FILE = '~/.config/neurath/marimo-token'

export const NOTEBOOK_PROJECTS = [
  { id: 'venture', label: 'Venture', dir: '~/notebooks/venture', port: 2718, venv: '~/notebooks/.venv', globs: ['*/notebooks/*.py'], newIn: 'venture-data/notebooks' },
  { id: 'seer', label: 'Seer', dir: '~/notebooks/seer', port: 2719, venv: NOTEBOOK_VENV, globs: ['notebooks/*.py'], newIn: 'notebooks' },
  { id: 'lab', label: 'Lab', dir: '~/notebooks/lab', port: 2720, venv: NOTEBOOK_VENV, globs: ['notebooks/*.py'], newIn: 'notebooks' }
] as const

export type NotebookProject = (typeof NOTEBOOK_PROJECTS)[number]['id']

export const notebookPath = (project: string, name: string): string => {
  const p = NOTEBOOK_PROJECTS.find((x) => x.id === project)
  return name.includes('/') || !p ? name : `${p.newIn}/${name}`
}

export interface NotebookServer {
  project: NotebookProject
  label: string
  dir: string
  port: number
  venv: string
  up: boolean
  pid: number | null
  log: string
  error: string | null
}

export interface NotebookStatus {
  ok: boolean
  host: string
  marimo: string | null
  servers: NotebookServer[]
  tunnel: string | null
  tunnelError: string | null
  error: string | null
}

export interface NotebookFile {
  project: NotebookProject
  name: string
  path: string
  size: number
  modified: number
  marimo: boolean
}

export interface NotebookList {
  projects: { project: NotebookProject; label: string; dir: string; exists: boolean; newIn: string; notebooks: NotebookFile[] }[]
}

export interface NotebookSession {
  project: NotebookProject
  path: string
  sessions: string[]
}

export interface NotebookOpen {
  url: string
  project: NotebookProject
  name: string
}
