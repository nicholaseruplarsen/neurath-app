import { ClaudeWorking } from './ClaudeWorking'
import { RunningOutput } from './RunningCalls'
import { toolIcon } from '@/data/tool-icons'
import { tintClass } from '@/data/tints'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useExpand } from '@/data/expand'
import { Icon } from '@/components/icons'
import { Ticking } from '@/components/Ticking'
import { CopyButton } from '@/components/MessageContent'
import { formatToolText } from '@/data/markdown'
import { usePersistentState } from '@/data/persist'
import { openInFiles, resolvePath } from '@/data/open-file'
import { clockTime } from '@/data/sessions'
import type { ItemPlace, ToolItem } from '../../../shared/sessions'
import type { Reveal } from '@/data/reveal'
import { diffStat, type ToolFile, type ToolHunk, type ToolView } from '../../../shared/tools'
import { toolState, type Execution, type ToolState } from '@/data/tool-runs'
import { neurathTool, openTool } from '@/data/tools'

export type { Execution, ToolState } from '@/data/tool-runs'

export function ToolActivity({
  item,
  execution,
  memoryKey,
  clipped,
  loadFull,
  reveal,
  showFull,
  cost
}: {
  item: ToolItem
  execution: Execution
  memoryKey?: string
  clipped?: ItemPlace['clipped']
  loadFull?: () => Promise<ToolItem>
  reveal?: Reveal | null
  showFull?: () => void
  cost?: ReactNode
}) {
  if (typeof item.name !== 'string') item = { ...item, name: '' }
  const key = memoryKey ?? `${item.time}:${item.name}`
  const [open, setOpen] = usePersistentState(`tool-row.${key}.open`, false)
  const rootRef = useRef<HTMLDivElement>(null)
  const clipRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const expand = useExpand(open, rootRef, clipRef, bodyRef)
  const toggle = () => {
    expand.before()
    setOpen(!open)
  }
  useEffect(() => {
    if (reveal) setOpen(true)
  }, [reveal?.seq])
  const state = toolState(item, execution)
  const [mountedState] = useState(state)
  const view = item.view ?? { kind: 'other' as const }
  const files = view.files?.filter((f) => f.path) ?? []
  const failure = state === 'error' ? lastLine(item.output) : ''
  const phrased = summaryPhrases(view, item.name) !== null
  const entry = neurathTool(item.name)
  const took = tookMs(item)
  const bodyId = `tool-body-${key.replace(/[^\w-]/g, '_')}`

  return (
    <div ref={rootRef} className={`t-tool t-tool-${item.status}`} data-state={state} data-tool={item.name}>
      <div className="t-tool-row" onClick={(e) => !(e.target as Element).closest('a, button') && toggle()}>
        {entry && !phrased ? (
          <>
            <button type="button" className="t-tool-toggle" aria-expanded={open} aria-controls={bodyId} onClick={toggle} title={open ? 'Hide details' : 'Show details'} aria-label={`${open ? 'Hide' : 'Show'} details of ${entry}`}>
              <StatusMark key={state} state={state} changed={state !== mountedState} tool={item.name} />
            </button>
            <span className="t-tool-summary">
              <a className="t-tool-name t-tool-entry" href="#/tools" onClick={(e) => { e.preventDefault(); openTool(entry) }} title={`Open ${entry} on the Tools screen: what it does, its calls, failures and times`}>
                {toolName(item.name)}
              </a>
              {view.subject && <span className="t-tool-subject"> {view.subject}</span>}
            </span>
          </>
        ) : (
          <button type="button" className="t-tool-toggle" aria-expanded={open} aria-controls={bodyId} onClick={toggle} title={open ? 'Hide details' : 'Show details'}>
            <StatusMark key={state} state={state} changed={state !== mountedState} tool={item.name} />
            <span className="t-tool-summary">
              <Summary view={view} name={item.name} state={state} hasFiles={files.length > 0} />
            </span>
          </button>
        )}
        {files.length > 0 && <FileLinks files={files} cwd={item.cwd} />}
        {view.kind === 'edit' && <DiffStat files={files} confirmed={state === 'ok'} />}
        {state === 'running' && item.writing !== undefined ? (
          <span className="t-tool-elapsed t-tool-writing" role="status" title="The model is still writing this call’s input; it runs once that is done">
            Writing input… {chars(item.writing)}
          </span>
        ) : (
          state === 'running' && <Elapsed since={item.time} />
        )}
        {(state === 'ok' || state === 'error') && took !== null && (
          <span className="t-tool-elapsed" title="How long the call took">
            in {duration(took)}
          </span>
        )}
        {state === 'error' && (
          <span className="t-tool-flag t-tool-flag-error" title={failure || 'The call returned an error'}>
            {phrased ? failure : `Failed${failure ? `: ${failure}` : ''}`}
          </span>
        )}
        {state === 'stopped' && <span className="t-tool-flag" title="The session stopped before this call returned a result">No result</span>}
        {state === 'awaiting' && (
          <span className="t-tool-flag" title="The log has this call but no result yet. Neurath only reads this session, so it can’t tell whether the call is still running.">
            Awaiting result
          </span>
        )}
        {cost}
        <span className="t-tool-chevron" aria-hidden>
          <Icon name="chevronRight" size={12} />
        </span>
      </div>
      {(state === 'running' || state === 'awaiting') && <RunningOutput id={item.id} />}
      {expand.shown && (
        <div ref={clipRef} className={`t-tool-clip${expand.closing ? ' is-closing' : ''}`} inert={expand.closing || undefined}>
          <div ref={bodyRef} className="t-tool-body" id={bodyId}>
            <Body item={item} view={view} files={files} state={state} memoryKey={key} clipped={clipped} loadFull={loadFull} reveal={reveal} showFull={showFull} />
          </div>
        </div>
      )}
    </div>
  )
}

