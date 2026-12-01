let pagesDrawing = 0
export const pageRenders = { start: () => void pagesDrawing++, end: () => void (pagesDrawing = Math.max(0, pagesDrawing - 1)), now: () => pagesDrawing }

type Loaf =PerformanceEntry & { renderStart?: number; styleAndLayoutStart?: number }

const ms = (n: number) => Math.max(0, Math.round(n))

type LoafScript = { startTime: number; duration: number; invoker?: string; invokerType?: string; sourceFunctionName?: string; sourceURL?: string }

export function addSlowScripts(into: [number, number, string][], frame: PerformanceEntry, inputAt: number): void {
  for (const s of (frame as PerformanceEntry & { scripts?: LoafScript[] }).scripts ?? [])
    if (s.duration >= 10 && into.length < 6) into.push([ms(s.startTime - inputAt), ms(s.duration), `${s.invoker ?? s.invokerType ?? '?'} ${s.sourceFunctionName ?? ''}@${(s.sourceURL ?? '').split('/').pop()?.split('?')[0] ?? ''}`.slice(0, 90)])
}

export function scriptLayoutAndStartMs(frame: PerformanceEntry, inputAt: number): [number, number, number] | null {
  const { startTime: start, duration, renderStart, styleAndLayoutStart: layout } = frame as Loaf
  if (!layout) return null
  return [ms((renderStart || layout) - start), ms(start + duration - layout), ms(start - inputAt)]
}
