import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { Button } from '@/components/ui'
import { Segmented, Switch } from '@/components/SettingsControls'
import { iconFor, useAvatars, useIconUrls } from '@/data/avatars'
import { useInbox } from '@/data/inbox'
import { useCommands } from '@/data/slash-menu'
import { cleanError, folderFor, identities, namePool, startAgent, startGroup } from '@/data/new-agent'
import { modelLabel, nameHue, PEOPLE, personOf, type InboxRow } from '../../../shared/inbox'
import { parseSeed, seedSummary, type NewAgentSpec } from '../../../shared/group-chat'
import '@/styles/new-agent.css'

const COLS = 6
const AGENT_NAMES = PEOPLE.map((p) => p.name)

type Mode = 'chat' | 'group'
type Member = { key: string; name: string; model: string | null; existing?: string; spec?: NewAgentSpec; seeded?: number }

export function NewAgentPicker({ like, where, onStarted, onClose }: { like?: string | null; where: string; onStarted: (id: string) => void; onClose: () => void }) {
  const avatars = useAvatars()
  const inbox = useInbox()
  const models = (useCommands(true)?.models ?? []).filter((m) => !m.name.endsWith(' (Codex)'))
  const pool = useMemo(() => (inbox ? namePool(AGENT_NAMES, inbox.rows) : null), [inbox])
  const [mode, setMode] = useState<Mode>('chat')
  const [model, setModel] = useState('')
  const [bigPicture, setBigPicture] = useState(false)
  const [seedOpen, setSeedOpen] = useState(false)
  const [seed, setSeed] = useState('')
  const [groupName, setGroupName] = useState('')
  const [members, setMembers] = useState<Member[]>([])
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [focus, setFocus] = useState(0)
  const [starting, setStarting] = useState<string | null>(null)
  const back = useRef<Element | null>(document.activeElement)
  const grid = useRef<HTMLDivElement>(null)

  useEffect(() => () => (back.current as HTMLElement | null)?.focus?.(), [])
  const all = useMemo(() => (pool ? identities(pool, (n) => iconFor(avatars, n)) : []), [pool, avatars])
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? all.filter((r) => r.name.toLowerCase().includes(q) || (personOf(r.name) ?? '').toLowerCase().includes(q)) : all
  }, [all, query])
  const url = useIconUrls(shown.map((r) => r.icon).filter((i): i is string => !!i))
  useEffect(() => setFocus(0), [query])

  const parsed = useMemo(() => (seed.trim() ? parseSeed(seed, AGENT_NAMES) : null), [seed])
  const seedError = parsed && 'error' in parsed ? parsed.error : null
  const seedTurns = parsed && !('error' in parsed) ? parsed : null
  const spec = (name: string): NewAgentSpec => ({ name, ...(model ? { model } : {}), ...(bigPicture ? { bigPicture } : {}), ...(seedTurns ? { seed } : {}) })
  const inGroup = new Set(members.map((m) => m.name.toLowerCase()))
  const takenNow = (r: { name: string; taken: string | null }) => r.taken ?? (mode === 'group' && inGroup.has(r.name.toLowerCase()) ? `${r.name} is already in this group` : null)
  const cwd = () => folderFor(inbox?.rows ?? [], like)
  const modelName = model ? (models.find((m) => m.id === model)?.name ?? modelLabel(model) ?? model) : null

  const choose = (name: string) => {
    if (starting) return
    if (seedError) return setError(`Fix the earlier conversation first: ${seedError}`)
    if (mode === 'group') {
      setMembers((ms) => [...ms, { key: `new:${name}`, name, model: modelName, spec: spec(name), ...(seedTurns ? { seeded: seedTurns.length } : {}) }])
      setSeed('')
      setSeedOpen(false)
      setError(null)
      return
    }
    const folder = cwd()
    if (!folder) return setError('No agent has a folder yet, so there is nowhere to start one')
    setStarting(name)
    setError(null)
    startAgent(spec(name), folder).then(
      (id) => {
        onStarted(id)
        onClose()
      },
      (e: Error) => {
        setStarting(null)
        setError(`Couldn't start ${name}: ${cleanError(e)}`)
      }
    )
  }
  const addExisting = (row: InboxRow) => {
    setMembers((ms) => (ms.some((m) => m.existing === row.id) ? ms : [...ms, { key: row.id, name: row.name, model: row.model, existing: row.id }]))
    setError(null)
  }
  const createReason = !groupName.trim() ? 'Name the group first' : members.length < 2 ? 'Add two or more agents' : starting ? 'Creating the group…' : null
  const create = () => {
    if (createReason) return
    const folder = cwd()
    if (!folder) return setError('No agent has a folder yet, so there is nowhere to start one')
    setStarting(groupName.trim())
    setError(null)
    startGroup(groupName.trim(), folder, members.map((m) => m.existing ?? m.spec!)).then(
      (id) => {
        onStarted(id)
        onClose()
      },
      (e: Error) => {
        setStarting(null)
        setError(`Couldn't create ${groupName.trim()}: ${cleanError(e)}`)
      }
    )
  }
  const move = (to: number) => {
    const i = Math.max(0, Math.min(shown.length - 1, to))
    setFocus(i)
    requestAnimationFrame(() => grid.current?.querySelector<HTMLElement>(`[data-i="${i}"]`)?.focus())
  }
  const keys = (e: KeyboardEvent) => {
    const d: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLS, ArrowUp: -COLS }
    if (e.key in d) move(focus + d[e.key])
    else if (e.key === 'Home') move(0)
    else if (e.key === 'End') move(shown.length - 1)
    else return
    e.preventDefault()
  }
  const free = all.filter((r) => !takenNow(r)).length
  const openRows = (inbox?.rows ?? []).filter((r) => !r.archived && r.role !== 'Group' && !members.some((m) => m.existing === r.id))

  return (
    <div className="scrim" onMouseDown={onClose}>
      <div
        className="dialog icon-picker new-agent"
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'group' ? 'New group chat' : 'New chat: pick who it is'}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            onClose()
          }
        }}
      >
        <div className="new-agent-head">
          <h2 className="dialog-title">{mode === 'group' ? 'New group chat' : 'New chat'}</h2>
          <Segmented<Mode>
            label="Chat or group"
            value={mode}
            options={[
              { value: 'chat', label: 'Chat' },
              { value: 'group', label: 'Group' }
            ]}
            onChange={(m) => {
              setMode(m)
              setError(null)
            }}
          />
        </div>
        <p className="dialog-lead muted small">
          {mode === 'group'
            ? `Name the group and add two or more agents: new faces below, or open chats. You talk to all of them; they answer in turn and see each other's replies. It opens ${where}.`
            : `Pick a face and name for a new agent with its own purpose. It opens ${where}. Grayed ones are worn by an open chat.`}
        </p>
        {mode === 'group' && (
          <div className="new-agent-group">
            <input
              className="input icon-picker-search"
              autoFocus
              data-action="local"
              aria-label="Group name"
              placeholder="Group name"
              maxLength={60}
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  if (!createReason) create()
                  else move(0)
                }
              }}
            />
            <div className="new-agent-members" aria-label="Members" aria-live="polite">
              {members.length === 0 && <span className="muted small">No agents yet. Pick faces below to make new ones, or add an open chat.</span>}
              {members.map((m) => (
                <span key={m.key} className="new-agent-chip" style={{ '--ag-hue': nameHue(m.name) } as CSSProperties} title={`${m.name}${m.model ? `, ${m.model}` : ''}${m.existing ? ', an open chat' : ', made when you create the group'}${m.spec?.bigPicture ? ', big picture' : ''}${m.seeded ? `, ${m.seeded} earlier turns` : ''}`}>
                  <span className="new-agent-chip-name">{m.name}</span>
                  <span className="muted">{[m.existing ? null : 'new', m.model, m.spec?.bigPicture ? 'big picture' : null, m.seeded ? `${m.seeded} turns` : null].filter(Boolean).join(' · ')}</span>
                  <button type="button" className="new-agent-chip-x" data-action="local" aria-label={`Remove ${m.name}`} title={`Remove ${m.name} from the group`} onClick={() => setMembers((ms) => ms.filter((x) => x.key !== m.key))}>
                    ×
                  </button>
                </span>
              ))}
              <select
                className="input new-agent-existing"
                data-action="local"
                aria-label="Add an open chat"
                value=""
                disabled={!openRows.length}
                title={openRows.length ? 'Add an open chat to the group' : 'No open chat left to add'}
                onChange={(e) => {
                  const row = openRows.find((r) => r.id === e.target.value)
                  if (row) addExisting(row)
                }}
              >
                <option value="">Add an open chat…</option>
                {openRows.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                    {r.model ? ` (${r.model})` : ''}: {r.doing}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
        <div className="new-agent-options">
          <label className="new-agent-option">
            <span>Model</span>
            <select className="input" data-action="local" value={model} onChange={(e) => setModel(e.target.value)} title={models.length ? 'The model a new agent runs on' : 'Reading the models the runners have…'}>
              <option value="">Default model</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <span className="new-agent-option" title="Each message carries the orchestrators, their tasks and Jarvis's memory of you; it reads the Vision post, the KB and the board, read-only, starts no work and passes anything to be done to Jarvis">
            <Switch on={bigPicture} label="Big picture, read-only" onChange={setBigPicture} />
            <span className="new-agent-option-label" data-action="local" aria-hidden onClick={() => setBigPicture((b) => !b)}>
              Big picture, read-only
            </span>
          </span>
          <button type="button" className="btn btn-ghost btn-sm" data-action="local" aria-expanded={seedOpen} onClick={() => setSeedOpen((o) => !o)} title="Paste an earlier conversation; the agent starts with it as its own history">
            {seedOpen ? 'Hide earlier conversation' : seedTurns ? `Earlier conversation: ${seedTurns.length} turns` : 'Add an earlier conversation'}
          </button>
        </div>
        {seedOpen && (
          <div className="new-agent-seed">
            <textarea
              className="input"
              rows={5}
              autoFocus
              data-action="local"
              aria-label="Earlier conversation"
              placeholder={'You: …\nClaude: …\nYou: …\nGemini: …'}
              value={seed}
              onChange={(e) => setSeed(e.target.value)}
            />
            <p className={`small ${seedError ? 'icon-picker-error' : 'muted'}`} aria-live="polite">
              {seedError ?? (seedTurns ? `${seedSummary(seedTurns)}. It goes to the ${mode === 'group' ? 'next face you pick' : 'face you pick'}, shown as its own earlier messages.` : 'Mark each turn with “You:” or the agent’s name (Claude:, Gemini:, its face’s name).')}
            </p>
          </div>
        )}
        {!pool && !error ? (
          <p className="dialog-lead">Reading the agent names…</p>
        ) : (
          <>
            <input
              className="input icon-picker-search"
              autoFocus={mode === 'chat'}
              data-action="local"
              aria-label="Search names"
              placeholder={`Search ${free} free of ${all.length} names`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  move(0)
                } else if (e.key === 'Enter') {
                  e.preventDefault()
                  const only = shown.filter((r) => !takenNow(r))
                  if (only.length === 1) choose(only[0].name)
                  else move(0)
                }
              }}
            />
            <div ref={grid} className="new-agent-grid" role="listbox" aria-label="Agents" onKeyDown={keys}>
              {shown.map((r, i) => {
                const src = r.icon ? url(r.icon) : null
                const taken = takenNow(r)
                return (
                  <button
                    key={r.name}
                    type="button"
                    role="option"
                    data-i={i}
                    aria-selected={starting === r.name || (mode === 'group' && inGroup.has(r.name.toLowerCase()))}
                    aria-disabled={!!taken}
                    tabIndex={i === focus ? 0 : -1}
                    className={`new-agent-cell${taken ? ' is-taken' : ''}${starting === r.name || (mode === 'group' && inGroup.has(r.name.toLowerCase())) ? ' is-selected' : ''}`}
                    title={taken ?? `${mode === 'group' ? 'Add a new agent' : 'Start a new chat'} as ${r.name}${personOf(r.name) ? `, after ${personOf(r.name)}` : ''}${modelName ? `, on ${modelName}` : ''}`}
                    onClick={() => !taken && choose(r.name)}
                    onFocus={() => setFocus(i)}
                  >
                    <span className="new-agent-face" style={{ '--ag-hue': nameHue(r.name) } as CSSProperties}>
                      {src ? <img src={src} alt="" draggable={false} /> : <span aria-hidden>{r.name.slice(0, 1)}</span>}
                    </span>
                    <span className="new-agent-name">{r.name}</span>
                  </button>
                )
              })}
              {pool && !shown.length && <p className="muted small icon-picker-empty">No name matches “{query}”.</p>}
            </div>
          </>
        )}
        {error && <p className="icon-picker-error small" role="alert">{error}</p>}
        <div className="dialog-actions">
          <span className="muted small icon-picker-now" aria-live="polite">{starting ? `${mode === 'group' ? 'Creating' : 'Starting'} ${starting}…` : ''}</span>
          <Button onClick={onClose}>Cancel</Button>
          {mode === 'group' && (
            <button type="button" className="btn btn-primary" aria-disabled={!!createReason} title={createReason ?? `Create ${groupName.trim()} with ${members.map((m) => m.name).join(', ')}`} onClick={create}>
              Create group
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