function StatusMark({ state, changed, tool }: { state: ToolState; changed: boolean; tool: string }) {
  const cls = `t-tool-mark${changed ? ' is-changed' : ''}`
  if (state === 'running') return <ClaudeWorking activity="think" label="Running" />
  if (state === 'error') return <span className={`${cls} t-tool-mark-error`} role="img" aria-label="Failed"><Icon name="alert" size={12} /></span>
  if (state === 'stopped') return <span className={`${cls} t-tool-mark-stopped`} role="img" aria-label="Interrupted: no result" title="Interrupted: the session stopped before this call returned a result"><Icon name="pause" size={12} /></span>
  if (state === 'awaiting') return <span className={`${cls} t-tool-mark-awaiting`} role="img" aria-label="Awaiting result" />
  return <span className={`${cls} t-tool-mark-ok ${tintClass(toolIcon(tool))}`} role="img" aria-label="Completed"><Icon name={toolIcon(tool)} size={12} /></span>
}

type Phrases = [string, string, string, string]

const FILE_PHRASES: Record<ToolFile['action'], Phrases> = {
  edit: ['Edited', 'Editing', 'Edit failed', 'Edit requested'],
  write: ['Wrote', 'Writing', 'Write failed', 'Write requested'],
  add: ['Created', 'Creating', 'Create failed', 'Create requested'],
  delete: ['Deleted', 'Deleting', 'Delete failed', 'Delete requested'],
  read: ['Read', 'Reading', 'Read failed', 'Read requested']
}

function summaryPhrases(view: ToolView, name: string): Phrases | null {
  switch (view.kind) {
    case 'shell':
      return view.description || !view.command ? null : ['Ran', 'Running', 'Command failed:', 'Requested']
    case 'edit':
    case 'read': {
      if (!view.files?.some((f) => f.path)) return null
      const actions = new Set(view.files.map((f) => f.action))
      return FILE_PHRASES[actions.size === 1 ? [...actions][0] : 'edit']
    }
    case 'search':
      return view.subject ? ['Searched for', 'Searching for', 'Search failed for', 'Search requested for'] : null
    case 'web':
      if (!view.subject) return null
      return name === 'WebSearch'
        ? ['Searched the web for', 'Searching the web for', 'Web search failed for', 'Web search requested for']
        : ['Fetched', 'Fetching', 'Fetch failed for', 'Fetch requested for']
    case 'agent':
      return ['Delegated', 'Delegating', 'Delegation failed', 'Delegation requested']
    case 'todo':
      return ['Updated the to-do list', 'Updating the to-do list', 'To-do update failed', 'To-do update requested']
  }
  return null
}

