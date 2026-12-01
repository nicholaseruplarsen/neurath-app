export interface ReleasePr {
  number: number
  title: string
  sha: string
  date: string
  snapshots: boolean
  ui?: string[]
}

export const isUiFile = (f: string) => f.startsWith('src/renderer/') && !f.includes('/vendor/') && /\.(tsx|css)$/.test(f)

export const uiParts = (files: string[]) => [...new Set(files.filter(isUiFile).map((f) => f.replace(/^.*\//, '').replace(/\.(tsx|css)$/, '')))]

export interface Release {
  version: string
  tag: string
  date: string | null
  prs: ReleasePr[]
  count?: number
}

export interface ReleasesView {
  repo: string | null
  unreleased: ReleasePr[]
  releases: Release[]
  offset?: number
  total?: number
  fetchedAt: string | null
  fetchError: string | null
}

export interface SnapshotItem {
  n: number
  selector: string
  route: string
  label: string | null
  at: string
  viewport: string
  before: string | null
  after: string
  size: { width: number; height: number }
  theme: string | null
  base: string
}

export interface SnapshotMeta {
  pr: number
  title: string
  branch: string
  pushedAt: string
  items: SnapshotItem[]
}
