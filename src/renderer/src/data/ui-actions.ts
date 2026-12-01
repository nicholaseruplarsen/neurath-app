import { useEffect } from 'react'
import { windowShot } from './window-shot'
import { memoryReading } from './heap-census'
import { DIAGRAM_RESET_EVENT, DIAGRAM_VIEW_KEY } from './diagram'
import { TERM_DOCKS, dockTerminal, type TermDock } from './local-terminal'
import { inBrowser } from './browser-bridge'
import { loadPersistent, updatePersistent } from './persist'
import { TRACKER_OPEN_KEY, TRACKER_SELECTION_KEY } from './tracker'
import { asAgentAction } from './history-log'
import { BOARD_CHANNEL_KEY, boardChannel, switchesToBoard, warmBeforeSwitch } from './board'
import { requestOpenChat } from './requests'
import { openModelMenu } from './model-menu'
import { setPin } from './pins'
import { EMBED_PANES, GRID_KEY, closeChatInPane, gridKeys, openBelowInPane, openTaskInPane, type EmbedPane, type Pane } from './task-links'
import { FLOAT_INITIAL, FLOAT_KEY, closeFloatingChat, openFloatingChat, type FloatState } from './floating-chat'
import { currentScreenOrch, dockOrch, setOrchChat } from './screen-orch'
import { setHarnessChat } from './harness-key'
import { floatPins, pinFloat, setPinnedOpen } from './float-pins'
import { toggleSpeedChat } from './speed'
import { chatTabAct, listChatTabs } from './chat-tabs'
import { openSession } from './chat-open'
import { CARD_OPEN_KEY, CARD_SORTS, CARD_SORT_KEY, type CardSort } from './sessions'
import { addGroup, ARCHIVED_GROUP, ARCHIVED_OPEN_KEY, FOLDED_KEY, GROUP_OF_KEY, GROUP_PINS_KEY, GROUPED_KEY, groupNames, groupOfRow, GROUPS_KEY, PINS_KEY, reloadInbox, removeGroup } from './inbox'
import { moveAgentToGroup, pinAgent, pinToGroup } from './agent-menu'
import { openBeside } from './chat-groups'
import { openFind } from './find'
import { chatFilterOf, setChatFilter, targetChat, type ChatFilter } from './chat-filter'
import { pinLag } from './journal'
import { discardAll, failedIn, retryAll } from './failed'
import { setThemeChoice } from './theme'
import { openSettings, SETTINGS_SECTIONS, SETTINGS_SECTION_KEY, type SettingsSection } from './settings'
import { SETTINGS, checkSetting } from '../../../shared/window-settings'
import { COMPUTE_SECTION_KEY, COMPUTE_SECTIONS, type ComputeSection } from './compute-home'
import { WR_TAB_KEY, WR_TABS, type WrTab } from './venture-tabs'
import { closeFilePane, filePaneOpen, openFilePane } from './file-refs'
import type { FileRefs } from '../../../shared/files'
import type { InboxRow, InboxView } from '../../../shared/inbox'
import { NOTES_OPEN_KEY, NOTES_VIEW_KEY, type NotesView } from './notes'
import { openTool } from './tools'
import { openCompany } from './companies'
import { GRIDEX_METAL_KEY, GRIDEX_SPAN_KEY, GRIDEX_UNIT_KEY } from './gridex'
import { METALS, SPANS, validUnit, type Metal, type Span } from '../../../shared/gridex'
import { findCompany, type CompaniesView } from '../../../shared/companies'
import { openFindPost } from './find-post'
import { clickControl, look, scrollTo, scrollToSection } from './ui-look'
import { NOTEBOOKS_OPEN_KEY, type NotebookRef } from './notebooks'
import { NOTEBOOK_PROJECTS, type NotebookProject } from '../../../shared/notebooks'
import { SNAPSHOT_MODES, openRelease, type SnapshotMode } from './releases'
import { selectFromAction } from './ticket-select'
import { reloadNow } from './reload-held'
import { restartNow } from './restart-now'
import { closeStack, closeTopmost } from './close-stack'
import { AREA_VIEWS, showView, type AreaView } from './areas'
import { openProfile } from './agent-profile'
import { goHome, openAgent } from './home'
import { currentCentre } from './agent-view'
import { journalAgentOpen } from './journal'
import { testAgentNotification } from './agent-notify'
import { NOTES_LIST_HIDDEN_KEY, NOTES_SELECTED_KEY, focusNoteTitle, newNote, openNote } from './learn-notes'
import { setNotesFloat } from './notes-float'
import type { AgentProfile } from '../../../shared/agent-profile'