const phraseIndex = (state: ToolState) => (state === 'ok' ? 0 : state === 'running' ? 1 : state === 'error' ? 2 : 3)

function Summary({ view, name, state, hasFiles }: { view: ToolView; name: string; state: ToolState; hasFiles: boolean }) {
  const phrases = summaryPhrases(view, name)
  const verb = phrases?.[phraseIndex(state)]
  if (view.kind === 'shell' && view.description) return <>{view.description}</>
  if (verb) {
    switch (view.kind) {
      case 'shell':
        return <>{verb} <code>{firstLine(view.command ?? '')}</code></>
      case 'edit':
      case 'read':
        if (hasFiles) return <>{verb}</>
        break
      case 'search':
        return <>{verb} <code>{view.subject}</code></>
      case 'web':
        return <>{verb} <span className="t-tool-subject">{view.subject}</span></>
      case 'agent':
        return <>{verb}{view.description ? `: ${view.description}` : ''}</>
      case 'todo':
        return <>{verb}</>
    }
  }
  return (
    <>
      <span className="t-tool-name">{toolName(name)}</span>
      {view.subject && <span className="t-tool-subject"> {view.subject}</span>}
    </>
  )
}

export function ToolSummary({ item, state }: { item: ToolItem; state: ToolState }) {
  const view = item.view ?? { kind: 'other' as const }
  const files = view.files?.filter((f) => f.path) ?? []
  return (
    <>
      <Summary view={view} name={item.name} state={state} hasFiles={files.length > 0} />
      {files.length > 0 && (view.kind === 'edit' || view.kind === 'read') && <code> {shortPath(files[0].path, item.cwd)}</code>}
    </>
  )
}

const chars = (n: number) => (n < 1000 ? `${n} chars` : `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k chars`)

const toolName = (name: string) => name.replace(/^mcp__/, '').replace(/__|\./g, ' ')

function firstLine(s: string): string {
  const lines = s.trim().split('\n')
  return lines.length > 1 ? `${lines[0]} …` : lines[0]
}

function lastLine(s: string): string {
  const line = s.trim().split('\n').filter((l) => l.trim() && !/^(Process exited with code|Exit code:?) \d+$/.test(l.trim())).pop() ?? ''
  return line.length > 120 ? `${line.slice(0, 119)}…` : line
}

const base = (p: string) => p.replace(/\/$/, '').split('/').pop() || p

function shortPath(path: string, cwd?: string | null): string {
  const root = cwd?.replace(/\/$/, '')
  if (root && path.startsWith(`${root}/`)) return path.slice(root.length + 1)
  return path.replace(/^\/Users\/[^/]+/, '~')
}

function FileLinks({ files, cwd }: { files: ToolFile[]; cwd?: string | null }) {
  const shown = files.slice(0, 3)
  return (
    <span className="t-tool-files">
      {shown.map((f, i) => (
        <FileLink key={`${f.path}:${i}`} path={f.to ?? f.path} cwd={cwd} />
      ))}
      {files.length > shown.length && <span className="t-tool-more">+{files.length - shown.length} more</span>}
    </span>
  )
}

export function FileLink({ path, cwd, full = false }: { path: string; cwd?: string | null; full?: boolean }) {
  const abs = resolvePath(path, cwd)
  const label = full ? shortPath(abs ?? path, cwd) : base(path)
  if (!abs)
    return (
      <span className="t-file t-file-off" title={`${path}: the folder this call ran in is unknown, so this path can't be opened`}>
        {label}
      </span>
    )
  return (
    <a
      className="t-file"
      href="#/files"
      title={`Open ${abs} in File explorer`}
      onClick={(e) => {
        e.preventDefault()
        openInFiles(abs, cwd)
      }}
    >
      {label}
    </a>
  )
}

