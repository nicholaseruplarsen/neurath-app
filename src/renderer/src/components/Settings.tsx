import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import '@/styles/settings.css'
import { useCommands } from '@/data/slash-menu'
import { usePersistentState } from '@/data/persist'
import { usePresence } from '@/data/motion'
import { AGENT_BANNERS_KEY, testAgentNotification } from '@/data/agent-notify'
import { BANNERS_HINT, SETTINGS_SECTIONS, SETTINGS_SECTION_KEY, TEXT_SIZES, TEXT_SIZE_KEY, useAppSettings, type SettingsSection } from '@/data/settings'
import { setThemeChoice, useThemeChoice } from '@/data/theme'
import { Row, Segmented, Switch } from '@/components/SettingsControls'
import { step } from '@/data/roving-step'
import { ThemePackRow } from '@/components/ThemePackRow'
import { SIDEBAR_SUBAGENTS } from '@/data/graph'
import { DENSITY_KEY, LIST_SIDE_KEY, SIDEBAR_CHATS_KEY, type ListDensity, type ListSide } from '@/data/inbox'
import { CARD_ICONS_KEY, type CardIcons } from '@/data/sessions'
import { RANGE_LABEL, SPEED_RANGE_KEY, type SpeedRange } from '@/data/speed'
import { SPEED_RANGES, isSpeedRange } from '../../../shared/speed'
import { compactChoices, tokens } from '@/data/usage'
import { TERMINAL_SPAN, type TermSpan } from '@/data/local-terminal'
import { usePolled } from '@/data/polled'
import { CODE_MODE_NOTE, EFFORTS, EFFORT_CAP_NOTE } from '../../../shared/coordinator'
import { BubbleTints } from '@/components/BubbleTints'
import { FREEZE_GUARD_KEY } from '../../../shared/loop-guard'
import { BUBBLE_COLORS, BUBBLE_COLORS_KEY, BUBBLE_SIDES, BUBBLE_SIDES_KEY, type BubbleColors, type BubbleSides } from '@/data/bubbles'

