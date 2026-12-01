import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ProjectMark } from '@/components/ProjectMark'
import { ChannelComposer } from '@/components/ChannelComposer'
import { ProjectComposer } from '@/components/ProjectComposer'
import { MessageContent } from '@/components/MessageContent'
import { Icon } from '@/components/icons'
import { PaneResizer } from '@/components/PaneResizer'
import { Chip, ProviderIcon } from '@/components/ui'
import { cloudNote, projectColor, projectThreads, useProjects, type ClaudeProject } from '@/data/projects'
import type { CloudStatus } from '../../../shared/sessions'
import { usePersistentState } from '@/data/persist'
import { usePolled } from '@/data/polled'
import type { HubView } from '../../../shared/hub'
import { HubBoard } from '@/components/HubBoard'
import { useFollowBottom } from '@/data/follow-bottom'
import { recentlyUpdated, relativeTime, sessionHash } from '@/data/sessions'
import { useChannelImage } from '@/data/channel-images'
import { STATE_LABEL, boundSession, checklistSteps, prefetchThread, threadGroups, threadName, useChannel, useChannelThread, type ChannelMessage, type ChannelThread } from '@/data/channels'

const Threads = createContext<{ project: string; threads: Map<string, ChannelThread>; open: (id: string) => void } | null>(null)

export function Project({ id }: { id: string }) {
  const result = useProjects()
  if (!result) return <div className="screen"><p className="convs-empty muted">Reading the Claude app’s projects…</p></div>
  if (!result.ok)
    return (
      <div className="screen">
        <p className="convs-empty muted">Can’t read the Claude app’s projects: {result.reason}</p>
      </div>
    )
  const project = result.projects.find((p) => p.id === id)
  if (!project)
    return (
      <div className="screen">
        <p className="convs-empty muted">No project with id {id} in the Claude app’s snapshot.</p>
      </div>
    )
  return <ProjectChat project={project} cloud={result.cloud} />
}

function ProjectChat({ project, cloud }: { project: ClaudeProject; cloud: CloudStatus }) {
  const channel = useChannel(project.id)
  const view = channel.value
  const [panel, setPanel] = usePersistentState('project.panel', true)
  const [panelOpening, setPanelOpening] = useState(false)
  const [panelWidth, setPanelWidth] = usePersistentState<number | null>('project.panel.width', null)
  const [wide, setWide] = useState(false)
  const [open, setOpen] = usePersistentState<string | null>(`project.thread:${project.id}`, null)
  const threads = view?.ok ? view.threads : []
  const show = useCallback(
    (thread: string) => {
      setOpen(thread)
      setPanel(true)
    },
    [setOpen, setPanel]
  )
  const known = new Map(threads.map((t) => [t.id, t]))
  return (
    <Threads.Provider value={{ project: project.id, threads: known, open: show }}>
    <div className={`screen screen-project-chat${panel ? ' with-panel' : ''}${panel && panelWidth ? ' has-width' : ''}${panel && wide && open ? ' is-wide' : ''}`} style={{ ...(panelWidth ? { '--pc-panel-w': `${panelWidth}px` } : {}), '--project-tone-light': projectColor(project.color, 'light') ?? 'var(--text-muted)', '--project-tone-dark': projectColor(project.color, 'dark') ?? 'var(--text-muted)' } as CSSProperties}>
      <section className="pc-main">
        <header className="conv-head drag">
          <span className="crumb-current">
            <ProjectMark project={project} size={18} />
            {project.name}
          </span>
          <span className="conv-head-spacer" />
          {view?.ok && view.source === 'log' && (
            <span title={`The Claude API couldn’t be read (${view.note}), so this is rebuilt from the coordinator’s log.`}>
              <Chip tone="warning">From the coordinator’s log</Chip>
            </span>
          )}
          <button type="button" className={`btn btn-ghost btn-sm pc-panel-toggle${panel ? ' is-on' : ''}`} aria-pressed={panel} onClick={() => (setPanelOpening(!panel), setPanel(!panel))} title={panel ? 'Hide the threads' : `Show the threads (${threads.length})`}>
            <Icon name="overview" size={14} />
            Overview
          </button>
        </header>
        <Timeline project={project} view={view} error={channel.error} onOpen={show} />
        <ChannelComposer project={project.id} replyTo={null} placeholder="Ask Claude a question or start a task…" onSent={() => void channel.reload()} />
      </section>
      {panel && (
        <aside className={`pc-panel${panelOpening ? ' is-opening' : ''}`} aria-label="Threads">
          <PaneResizer setWidth={setPanelWidth} label="Resize the threads panel" />
          {open ? (
            <ThreadPane
              key={open}
              project={project}
              root={open}
              known={threads.find((t) => t.id === open) ?? null}
              knownRoot={view?.ok ? (view.messages.find((m) => m.id === open) ?? null) : null}
              timeline={view?.ok ? view.messages : []}
              wide={wide}
              onWide={setWide}
              onBack={() => setOpen(null)}
              onClose={() => setPanel(false)}
            />
          ) : (
            <ThreadList project={project} cloud={cloud} threads={threads} messages={view?.ok ? view.messages : []} loading={!view} onOpen={setOpen} onClose={() => setPanel(false)} />
          )}
        </aside>
      )}
    </div>
    </Threads.Provider>
  )
}

