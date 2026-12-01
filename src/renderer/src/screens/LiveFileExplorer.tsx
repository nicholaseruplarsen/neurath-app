import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { Icon } from '@/components/icons'
import { PhoneBack } from '@/components/PhoneBack'
import { usePhoneLayout } from '@/data/phone'
import { Mono } from '@/components/ui'
import { clearPersistent, usePersistentState } from '@/data/persist'
import { PaneResizer } from '@/components/PaneResizer'
import { rememberOpened } from '@/data/goto'
import { CodeEditor } from '@/components/LazyHeavy'
import { MessageContent } from '@/components/MessageContent'
import { MD_VIEW_KEY, isMarkdown, mdView } from '@/data/markdown-view'
import { MdViewToggle } from '@/components/MdViewToggle'
import { useScrollMemory } from '@/data/scroll'
import { tildePath } from '@/data/sessions'
import { FilePreview } from '@/components/FilePreview'
import { fileSource } from '@/data/file-refs'

const LOCAL = fileSource({ remote: false })
const DEVBOX = fileSource({ remote: true })
type Source = typeof LOCAL
import { useClosable } from '@/data/close-stack'
import type { DirListing, FileContent, FileWrite, GitInfo } from '../../../shared/files'
import { everyVisible } from '../data/visible'
import { useFileMenu } from '@/data/file-menu'
import { isTex } from '@/data/tex'
import { journalAwait, journalContent, journalPoll } from '@/data/journal'
import { lastRead, prefetchRead, readOnce } from '@/data/file-read'
import { TexSplit, type TexSync } from '@/components/TexSplit'
import { WslFolderOpen } from '@/components/WslFolderOpen'
import type { TexProblem } from '../../../shared/tex'
import { AskBar, AskPrompt } from '@/components/TexAsk'
import { useTexAsk } from '@/data/tex-ask-flow'
import { useBufferedEdit } from '@/data/file-edit'
import { dirtyOf } from '@/data/file-edit-core'

import { FileSplits } from '@/components/FileSplits'
import { DockButton, DockPanel } from '@/components/FilesDock'
import { useDockShare, useFilesDock } from '@/data/files-dock'
import { Entries } from '@/components/FileEntries'
import { FILE_DRAG_TYPE, activeOf, closePane, closeTab, dropTabEverywhere, isSplit, showTab, syncTabs, tabsOf, type SplitPlace } from '@/data/file-splits'
import { Crumbs, FileTabs } from '@/components/FileTabs'
import type { MenuItem } from '@/data/menu'

const POLL_MS = 3000

type Place = SplitPlace