export function Settings({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { shown, leaving } = usePresence(open)
  return shown ? <SettingsDialog leaving={leaving} onClose={onClose} /> : null
}


function SettingsDialog({ leaving, onClose }: { leaving: boolean; onClose: () => void }) {
  const [saved, setSection] = usePersistentState<SettingsSection>(SETTINGS_SECTION_KEY, 'appearance')
  const section = SETTINGS_SECTIONS.some((s) => s.id === saved) ? saved : 'appearance'
  const nav = useRef<Partial<Record<SettingsSection, HTMLButtonElement | null>>>({})

  useEffect(() => {
    const back = document.activeElement
    nav.current[section]?.focus({ preventScroll: true })
    return () => {
      if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const onNavKey = (e: ReactKeyboardEvent) => {
    const to = step(e.key, SETTINGS_SECTIONS.findIndex((s) => s.id === section), SETTINGS_SECTIONS.length, 'ArrowUp', 'ArrowDown')
    if (to < 0) return
    e.preventDefault()
    const id = SETTINGS_SECTIONS[to].id
    setSection(id)
    nav.current[id]?.focus()
  }

  return (
    <div className={`scrim settings-scrim${leaving ? ' is-leaving' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog settings" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <nav className="settings-nav" aria-label="Settings sections">
          <h2 id="settings-title" className="settings-title">Settings</h2>
          <div role="tablist" aria-orientation="vertical" onKeyDown={onNavKey}>
            {SETTINGS_SECTIONS.map((s) => (
              <button
                key={s.id}
                ref={(el) => void (nav.current[s.id] = el)}
                type="button"
                role="tab"
                id={`settings-tab-${s.id}`}
                aria-selected={s.id === section}
                aria-controls="settings-panel"
                tabIndex={s.id === section ? 0 : -1}
                className={`settings-tab${s.id === section ? ' is-selected' : ''}`}
                onClick={() => setSection(s.id)}
              >
                {s.label}
              </button>
            ))}
          </div>
        </nav>
        <div className="settings-body" role="tabpanel" id="settings-panel" aria-labelledby={`settings-tab-${section}`} key={section}>
          <SectionBody section={section} />
        </div>
        <button type="button" className="icon-btn settings-close" aria-label="Close Settings" title="Close (Esc)" onClick={onClose}>
          ×
        </button>
      </div>
    </div>
  )
}

type SettingsState = ReturnType<typeof useAppSettings>
type Props = Pick<SettingsState, 'set' | 'setCoordinator'> & { view: NonNullable<SettingsState['view']>; run: (p: Promise<unknown>) => void }

function SectionBody({ section }: { section: SettingsSection }) {
  const { view, error, reload, set, setCoordinator } = useAppSettings(true)
  const [failed, setFailed] = useState<string | null>(null)
  const run = (p: Promise<unknown>) => void p.then(() => setFailed(null), (e: Error) => setFailed(e.message))
  const p = view && { view, set, setCoordinator, run }
  const needsBackend = section === 'typing' || section === 'agents' || section === 'notifications'
  return (
    <>
      <h3 className="settings-heading">{SETTINGS_SECTIONS.find((s) => s.id === section)?.label}</h3>
      {needsBackend && !view && (error ? (
        <p className="settings-error" role="alert">
          Couldn’t read the settings: {error}{' '}
          <button type="button" className="btn btn-sm" onClick={() => void reload()}>Retry</button>
        </p>
      ) : <p className="muted small">Loading…</p>)}
      {needsBackend && view?.fileError && (
        <p className="settings-error" role="alert">
          Settings can’t change: {view.fileError}. Showing the last good values.{' '}
          <button type="button" className="btn btn-sm" onClick={() => void reload()}>Check again</button>
        </p>
      )}
      {failed && <p className="settings-error" role="alert">{failed}</p>}
      {section === 'appearance' && <Appearance />}
      {section === 'typing' && p && <Typing {...p} />}
      {section === 'agents' && p && <Agents {...p} />}
      {section === 'notifications' && p && <Notifications {...p} />}
      {section === 'speed' && <Speed />}
      {section === 'links' && <Links />}
    </>
  )
}

function Appearance() {
  const theme = useThemeChoice()
  const [size, setSize] = usePersistentState(TEXT_SIZE_KEY, 14)
  const [subagents, setSubagents] = usePersistentState(SIDEBAR_SUBAGENTS, true)
  const [chats, setChats] = usePersistentState(SIDEBAR_CHATS_KEY, true)
  const [guard, setGuard] = usePersistentState(FREEZE_GUARD_KEY, false)
  const [listSide, setListSide] = usePersistentState<ListSide>(LIST_SIDE_KEY, 'left')
  const [termSpan, setTermSpan] = usePersistentState<TermSpan>(TERMINAL_SPAN, 'full')
  const [density, setDensity] = usePersistentState<ListDensity>(DENSITY_KEY, 'comfortable')
  const [cardIcons, setCardIcons] = usePersistentState<CardIcons>(CARD_ICONS_KEY, 'big')
  const [sides, setSides] = usePersistentState<BubbleSides>(BUBBLE_SIDES_KEY, 'sender')
  const [colors, setColors] = usePersistentState<BubbleColors>(BUBBLE_COLORS_KEY, 'mine')
  return (
    <>
      <Row label="Theme" hint="System follows macOS as it switches between light and dark.">
        <Segmented
          label="Theme"
          value={theme}
          options={[
            { value: 'system', label: 'System' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' }
          ]}
          onChange={setThemeChoice}
        />
      </Row>
      <ThemePackRow />
      <Row label="Message text size" hint="Chat messages everywhere. ⌘+ and ⌘− zoom the whole window.">
        <Segmented label="Message text size" value={TEXT_SIZES.some((s) => s.px === size) ? size : 14} options={TEXT_SIZES.map((s) => ({ value: s.px, label: s.label }))} onChange={setSize} />
      </Row>
      <Row label="Message sides" hint="By sender: an agent’s message to a chat sits on the right like yours. Only mine on the right: agents’ messages on the left, as in Messenger.">
        <Segmented label="Message sides" value={sides} options={BUBBLE_SIDES} onChange={setSides} />
      </Row>
      <Row label="Bubble colors" hint="Mine distinct tints your bubbles. Per group also tints each orchestrator group’s bubbles its own muted color. Off keeps them all gray.">
        <Segmented label="Bubble colors" value={colors} options={BUBBLE_COLORS} onChange={setColors} />
      </Row>
      <BubbleTints />
      <Row label="Subagents at work in the sidebar" hint="Under each chat that runs them.">
        <Switch label="Subagents at work in the sidebar" on={subagents} onChange={setSubagents} />
      </Row>
      <Row label="Projects and chats in the sidebar" hint="Off hides them entirely; the sidebar’s right-click menu brings them back too.">
        <Switch label="Projects and chats in the sidebar" on={chats} onChange={setChats} />
      </Row>
      <Row label="Freeze guard" hint="Stops a part of the window that loops, and offers recovery by itself when the window hangs or crashes. Off by default, so live iteration is never interrupted. View › Recover Window… works either way.">
        <Switch label="Freeze guard" on={guard} onChange={setGuard} />
      </Row>
      <Row label="Agents list position" hint="In the sidebar it shows on every screen and opens chats on Jarvis’s; beside the chat it shows only there.">
        <Segmented
          label="Agents list position"
          value={listSide}
          options={[
            { value: 'sidebar', label: 'Sidebar' },
            { value: 'left', label: 'Left' },
            { value: 'right', label: 'Right' },
            { value: 'top', label: 'Top' }
          ]}
          onChange={setListSide}
        />
      </Row>
      <Row label="Agents list rows" hint="Compact: one line, as tall as a sidebar chat. Comfortable: role badge and the latest message.">
        <Segmented
          label="Agents list rows"
          value={density}
          options={[
            { value: 'compact', label: 'Compact' },
            { value: 'comfortable', label: 'Comfortable' }
          ]}
          onChange={setDensity}
        />
      </Row>
      <Row label="Harness card icons" hint="Big: the agent’s avatar at each card’s top left, none in the name row. Small: a small avatar in the name row only, so the title has the full width.">
        <Segmented
          label="Harness card icons"
          value={cardIcons}
          options={[
            { value: 'big', label: 'Big' },
            { value: 'small', label: 'Small' }
          ]}
          onChange={setCardIcons}
        />
      </Row>
      <Row label="Terminal at the bottom" hint="Under one pane only, the other (a side pane on Jarvis, Harness, Venture, Compute) runs down to the window’s bottom beside it. Also by dragging a terminal tab onto a zone, or the terminal’s right-click menu › View.">
        <Segmented
          label="Terminal at the bottom"
          value={termSpan}
          options={[
            { value: 'full', label: 'Full width' },
            { value: 'main', label: 'Under main pane' },
            { value: 'side', label: 'Under side pane' }
          ]}
          onChange={setTermSpan}
        />
      </Row>
    </>
  )
}

function Typing({ view, set, run }: Props) {
  const mac = window.neurath.platform === 'darwin'
  const reason = (systemOn: boolean, what: string) =>
    !mac ? 'Only on macOS' : !systemOn ? `${what} is off in System Settings › Keyboard › Text Input, so it’s off here too` : undefined
  return (
    <>
      <Row label="Autocorrect" hint="Fixes a misspelled word when you finish it, with Apple’s bubble to undo it. Never inside code.">
        <Switch label="Autocorrect" on={view.settings.autocorrect} disabled={reason(view.system.autocorrect, 'Correct spelling automatically')} onChange={(on) => run(set({ autocorrect: on }))} />
      </Row>
      <Row label="Inline predictions" hint="Apple’s grey prediction after the caret; Tab takes it.">
        <Switch label="Inline predictions" on={view.settings.predictions} disabled={reason(view.system.predictions, 'Show inline predictive text')} onChange={(on) => run(set({ predictions: on }))} />
      </Row>
      {mac && !view.nativeLive && (
        <p className="settings-note">These apply as you type once Neurath runs a release with them; the running app’s text patch is older, so for now it keeps both on.</p>
      )}
      {!navigator.userAgent.includes('Electron') && <p className="settings-note">Both are the Neurath window’s; a browser keeps its own.</p>}
    </>
  )
}

function Agents({ view, set, setCoordinator, run }: Props) {
  const commands = useCommands(true)
  const current = view.coordinator.maxRunning
  const [limit, setLimit] = useState(String(current ?? ''))
  useEffect(() => setLimit(String(current ?? '')), [current])
  const models = commands?.models ?? []
  const model = view.coordinator.workerModel
  const options = model && !models.some((m) => m.id === model) ? [{ id: model, name: model }, ...models] : models
  const commitLimit = () => {
    const n = Number(limit)
    if (n === current) return
    if (!Number.isInteger(n) || n < 1 || n > 20) return setLimit(String(current ?? ''))
    run(setCoordinator({ maxRunning: n }))
  }
  return (
    <>
      <ClaudeBilling />
      <Row label="Task model" htmlFor="settings-model" hint="The model new task chats start on. A chat’s own pick, in its composer, wins.">
        <select
          id="settings-model"
          className="input settings-select"
          value={model ?? ''}
          disabled={!commands}
          title={!commands ? 'Loading Claude Code’s models' : commands.error ? `Claude Code’s models couldn’t be read: ${commands.error}` : 'Model for new task chats'}
          onChange={(e) => run(setCoordinator({ workerModel: e.target.value || null }))}
        >
          <option value="">Claude Code’s default</option>
          {options.map((m) => (
            <option key={m.id} value={m.id}>{m.name}</option>
          ))}
        </select>
      </Row>
      <Row label="Effort" htmlFor="settings-effort" hint={`How hard every chat thinks: tasks, Jarvis, orchestrators, standing agents and plain chats, from each one’s next turn. A coordinator can give a big-scope task medium. ${EFFORT_CAP_NOTE}`}>
        <select
          id="settings-effort"
          className="input settings-select"
          value={view.coordinator.effort ?? 'low'}
          title="Default effort for every chat"
          onChange={(e) => run(setCoordinator({ workerEffort: e.target.value === 'medium' ? 'medium' : 'low' }))}
        >
          {EFFORTS.map((x) => (
            <option key={x} value={x}>{x === 'low' ? 'Low (default)' : 'Medium (the cap)'}</option>
          ))}
        </select>
      </Row>
      <Row label="Code Mode for task chats" hint={`Experimental, off by default. ${CODE_MODE_NOTE}`}>
        <Switch label="Code Mode for task chats" on={view.coordinator.codeMode ?? false} onChange={(on) => run(setCoordinator({ codeMode: on }))} />
      </Row>
      <Row label="Tasks running at once" htmlFor="settings-limit" hint="Per coordinator; one more waits until a task ends. 1 to 20.">
        <input
          id="settings-limit"
          className="input settings-number"
          type="number"
          min={1}
          max={20}
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
          onBlur={commitLimit}
          onKeyDown={(e) => e.key === 'Enter' && commitLimit()}
        />
      </Row>
      <Row
        label="Task agent priority"
        hint="Utility keeps the window and your other apps responsive while agents build and test; they run a little slower. Coordinators and Jarvis always run at normal priority. Applies to turns that start from now."
      >
        <Segmented
          label="Task agent priority"
          value={view.settings.agentPriority}
          options={[
            { value: 'utility', label: 'Utility' },
            { value: 'normal', label: 'Normal' }
          ]}
          onChange={(p) => run(set({ agentPriority: p }))}
        />
      </Row>
      <Row label="Auto-compact window" htmlFor="settings-compact" hint="Claude Code compacts a chat a little before its context reaches this size. A chat’s own pick, in its context popover, wins. Applies from each chat’s next turn.">
        <select
          id="settings-compact"
          className="input settings-select"
          value={view.settings.autoCompactWindow}
          onChange={(e) => run(set({ autoCompactWindow: Number(e.target.value) }))}
        >
          <option value={0}>Claude Code’s own</option>
          {compactChoices(null).map((n) => (
            <option key={n} value={n}>{tokens(n)}</option>
          ))}
        </select>
      </Row>
      <Row label="Long-lived chats’ window" htmlFor="settings-compact-long" hint="For coordinators, orchestrators, Jarvis, the standing agents (Speed, Sentinel, Lean…) and task chats open more than 12 hours. Claude Code compacts about 33k before the window, so 193k compacts near 160k. A chat’s own pick still wins.">
        <select
          id="settings-compact-long"
          className="input settings-select"
          value={view.settings.longLivedCompactWindow ?? 0}
          onChange={(e) => run(set({ longLivedCompactWindow: Number(e.target.value) }))}
        >
          <option value={0}>Same as above</option>
          {[150_000, 193_000, 250_000, 300_000, 400_000].map((n) => (
            <option key={n} value={n}>{`${tokens(n)} (compacts near ${tokens(n - 33_000)})`}</option>
          ))}
        </select>
      </Row>
      <Row label="Sleep idle chats after" htmlFor="settings-idle" hint="A chat keeps its Claude Code process ready this long after a turn, then stops it to free memory. The next message resumes it with its whole history. Task chats always stop at once.">
        <select
          id="settings-idle"
          className="input settings-select"
          value={view.settings.agentIdleMinutes ?? 10}
          onChange={(e) => run(set({ agentIdleMinutes: Number(e.target.value) }))}
        >
          {[0, 2, 5, 10, 15, 30, 60].map((n) => (
            <option key={n} value={n}>{n ? `${n} min` : 'At once'}</option>
          ))}
        </select>
      </Row>
    </>
  )
}

function ClaudeBilling() {
  const { value, error, reload } = usePolled(
    'settings.claudeBilling',
    () => window.neurath.call<{ configured: boolean; enabled: boolean; workspaceId?: string; capUsd?: number | null }>('settings.claudeBilling'),
    5000
  )
  const [key, setKey] = useState('')
  const [workspaceDraft, setWorkspaceDraft] = useState<string | null>(null)
  const workspaceId = workspaceDraft ?? value?.workspaceId ?? ''
  const sameWorkspace = workspaceId === (value?.workspaceId ?? '')
  const [capDraft, setCapDraft] = useState<string | null>(null)
  const savedCap = value?.capUsd ? String(value.capUsd) : ''
  const cap = capDraft ?? savedCap
  const badCap = !!cap.trim() && !(Number(cap) > 0)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const wait = busy ? 'Saving billing settings' : !value ? 'Waiting for billing settings' : undefined
  const save = async (patch: { key?: string; enabled?: boolean; workspaceId?: string; capUsd?: number | null }) => {
    setBusy(true)
    setFailure(null)
    try {
      await window.neurath.call('settings.setClaudeBilling', patch)
      if (patch.key !== undefined) setKey('')
      setMessage(patch.capUsd !== undefined ? (patch.capUsd ? 'Spend cap saved.' : 'Spend cap removed.') : patch.workspaceId !== undefined ? 'Workspace saved.' : patch.key !== undefined ? 'API key saved. Fallback is enabled.' : patch.enabled ? 'API fallback enabled.' : 'API fallback disabled.')
      await reload()
      if (patch.workspaceId !== undefined) setWorkspaceDraft(null)
      if (patch.capUsd !== undefined) setCapDraft(null)
    } catch (e) {
      setFailure((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label="Claude API fallback">
      <Row label="Claude API fallback" hint="When Claude hits its subscription limit, continue the chat using paid Anthropic API credits until the limit resets, then go back to the subscription. Meanwhile the window shows “Using API credits” with what it has cost. Applies here, on your connected away host and in SSH chats. Cloud boxes keep their own billing.">
        <Switch label="Claude API fallback" on={value?.enabled ?? false} disabled={wait ?? (value?.configured ? undefined : 'Save an Anthropic API key first')} onChange={(enabled) => void save({ enabled })} />
      </Row>
      <form className="settings-api-key" onSubmit={(e) => { e.preventDefault(); if (key.trim() && !busy) void save({ key, enabled: true }) }}>
        <label htmlFor="settings-api-key">Anthropic API key</label>
        <div className="settings-inline">
          <input id="settings-api-key" className="input input-sm" type="password" autoComplete="new-password" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} placeholder={value?.configured ? 'Key saved · paste to replace' : 'Paste sk-ant-…'} aria-describedby="settings-api-help" disabled={busy} />
          <button className="btn btn-sm" type="submit" disabled={busy || !key.trim()} title={busy ? 'Saving API key' : !key.trim() ? 'Paste an Anthropic API key first' : 'Save the key and enable paid API fallback'}>{busy ? 'Saving…' : 'Save key'}</button>
        </div>
        <p id="settings-api-help" className="settings-hint">Stored in a private file here and on your configured away host. Saving enables API charges after a subscription limit. For a chat already stopped at its limit, retry its failed message after saving.</p>
      </form>
      <form className="settings-api-key" onSubmit={(e) => { e.preventDefault(); if (!busy) void save({ workspaceId }) }}>
        <label htmlFor="settings-api-workspace">Workspace ID</label>
        <div className="settings-inline">
          <input id="settings-api-workspace" className="input input-sm" value={workspaceId} onChange={(e) => setWorkspaceDraft(e.target.value)} placeholder="Optional · wrkspc_…" autoComplete="off" spellCheck={false} aria-describedby="settings-workspace-help" disabled={busy} />
          <button className="btn btn-sm" type="submit" disabled={!!wait || sameWorkspace} title={wait ?? (sameWorkspace ? 'Enter or change the workspace ID first' : 'Save the workspace for your existing API key')}>Save workspace</button>
        </div>
        <p id="settings-workspace-help" className="settings-hint">Required when your API key is not scoped to a workspace. Copy the ID from Claude Console → Settings → Workspaces. Leave blank for a workspace-scoped key. Your saved API key stays in place.</p>
      </form>
      <form className="settings-api-key" onSubmit={(e) => { e.preventDefault(); if (!busy && !badCap) void save({ capUsd: cap.trim() ? Number(cap) : null }) }}>
        <label htmlFor="settings-api-cap">Spend bar cap ($)</label>
        <div className="settings-inline">
          <input id="settings-api-cap" className="input input-sm" inputMode="decimal" value={cap} onChange={(e) => setCapDraft(e.target.value)} placeholder="Optional · e.g. 50" autoComplete="off" aria-describedby="settings-cap-help" disabled={busy} />
          <button className="btn btn-sm" type="submit" disabled={!!wait || cap === savedCap || badCap} title={wait ?? (cap === savedCap ? 'Enter or change the cap first' : badCap ? 'Enter a dollar amount above 0' : 'Save the cap the “Using API credits” bar fills against')}>Save cap</button>
        </div>
        <p id="settings-cap-help" className="settings-hint">The “Using API credits” chip fills a bar against this, per switch. It does not stop spending. Blank shows the running total only.</p>
      </form>
      {!value && !error && <p className="settings-hint" role="status">Loading billing settings…</p>}
      {(failure || error) && <p className="settings-error" role="alert">{failure || error} <button className="btn btn-sm" type="button" onClick={() => void reload()}>Retry loading</button></p>}
      {message && !failure && <p className="settings-hint" role="status">{message}</p>}
    </section>
  )
}

function Notifications({ view, set, run }: Props) {
  const [test, setTest] = useState<string | null>(null)
  const { banners, phonePush } = view.settings
  const [agentBanners, setAgentBanners] = usePersistentState(AGENT_BANNERS_KEY, true)
  return (
    <>
      <Row
        label="macOS banners"
        hint={typeof Notification === 'undefined' || Notification.permission === 'denied' ? 'macOS blocks Neurath’s notifications: allow them in System Settings › Notifications.' : `${BANNERS_HINT} Clicking one opens the chat.`}
      >
        <Switch label="macOS banners" on={banners} onChange={(on) => run(set({ banners: on }))} />
      </Row>
      <Row
        label="Agent messages"
        hint={typeof Notification === 'undefined' || Notification.permission === 'denied' ? 'macOS blocks Neurath’s notifications: allow them in System Settings › Notifications.' : 'A macOS notification with the agent’s avatar and name when it sends you a message while the window is in the background. Clicking one opens that chat.'}
      >
        <div className="settings-inline">
          <button
            type="button"
            className="btn btn-sm"
            data-action="ui.testNotification"
            disabled={!agentBanners}
            title={agentBanners ? 'Post a test notification from Jarvis' : 'Agent messages are off'}
            onClick={() => testAgentNotification().then(setTest, (e: Error) => setTest(`Couldn’t post: ${e.message}`))}
          >
            Test
          </button>
          <Switch label="Agent messages" on={agentBanners} onChange={setAgentBanners} />
        </div>
      </Row>
      <Row label="Phone pushes" hint="Jarvis’s pushes to the Neurath web app on your phone, for what can’t wait. Off, Jarvis is told to say it in the chat instead.">
        <div className="settings-inline">
          <button
            type="button"
            className="btn btn-sm"
            disabled={!phonePush}
            title={phonePush ? 'Send a test push to every phone set up' : 'Phone pushes are off'}
            onClick={() =>
              window.neurath.call<{ sent: number }>('phone.test').then(
                (r) => setTest(r.sent ? `Sent to ${r.sent} ${r.sent === 1 ? 'phone' : 'phones'}` : 'No phone is set up: open the phone link on it and allow notifications'),
                (e: Error) => setTest(`Couldn’t send: ${e.message}`)
              )
            }
          >
            Test
          </button>
          <Switch label="Phone pushes" on={phonePush} onChange={(on) => run(set({ phonePush: on }))} />
        </div>
      </Row>
      {test && <p className="settings-note" role="status">{test}</p>}
    </>
  )
}

function Speed() {
  const [saved, setRange] = usePersistentState<SpeedRange>(SPEED_RANGE_KEY, '7d')
  const range = isSpeedRange(saved) ? saved : '7d'
  return (
    <Row label="Range" hint={`Speed shows ${RANGE_LABEL[range].long}. Its own range picker changes the same setting.`}>
      <Segmented label="Speed range" value={range} options={SPEED_RANGES.map((r) => ({ value: r, label: RANGE_LABEL[r].short }))} onChange={setRange} />
    </Row>
  )
}

function Links() {
  const [browser, setBrowser] = useState<string | null>()
  const [phone, setPhone] = useState<string | null>()
  const [awayHost, setAwayHost] = useState<string | null>()
  const [copied, setCopied] = useState<string | null>(null)
  useEffect(() => {
    window.neurath.call<string | null>('bridge.link').then(setBrowser, () => setBrowser(null))
    window.neurath.call<string | null>('phone.link').then(setPhone, () => setPhone(null))
    window.neurath.call<{ host: string | null }>('away.status').then((s) => setAwayHost(s.host), () => setAwayHost(null))
  }, [])
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(null), 1500)
    return () => clearTimeout(t)
  }, [copied])
  const copy = (what: string, link: string) => void navigator.clipboard.writeText(link).then(() => setCopied(what))
  const noTailscale ='This Mac’s Tailscale address isn’t known: is Tailscale running?'
  const rows = [
    { id: 'browser', label: 'Browser link', hint: 'This app in an ordinary browser on this Mac. It carries the key: keep it to yourself.', link: browser, asking: browser === undefined, why: 'Neurath’s backend has no browser bridge running' },
    { id: 'phone', label: 'Phone link', hint: 'Neurath on your phone, over Tailscale. Open it there and add it to the Home Screen for pushes.', link: phone, asking: phone === undefined, why: noTailscale },
    {
      id: 'away-phone',
      label: 'Phone link on devbox',
      hint: 'The same app served from devbox, so it keeps working while the Mac sleeps. Open it on the phone, add it to the Home Screen and tap Notify this phone there.',
      link: phone && awayHost ? phone.replace(/^https:\/\/[^./]+\./, `https://${awayHost}.`) : null,
      asking: phone === undefined || awayHost === undefined,
      why: awayHost ? noTailscale : 'No away host is set up'
    }
  ]
  return (
    <>
      {rows.map((r) => (
        <Row key={r.id} label={r.label} hint={r.hint}>
          <button
            type="button"
            className="btn btn-sm"
            data-action="local"
            disabled={!r.link}
            title={r.asking ? 'Asking the backend' : r.link ? 'Copy the link' : r.why}
            onClick={() => r.link && copy(r.id, r.link)}
          >
            {copied === r.id ? 'Copied' : 'Copy'}
          </button>
        </Row>
      ))}
    </>
  )
}
