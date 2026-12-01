import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { PaneResizer } from '@/components/PaneResizer'
import { MessageContent } from '@/components/MessageContent'
import { FileRefScopeProvider } from '@/components/FileRefLink'
import type { FileRefScope } from '@/data/file-ref-scope'
import { MdViewToggle } from '@/components/MdViewToggle'
import { Entries } from '@/components/FileEntries'
import { usePersistentState } from '@/data/persist'
import { openFolderInFiles, openInFiles } from '@/data/open-file'
import { tildePath } from '@/data/sessions'
import { FilePreview } from '@/components/FilePreview'
import { MD_VIEW_KEY, isMarkdown, mdView } from '@/data/markdown-view'
import { everyVisible } from '@/data/visible'
import { useFileMenu } from '@/data/file-menu'
import { closeFilePane, fileSource, FILE_PANE_KEY, FILE_PANE_SPLIT_KEY, FILE_PANE_WIDTH_KEY, type FilePane } from '@/data/file-refs'
import type { DirListing, FileContent, GitInfo } from '../../../shared/files'

const POLL_MS = 5000
const HIGHLIGHT_MAX = 200 * 1024
const errText = (e: Error) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export function NotesFileSlot({ phone, fallback = null }: { phone?: boolean; fallback?: ReactNode }) {
  const [pane] = usePersistentState<FilePane | null>(FILE_PANE_KEY, null)
  return pane ? <NotesFilePane pane={pane} phone={phone} /> : fallback
}

export function NotesFilePane({ pane, phone }: { pane: FilePane; phone?: boolean }) {
  const [, setPane] = usePersistentState<FilePane | null>(FILE_PANE_KEY, null)
  const [width, setWidth] = usePersistentState<number | null>(FILE_PANE_WIDTH_KEY, null)
  const [split, setSplit] = usePersistentState<number | null>(FILE_PANE_SPLIT_KEY, null)
  const { ref } = pane
  const root = ref.root.replace(/\/+$/, '') || '/'
  const src = useMemo(() => fileSource(ref), [ref])
  const [dirs, setDirs] = useState<Record<string, DirListing>>({})
  const [git, setGit] = useState<GitInfo | null>(null)
  const asideRef = useRef<HTMLElement>(null)

  const expandedKey = pane.expanded.join('\0')
  useEffect(() => {
    let alive = true
    const load = () =>
      Promise.all(['', ...pane.expanded].map((p) => src.list(root, p).then((l) => [p, l] as const, (e: Error) => [p, { ok: false, error: errText(e) } as DirListing] as const))).then((pairs) => {
        if (!alive) return
        setDirs((prev) => {
          const next = Object.fromEntries(pairs)
          return JSON.stringify(next) === JSON.stringify(prev) ? prev : next
        })
      })
    load()
    const stop = everyVisible(load, POLL_MS)
    return () => {
      alive = false
      stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, expandedKey, src])
  useEffect(() => {
    let alive = true
    setGit(null)
    src.git(root).then((g) => alive && setGit(g), () => undefined)
    return () => {
      alive = false
    }
  }, [root, src])

  useEffect(() => {
    if (!pane.open) return
    const row = asideRef.current?.querySelector<HTMLElement>(`.tree-row[data-path="${CSS.escape(pane.open)}"]`)
    row?.scrollIntoView({ block: 'nearest' })
  }, [pane.open, dirs])

  const toggle = (path: string) => setPane((p) => p && { ...p, expanded: p.expanded.includes(path) ? p.expanded.filter((e) => e !== path && !e.startsWith(`${path}/`)) : [...p.expanded, path] })
  const openFile = (path: string) => setPane((p) => p && { ...p, open: path })
  const top = dirs['']
  const name = root.split('/').filter(Boolean).pop() ?? root
  const onMac = ref.machine === 'mac'
  const full = pane.open ? `${root === '/' ? '' : root}/${pane.open}` : root
  const treeRef = useRef<HTMLUListElement>(null)
  useFileMenu(treeRef, root, 'pane', onMac)

  const treeKeys = (e: KeyboardEvent<HTMLUListElement>) => {
    const rows = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('.tree-row')]
    const at = rows.indexOf(document.activeElement as HTMLButtonElement)
    const to = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null
    if (to === null || !rows.length) return
    e.preventDefault()
    const row = rows[Math.max(0, Math.min(rows.length - 1, to))]
    row.focus()
    if (row.dataset.file) row.click()
  }

  return (
    <aside
      ref={asideRef}
      className={`notes-files${phone ? ' is-phone' : ''}`}
      aria-label={`File pane: ${name}`}
      style={{ '--nf-width': width ? `${width}px` : undefined, '--nf-split': split ? `${split}px` : undefined } as CSSProperties}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return
        e.preventDefault()
        closeFilePane()
      }}
    >
      {!phone && <PaneResizer setWidth={setWidth} label="Resize the file pane" min={280} keep={420} />}
      <header className="nf-head">
        <Icon name="folder" size={14} />
        <span className="nf-name" title={root}>
          {name}
        </span>
        <span className={`nf-machine is-${ref.machine}`} title={onMac ? `Read from this Mac (${tildePath(root)})` : `Only on devbox, not synced to this Mac; read from devbox (${root})`}>
          {onMac ? 'Mac' : 'devbox'}
        </span>
        <span className="conv-head-spacer" />
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={!onMac}
          title={onMac ? `Open ${pane.open ?? name} in the File explorer tab` : 'File explorer reads this Mac’s files, and this one is only on devbox'}
          onClick={() => (pane.open ? openInFiles(full, root) : openFolderInFiles(root, pane.expanded))}
        >
          <Icon name="external" size={13} /> File explorer
        </button>
        <button type="button" className="icon-btn" aria-label="Close the file pane" title="Close (Esc)" onClick={closeFilePane}>
          <Icon name="close" size={14} />
        </button>
      </header>
      <div className={`nf-tree${pane.open ? '' : ' is-full'}`}>
        <ul ref={treeRef} className="tree-list" role="tree" aria-label={`Files in ${name}`} onKeyDown={treeKeys}>
          {!top && <li className="tree-note muted small">Reading…</li>}
          {top && !top.ok && <li className="tree-note small lf-error">Can’t read {tildePath(root)}: {top.error}</li>}
          {top?.ok && top.entries.length === 0 && <li className="tree-note muted small">This folder is empty.</li>}
          {top?.ok && <Entries listing={top} depth={0} dirs={dirs} expanded={pane.expanded} open={pane.open} git={git} onToggle={toggle} onOpen={openFile} />}
        </ul>
        {pane.open && <PaneResizer setWidth={setSplit} label="Resize the file tree" axis="y" flip min={60} keep={160} />}
      </div>
      {pane.open && (
        <div className="nf-view">
          <FileView key={`${ref.machine}:${full}`} root={root} path={pane.open} src={src} remote={ref.remote} onClose={() => setPane((p) => p && { ...p, open: null })} />
        </div>
      )}
    </aside>
  )
}

