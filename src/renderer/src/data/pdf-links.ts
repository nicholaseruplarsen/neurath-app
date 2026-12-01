import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import type { PdfPoint } from '@/data/pdf-notes'

export type PageLink = { rect: [number, number, number, number]; dest: unknown; url: string | null }

type Ref = { num: number; gen: number }

export function destTop(view: number[], arr: unknown[]): { x: number; y: number } {
  const kind = (arr[1] as { name?: string } | undefined)?.name
  const y = kind === 'XYZ' ? arr[3] : kind === 'FitH' || kind === 'FitBH' ? arr[2] : null
  const x = kind === 'XYZ' && typeof arr[2] === 'number' ? arr[2] - view[0] : 0
  return { x, y: typeof y === 'number' ? Math.max(0, view[3] - y) : 0 }
}

export async function destPoint(pdf: PDFDocumentProxy, dest: unknown): Promise<PdfPoint | null> {
  const arr = typeof dest === 'string' ? await pdf.getDestination(dest).catch(() => null) : Array.isArray(dest) ? dest : null
  if (!arr?.length) return null
  const target = arr[0] as Ref | number
  const index = typeof target === 'number' ? target : await pdf.getPageIndex(target).catch(() => -1)
  if (index < 0) return null
  const page = await pdf.getPage(index + 1)
  return { page: index + 1, ...destTop(page.view, arr) }
}

export function linkRect(view: number[], r: number[]): [number, number, number, number] {
  const [x1, y1, x2, y2] = r
  return [Math.min(x1, x2) - view[0], view[3] - Math.max(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)]
}

export async function pageLinks(page: PDFPageProxy): Promise<PageLink[]> {
  const list = (await page.getAnnotations().catch(() => [])) as { subtype?: string; rect?: number[]; dest?: unknown; url?: string; unsafeUrl?: string }[]
  return list
    .filter((a) => a.subtype === 'Link' && a.rect && (a.dest || a.url || a.unsafeUrl))
    .map((a) => ({ rect: linkRect(page.view, a.rect!), dest: a.dest ?? null, url: a.url ?? a.unsafeUrl ?? null }))
}