function DiffStat({ files, confirmed }: { files: ToolFile[]; confirmed: boolean }) {
  const { added, removed } = diffStat(files)
  if (!added && !removed) return null
  return (
    <span
      className="t-tool-stat"
      aria-label={`${added} lines added, ${removed} removed${confirmed ? '' : ', proposed, not confirmed as applied'}`}
      title={confirmed ? undefined : 'Proposed in the call; not confirmed as applied'}
    >
      {!confirmed && <span className="t-tool-proposed">proposed</span>}
      {added > 0 && <span className="t-add">+{added}</span>}
      {removed > 0 && <span className="t-del">−{removed}</span>}
    </span>
  )
}

export function Elapsed({ since }: { since: string | null }) {
  const start = since ? Date.parse(since) : NaN
  if (Number.isNaN(start)) return null
  return <Ticking className="t-tool-elapsed" text={(now) => duration(Math.max(0, now - start), false)} />
}

function tookMs(item: ToolItem): number | null {
  const ms = item.time && item.ended ? Date.parse(item.ended) - Date.parse(item.time) : NaN
  return Number.isNaN(ms) || ms < 0 ? null : ms
}

function duration(ms: number, precise = true): string {
  const s = Math.floor(ms / 1000)
  if (precise && s < 10) return `${(ms / 1000).toFixed(1)}s`
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
}

function Body({
  item,
  view,
  files,
  state,
  memoryKey,
  clipped,
  loadFull,
  reveal,
  showFull
}: {
  item: ToolItem
  view: ToolView
  files: ToolFile[]
  state: ToolState
  memoryKey: string
  clipped?: ItemPlace['clipped']
  loadFull?: () => Promise<ToolItem>
  reveal?: Reveal | null
  showFull?: () => void
}) {
  const showOutput = view.kind !== 'edit' || state === 'error'
  const revealOutput = reveal?.field === 'output' ? reveal : null
  const [loadError, setLoadError] = useState<string | null>(null)
  const diffLeftOut = view.kind === 'edit' && !!clipped && files.some((f) => !f.hunks && f.content === undefined)
  useEffect(() => {
    if (diffLeftOut && showFull) showFull()
  }, [diffLeftOut])
  return (
    <>
      {clipped && clipped.field !== 'raw' && loadFull && (
        <div className="t-clipped">
          <span>
            The {clipped.field === 'output' ? 'output' : 'arguments'} {clipped.field === 'output' ? 'is' : 'are'} {clipped.chars.toLocaleString()} characters; only the start is shown. Copy includes all of it.
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => (showFull ? showFull() : loadFull().then(() => setLoadError(null), (e: Error) => setLoadError(e.message)))}>
            Load all of it
          </button>
          {loadError && <span className="t-clipped-error">{loadError}</span>}
        </div>
      )}
      {view.kind === 'shell' && view.command && (
        <Terminal command={view.command} output={showOutput ? item.output : ''} state={state} memoryKey={memoryKey} getOutput={loadFull && (() => loadFull().then((t) => t.output))} reveal={revealOutput} />
      )}
      {view.kind === 'edit' && files.map((f, i) => <FileDiff key={`${f.path}:${i}`} file={f} cwd={item.cwd} state={state} memoryKey={`${memoryKey}.${i}`} />)}
      {view.kind !== 'shell' && showOutput && (item.output || state === 'running') && (
        <Output text={item.output} state={state} memoryKey={memoryKey} getText={loadFull && (() => loadFull().then((t) => t.output))} reveal={revealOutput} writing={item.writing} />
      )}
      <Details item={item} getArgs={loadFull && (() => loadFull().then((t) => t.args))} />
    </>
  )
}