const LANGS: Record<string, string> = {
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  py: 'python', json: 'json', jsonl: 'json', sh: 'bash', bash: 'bash', zsh: 'bash', yml: 'yaml', yaml: 'yaml', toml: 'ini', ini: 'ini', css: 'css',
  scss: 'scss', html: 'xml', xml: 'xml', svg: 'xml', rs: 'rust', go: 'go', c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp', java: 'java', kt: 'kotlin',
  swift: 'swift', rb: 'ruby', sql: 'sql', diff: 'diff', patch: 'diff', r: 'r', lua: 'lua', php: 'php', tex: 'latex', makefile: 'makefile'
}

const langOf = (path: string) => {
  const file = path.split('/').pop()!.toLowerCase()
  return LANGS[file === 'makefile' ? 'makefile' : (file.split('.').pop() ?? '')] ?? null
}

function fenced(text: string, lang: string | null): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}${lang ?? 'plaintext'}\n${text.replace(/\n$/, '')}\n${fence}`
}

function FileView({ root, path, src, remote, onClose }: { root: string; path: string; src: ReturnType<typeof fileSource>; remote: boolean; onClose: () => void }) {
  const [content, setContent] = useState<FileContent | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let alive = true
    setContent(null)
    const load = () =>
      src.read(root, path).then(
        (c) => alive && setContent((prev) => (JSON.stringify(prev) === JSON.stringify(c) ? prev : c)),
        (e: Error) => alive && setContent({ ok: false, error: errText(e) })
      )
    load()
    const stop = everyVisible(load, POLL_MS)
    return () => {
      alive = false
      stop()
    }
  }, [root, path, src, retry])
  const full = `${root === '/' ? '' : root}/${path}`
  const dir = full.slice(0, full.lastIndexOf('/'))
  const scope = useMemo<FileRefScope>(() => ({ bases: [dir, root], where: 'pane' }), [dir, root])
  const text = content?.ok && content.kind === 'text' ? content : null
  const [storedView, setView] = usePersistentState<unknown>(MD_VIEW_KEY, 'preview')
  const view = mdView(storedView)
  const markdown = isMarkdown(path)
  const md = text && markdown && view === 'preview'
  const lang = markdown ? 'markdown' : langOf(path)
  const shown = useMemo(() => (text && !md &&text.text.length <= HIGHLIGHT_MAX ? fenced(text.text, lang) : null), [text, md, lang])
  const parts = path.split('/')
  const file = parts.pop()!

  return (
    <div className="nf-file" data-path={full}>
      <div className="nf-file-head" title={full}>
        <span className="lf-path">
          {parts.length > 0 && <span className="muted">{parts.join('/')}/</span>}
          <b>{file}</b>
        </span>
        {markdown && text && <MdViewToggle view={view} setView={setView} />}
        {content?.ok && <span className="muted small">{formatSize(content.size)}</span>}
        <button type="button" className="icon-btn" data-action="local" aria-label={`Close ${file}`} title="Close the file; the tree takes the whole pane" onClick={onClose}>
          <Icon name="close" size={13} />
        </button>
      </div>
      <div className="nf-file-body" tabIndex={0} aria-label={file}>
        {!content && <p className="lf-empty muted">Reading…</p>}
        {content && !content.ok && (
          <p className="lf-empty lf-error">
            Can’t open {file}{remote ? ' on devbox' : ''}: {content.error}{' '}
            <button type="button" className="btn btn-ghost btn-sm" data-action="local" onClick={() => setRetry((n) => n + 1)}>
              Retry
            </button>
          </p>
        )}
        {md && text && (
          <div className="nf-md">
            <FileRefScopeProvider scope={scope}>
              <MessageContent text={text.text} cwd={dir} base={root} />
            </FileRefScopeProvider>
          </div>
        )}
        {shown && <MessageContent text={shown} />}
        {text && !md && !shown && <pre className="nf-plain">{text.text}</pre>}
        {text?.truncated && <p className="muted small lf-truncated">Showing the first {formatSize(text.text.length)} of {formatSize(text.size)}.</p>}
        {content?.ok && content.kind === 'binary' && <FilePreview path={full} src={src} size={content.size} onMac={!remote} />}
      </div>
    </div>
  )
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
