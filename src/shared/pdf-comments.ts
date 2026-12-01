import type { KbAnchor } from './kb-comments'

export type PdfCommentKind = 'highlight' | 'comment'

export interface PdfAnchor extends KbAnchor {
  page: number
}

export interface PdfCommentSend {
  chat: string
  name: string
  at: string
}

export interface PdfComment {
  id: string
  file: string
  machine: string
  kind: PdfCommentKind
  text: string
  by: string
  at: string
  anchor: PdfAnchor
  lines: [number, number] | null
  orphaned: boolean
  resolved: { at: string; by: string } | null
  sent: PdfCommentSend[]
  replies?: PdfCommentReply[]
}

export interface PdfCommentReply {
  text: string
  by: string
  at: string
}

export const repliedByAgent = (c: PdfComment): boolean => {
  const last = c.replies?.at(-1)
  return !!last && last.by !== 'you' && last.by !== 'Owner'
}

export interface PdfCommentPatch {
  reply?: { text: string; by: string }
  text?: string
  resolved?: boolean
  deleted?: boolean
  sent?: { chat: string; name: string }
}

export interface PdfCommentPlace {
  id: string
  page?: number
  lines?: [number, number] | null
  orphaned: boolean
}

export const MAX_PDF_QUOTE = 4000
export const MAX_PDF_COMMENT = 20_000