function Terminal({
  command,
  output,
  state,
  memoryKey,
  getOutput,
  reveal
}: {
  command: string
  output: string
  state: ToolState
  memoryKey: string
  getOutput?: () => Promise<string>
  reveal?: Reveal | null
}) {
  return (
    <div className="t-term">
      <div className="t-term-cmd">
        <pre className="t-term-code">
          <code>{highlightShell(command)}</code>
        </pre>
        <CopyButton text={command} label="Copy command" icon />
      </div>
      {(output || state === 'running') && <Output text={output} state={state} memoryKey={memoryKey} inTerminal getText={getOutput} reveal={reveal} />}
    </div>
  )
}

const OUTPUT_LINES = 12

function Output({
  text,
  state,
  memoryKey,
  inTerminal = false,
  getText,
  reveal,
  writing
}: {
  text: string
  state: ToolState
  memoryKey: string
  inTerminal?: boolean
  getText?: () => Promise<string>
  reveal?: Reveal | null
  writing?: number
}) {
  const [more, setMore] = usePersistentState(`tool-row.${memoryKey}.more`, false)
  const shown = formatToolText(text)
  const lines = shown.split('\n')
  const long = lines.length > OUTPUT_LINES + 2
  useEffect(() => {
    if (reveal && long && !more && reveal.end > lines.slice(0, OUTPUT_LINES).join('\n').length) setMore(true)
  }, [reveal?.seq, long])
  return (
    <div className={`t-out${inTerminal ? ' t-out-term' : ''}${state === 'error' ? ' t-out-error' : ''}`}>
      {text ? (
        <>
          <CopyButton text={text} getText={getText} label="Copy output" icon />
          <pre className={`t-out-text${long && !more ? ' is-clipped' : ''}`}>{long && !more ? lines.slice(0, OUTPUT_LINES).join('\n') : shown}</pre>
          {long && (
            <button type="button" className="t-out-more" onClick={() => setMore((v) => !v)}>
              {more ? 'Show less' : `Show ${lines.length - OUTPUT_LINES} more lines`}
            </button>
          )}
        </>
      ) : (
        <p className="t-out-wait">{writing !== undefined && state === 'running' ? `Writing input… ${chars(writing)}` : state === 'running' ? 'Running…' : 'No output yet'}</p>
      )}
    </div>
  )
}

const PROPOSED: Partial<Record<ToolState, string>> = {
  error: 'Attempted change · not applied',
  running: 'Proposed change · not applied yet',
  awaiting: 'Proposed change · no result yet',
  stopped: 'Proposed change · no result'
}

export function FileDiff({ file, cwd, state, memoryKey }: { file: ToolFile; cwd?: string | null; state: ToolState; memoryKey: string }) {
  const [more, setMore] = usePersistentState(`tool-row.${memoryKey}.more`, false)
  const rows = diffRows(file)
  const long = rows.length > 40
  const shown = long && !more ? rows.slice(0, 30) : rows
  const original = file.content ?? (file.hunks ?? []).flatMap((h) => h.lines).join('\n')
  return (
    <div className="t-diff">
      <div className="t-diff-head">
        <FileLink path={file.to ?? file.path} cwd={cwd} full />
        {file.to && <span className="muted small">moved from {file.path}</span>}
        {file.action === 'delete' && <span className="muted small">{state === 'ok' ? 'deleted' : 'delete requested'}</span>}
        {PROPOSED[state] && <span className="t-diff-label">{PROPOSED[state]}</span>}
        <span className="conv-head-spacer" />
        {original && <CopyButton text={original} label={file.content ? 'Copy content' : 'Copy diff'} icon />}
      </div>
      {shown.length > 0 && (
        <pre className="t-diff-body">
          {shown.map((r, i) =>
            r.gap ? (
              <span key={i} className="t-diff-gap">
                {r.text}
              </span>
            ) : (
              <span key={i} className={`t-diff-line t-diff-${r.sign === '+' ? 'add' : r.sign === '-' ? 'del' : 'ctx'}`}>
                <span className="t-diff-num" aria-hidden>
                  {r.num ?? ''}
                </span>
                <span className="t-diff-sign" aria-hidden>
                  {r.sign}
                </span>
                {r.text || ' '}
              </span>
            )
          )}
        </pre>
      )}
      {long && (
        <button type="button" className="t-out-more" onClick={() => setMore((v) => !v)}>
          {more ? 'Show less' : `Show ${rows.length - shown.length} more lines`}
        </button>
      )}
    </div>
  )
}