export function LiveFileExplorer({ defaultRoot }:{ defaultRoot: string; onTern?: () => void }) {
  const [place, setStored] = usePersistentState<Place>('files.place', { root: null, expanded: [], open: null })
  const setPlace = useCallback((next: Place | ((p: Place) => Place)) => setStored((p) => syncTabs(typeof next === 'function' ? next(syncTabs(p)) : next)), [setStored])
  const root = place.root ?? defaultRoot
  const remote = place.machine === 'devbox' && place.root !== null
  const src = remote ? DEVBOX : LOCAL
  useEffect(() => void import('@/components/CodeEditor'), [])
  useEffect(() => {
    if (place.open && !remote) rememberOpened(`${root.replace(/\/+$/, '')}/${place.open}`)
  }, [root, place.open, remote])
  const [dirs, setDirs] = useState<Record<string, DirListing>>({})
  const git = useGit(root, src)
  const treeRef = useRef<HTMLUListElement>(null)
  useFileMenu(treeRef, root, 'explorer', !remote)
  const [pickError, setPickError] = useState<string | null>(null)
  const [trashing, setTrashing] = useState<string | null>(null)
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!(e.metaKey || e.ctrlKey) || e.key !== 'Backspace' || remote) return
    const target = e.target as HTMLElement
    if (target.closest('.cm-editor, input, textarea, [contenteditable="true"]')) return
    const row = target.closest<HTMLElement>('.tree-row[data-file]')
    const path = row?.dataset.path ?? place.open
    if (!path || typeof window.neurath.files.trash !== 'function') return
    e.preventDefault()
    if (path !== place.open) setPlace({ ...place, open: path })
    setTrashing(path)
  }

  const closed = useRef<string[]>([])
  const closeTabKept = (p: Place, id: string, f: string): Place => {
    closed.current = [...closed.current.filter((x) => x !== f), f].slice(-30)
    return closeTab(p, id, f)
  }
  useClosable(Boolean(place.open) || isSplit(place), 'pane', 'file', () => setPlace((p) => (p.open ? closeTabKept(p, activeOf(p), p.open) : isSplit(p) ? closePane(p, activeOf(p)) : p)))

  const expandedKey = place.expanded.join('\0')
  useEffect(() => {
    let alive = true
    const load = () =>
      Promise.all(['', ...place.expanded].map((p) => src.list(root, p).then((l) => [p, l] as const))).then((pairs) => {
        if (!alive) return
        setDirs((prev) => {
          const next = Object.fromEntries(pairs)
          return JSON.stringify(next) === JSON.stringify(prev) ? prev : next
        })
      }, () => undefined)
    load()
    const stop = everyVisible(load, POLL_MS)
    return () => {
      alive = false
      stop()
    }
  }, [root, expandedKey, src])

  const toggle = (path: string) =>
    setPlace((p) => ({ ...p, expanded: p.expanded.includes(path) ? p.expanded.filter((e) => e !== path && !e.startsWith(`${path}/`)) : [...p.expanded, path] }))
  const openFile = (path: string) => setPlace((p) => ({ ...p, open: path }))
  const pick = () =>
    window.neurath.files.pick().then(
      (dir) => {
        setPickError(null)
        if (dir) {
          setDirs({})
          setPlace({ root: dir === defaultRoot ? null : dir, expanded: [], open: null })
        }
      },
      (e: Error) => setPickError(e.message)
    )

  const phone = usePhoneLayout()
  const [treeW, setTreeW] = usePersistentState<number | null>('files.treeWidth', null)
  const [treeHidden, setTreeHidden] = usePersistentState<boolean>('files.treeHidden', false)
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.code === 'KeyT') {
        const f = closed.current.pop()
        if (!f) return
        e.preventDefault()
        e.stopPropagation()
        setPlace((p) => showTab(p, activeOf(p), f))
        return
      }
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'e') return
      e.preventDefault()
      setTreeHidden((h) => !h)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setTreeHidden, setPlace])
  const [dock, setDock] = useFilesDock()
  const [dockShare, setDockShare] = useDockShare()
  const docked = !phone && !!dock
  const closeFile = useCallback(() => setPlace((p) => ({ ...p, open: null })), [setPlace])
  const top = dirs['']
  const name = root.split('/').filter(Boolean).pop() ?? root
  const changed = git ? Object.keys(git.changes).length : 0

  return (
    <div className="screen screen-files screen-live-files" data-root={root} onKeyDown={onKeyDown}>
      <header className="tern-tabs drag">
        <span className="tern-tab is-active" title={remote ? `${root} on devbox` : root}>
          <Icon name="folder" size={13} /> {name}
        </span>
        <span className="muted small lf-root">
          {remote && <span className="lf-machine">devbox</span>}
          {remote ? root : tildePath(root)}
        </span>
        <span className="conv-head-spacer" />
        <button type="button" data-action="local" className="btn btn-ghost btn-sm no-drag" disabled={!place.root} onClick={() => setPlace({ root: null, expanded: [], open: null })} title={place.root ? `Open ${tildePath(defaultRoot)}` : 'Already open'}>
          Neurath
        </button>
        <WslFolderOpen
          current={remote ? root : null}
          onError={setPickError}
          onOpen={(dir) => {
            setPickError(null)
            setDirs({})
            setPlace({ root: dir, expanded: [], open: null, machine: 'devbox' })
          }}
        />
        <button type="button" className="btn btn-secondary btn-sm no-drag" onClick={pick}>
          Open folder…
        </button>
      </header>
      {pickError && (
        <div className="hxl-chat-error small" role="alert">
          {pickError}
        </div>
      )}

      {phone && place.open && <PhoneBack label={name} onBack={closeFile} />}
      <div className={`tern-body lf-body${phone ? (place.open ? ' ph-show-file' : ' ph-show-tree') : treeHidden ? ' is-tree-hidden' : ''}`} style={treeW ? ({ '--lf-tree': `${treeW}px` } as CSSProperties) : undefined}>
        <div className={`tree${docked ? ' has-dock' : ''}`} style={docked ? ({ '--hxl-panel-share': dockShare } as CSSProperties) : undefined}>
          {!phone && <PaneResizer setWidth={setTreeW} label="Resize the file tree" min={160} keep={360} />}
          {!phone && <PaneResizer setWidth={setTreeW} label="Resize the file tree" flip min={160} keep={360} />}
          <div className="tree-head">
            <Icon name="folder" size={14} /> {name}
            <span className="conv-head-spacer" />
            {!phone && <DockButton id={dock} setId={setDock} />}
          </div>
          <ul ref={treeRef} className="tree-list" role="tree" aria-label={`Files in ${name}`}>
            {!top && <li className="tree-note muted small">Reading…</li>}
            {top && !top.ok && <li className="tree-note small lf-error">Can’t read {remote ? `${root} on devbox` : tildePath(root)}: {top.error}</li>}
            {top?.ok && top.entries.length === 0 && <li className="tree-note muted small">This folder is empty.</li>}
            {top?.ok && (
              <Entries
                listing={top}
                depth={0}
                dirs={dirs}
                expanded={place.expanded}
                open={place.open}
                git={git}
                onToggle={toggle}
                onOpen={openFile}
                onPrefetch={(p) => prefetchRead(src, remote, root, p)}
                onDragFile={
                  phone
                    ? undefined
                    : (path, e) => {
                        e.dataTransfer.setData(FILE_DRAG_TYPE, path)
                        e.dataTransfer.setData('text/plain', `${root.replace(/\/$/, '')}/${path}`)
                        e.dataTransfer.effectAllowed = 'copy'
                      }
                }
              />
            )}
          </ul>
          {git && (
            <div className="tree-foot">
              <Icon name="branch" size={13} /> {git.branch ?? 'detached'}
              {changed > 0 && <span className="git-mod">{changed} changed</span>}
            </div>
          )}
          {docked && <DockPanel id={dock} onClose={() => setDock('')} onSwitch={setDock} share={dockShare} setShare={setDockShare} />}
        </div>

        <div className="lf-pane">
          {trashing && (
            <TrashConfirm
              root={root}
              path={trashing}
              onDone={(trashed) => {
                setTrashing(null)
                if (trashed) {
                  clearPersistent(`file.edit:${root}:${trashing}`)
                  setPlace((p) => dropTabEverywhere(p, trashing))
                }
              }}
            />
          )}
          <FileSplits place={place} setPlace={setPlace} single={phone}>
            {(id, file, active, split) => (
              <Viewer
                key={`${id}:${remote ? 'devbox:' : ''}${root}:${file}`}
                root={root}
                path={file}
                src={src}
                remote={remote}
                active={active}
                onAskTrash={() => file && setTrashing(file)}
                onClose={split ? () => setPlace((p) => closePane(p, id)) : undefined}
                tabs={tabsOf(place, id)}
                onTab={(f) => setPlace((p) => showTab(p, id, f))}
                onCloseTab={(f) => setPlace((p) => closeTabKept(p, id, f))}
              />
            )}
          </FileSplits>
        </div>
      </div>
    </div>
  )
}