const GRID_SELECTED_KEY = gridKeys('harness').selected
const SCREENS = ['status', 'harness', 'overview', 'conversations', 'projects', 'team', 'tracker', 'graph', 'notebooks', 'files', 'compute', 'wr-overview', 'machines', 'architecture', 'skills', 'companies', 'gridex', 'notes', 'tools', 'life', 'releases', 'learn', 'paper', 'traces', 'discover']
const str = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${what} is required`)
  return v.trim()
}
const go = (hash: string) => {
  window.location.hash = hash
}


async function agentRow(ref: unknown): Promise<InboxRow> {
  const r = str(ref, 'agent').toLowerCase()
  const view = await window.neurath.call<InboxView | null>('inbox.view')
  const rows = view?.rows ?? []
  const hit = rows.find((x) => x.id === r) ?? rows.find((x) => !x.archived && x.name.toLowerCase() === r) ?? rows.find((x) => x.name.toLowerCase() === r) ?? (r.length >= 6 ? rows.filter((x) => x.id.startsWith(r)) : [])
  if (Array.isArray(hit)) {
    if (hit.length === 1) return hit[0]
    throw new Error(hit.length ? `${ref} matches ${hit.length} agents; give more of the id` : `No agent ${ref} in the Agents list (inbox.view lists them)`)
  }
  return hit
}

const SPLIT_SCREENS = ['harness', 'jarvis']
const screenOf = (s: string) => (s === 'jarvis' || s === 'home' ? 'harness' : s)
const PANES: Pane[] = ['harness', 'venture', 'jarvis', 'research', 'compute', 'learn', 'life']

const ACTIONS: Record<string, (...args: unknown[]) => unknown> = {
  'ui.chatTabs': () => listChatTabs(),
  'ui.chatTab': async (surface, action, which) => {
    const s = str(surface, 'surface')
    if (action === 'open') return chatTabAct(s, 'open', which === 'harness' ? 'harness' : { provider: 'claude-code', id: (await agentRow(which)).id })
    if (action === 'picker') return chatTabAct(s, 'picker')
    if (action === 'reopen') return chatTabAct(s, 'reopen')
    if (action === 'new') return chatTabAct(s, 'open', { provider: 'claude-code', id: '', newIn: str(which, 'which (the folder)') })
    if (action !== 'select' && action !== 'close') throw new Error("action is 'select', 'close', 'open', 'new', 'picker' or 'reopen'")
    if (which !== undefined && which !== null && !(typeof which === 'number' && Number.isInteger(which) && which >= 1)) throw new Error('which is a tab number, 1 first (left out: the active tab)')
    return chatTabAct(s, action, typeof which === 'number' ? which : undefined)
  },
  'ui.closeTopmost': (dry) => (dry === true ? { stack: closeStack() } : { closed: closeTopmost(), stack: closeStack() }),
  'ui.state': () => {
    const float = loadPersistent<FloatState>(FLOAT_KEY, FLOAT_INITIAL)
    return {
      screen: window.location.hash.replace(/^#\/?/, '') || 'harness',
      sidePane: loadPersistent<string | null>(GRID_SELECTED_KEY, null),
      gridShown: loadPersistent<boolean | null>(GRID_KEY, null),
      cardSort: loadPersistent<CardSort>(CARD_SORT_KEY, 'created'),
      unfoldedCards: Object.keys(loadPersistent<Record<string, boolean>>(CARD_OPEN_KEY, {})),
      popOut: float.open ? { minimized: float.minimized, chat: float.target?.id ?? 'the Harness chat' } : null,
      sidebarCollapsed: loadPersistent('sidebar.collapsed', false),
      agentsList: {
        grouped: loadPersistent(GROUPED_KEY, false),
        pins: loadPersistent<string[]>(PINS_KEY, []),
        groupPins: loadPersistent<string[]>(GROUP_PINS_KEY, []),
        groupOf: loadPersistent<Record<string, string>>(GROUP_OF_KEY, {}),
        madeGroups: loadPersistent<string[]>(GROUPS_KEY, []),
        folded: loadPersistent<string[]>(FOLDED_KEY, []),
        open: currentCentre()
      }
    }
  },
  'ui.settings': (filter) => {
    const f = typeof filter === 'string' ? filter.trim().toLowerCase() : ''
    return SETTINGS.filter((s) => !f || s.key.toLowerCase().includes(f) || s.about.toLowerCase().includes(f)).map((s) => ({
      key: s.key,
      about: s.about,
      values: s.kind.type === 'enum' ? s.kind.values : s.kind.type === 'number' ? `${s.kind.min}–${s.kind.max}` : s.kind.type,
      value: loadPersistent(s.key, s.initial),
      default: s.initial
    }))
  },
  'ui.set': async (key, value) => {
    const { setting, value: v } = checkSetting(str(key, 'key'), value)
    const to = switchesToBoard(setting.key, v, loadPersistent(BOARD_CHANNEL_KEY, ''))
    if (to !== null) {
      const list = (await window.neurath.call<{ id: string; name?: string | null }[] | null>('coordinator.list').catch(() => null)) ?? []
      await warmBeforeSwitch(boardChannel(list, to))
    }
    updatePersistent(setting.key, setting.initial, v)
    return { key: setting.key, value: loadPersistent(setting.key, setting.initial) }
  },
  'ui.pinFloatingChat': async (agent, pinned) => {
    if (typeof pinned !== 'boolean') throw new Error('pinned is true (pin) or false (unpin)')
    const row = await agentRow(agent)
    return { agent: row.name, pins: pinFloat(row.id, pinned) }
  },
  'ui.pinnedChat': async (agent, open) => {
    if (open !== undefined && open !== null && typeof open !== 'boolean') throw new Error('open is true (open), false (close), or left out to toggle')
    const row = await agentRow(agent)
    if (!floatPins().includes(row.id)) throw new Error(`${row.name} isn’t pinned as a floating chat: ui.pinFloatingChat pins it`)
    return { agent: row.name, ...setPinnedOpen(row.id, typeof open === 'boolean' ? open : undefined) }
  },
  'ui.pinAgent': async (agent, pinned, at, scope) => {
    if (typeof pinned !== 'boolean') throw new Error('pinned is true (pin) or false (unpin)')
    if (at !== undefined && at !== null && !(typeof at === 'number' && Number.isInteger(at) && at >= 0)) throw new Error('at is a place among the pinned, 0 first')
    if (scope !== undefined && scope !== null && scope !== 'top' && scope !== 'group') throw new Error("scope is 'top' (the list's top) or 'group' (the top of its own group)")
    const row = await agentRow(agent)
    if (row.kind === 'jarvis') throw new Error('Jarvis always comes first')
    const place = typeof at === 'number' ? at : undefined
    if (scope === 'group') return { agent: row.name, group: groupOfRow(row, loadPersistent<Record<string, string>>(GROUP_OF_KEY, {})), groupPins: pinToGroup(row.id, pinned, place) }
    return { pins: pinAgent(row.id, pinned, place) }
  },
  'ui.moveToGroup': async (agent, group) => {
    const row = await agentRow(agent)
    if (row.kind === 'jarvis') throw new Error('Jarvis always comes first')
    const g = group === null || group === undefined ? (row.group ?? 'Other') : str(group, 'group')
    moveAgentToGroup(row, g)
    return { agent: row.name, group: groupOfRow(row, loadPersistent<Record<string, string>>(GROUP_OF_KEY, {})) }
  },
  'ui.newGroup': async (name) => {
    const rows = (await window.neurath.call<InboxView | null>('inbox.view'))?.rows ?? []
    const moved = loadPersistent<Record<string, string>>(GROUP_OF_KEY, {})
    return { group: addGroup(str(name, 'name'), groupNames(rows, moved, loadPersistent<string[]>(GROUPS_KEY, []))) }
  },
  'ui.removeGroup': async (name) => {
    const rows = (await window.neurath.call<InboxView | null>('inbox.view'))?.rows ?? []
    removeGroup(str(name, 'name'), rows, loadPersistent<Record<string, string>>(GROUP_OF_KEY, {}))
    return { groups: loadPersistent<string[]>(GROUPS_KEY, []) }
  },
  'ui.foldGroup': (group, folded) => {
    const g = str(group, 'group')
    if (typeof folded !== 'boolean') throw new Error('folded is true (fold shut) or false (open)')
    if (g.toLowerCase() === ARCHIVED_GROUP.toLowerCase()) return void updatePersistent(ARCHIVED_OPEN_KEY, false, !folded)
    updatePersistent<string[]>(FOLDED_KEY, [], (f) => (folded ? (f.includes(g) ? f : [...f, g]) : f.filter((x) => x !== g)))
  },
  'ui.openAgent': async (agent) => {
    const row = await agentRow(agent)
    openAgent(row.id)
    await reloadInbox()
    return { agent: row.name }
  },
  'ui.openProfile': async (agent) => {
    const p = await window.neurath.call<AgentProfile | null>('agents.profile', str(agent, 'agent'))
    if (!p) throw new Error('No agents in demo mode')
    openProfile(p.id)
    return { agent: p.name }
  },
  'ui.theme': (choice) => {
    if (choice !== 'light' && choice !== 'dark' && choice !== 'system') throw new Error("choice is 'light', 'dark' or 'system'")
    setThemeChoice(choice)
  },
  'ui.openSettings': (section) => {
    if (section !== undefined && section !== null) {
      if (!SETTINGS_SECTIONS.some((x) => x.id === section)) throw new Error(`section is one of ${SETTINGS_SECTIONS.map((x) => x.id).join(', ')}`)
      updatePersistent<SettingsSection>(SETTINGS_SECTION_KEY, 'appearance', section as SettingsSection)
    }
    openSettings()
  },
  'ui.find': (query) => {
    if (!openFind(query === undefined || query === null ? undefined : str(query, 'query'))) throw new Error('no chat pane is shown')
  },
  'ui.lagged': (note) => pinLag(typeof note === 'string' ? note : undefined),
  'ui.retryFailed': async (chat) => {
    const failed = await failedIn(str(chat, 'chat'))
    await retryAll(failed.map((f) => f.id))
    return { retried: failed.length }
  },
  'ui.discardFailed': async (chat) => {
    const failed = await failedIn(str(chat, 'chat'))
    const { refused, error } = await discardAll(failed.map((f) => f.id))
    if (error) throw new Error(`${refused.length} of ${failed.length} not discarded: ${error.message}`)
    return { discarded: failed.length }
  },
  'ui.openBeside': (id, screen) => {
    const asked = screen === undefined || screen === null ? 'harness' : str(screen, 'screen')
    if (!SPLIT_SCREENS.includes(asked)) throw new Error(`screen is one of ${SPLIT_SCREENS.join(', ')} (the same New chat screen)`)
    openBeside('harness', { provider: 'claude-code', id: str(id, 'id') })
    goHome()
  },
  'ui.back': () => {
    history.back()
  },
  'ui.forward': () => {
    history.forward()
  },
  'ui.openScreen': (screen, section) => {
    const s = str(screen, 'screen') === 'skypilot' ? 'compute' : screenOf(str(screen, 'screen'))
    if (!SCREENS.includes(s)) throw new Error(`screen is one of ${SCREENS.join(', ')}`)
    if (section !== undefined && section !== null) {
      if (s === 'wr-overview') {
        const tab = section === 'health' ? 'data' : section === 'qa' ? 'applications' : section
        if (!WR_TABS.includes(tab as WrTab)) throw new Error(`section is one of ${WR_TABS.join(', ')}`)
        updatePersistent<WrTab>(WR_TAB_KEY, 'data', tab as WrTab)
      } else {
        if (s !== 'compute') throw new Error('Only compute and wr-overview take a section')
        if (!COMPUTE_SECTIONS.includes(section as ComputeSection)) throw new Error(`section is one of ${COMPUTE_SECTIONS.join(', ')}`)
        updatePersistent<ComputeSection>(COMPUTE_SECTION_KEY, 'overview', section as ComputeSection)
      }
    }
    go(`/${s}`)
  },
  'ui.findPost': (query) => {
    const q = query === undefined || query === null ? undefined : str(query, 'query')
    openFindPost(q)
    return { query: q ?? '' }
  },
  'ui.openNote': async (id, view, section) => {
    const v = view === undefined || view === null || view === '' ? 'read' : str(view, 'view')
    if (!['read', 'tracker', 'history', 'edit'].includes(v)) throw new Error('view is read, tracker (top-level posts), history or edit')
    const post = id === undefined || id === null || id === '' ? null : str(id, 'id')
    if (post) updatePersistent<string | null>(NOTES_OPEN_KEY, null, post)
    updatePersistent<NotesView>(NOTES_VIEW_KEY, 'read', v as NotesView)
    go(post ? `/notes/${post}` : '/notes')
    if (typeof section === 'string' && section.trim()) return { post, view: v, ...(await scrollToSection(section.trim())) }
    return { post, view: v }
  },
  'ui.openFileInNotes': async (path, post) => {
    const p = str(path, 'path')
    const res = (await window.neurath.call('files.locate', [], [p], typeof post === 'string' && post ? post : undefined)) as FileRefs
    const hit = res.hits[p]
    if (!hit) throw new Error(`${p} is not a file or folder on this Mac or devbox (relative paths resolve against the post’s research repo)`)
    openFilePane(hit)
    if (!window.location.hash.startsWith('#/notes')) go('/notes')
    return { path: hit.path, machine: hit.machine }
  },
  'ui.closeFileInNotes': () => {
    const was = filePaneOpen()
    closeFilePane()
    return { closed: was?.ref.path ?? null }
  },
  'ui.openRun': (run) => {
    const r = run === undefined || run === null || run === '' ? null : str(run, 'run')
    go(r ? `/tracker/card:${r}` : '/tracker')
    return { run: r }
  },
  'ui.scroll': (to) => scrollTo(to),
  'ui.click': (label, within) => clickControl(label, within),
  'ui.look': (max) => look(typeof max === 'number' ? max : undefined),
  'ui.openTrackerRun': (id) => {
    const run = str(id, 'id').trim().toLowerCase()
    if (!/^[0-9a-f]{8,64}$/.test(run)) throw new Error('id is a run id (8 to 64 hex characters)')
    updatePersistent<string | null>(TRACKER_OPEN_KEY, null, run)
    go(`/tracker/${run}`)
    return { id: run }
  },
  'ui.openTrackerTrack': (selection) => {
    const s = str(selection, 'selection').trim()
    if (!/^(exp:\d+|[\w.-]+\/[\w./-]+)$/.test(s)) throw new Error('selection is project/track (e.g. lab-iig/r3) or exp:<id>')
    updatePersistent<string | null>(TRACKER_SELECTION_KEY, null, s)
    updatePersistent<string | null>(TRACKER_OPEN_KEY, null, null)
    go('/tracker')
    return { selection: s }
  },
  'ui.openNotebook': (project, name) => {
    const p = project === undefined || project === null || project === '' ? null : str(project, 'project').toLowerCase()
    if (p && !NOTEBOOK_PROJECTS.some((x) => x.id === p)) throw new Error(`project is one of ${NOTEBOOK_PROJECTS.map((x) => x.id).join(', ')}`)
    const n = name === undefined || name === null || name === '' ? null : str(name, 'name')
    if (n && !p) throw new Error('name needs its project')
    if (p && n) updatePersistent<NotebookRef | null>(NOTEBOOKS_OPEN_KEY, null, { project: p as NotebookProject, name: n.endsWith('.py') ? n : `${n}.py` })
    go('/notebooks')
    return p && n ? { project: p, name: n } : {}
  },
  'ui.paperDocument': (since) => window.neurath.call('paper.document', typeof since === 'number' ? since : undefined),
  'ui.paperEdit': (operations, actor) => window.neurath.call('paper.edit', operations, typeof actor === 'string' && actor.trim() ? actor.trim() : 'An agent', true),
  'ui.openPaper': () => {
    go('/paper')
    return {}
  },
  'ui.openLearnNotes': (id) => {
    openNote(id === undefined || id === null || id === '' ? null : str(id, 'id'))
    return {}
  },
  'ui.newLearnNote': async (folder) => {
    const n = await newNote(folder === undefined || folder === null || folder === '' ? null : str(folder, 'folder'))
    openNote(n.id)
    return { id: n.id, folder: n.folder }
  },
  'ui.renameLearnNote': (id) => {
    openNote(str(id, 'id'))
    focusNoteTitle(str(id, 'id'))
    return {}
  },
  'ui.toggleNotesList': (open) => {
    const hidden = open === undefined || open === null ? !loadPersistent<boolean>(NOTES_LIST_HIDDEN_KEY, false) : !open
    updatePersistent<boolean>(NOTES_LIST_HIDDEN_KEY, false, hidden)
    return { open: !hidden }
  },
  'ui.popOutNotes': (open, id) => {
    if (id !== undefined && id !== null && id !== '') updatePersistent<string | null>(NOTES_SELECTED_KEY, null, str(id, 'id'))
    return { open: setNotesFloat(open === undefined || open === null ? 'toggle' : !!open) }
  },
  'ui.popOutOnTop': async (id, on) => {
    const f = window.neurath.float
    if (!f?.onTop) throw new Error('Pop-out windows exist only in the desktop app')
    return { onTop: await f.onTop(str(id, 'id'), on === undefined || on === null ? undefined : !!on) }
  },
  'ui.openLessons': () => {
    go('/learn')
    return {}
  },
  'ui.openTool': (name) => {
    const tool = name === undefined || name === null || name === '' ? null : str(name, 'name').replace(/^mcp__neurath__/, '')
    openTool(tool)
    return tool ? { tool } : {}
  },
  'ui.openGridex': (unit, metal, span) => {
    const u = unit === undefined || unit === null || unit === '' ? null : str(unit, 'unit')
    if (u !== null && !validUnit(u)) throw new Error('unit is a Gridex unit id like pad_mount_2500kva (gridex.api ["units"] lists them)')
    const m = metal === undefined || metal === null || metal === '' ? null : str(metal, 'metal')
    if (m !== null && !METALS.includes(m as Metal)) throw new Error(`metal is one of ${METALS.join(', ')}`)
    const s = span === undefined || span === null || span === '' ? null : str(span, 'span')
    if (s !== null && !SPANS.includes(s as Span)) throw new Error(`span is one of ${SPANS.join(', ')}`)
    if (u) updatePersistent<string | null>(GRIDEX_UNIT_KEY, null, u)
    if (m) updatePersistent<Metal>(GRIDEX_METAL_KEY, 'al', m as Metal)
    if (s) updatePersistent<Span>(GRIDEX_SPAN_KEY, 'all', s as Span)
    go('/gridex')
    return { ...(u ? { unit: u } : {}), ...(m ? { metal: m } : {}), ...(s ? { span: s } : {}) }
  },
  'ui.openApplication': async (id) => {
    const want = id === undefined || id === null ? '' : str(id, 'id')
    let open = ''
    if (want) {
      const view = await window.neurath.call<{ rows: { id: string; program: string; file: string | null }[] }>('applications.list')
      const row = view.rows.find((r) => r.id === want || r.program.toLowerCase() === want.toLowerCase())
      if (!row) throw new Error(`No application ${want}; applications.list has the ids`)
      if (!row.file) throw new Error(`${row.program} has no application attached; applications.attach attaches one`)
      open = row.id
    }
    updatePersistent<WrTab>(WR_TAB_KEY, 'data', 'applications')
    updatePersistent<string>('venture.apps.view', 'programs', 'programs')
    updatePersistent<string>('venture.apps.open', '', open)
    go('/wr-overview')
    return { open: open || null }
  },
  'ui.openCompany': async (company, agent) => {
    const view = await window.neurath.call<CompaniesView | null>('companies.view')
    const list = view?.companies ?? []
    const c = company === undefined || company === null || company === '' ? null : findCompany(list, str(company, 'company'))
    if (company && !c) throw new Error(`No company ${String(company)}; they are ${list.map((x) => x.name).join(', ') || 'none yet'}`)
    const ref = agent === undefined || agent === null || agent === '' ? null : str(agent, 'agent').toLowerCase()
    const pool = c ? c.agents : list.flatMap((x) => x.agents)
    const a = ref ? pool.find((x) => x.id === ref || x.name.toLowerCase() === ref || (ref.length >= 8 && x.id.startsWith(ref))) : null
    if (ref && !a) throw new Error(`No agent ${String(agent)} in ${c?.name ?? 'any company'}`)
    const home = c ?? (a ? list.find((x) => x.agents.some((y) => y.id === a.id)) : null)
    openCompany(home?.id ?? null, a ? a.id : undefined)
    return { company: home?.name ?? null, ...(a ? { agent: a.name } : {}) }
  },
  'ui.openBoard': (open) => {
    const view = open === false ? 'agents' : 'board'
    updatePersistent('sidebar.view', 'agents', view)
    goHome()
    return { view }
  },
  'ui.openRelease': (pr, view) => {
    const n = pr === undefined || pr === null || pr === '' ? null : Number(String(pr).replace(/^#/, ''))
    if (n !== null && !(Number.isInteger(n) && n > 0)) throw new Error('pr is a PR number')
    if (view !== undefined && view !== null && !SNAPSHOT_MODES.includes(view as SnapshotMode)) throw new Error(`view is one of ${SNAPSHOT_MODES.join(', ')}`)
    openRelease(n, (view ?? undefined) as SnapshotMode | undefined)
    return n ? { pr: n } : {}
  },
  'ui.openSession': (provider, id) => {
    if (provider !== 'claude-code' && provider !== 'codex') throw new Error("provider is 'claude-code' or 'codex'")
    openSession({ provider, id: str(id, 'id') })
  },
  'ui.openChat': (id) => {
    go('/harness')
    journalAgentOpen(str(id, 'id'))
    requestOpenChat(str(id, 'id'))
  },
  'ui.openInPane': (id, title, cwd, pane) => {
    const p = pane === undefined || pane === null ? 'harness' : str(pane, 'pane')
    if (!PANES.includes(p as Pane)) throw new Error(`pane is one of ${PANES.join(', ')}`)
    openTaskInPane({ id: str(id, 'id'), title: typeof title === 'string' ? title : '', cwd: typeof cwd === 'string' ? cwd : '' }, true, p as Pane)
  },
  'ui.openBelow': (id, pane) => {
    const p = pane === undefined || pane === null ? 'learn' : str(pane, 'pane')
    const chat = id === null || id === undefined || id === '' ? null : str(id, 'id')
    if (p === 'compute' || p === 'venture' || p === 'research') return void updatePersistent<string | null>(`${p}.orch.below`, null, chat)
    if (!EMBED_PANES.includes(p as EmbedPane)) throw new Error(`pane is one of ${EMBED_PANES.join(', ')}`)
    openBelowInPane(id === null || id === undefined || id === '' ? null : str(id, 'id'), p as EmbedPane)
  },
  'ui.closePane': (pane) => {
    if (pane === undefined || pane === null) return void updatePersistent<string | null>(GRID_SELECTED_KEY, null, null)
    if (!PANES.includes(pane as Pane)) throw new Error(`pane is one of ${PANES.join(', ')}`)
    closeChatInPane(pane as Pane)
  },
  'ui.modelPicker': (chat) => openModelMenu(str(chat, 'chat')),
  'ui.pinMessage': (chat, index, text) => {
    if (!Number.isInteger(index)) throw new Error('index is the message’s transcript index')
    return setPin({ chat: str(chat, 'chat'), index: index as number, on: true, text: typeof text === 'string' ? text : undefined })
  },
  'ui.unpinMessage': (chat, index) => {
    if (!Number.isInteger(index)) throw new Error('index is the message’s transcript index')
    return setPin({ chat: str(chat, 'chat'), index: index as number, on: false })
  },
  'ui.popOut': (id, provider) => openFloatingChat(id ? { provider: provider === 'codex' ? 'codex' : 'claude-code', id: str(id, 'id') } : undefined),
  'ui.harnessChat': (open) => {
    if (open !== undefined && open !== null && typeof open !== 'boolean') throw new Error('open is true (open), false (close), or left out to toggle')
    return setHarnessChat(typeof open === 'boolean' ? open : undefined)
  },
  'ui.orchestratorChat': (open) => {
    if (open !== undefined && open !== null && typeof open !== 'boolean') throw new Error('open is true (open), false (close), or left out to toggle')
    return setOrchChat(typeof open === 'boolean' ? open : undefined)
  },
  'ui.dockOrchestrator': (docked) => {
    if (typeof docked !== 'boolean') throw new Error('docked is true (beside the screen) or false')
    const o = currentScreenOrch()
    if (!o) throw new Error('Only the Compute, Venture and Research screens have an orchestrator chat: open one of them first')
    if (!o.scope) throw new Error(`${o.name}’s pill on this screen pops out only; docking is for the Compute, Venture and Research orchestrators`)
    if (docked) closeFloatingChat()
    dockOrch(o.scope, docked)
    return { docked, chat: o.id }
  },
  'ui.speedChat': (open) => {
    if (open !== undefined && open !== null && typeof open !== 'boolean') throw new Error('open is true (open), false (close), or left out to toggle')
    return toggleSpeedChat('harness', typeof open === 'boolean' ? open : undefined)
  },
  'ui.sortCards': (sort) => {
    if (!CARD_SORTS.some((o) => o.value === sort)) throw new Error(`sort is one of ${CARD_SORTS.map((o) => o.value).join(', ')}`)
    updatePersistent<CardSort>(CARD_SORT_KEY, 'created', sort as CardSort)
  },
  'ui.chatFilter': (mode, id) => {
    if (mode !== undefined && mode !== null && mode !== 'all' && mode !== 'mine') throw new Error('mode is all, mine, or left out to toggle')
    if (id !== undefined && id !== null && typeof id !== 'string') throw new Error('id is a chat id')
    const chat = (id as string | undefined) || targetChat() || currentCentre()
    if (!chat) throw new Error('No chat pane shows a chat; give its id')
    const to: ChatFilter = mode === 'all' || mode === 'mine' ? mode : chatFilterOf(chat) === 'mine' ? 'all' : 'mine'
    setChatFilter(chat, to)
    return { id: chat, mode: to }
  },
  'ui.foldCards': (open, ids) => {
    if (typeof open !== 'boolean') throw new Error('open is true (unfold) or false (fold)')
    if (ids !== undefined && !(Array.isArray(ids) && ids.every((x) => typeof x === 'string'))) throw new Error('ids is a list of full card ids')
    if (!ids && open) throw new Error('To unfold, give the cards’ full ids')
    updatePersistent<Record<string, boolean>>(CARD_OPEN_KEY, {}, (cur) => {
      if (!ids) return {}
      const next = { ...cur }
      for (const id of ids as string[]) {
        if (open) next[id] = true
        else delete next[id]
      }
      return next
    })
  },
  'ui.showGrid': (open) => {
    if (typeof open !== 'boolean') throw new Error('open is true or false')
    updatePersistent<boolean | null>(GRID_KEY, null, open)
  },
  'ui.screenshot': (target) => windowShot(target),
  'ui.memory': (top) => memoryReading(typeof top === 'number' && top > 0 ? Math.min(200, top) : 40),
  'ui.selectTickets': (ids, mode) => selectFromAction(ids, mode),
  'ui.diagramResetView': () => {
    window.dispatchEvent(new Event(DIAGRAM_RESET_EVENT))
  },
  'ui.diagramView': (view) => {
    if (view !== 'tree' && view !== 'org') throw new Error("view is 'tree' or 'org'")
    updatePersistent(DIAGRAM_VIEW_KEY, 'tree', view)
  },
  'ui.terminalDock': (at) => {
    if (!TERM_DOCKS.some((d) => d.at === at)) throw new Error(`at is one of ${TERM_DOCKS.map((d) => d.at).join(', ')}`)
    dockTerminal(at as TermDock)
  },
  'ui.reloadUpdate': () => reloadNow(),
  'ui.restartNow': () => restartNow(),
  'ui.testNotification': async () => ({ permission: typeof Notification === 'undefined' ? 'unsupported' : Notification.permission, result: await testAgentNotification() }),
  'ui.resetNavOrder': () => {
    updatePersistent<string[]>('sidebar.navOrder', [], [])
  },
  'ui.sidebar': (collapsed) => {
    if (typeof collapsed !== 'boolean') throw new Error('collapsed is true or false')
    updatePersistent('sidebar.collapsed', false, collapsed)
  },
  'ui.openView': (view) => {
    if (typeof view !== 'string' || !AREA_VIEWS.includes(view as AreaView)) throw new Error(`view is one of ${AREA_VIEWS.join(', ')}`)
    showView(view as AreaView)
  }
}

type Actions = typeof ACTIONS
const NEWEST = window as unknown as { __neurathUiActions?: Actions }
NEWEST.__neurathUiActions = ACTIONS
const newestActions = (): Actions => NEWEST.__neurathUiActions ?? ACTIONS

const WINDOW_ID = crypto.randomUUID()
let focusedAt = document.hasFocus() ? Date.now() : 0
window.addEventListener('focus', () => {
  focusedAt = Date.now()
})
const poller = () => ({ window: WINDOW_ID, visible: document.visibilityState === 'visible', focusedAt: document.hasFocus() ? Date.now() : focusedAt })

let windowPollerRunning = false

export function useUiActions(): void {
  useEffect(() => {
    if (inBrowser || windowPollerRunning) return
    windowPollerRunning = true
    let alive = true
    let timer: ReturnType<typeof setTimeout>
    const tick = async () => {
      try {
        while (alive) {
          const job = await window.neurath.call<{ id: string; action: string; args: unknown[] } | null>('ui.next', poller())
          if (!alive) break
          if (!job) continue
          const run = newestActions()[job.action]
          try {
            if (!run) throw new Error(`No window action ${job.action}`)
            const value = await asAgentAction(() => run(...job.args))
            await window.neurath.call('ui.done', job.id, true, value ?? null)
          } catch (e) {
            await window.neurath.call('ui.done', job.id, false, (e as Error).message)
          }
        }
      } catch {
      }
      if (alive) timer = setTimeout(tick, 1000)
    }
    void tick()
    return () => {
      alive = false
      windowPollerRunning = false
      clearTimeout(timer)
    }
  }, [])
}