interface DiffRow {
  sign?: string
  num?: number
  text: string
  gap?: boolean
}

function diffRows(file: ToolFile): DiffRow[] {
  if (file.hunks?.length) return file.hunks.flatMap((h, i) => hunkRows(h, i > 0))
  if (file.content) return file.content.split('\n').map((text, i) => ({ sign: '+', num: i + 1, text }))
  return []
}

function hunkRows(h: ToolHunk, gap: boolean): DiffRow[] {
  let n = h.newStart
  let o = h.oldStart
  const rows: DiffRow[] = gap ? [{ gap: true, text: h.newStart ? `@@ line ${h.newStart}` : '⋯' }] : []
  for (const line of h.lines) {
    const sign = line[0] === '+' || line[0] === '-' ? line[0] : ' '
    rows.push({ sign, num: sign === '-' ? o || undefined : n || undefined, text: line.slice(1) })
    if (sign !== '+' && o) o++
    if (sign !== '-' && n) n++
  }
  return rows
}

function Details({ item, getArgs }: { item: ToolItem; getArgs?: () => Promise<string> }) {
  const [open, setOpen] = useState(false)
  const took = tookMs(item)
  return (
    <div className="t-tool-details">
      <div className="t-tool-meta">
        <button type="button" className="t-out-more" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? 'Hide raw arguments' : 'Raw arguments'}
        </button>
        <span className="muted">
          {item.name}
          {item.time && ` · ${clockTime(item.time)}`}
          {took !== null && ` · took ${duration(took)}`}
        </span>
        {item.cwd && (
          <span className="muted t-tool-cwd" title={item.cwd}>
            in {item.cwd.replace(/^\/Users\/[^/]+/, '~')}
          </span>
        )}
      </div>
      {open && (
        <div className="t-raw">
          <CopyButton text={item.args} getText={getArgs} label="Copy arguments" icon />
          <pre>{formatToolText(item.args)}</pre>
        </div>
      )}
    </div>
  )
}

const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'until', 'do', 'done', 'case', 'esac', 'in', 'function', 'select'])
const PREFIXES = new Set(['sudo', 'env', 'time', 'xargs', 'exec', 'nohup', 'then', 'else', 'do', 'command', 'builtin'])
const TOKEN = /(\s+)|(#[^\n]*)|('[^']*'?)|("(?:[^"\\]|\\.)*"?)|(\$\{[^}]*\}?|\$\w+|\$[?#@*!$0-9])|(&&|\|\||;;|\$\(|[0-9]?>>?&?[0-9]?|<<?<?|[|;&()`])|([^\s|;&<>()'"`$]+|\$)/g

function highlightShell(src: string): ReactNode[] {
  const out: ReactNode[] = []
  let atCommand = true
  let m: RegExpExecArray | null
  TOKEN.lastIndex = 0
  let k = 0
  while ((m = TOKEN.exec(src))) {
    const [t, space, comment, single, double, variable, op, word] = m
    if (space) {
      if (space.includes('\n')) atCommand = true
      out.push(space)
      continue
    }
    const cls = comment
      ? 'cmt'
      : single || double
        ? 'str'
        : variable
          ? 'var'
          : op
            ? 'op'
            : KEYWORDS.has(word) && atCommand
              ? 'kw'
              : atCommand && !/=/.test(word)
                ? 'cmd'
                : word.startsWith('-')
                  ? 'flag'
                  : null
    if (op) atCommand = op !== ')' && !/[<>]/.test(op)
    else if (word) atCommand = (atCommand && /=/.test(word)) || PREFIXES.has(word) || (KEYWORDS.has(word) && word !== 'in' && atCommand)
    else if (!comment) atCommand = false
    out.push(cls ? <span key={k++} className={`sh-${cls}`}>{t}</span> : t)
  }
  return out
}
