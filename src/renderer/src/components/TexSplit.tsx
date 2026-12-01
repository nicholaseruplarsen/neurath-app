import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { PdfView } from '@/components/LazyHeavy'
import type { PdfNotes, PdfPoint, PdfViewHandle, SourceMark } from '@/components/PdfView'
import { PaneResizer } from '@/components/PaneResizer'
import { TabIcon } from '@/components/FileTabs'
import { usePersistentState } from '@/data/persist'
import { texBuildStep } from '@/data/tex-build-plan'
import { useTexInputs } from '@/data/tex-inputs'
import type { fileSource } from '@/data/file-refs'
import type { SyncSource, SyncSpot, TexBuild, TexExport, TexProblem } from '../../../shared/tex'

type Source = ReturnType<typeof fileSource>

const decode = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))

export interface TexJump {
  line: number
  to?: number
  ask?: boolean
  n: number
}

export interface TexSync {
  onSync: (line: number) => void
  jump: TexJump | null
  marks: SourceMark[]
  onMark: (id: string) => void
}

const built = new Map<string, { disk: string; build: TexBuild; pdf: Uint8Array | null }>()
const inflight = new Map<string, { disk: string; promise: Promise<TexBuild> }>()

const short = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export function TexSplit({ file, machine, src, disk: text, onProblems, children }: { file: string; machine?: 'devbox'; src: Source; disk: string; onProblems: (p: TexProblem[]) => void; children: (sync: TexSync) => ReactNode }) {
  const disk = text + useTexInputs(file, machine)
  const [jump, setJump] = useState<TexJump | null>(null)
  const [marks, setMarks] = useState<SourceMark[]>([])
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null)
  const onMark = useCallback((id: string) => setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 })), [])
  const sourceLine = useCallback(
    (p: PdfPoint) => window.neurath.call<SyncSource | null>('tex.synctex', file, p, machine).then((s) => (s && s.file === file ? s.line : null)),
    [file, machine]
  )
  const toSource = useCallback((lines: [number, number], ask: boolean) => setJump((j) => ({ line: lines[0], to: lines[1], ask, n: (j?.n ?? 0) + 1 })), [])
  const notes: PdfNotes = { path: file, machine, sourceLine, source: text, toSource, onMarks: setMarks, focus }
  const [width, setWidth] = usePersistentState<number | null>('tex.pdfWidth', null)
  const cacheKey = `${machine ?? 'mac'}:${file}`
  const [pdf, setPdf] = useState<Uint8Array | null>(() => built.get(cacheKey)?.pdf ?? null)
  const [build, setBuild] = useState<TexBuild | null>(() => built.get(cacheKey)?.build ?? null)
  const [building, setBuilding] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [exported, setExported] = useState<string | null>(null)
  const view = useRef<PdfViewHandle>(null)
  const seq = useRef(0)
  const name = file.split('/').pop() ?? file

  useEffect(() => {
    const n = ++seq.current
    const hit = built.get(cacheKey)
    if (hit && hit.disk === disk) {
      setBuild(hit.build)
      setPdf(hit.pdf)
      setFailed(null)
      setBuilding(false)
      onProblems(hit.build.problems)
      return
    }
    setBuilding(true)
    let cancelled = false
    let frame = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = () => {
      if (cancelled) return
      let job = inflight.get(cacheKey)
      if (!job || texBuildStep(hit?.disk, job.disk, disk) === 'build') {
        const p: Promise<TexBuild> = window.neurath.call<TexBuild>('tex.build', file, machine).finally(() => {
          if (inflight.get(cacheKey)?.promise === p) inflight.delete(cacheKey)
        })
        job = { disk, promise: p }
        inflight.set(cacheKey, job)
      }
      job.promise
      .then(async (b) => {
        if (n !== seq.current) return
        setBuild(b)
        setFailed(null)
        onProblems(b.problems)
        let bytes = hit?.pdf ?? pdf
        if (b.pdf && (b.fresh || !bytes)) {
          const d = await src.document(b.pdf)
          if (n !== seq.current) return
          bytes = decode(d.data)
          setPdf(bytes)
        }
        built.set(cacheKey, { disk, build: b, pdf: bytes })
      })
      .catch((e: unknown) => n === seq.current && setFailed(e instanceof Error ? e.message : String(e)))
      .finally(() => n === seq.current && setBuilding(false))
    }
    frame = requestAnimationFrame(() => (timer = setTimeout(run, 0)))
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, machine, disk, src, onProblems])

  const exportPdf = useCallback(() => {
    setExported(null)
    window.neurath.call<TexExport>('tex.export', file, undefined, machine).then(
      (r) => setExported(`Exported to ${r.path.split('/').pop()} beside the .tex (${Math.round(r.size / 1024)} KB)`),
      (e: unknown) => setExported(`Couldn’t export: ${e instanceof Error ? e.message : String(e)}`)
    )
  }, [file, machine])

  const onSync = useCallback(
    (line: number) => {
      setExported(null)
      window.neurath.call<SyncSpot | null>('tex.synctex', file, { line }, machine).then(
        (s) => (s ? view.current?.reveal(s) : setExported(`Line ${line} has nothing in the PDF yet`)),
        (e: unknown) => setExported(`Couldn’t find line ${line} in the PDF: ${short(e)}`)
      )
    },
    [file, machine]
  )

  const onPointClick = useCallback(
    (p: PdfPoint) => {
      setExported(null)
      window.neurath.call<SyncSource | null>('tex.synctex', file, p, machine).then(
        (s) => {
          if (!s) return setExported('No source line for that spot')
          if (s.file !== file) return setExported(`That’s ${s.file.split('/').pop()}, line ${s.line}`)
          setJump((j) => ({ line: s.line, n: (j?.n ?? 0) + 1 }))
        },
        (e: unknown) => setExported(`Couldn’t find the source line: ${short(e)}`)
      )
    },
    [file, machine]
  )

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey || e.key.toLowerCase() !== 'e') return
      e.preventDefault()
      exportPdf()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [exportPdf])

  const errors = build?.problems.filter((p) => p.severity === 'error') ?? []
  const first = errors[0]
  const status = failed
    ? `Couldn’t build: ${failed}`
    : building
      ? 'Building…'
      : !build
        ? ''
        : build.ok
          ? `Built in ${(build.ms / 1000).toFixed(1)} s${build.problems.length ? ` · ${build.problems.length} warning${build.problems.length === 1 ? '' : 's'}` : ''}`
          : `${first ? `${first.line ? `Line ${first.line}: ` : ''}${first.message}` : build.error ?? 'Build failed'}${build.pdf ? ' · showing the last good PDF' : ''}`
  const bad = !!failed || (build !== null && !build.ok && !building)

  return (
    <div className="tex-split" style={{ '--tex-pdf-width': width ? `${width}px` : undefined } as CSSProperties}>
      <div className="tex-src">{children({ onSync, jump, marks, onMark })}</div>
      <div className="tex-pdf">
        <PaneResizer setWidth={setWidth} label="Resize the PDF" min={260} keep={320} />
        <div className="lf-tabs" role="tablist" aria-label="PDF preview">
          <div className="lf-tabs-scroll">
            <div role="tab" aria-selected className="lf-tab is-active is-pinned" title={`Built from ${name} · ⌥⌘J in the source shows its spot here; ⌘-click the PDF to jump to its source line`}>
              <TabIcon path="x.pdf" />
              <span className="lf-tab-name">{name.replace(/\.tex$/i, '.pdf')}</span>
            </div>
          </div>
          <span className="lf-tabs-end">
            <span className={`tex-status small${bad ? ' is-bad' : building ? ' is-busy' : ''}`} role="status" title={build?.logTail ?? status}>
              {exported ?? status}
            </span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={exportPdf} disabled={!build?.pdf} title={build?.pdf ? 'Copy the built PDF beside the .tex (⌘⇧E)' : 'Nothing built yet'}>
              Export PDF
            </button>
          </span>
        </div>
        {pdf ? (
          <PdfView ref={view} data={pdf} name={name.replace(/\.tex$/i, '.pdf')} memoryKey={`tex:${machine ?? 'mac'}:${file}`} onPointClick={onPointClick} notes={notes} />
        ) : (
          <div className="tex-empty muted small">{building ? 'Building the PDF…' : bad ? 'No PDF yet: fix the error shown above and save.' : ''}</div>
        )}
      </div>
    </div>
  )
}