function ThreadLink({ id, label }: { id: string; label: ReactNode }) {
  const ctx = useContext(Threads)
  if (!ctx) return <span>{label}</span>
  const t = ctx.threads.get(id)
  return (
    <button type="button" className="pc-inline-thread" data-thread-link={id} onClick={() => ctx.open(id)} onMouseEnter={() => prefetchThread(ctx.project, id)} title="Open this thread">
      <StateDot state={t?.state ?? 'idle'} />
      {label}
    </button>
  )
}

const threadLink = (id: string, label: ReactNode) => <ThreadLink id={id} label={label} />

function Timeline({ project, view, error, onOpen }: { project: ClaudeProject; view: ReturnType<typeof useChannel>['value']; error: string | null; onOpen: (thread: string) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const count = view?.ok ? view.messages.length : 0
  const stuck = useRef(true)
  useLayoutEffect(() => {
    const el = ref.current
    if (el && stuck.current) el.scrollTop = el.scrollHeight
  }, [count])
  if (!view)
    return (
      <div className="transcript pc-timeline">
        <p className="convs-empty muted">{error ? `Can’t read this project: ${error}` : 'Reading the project chat…'}</p>
      </div>
    )
  if (!view.ok)
    return (
      <div className="transcript pc-timeline">
        <p className="convs-empty muted" role="alert">
          Can’t read this project’s chat: {view.reason}
        </p>
      </div>
    )
  const titles = new Map(view.threads.map((t) => [t.id, t]))
  const byId = new Map(view.messages.map((m) => [m.id, m]))
  return (
    <div
      className="transcript pc-timeline"
      ref={ref}
      onScroll={(e) => {
        const el = e.currentTarget
        stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
      }}
    >
      {!view.messages.length && <p className="convs-empty muted">Nothing in {project.name}’s chat yet. Ask Claude something below to start it.</p>}
      {view.messages.map((m) =>
        m.status ? null : (
          <ChatMessage key={m.id} m={m} linked={m.link ? (titles.get(m.link) ?? null) : null} linkedRoot={m.link ? (byId.get(m.link) ?? null) : null} onOpen={onOpen} />
        )
      )}
    </div>
  )
}

function ChatMessage({ m, linked, linkedRoot, onOpen }: { m: ChannelMessage; linked?: ChannelThread | null; linkedRoot?: ChannelMessage | null; onOpen?: (thread: string) => void }) {
  const ctx = useContext(Threads)
  if (m.notice && m.link && onOpen) return <ThreadCard m={m} thread={linked ?? null} root={linkedRoot ?? null} onOpen={onOpen} />
  if (m.notice && m.divider)
    return (
      <div className="pc-divider" data-message-id={m.id} role="separator">
        <span>{m.notice}</span>
      </div>
    )
  if (m.notice)
    return (
      <div className="pc-notice small muted" data-message-id={m.id}>
        {m.notice}
      </div>
    )
  const who = m.from === 'you' ? 'owner' : m.from === 'claude' ? 'claude' : 'member'
  const routed = m.routedTo ?? []
  return (
    <div className={`t-msg t-msg-${who} pc-msg`} data-message-id={m.id} data-from={m.from} data-markdown={m.body}>
      {m.from === 'member' && m.author && <div className="t-msg-label small">{m.author}</div>}
      {m.images?.length && ctx ? (
        <div className="pc-images">
          {m.images.map((img) => (
            <ChannelImage key={img.id} project={ctx.project} image={img} />
          ))}
        </div>
      ) : null}
      {(m.body || m.files?.length || routed.length > 0) && (
        <div className="t-msg-body">
          {m.body && <MessageContent text={m.body} thread={threadLink} />}
          {m.files?.length ? (
            <div className="pc-files small muted">
              {m.files.map((f, i) => (
                <span key={i} className="pc-file">
                  <Icon name="image" size={12} />
                  {f}
                </span>
              ))}
            </div>
          ) : null}
          {routed.length > 0 && ctx && (
            <button type="button" className="pc-routed small" onClick={() => ctx.open(routed[0])} onMouseEnter={() => prefetchThread(ctx.project, routed[0])} title={routed.length > 1 ? `Sent to ${routed.length} threads` : 'Open the thread it was sent to'}>
              <Icon name="routed" size={12} />
              {routed.length > 1 ? `Sent to ${routed.length} threads` : 'Sent to a thread'}
            </button>
          )}
        </div>
      )}
      {m.thread && onOpen && ctx && (
        <button type="button" className="pc-replies" onClick={() => onOpen(m.thread!.id)} onMouseEnter={() => prefetchThread(ctx.project, m.thread!.id)} title={`Open ${threadName(m.thread, m)}`}>
          <Icon name="reply" size={13} />
          {m.thread.replies ? `${m.thread.replies} ${m.thread.replies === 1 ? 'reply' : 'replies'}` : 'View thread'}
        </button>
      )}
    </div>
  )
}

function ChannelImage({ project, image }: { project: string; image: { id: string; name: string; mime: string } }) {
  const src = useChannelImage(project, image.id, image.mime)
  return src ? (
    <img className="pc-image" src={src} alt={image.name} title={image.name} />
  ) : (
    <span className="pc-image is-empty small muted" title={src === null ? 'The Claude API didn’t give this image' : 'Loading the image…'}>
      <Icon name="image" size={14} />
      {image.name}
    </span>
  )
}

function ThreadCard({ m, thread, root, onOpen }: { m: ChannelMessage; thread: ChannelThread | null; root: ChannelMessage | null; onOpen: (thread: string) => void }) {
  const ctx = useContext(Threads)
  const id = m.link!
  return (
    <div className="pc-card" data-message-id={m.id} onMouseEnter={() => ctx && prefetchThread(ctx.project, id)}>
      <div className="pc-card-head">
        <StateDot state={thread?.state ?? 'idle'} />
        <span className="pc-card-title">{thread ? threadName(thread, root) : 'A thread'}</span>
      </div>
      <div className="pc-card-sub small muted">
        {thread ? `${STATE_LABEL[thread.state]}${thread.replies ? ` · ${thread.replies} ${thread.replies === 1 ? 'reply' : 'replies'}` : ''}` : m.notice}
      </div>
      <button type="button" className="btn btn-sm pc-thread-chip" onClick={() => onOpen(id)}>
        View thread
      </button>
    </div>
  )
}

function StateDot({ state }: { state: ChannelThread['state'] }) {
  return <span className={`pc-dot pc-dot-${state}`} title={STATE_LABEL[state]} aria-hidden />
}

function SharedHub({ folders }: { folders: string[] }) {
  const { value, reload } = usePolled(`hub.read:${folders.join('|')}`, () => window.neurath.call<HubView>('hub.read', folders), 15000)
  if (!value?.ok) return null
  return <HubBoard view={value} onChanged={() => void reload()} />
}

function ThreadList({
  project,
  cloud,
  threads,
  messages,
  loading,
  onOpen,
  onClose
}: {
  project: ClaudeProject
  cloud: CloudStatus
  threads: ChannelThread[]
  messages: ChannelMessage[]
  loading: boolean
  onOpen: (thread: string) => void
  onClose: () => void
}) {
  const roots = new Map(messages.map((m) => [m.id, m]))
  const sessions = projectThreads(project.sessions)
  return (
    <>
      <header className="pc-panel-head">
        <span className="pc-panel-title">Threads</span>
        <span className="conv-head-spacer" />
        <button type="button" className="icon-btn" aria-label="Hide the threads" onClick={onClose}>
          <Icon name="close" size={14} />
        </button>
      </header>
      <div className="pc-panel-body">
        <SharedHub folders={project.folders} />
        {!threads.length && <p className="small muted pc-panel-empty">{loading ? 'Reading the threads…' : 'No threads yet. A thread starts when Claude takes on something you ask.'}</p>}
        {threadGroups(threads).map((g) => (
          <section key={g.state} className="pc-group">
            <h4>
              {STATE_LABEL[g.state]} <span className="muted">{g.threads.length}</span>
            </h4>
            <ul>
              {g.threads.map((t) => (
                <li key={t.id}>
                  <button type="button" className="pc-thread-row" onClick={() => onOpen(t.id)} onMouseEnter={() => prefetchThread(project.id, t.id)} data-thread-id={t.id}>
                    <StateDot state={t.state} />
                    <span className="pc-thread-name">{threadName(t, roots.get(t.id))}</span>
                    <span className="muted small">{relativeTime(t.updatedAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <section className="pc-group">
          <h4>
            Sessions in Neurath <span className="muted">{sessions.length}</span>
          </h4>
          <ProjectComposer project={project} />
          <ul className="pc-sessions">
            {sessions.map((s) => (
              <li key={s.id}>
                <a className="pc-thread-row" href={sessionHash(s)} data-session-id={s.id} title="Its conversation and its agent graph">
                  <ProviderIcon provider={s.provider} live={recentlyUpdated(s)} />
                  <span className="pc-thread-name">{s.title}</span>
                  {s.cloud && <Chip tone={s.cloud.coordinator && !s.archived ? 'info' : 'neutral'}>{s.cloud.coordinator ? (s.archived ? 'Earlier coordinator' : 'Coordinator') : 'Cloud'}</Chip>}
                  <span className="muted small">{relativeTime(s.updatedAt)}</span>
                </a>
              </li>
            ))}
          </ul>
          <p className="small muted pc-cloud-note">{cloudNote(cloud)}</p>
        </section>
      </div>
    </>
  )
}

function ThreadPane({
  project,
  root,
  known,
  knownRoot,
  timeline,
  wide,
  onWide,
  onBack,
  onClose
}: {
  project: ClaudeProject
  root: string
  wide: boolean
  onWide: (wide: boolean) => void
  known: ChannelThread | null
  knownRoot: ChannelMessage | null
  timeline: ChannelMessage[]
  onBack: () => void
  onClose: () => void
}) {
  const polled = useChannelThread(project.id, root)
  const view = polled.value
  const messages = view?.ok ? view.messages : knownRoot ? [knownRoot] : []
  const thread = (view?.ok ? view.thread : null) ?? known
  const rootMessage = messages.find((m) => m.id === root) ?? knownRoot
  const status = [...messages].reverse().find((m) => m.status)
  const session = [...(thread?.sessions ?? [])].reverse().map((s) => boundSession(s, project.sessions)).find((s) => s !== null) ?? null
  const byId = new Map(timeline.map((m) => [m.id, m]))
  const pull = thread?.pulls?.at(-1) ?? null
  const [dismissed, setDismissed] = usePersistentState<number | null>(`project.pr.hidden:${root}`, null)
  const ref = useRef<HTMLDivElement>(null)
  const follow = useFollowBottom(ref, [messages.length], root)
  return (
    <>
      <header className="pc-panel-head">
        <button type="button" className="crumb pc-back" onClick={onBack}>
          Threads
        </button>
        <Icon name="chevronRight" size={12} />
        {thread && (
          <span className="pc-session-mark" title={STATE_LABEL[thread.state]}>
            <Icon name="laptop" size={15} />
            {thread.state === 'working' && <span className="pc-session-live" aria-hidden />}
          </span>
        )}
        <span className="pc-panel-title pc-thread-title">{thread ? threadName(thread, rootMessage) : 'Thread'}</span>
        {thread && (thread.pulls?.length || thread.sessions.length) ? (
          <span className="pc-counts small" title={`${thread.pulls?.length ?? 0} pull requests · ${thread.sessions.length} ${thread.sessions.length === 1 ? 'session' : 'sessions'}`}>
            <Icon name="branch" size={13} />
            {thread.pulls?.length ?? 0}
            <span className="pc-counts-sep" aria-hidden />
            <Icon name="agents" size={13} />
            {thread.sessions.length}
          </span>
        ) : null}
        <span className="conv-head-spacer" />
        {session ? (
          <a className="icon-btn" href={sessionHash(session)} aria-label="Open its session and agent graph" title="Open its session and agent graph">
            <Icon name="graph" size={14} />
          </a>
        ) : null}
        <button type="button" className="icon-btn" aria-label={wide ? 'Back beside the chat' : 'Open the thread full width'} title={wide ? 'Back beside the chat' : 'Full width'} onClick={() => onWide(!wide)}>
          <Icon name={wide ? 'collapse' : 'expand'} size={14} />
        </button>
        <button type="button" className="icon-btn" aria-label="Hide the threads" onClick={onClose}>
          <Icon name="close" size={14} />
        </button>
      </header>
      <div className="transcript pc-thread" ref={ref} onScroll={follow.onScroll}>
        {view && !view.ok && (
          <p className="small muted" role="alert">
            Can’t read this thread: {view.reason}
          </p>
        )}
        {view?.ok && !messages.length && <p className="small muted">This thread has no messages Neurath can read.</p>}
        {messages.map((m) => (m.status ? null : m.forwarded ? <Forwarded key={m.id} m={m} byId={byId} /> : <ChatMessage key={m.id} m={m} />))}
        {!view && <p className="small muted pc-loading">Reading the replies…</p>}
        {status?.status && <Checklist id={status.id} text={status.status} />}
        {thread?.state === 'working' && (
          <div className="pc-working" aria-live="polite">
            <span className="pc-working-dots" aria-hidden>
              <i />
              <i />
              <i />
            </span>
            {(status?.status ? checklistSteps(status.status).find((s) => s.state === 'doing')?.text : null) ?? 'Working'}
          </div>
        )}
      </div>
      {pull && pull.number !== dismissed && (
        <div className={`pc-pr is-${pull.state ?? 'unknown'}`}>
          <a className="pc-pr-link" href={pull.url} target="_blank" rel="noreferrer" title={`Open #${pull.number} on GitHub`}>
            <Icon name="branch" size={14} />
            <span className="pc-pr-number">#{pull.number}</span>
            {pull.branch && <span className="pc-pr-branch">{pull.branch}</span>}
            <span className="conv-head-spacer" />
            {pull.state && <span className="pc-pr-state">{PR_STATE[pull.state]}</span>}
          </a>
          <button type="button" className="icon-btn pc-pr-close" aria-label={`Hide #${pull.number}`} title="Hide" onClick={() => setDismissed(pull.number)}>
            <Icon name="close" size={13} />
          </button>
        </div>
      )}
      <ChannelComposer key={root} project={project.id} replyTo={root} placeholder="Steer this thread…" onSent={() => void polled.reload()} />
    </>
  )
}

const PR_STATE = { draft: 'Draft', open: 'Open', merged: 'Merged', closed: 'Closed' } as const

function Forwarded({ m, byId }: { m: ChannelMessage; byId: Map<string, ChannelMessage> }) {
  const quoted = (m.forwarded?.ids ?? []).flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []))
  return (
    <div className="pc-forwarded" data-message-id={m.id}>
      {quoted.length ? (
        quoted.map((q) => (
          <blockquote key={q.id} className={`pc-quote${q.from === 'you' ? ' is-mine' : ''}`}>
            <MessageContent text={q.body} thread={threadLink} />
          </blockquote>
        ))
      ) : (
        <blockquote className="pc-quote">
          <MessageContent text={m.forwarded?.text ?? ''} thread={threadLink} />
        </blockquote>
      )}
      <div className="pc-forwarded-caption small muted">
        <Icon name="reply" size={12} />
        {quoted.length > 1 ? `${quoted.length} messages forwarded by coordinator` : 'Forwarded by coordinator'}
      </div>
    </div>
  )
}

function Checklist({ id, text }: { id: string; text: string }) {
  const steps = checklistSteps(text)
  return (
    <div className="pc-status" data-message-id={id}>
      {steps.length ? (
        <ul>
          {steps.map((step, i) => (
            <li key={i} className={`pc-step is-${step.state}`}>
              <span className="pc-step-mark" aria-label={step.state === 'done' ? 'Done' : step.state === 'doing' ? 'Under way' : 'To do'}>
                {step.state === 'done' ? <Icon name="check" size={11} /> : null}
              </span>
              {step.text}
            </li>
          ))}
        </ul>
      ) : (
        <pre>{text}</pre>
      )}
    </div>
  )
}