const READ_KEY = 'files.read'

function useGit(root: string, src: Source): GitInfo | null {
  const [git, setGit] = useState<GitInfo | null>(null)
  useEffect(() => {
    let alive = true
    setGit(null)
    const load = () =>
      src.git(root).then(
        (g) => alive && setGit((prev) => (JSON.stringify(prev) === JSON.stringify(g) ? prev : g)),
        () => undefined
      )
    load()
    const stop = everyVisible(load, POLL_MS)
    return () => {
      alive = false
      stop()
    }
  }, [root, src])
  return git
}

function Viewer({ root, path, src, remote, active = true, onAskTrash, onClose, tabs, onTab, onCloseTab }: { root: string; path: string | null; src: Source; remote: boolean; active?: boolean; onAskTrash: () => void; onClose?: () => void; tabs: string[]; onTab: (path: string) => void; onCloseTab: (path: string) => void }) {
  const activeRef = useRef(active)
  activeRef.current = active
  const [content, setContent] = useState<FileContent | null>(null)
  useEffect(() => {
    const kept = path ? lastRead(remote, root, path) : undefined
    setContent((kept as FileContent | undefined) ?? null)
    if (!path) return
    let alive = true
    let first = true
    const release = journalAwait(READ_KEY)
    const load = () => {
      const t = performance.now()
      const mark = first
      first = false
      return readOnce(src, remote, root, path, mark).then(
        ({ content, ms, joined, kept, backend }) => {
          const c = content as FileContent
          if (mark) journalPoll(READ_KEY, ms, c.ok && c.kind === 'text' ? c.text.length : 0, `@${backend}${kept ? ' kept' : joined ? ' joined' : ''}${'srvMs' in c ? ` srv${c.srvMs}` : ''}`)
          if (alive) setContent((prev) => (prev === c || JSON.stringify(prev) === JSON.stringify(c) ? prev : c))
        },
        (e: Error) => {
          if (mark) (journalPoll(READ_KEY, performance.now() - t, 0, `@${remote ? 'devbox' : 'mac'}`), release())
          if (alive) setContent({ ok: false, error: e.message })
        }
      )
    }
    load()
    const stop = everyVisible(load, POLL_MS)
    return () => {
      alive = false
      release()
      stop()
    }
  }, [root, path, src, remote])
  useEffect(() => {
    if (content) journalContent(READ_KEY)
  }, [content])

  const [note, setNote] = useState<string | null>(null)
  const { edit, live, setEdit, type, flush } = useBufferedEdit(`file.edit:${root}:${path}`)
  const [saving, setSaving] = useState(false)
  const [problems, setProblems] = useState<TexProblem[]>([])
  const [version, setVersion] = useState(0)
  const text = content?.ok && content.kind === 'text' ? content : null
  const disk = text?.text
  const editable = text !== null && !text.truncated
  const dirty = edit !== null && edit.text !== edit.was
  const texAsk = useTexAsk({ root, path, remote, disk, edit, setEdit, save: () => saveRef.current(), setNote, pollMs: POLL_MS, editNow: () => live.current })
  const changedOnDisk = dirty && !texAsk.pending && disk !== undefined && disk !== edit.was
  useEffect(() => {
    if (disk === undefined || texAsk.onDisk(disk) || dirty) return
    if (edit) setEdit(null)
    setVersion((v) => v + 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disk])

  const save = (was = live.current?.was): Promise<boolean> => {
    flush()
    const now = live.current
    if (!now || !path || saving || was === undefined || now.text === was) return Promise.resolve(!dirtyOf(now))
    const sent = now.text
    setSaving(true)
    texAsk.wrote.current = sent
    return (remote ? window.neurath.call<FileWrite>('files.writeOn', 'devbox', root, path, sent, was) : window.neurath.files.write(root, path, sent, was)).then(
      (r) => {
        setSaving(false)
        if (!r.ok) return (setNote(`Not saved: ${r.error}`), false)
        setNote(`Saved at ${new Date().toLocaleTimeString()}`)
        setEdit((e) => (e && e.text !== sent ? { text: e.text, was: sent } : null))
        setContent({ ok: true, kind: 'text', text: sent, size: r.size, truncated: false })
        return true
      },
      (e: Error) => {
        setSaving(false)
        setNote(`Not saved: ${e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`)
        return false
      }
    )
  }

  const discard = () => (setEdit(null), setVersion((v) => v + 1))
  const saveRef = useRef(save)
  saveRef.current = save
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 's' || e.defaultPrevented || !activeRef.current) return
      e.preventDefault()
      saveRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const [storedView, setView] = usePersistentState<unknown>(MD_VIEW_KEY, 'preview')
  const markdown = text !== null && path !== null && isMarkdown(path)
  const view = mdView(storedView)
  const previewing = markdown && view === 'preview'
  const editor = (disk: string, sync?: TexSync) => (
    <CodeEditor
      onSync={sync?.onSync}
      jump={sync?.jump}
      marks={sync?.marks}
      onMark={sync?.onMark}
      key={`${root}:${path}`}
      path={path ?? ''}
      doc={edit?.text ?? disk}
      version={version}
      label={`Edit ${file}`}
      memoryKey={`file:${root}:${path}`}
      onChange={(t) => type(t, disk)}
      onSave={() => save()}
      problems={tex ? problems.filter((p) => p.file === full) : undefined}
      ask={tex ? texAsk.ask : undefined}
    >
      {tex && texAsk.prompt && <AskPrompt {...texAsk.prompt} />}
    </CodeEditor>
  )
  const { ref, onScroll } = useScrollMemory(`file:${root}:${path}`, text !== null && !editable && !previewing)
  const preview = useScrollMemory(`file.preview:${root}:${path}`, previewing)
  const lines = useMemo(() => (text ? text.text.replace(/\n$/, '').split('\n') : []), [text])

  const canTrash = typeof window.neurath.files.trash === 'function' && !remote
  const menu: MenuItem[] = [
    ...(editable ? [{ label: saving ? 'Saving…' : 'Save', key: '⌘S', action: 'local' as const, disabled: !dirty ? 'Nothing to save' : saving ? 'Saving now' : undefined, run: () => void save() }] : []),
    ...(editable ? [{ label: 'Discard changes', action: 'local' as const, disabled: dirty ? undefined : 'Nothing to discard', run: discard }] : []),
    ...(content?.ok && path
      ? [
          {
            label: 'Save a copy…',
            action: 'local' as const,
            disabled: remote ? 'Save a copy works for files on this Mac; this one is on devbox' : undefined,
            run: () =>
              window.neurath.files.saveCopy(root, path).then(
                (to) => to && setNote(`Saved a copy to ${to}`),
                (e: Error) => setNote(`Couldn’t save a copy: ${e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`)
              )
          },
          { label: '', separator: true },
          {
            label: 'Move to Trash…',
            action: 'local' as const,
            danger: true,
            disabled: remote ? 'Files on devbox can’t be moved to the Mac’s Trash from here' : canTrash ? undefined : 'This window’s app is older than Move to Trash',
            run: onAskTrash
          }
        ]
      : []),
    ...(onClose ? [{ label: '', separator: true }, { label: 'Close this split', action: 'local' as const, run: onClose }] : [])
  ]
  const strip = <FileTabs tabs={tabs} active={path} dirty={dirty} root={root} onPick={onTab} onClose={onCloseTab} menu={menu} />
  if (!path)
    return (
      <div className="editor lf-viewer">
        {(tabs.length > 0 || onClose) && strip}
        <div className="lf-empty lf-choose muted">
          Choose a file on the left to open it here, drag one onto an edge to split, or press <kbd>{navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+'}P</kbd> to go to any file on this Mac.
        </div>
      </div>
    )

  const parts = path.split('/')
  const file = parts.pop()!
  const full = `${root.replace(/\/$/, '')}/${path}`
  const tex = editable && isTex(path)
  const head = (
    <>
      {strip}
      <Crumbs path={path}>
        {markdown && <MdViewToggle view={view} setView={setView} />}
        <span className="muted" title={content?.ok ? `${formatSize(content.size)}${text ? ` · ${lines.length} lines` : ''}` : undefined}>
          {saving ? 'Saving…' : text && !editable ? 'Read-only: only the first part is shown' : ''}
        </span>
      </Crumbs>
      {note && (
        <p className="lf-saved small" role="status">
          {note}
        </p>
      )}
      {changedOnDisk && (
        <div className="lf-conflict small" role="alert">
          <span>{file} changed on disk since you started editing it.</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setEdit(null)
              setVersion((v) => v + 1)
            }}
          >
            Reload from disk
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => save(disk)} title="Replace what is on disk with your version">
            Keep mine and save
          </button>
        </div>
      )}
      {tex && <AskBar {...texAsk.bar} />}
    </>
  )
  if (tex && !previewing && disk !== undefined)
    return (
      <div className="editor lf-viewer is-tex" data-path={path} data-dirty={dirty || undefined}>
        <TexSplit file={full} machine={remote ? 'devbox' : undefined} src={src} disk={disk} onProblems={setProblems}>
          {(sync) => (
            <>
              {head}
              {editor(disk, sync)}
            </>
          )}
        </TexSplit>
      </div>
    )
  return (
    <div className="editor lf-viewer" data-path={path} data-dirty={dirty || undefined}>
      {head}
      {!content && <div className="lf-empty muted">Reading…</div>}
      {content && !content.ok && content.error === 'not found' && (
        <div className="lf-empty lf-error lf-missing">
          {path} isn’t in {tildePath(root)} any more. It may have been moved or deleted, or its worktree removed.
        </div>
      )}
      {content && !content.ok && content.error !== 'not found' && <div className="lf-empty lf-error">Can’t open {path}: {content.error}</div>}
      {content?.ok && content.kind === 'binary' && <FilePreview path={full} src={src} size={content.size} onMac={!remote} />}
      {previewing && text && (
        <div className="lf-md" ref={preview.ref} onScroll={preview.onScroll} tabIndex={0} aria-label={`${file}, rendered`}>
          <div className="lf-md-doc">
            <MessageContent text={edit?.text ?? text.text} cwd={`${root.replace(/\/+$/, '')}${parts.length ? `/${parts.join('/')}` : ''}`} base={root.replace(/\/+$/, '')} />
          </div>
          {text.truncated && <p className="muted small lf-truncated">Showing the first {formatSize(text.text.length)} of {formatSize(text.size)}.</p>}
        </div>
      )}
      {!previewing && editable && disk !== undefined && editor(disk)}
      {text && !editable && !previewing && (
        <div className="code lf-code" ref={ref} onScroll={onScroll}>
          <pre className="code-gutter lf-gutter" aria-hidden>
            {lines.map((_, i) => i + 1).join('\n')}
          </pre>
          <pre className="code-text lf-text">{lines.join('\n')}</pre>
          <p className="muted small lf-truncated">
            Showing the first {formatSize(text.text.length)} of <Mono>{formatSize(text.size)}</Mono>.
          </p>
        </div>
      )}
    </div>
  )
}

function TrashConfirm({ root, path, onDone }: { root: string; path: string; onDone: (trashed: boolean) => void }) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const name = path.split('/').pop()
  return (
    <div className="lf-trash small" role="alertdialog" aria-label={`Move ${name} to the Trash`}>
      <span>
        Move <b>{name}</b> to the Trash? You can put it back from the Trash in Finder.
      </span>
      {error && <span className="lf-error">{error}</span>}
      <button
        type="button"
        className="btn btn-primary btn-sm"
        autoFocus
        disabled={busy}
        onClick={() => {
          setBusy(true)
          window.neurath.files.trash(root, path).then(
            () => onDone(true),
            (e: Error) => {
              setBusy(false)
              setError(`Couldn’t: ${e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`)
            }
          )
        }}
      >
        Move to Trash
      </button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => onDone(false)}>
        Cancel
      </button>
    </div>
  )
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
