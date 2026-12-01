export type AttachmentKind = 'image' | 'pdf' | 'text'

export interface Attachment {
  id: string
  name: string
  kind: AttachmentKind
  mediaType: string
  size: number
  width?: number
  height?: number
}

export type AttachmentRef = Pick<Attachment, 'id' | 'name'>

export interface AttachmentData {
  mediaType: string
  data: string
}

export const LIMITS = {
  files: 10,
  imageBytes: 3_750_000,
  imagePixels: 8000,
  pdfBytes: 20_000_000,
  textBytes: 256_000,
  totalBytes: 20_000_000
} as const

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export function typeLabel(a: Pick<Attachment, 'kind' | 'mediaType' | 'name'>): string {
  if (a.kind === 'image') return a.mediaType.replace('image/', '').toUpperCase()
  if (a.kind === 'pdf') return 'PDF'
  const ext = a.name.includes('.') ? a.name.split('.').pop()!.toLowerCase() : ''
  return TEXT_LABELS[ext] ?? (ext ? ext.toUpperCase() : 'Text')
}

const TEXT_LABELS: Record<string, string> = {
  md: 'Markdown',
  markdown: 'Markdown',
  txt: 'Text',
  ts: 'TypeScript',
  tsx: 'TypeScript',
  js: 'JavaScript',
  mjs: 'JavaScript',
  jsx: 'JavaScript',
  py: 'Python',
  rs: 'Rust',
  json: 'JSON',
  csv: 'CSV',
  html: 'HTML',
  css: 'CSS',
  sh: 'Shell',
  yaml: 'YAML',
  yml: 'YAML',
  toml: 'TOML',
  svg: 'SVG'
}

export interface OutgoingMessage {
  text: string
  attachments: Attachment[]
}
