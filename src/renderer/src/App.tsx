import { Profiler, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { SafeModeBanner } from './components/SafeModeBanner'
import { LoopProbe } from './components/LoopProbe'
import '@/data/window-health'
import { MyAvatar } from '@/components/AgentAvatar'
import { Icon } from '@/components/icons'
import { useTheme } from '@/data/theme'
import { useSlide } from '@/data/slide'
import { Arrivals } from '@/components/Arrivals'
import { ChatNotifications } from '@/components/ChatNotifications'
import { Mend } from '@/components/Mend'
import { updatePersistent, usePersistentState } from '@/data/persist'
import { GoToFile } from '@/components/GoToFile'
import { SearchChats } from '@/components/SearchChats'
import { rememberOpened } from '@/data/goto'
import { useDemoMode } from '@/data/sessions'
import { Conversation } from '@/screens/Conversation'
import { HarnessLive } from '@/screens/HarnessLive'
import { requestNewChat } from '@/data/requests'
import { PhoneStatus } from '@/screens/PhoneStatus'
import { PhoneNav } from '@/components/PhoneNav'
import { openHomeChat } from '@/data/tasks'
import { ResearchOrch } from '@/components/ResearchOrch'
import { Notes } from '@/screens/Notes'
import { HOME_LABEL, goHome, migrateHomeKeys, openAgent } from '@/data/home'
import { currentCentre } from '@/data/agent-view'
import { openProfile } from '@/data/agent-profile'
import { centrePane } from '@/data/pane-profile'
import { journalRender } from '@/data/journal'
import { UnreadBadge } from '@/components/Inbox'
import { LIST_SIDE_KEY, SIDEBAR_CHATS_HEIGHT_KEY, SIDEBAR_CHATS_KEY, type ListSide } from '@/data/inbox'
import { PaneResizer } from '@/components/PaneResizer'
import { phoneBuild, usePhoneLayout } from '@/data/phone'
import { loadClaudeFonts } from '@/data/claude-fonts'
import { warmCompute } from '@/data/compute'
import { everyVisible } from '@/data/visible'
import { ContextMenus } from '@/components/ContextMenus'
import { PhoneGestures } from '@/components/PhoneGestures'
import { ContextMenu } from '@/components/ContextMenu'
import { NavColorMenu } from '@/components/NavColors'
import { Settings } from '@/components/Settings'
import { SETTINGS_EVENT, useTextSize } from '@/data/settings'
import { useBubbleLook } from '@/data/bubbles'
import '@/styles/bubbles.css'
import { FloatingWindows } from '@/components/NotesFloat'
import { Inspector } from '@/components/Inspector'
import { toggleInspect } from '@/data/inspect'
import { toggleHarnessChat, useHarnessKey } from '@/data/harness-key'
import { useDevFollow } from '@/data/dev-follow'
import { devTag } from '../../shared/dev-follow'
import { liveHeldLabel, liveHeldTitle, useLiveHeld } from '@/data/live-held'
import { UpdateReady } from '@/components/UpdateReady'
import { linkPathLabel, linkPathTitle, linkRelayed, useLinkPath } from '@/data/link-path'
import { usePreview } from '@/data/preview'
import { inBrowser } from '@/data/browser-bridge'
import { useUiActions } from '@/data/ui-actions'
import { TerminalPane } from '@/components/TerminalPane'
import { EMPTY_LAYOUT, TERMINAL_DEFAULT_HEIGHT, TERMINAL_DEFAULT_WIDTH, TERMINAL_HEIGHT, TERMINAL_LAYOUT, TERMINAL_OPEN, TERMINAL_SPAN, TERMINAL_WIDTH, toggleTerminal, useTermSpan, type TermSpan } from '@/data/local-terminal'
import { setWindowTitle } from '@/data/window-title'
import { useBackendStatus, useRoute, type Route } from '@/data/route'
import { SIDEBAR_WIDTH } from '@/data/sidebar-size'
import { Kept } from '@/components/Kept'
import { Lessons } from '@/screens/Lessons'
import { EmbedFrame } from '@/components/EmbedFrame'
import { Paper } from '@/screens/Paper'
import { SidebarResizer } from '@/components/SidebarResizer'
import { SIDEBAR_VIEW_KEY, type SidebarView } from '@/data/board'
import { DemoSessionsNav, SessionsNav, SidebarAgentRail, SidebarAgents, SidebarGitGraph } from '@/components/SidebarNav'
import { NAV, NAV_KEYS } from '@/data/nav'
import { NavTabs } from '@/components/NavTabs'
import { useNavOrder } from '@/data/nav-order'

const FILES_TAB = NAV.findIndex((n) => n.route === 'files')
import { FindPostHost } from '@/components/FindPost'
import { AgentProfile, Change, Compute, Conversations, Discover, FileExplorer, HarnessEditor, LiveFileExplorer, LiveOverview, Overview, PhoneResearch, Project, Projects, ProjectsStatus, Releases, ResearchGraph, ResearchNotebooks, ResearchPlatform, ResearchTracker, ResearchRunlog, Session, StateMachines, Architecture, Skills, Companies, Gridex, Team, TeamDiagram, TernWorkspace, Tools, Life, TracesScreen, VentureOverview } from '@/data/lazy-screens'

const DEMO_DARK: Route[] = ['graph', 'files']

const FIXTURE_ROUTES: Route[] = ['conversation', 'handoff']

migrateHomeKeys()

const toHarness = goHome

function newChat() {
  requestNewChat()
  toHarness()
}

const openJarvis = () => openAgent(null)

function openHarnessAgent() {
  openHomeChat()
  goHome()
}

export function App() {
  const [loc, go] = useRoute()
  const [probe] = useState(() => new URLSearchParams(location.search).get('loopTest'))
  useUiActions()
  const route = loc.route
  const { demo, error: bridgeError, filesRoot } = useDemoMode()
  useHarnessKey(demo === false)
  const backendStatus = useBackendStatus()
  const follow = useDevFollow()
  const held = useLiveHeld()
  const linkPath = useLinkPath()
  const preview = usePreview()
  const tag = devTag(follow, preview?.branch ?? null)
  useEffect(() => { if (!phoneBuild) void loadClaudeFonts() }, [])
  useEffect(() => {
    if (demo !== false) return
    void warmCompute()
    return everyVisible(() => void warmCompute(), 2 * 60_000)
  }, [demo])
  const [chosenTheme, toggleTheme] = useTheme()
  const theme = demo === true ? (DEMO_DARK.includes(route) ? 'dark' : 'light') : chosenTheme

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  const [runlogOpened, setRunlogOpened] = useState(false)
  useEffect(() => {
    if (route === 'graph') setRunlogOpened(true)
  }, [route])
  const [notebooksOpened, setNotebooksOpened] = useState(false)
  useEffect(() => {
    if (route === 'notebooks') setNotebooksOpened(true)
  }, [route])

  const [filesView, setFilesView] = usePersistentState<'tern' | 'explorer'>('files.view', 'tern')
  const [ternOff, setTernOff] = useState<boolean | null>(true)
  useEffect(() => {
    if (demo !== false || ternOff !== null) return
    if (!window.neurath.tern) return setTernOff(true)
    window.neurath.tern.status().then(
      (s) => setTernOff(s.state === 'off'),
      () => setTernOff(false)
    )
  }, [demo, ternOff])
  const [ternOpened, setTernOpened] = useState(false)
  useEffect(() => {
    if (route === 'files' && filesView === 'tern' && ternOff === false) setTernOpened(true)
  }, [route, filesView, ternOff])

  const active: Route = ['handoff', 'conversations', 'session'].includes(route) ? 'conversation' : route === 'runs' || route === 'graph' || route === 'notebooks' || route === 'tracker' ? 'notes' : route
  useEffect(() => {
    if (route === 'harness') return
    const label = route === 'session' ? 'Conversation' : route === 'project' ? 'Project' : route === 'projects' ? 'Projects' : route === 'agent' ? 'Agent' : route === 'traces' ? 'Traces' : NAV.find((n) => n.route === active)?.label
    setWindowTitle(label)
  }, [route, active])
  const [sidebarWidth, setSidebarWidth] = usePersistentState('sidebar.width', SIDEBAR_WIDTH)
  const [resizing, setResizing] = useState(false)
  const sidebar = useRef<HTMLElement>(null)
  const [collapsed, setCollapsedNow] = usePersistentState('sidebar.collapsed', false)
  const main = useRef<HTMLElement>(null)
  const slide = useSlide(main, collapsed, sidebar)
  const setCollapsed = (v: boolean | ((c: boolean) => boolean)) => {
    slide.before()
    setCollapsedNow(v)
  }
  const [side, setSide] = usePersistentState<'left' | 'right'>('sidebar.side', 'left')
  const [navIcons, setNavIcons] = usePersistentState('sidebar.navIcons', false)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number; route?: string } | null>(null)
  const menuNav = NAV.find((n) => n.route === menuAt?.route)
  const iconsOnly = collapsed || navIcons
  const [navOrder, setNavOrder] = useNavOrder()
  const [sidebarView] = usePersistentState<SidebarView>(SIDEBAR_VIEW_KEY, 'agents')
  const [chatsShown, setChatsShown] = usePersistentState(SIDEBAR_CHATS_KEY, true)
  const [listSide, setListSide] = usePersistentState<ListSide>(LIST_SIDE_KEY, 'left')
  const phone = usePhoneLayout()
  const [phoneChat] = usePersistentState<string | null>('jarvis.phone.open', null)
  const phoneNav = phone && demo === false && !(route === 'harness' && phoneChat)
  const agentsHere = listSide === 'sidebar' && demo === false && !phone
  const [chatsHeight, setChatsHeight] = usePersistentState<number | null>(SIDEBAR_CHATS_HEIGHT_KEY, null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  useEffect(() => {
    const open = () => setSettingsOpen(true)
    window.addEventListener(SETTINGS_EVENT, open)
    return () => window.removeEventListener(SETTINGS_EVENT, open)
  }, [])
  const closeSettings = useCallback(() => setSettingsOpen(false), [])
  useTextSize()
  useBubbleLook()
  const [terminalOpen] = usePersistentState(TERMINAL_OPEN, false)
  const [terminalHeight] = usePersistentState(TERMINAL_HEIGHT, TERMINAL_DEFAULT_HEIGHT)
  const [terminalWidth] = usePersistentState(TERMINAL_WIDTH, TERMINAL_DEFAULT_WIDTH)
  const [terminalLayout] = usePersistentState(TERMINAL_LAYOUT, EMPTY_LAYOUT)
  const [terminalSpan] = usePersistentState<TermSpan>(TERMINAL_SPAN, 'full')
  const terminalUnder = terminalOpen && demo === false && terminalLayout.position === 'bottom' && !terminalLayout.maximized && terminalSpan !== 'full' ? terminalSpan : null
  useTermSpan(main, terminalUnder)
  const [searching, setSearching] = useState(false)
  const search = () => {
    setGoingTo(false)
    setSearching((s) => !s)
  }
  const [goingTo, setGoingTo] = useState(false)
  const openTab = (i: number) => {
    go(NAV[i].route === 'conversation' && demo === false ? 'conversations' : NAV[i].route)
  }
  const keys = useRef({ search, demo, openTab })
  keys.current = { search, demo, openTab }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return
      const key = e.key.toLowerCase()
      if (key === 'arrowleft' || key === 'arrowright') {
        const typingIn = e.target as HTMLElement | null
        if (e.shiftKey || e.defaultPrevented || typingIn?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"]), .xterm, .cm-editor, .monaco-editor')) return
        e.preventDefault()
        if (key === 'arrowleft') history.back()
        else history.forward()
        return
      }
      if (e.shiftKey) {
        if (key === 'f' && FILES_TAB >= 0) {
          e.preventDefault()
          keys.current.openTab(FILES_TAB)
          return
        }
        if (key !== 'n' || keys.current.demo !== false) return
        e.preventDefault()
        newChat()
        return
      }
      if (key === ',' && !inBrowser) setSettingsOpen((o) => !o)
      else if (key === '\\' || key === 'b') {
        e.preventDefault()
        setCollapsed((c) => !c)
      }
      else if (key === '.' && window.location.hash.startsWith('#/agent/')) window.history.back()
      else if (key === '.' && currentCentre()) openProfile(currentCentre()!, centrePane())
      else if (key === 'k' && keys.current.demo === false && !e.defaultPrevented) keys.current.search()
      else if (key === 'p' && keys.current.demo === false) {
        setSearching(false)
        setGoingTo(true)
      }
      else if (key === '1' && keys.current.demo === false && !inBrowser) openJarvis()
      else if (key === '2' && keys.current.demo === false && !inBrowser) openHarnessAgent()
      else if (NAV_KEYS[key] !== undefined && !inBrowser) keys.current.openTab(NAV_KEYS[key])
      else if (key === 'n' && keys.current.demo === false) openJarvis()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const mod = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+'
  const newChatButton = (
    <button
      type="button"
      className={`nav-new${route === 'harness' && sidebarView !== 'board' ? ' is-active' : ''}`}
      aria-label={navIcons ? HOME_LABEL : undefined}
      disabled={demo !== false}
      title={demo === false ? `${HOME_LABEL}: Jarvis, your assistant, tells it anything and gets it done (${inBrowser ? '' : `${mod}1, `}${mod}N). Pick any agent in the Agents list to talk to it here instead; the Harness coordinator is ${inBrowser ? 'in that list' : `${mod}2`}. For a plain chat: Option-click, or ⇧${mod}N` : 'Jarvis is not part of the demo'}
      onClick={(e) => {
        updatePersistent<SidebarView>(SIDEBAR_VIEW_KEY, 'agents', 'agents')
        if (e.altKey) newChat()
        else openJarvis()
      }}
    >
      <span className="nav-new-mark">
        <Icon name="plus" size={12} />
      </span>
      {!navIcons && <span>{HOME_LABEL}</span>}
      {!agentsHere && <UnreadBadge corner={navIcons} />}
    </button>
  )
  const searchTitle = demo === false ? `Search chats (${mod}K)` : 'Search is not part of the demo'
  const toggle = (
    <button
      className="icon-btn no-drag sidebar-toggle"
      type="button"
      aria-label={collapsed ? 'Show sidebar' : 'Hide sidebar'}
      aria-expanded={!collapsed}
      title={`${collapsed ? 'Show' : 'Hide'} sidebar (${mod}B)`}
      onClick={() => setCollapsed((c) => !c)}
    >
      <Icon name="sidebar" size={15} />
    </button>
  )

  const goTo = (hit: { path: string; dir: boolean }) => {
    const parts = hit.path.split('/')
    const name = parts.pop() ?? ''
    const place = hit.dir ? { root: hit.path, expanded: [], open: null } : { root: parts.join('/') || '/', expanded: [], open: name }
    updatePersistent('files.place', { root: null, expanded: [], open: null } as { root: string | null; expanded: string[]; open: string | null }, place)
    if (!hit.dir) rememberOpened(hit.path)
    setFilesView('explorer')
    setGoingTo(false)
    window.location.hash = '/files'
  }

  return (
    <div
      className={`app${resizing ? ' is-resizing' : ''}${collapsed ? ' is-collapsed' : ''}${side === 'right' ? ' is-right' : ''}${navIcons && !collapsed ? ' is-nav-icons' : ''}${phone ? ' is-phone' : ''}${phoneNav ? ' has-ph-nav' : ''}`}
      data-route={route}
      data-mode={demo === null ? undefined : demo ? 'demo' : 'local'}
      style={{ '--sidebar-w': `${sidebarWidth}px`, '--term-h': `${terminalHeight}px`, '--term-w': `${terminalWidth}px` } as CSSProperties}
    >
      {!collapsed && <SidebarResizer sidebar={sidebar} side={side} width={sidebarWidth} setWidth={setSidebarWidth} onDrag={setResizing} />}
      <Profiler id="sidebar" onRender={journalRender}>
      <aside
        className="sidebar"
        ref={sidebar}
        aria-label="Sidebar"
        onContextMenu={(e) => {
          if ((e.target as HTMLElement).closest('input, textarea, .ib-list')) return
          e.preventDefault()
          setMenuAt({ x: e.clientX, y: e.clientY, route: (e.target as HTMLElement).closest<HTMLElement>('.nav-item[data-route]')?.dataset.route })
        }}
      >
        <Mend region="sidebar">
        <div className="sidebar-brand drag">
          {!collapsed && (
            <>
              {toggle}
              <button className="icon-btn no-drag" type="button" aria-label="Go back" title={`Go back (${mod}←)`} onClick={() => history.back()}>
                <Icon name="arrowLeft" size={15} />
              </button>
              <button className="icon-btn no-drag" type="button" aria-label="Go forward" title={`Go forward (${mod}→)`} onClick={() => history.forward()}>
                <Icon name="arrowRight" size={15} />
              </button>
            </>
          )}
        </div>

        {!collapsed && (
          <button type="button" className="sidebar-search" aria-label="Search" title={searchTitle} disabled={demo !== false} onClick={search}>
            <Icon name="search" size={16} />
            <span>Search</span>
          </button>
        )}

        {!collapsed && demo === false && <SidebarGitGraph />}

        {!collapsed && !navIcons && newChatButton}

        <NavTabs active={active} route={route} homeOpen={route === 'harness'} demo={demo} iconsOnly={iconsOnly} navIcons={navIcons} openTab={openTab}>
          {!collapsed && navIcons && newChatButton}
          {collapsed && (
            <>
              {toggle}
              <button className="icon-btn no-drag" type="button" aria-label="Search" title={searchTitle} disabled={demo !== false} onClick={search}>
                <Icon name="search" size={15} />
              </button>
            </>
          )}
        </NavTabs>

        {collapsed && agentsHere && <SidebarAgentRail homeOpen={route === 'harness'} />}
        {!collapsed && agentsHere && <SidebarAgents onSide={setListSide} homeOpen={route === 'harness'} />}
        {!collapsed && chatsShown && agentsHere ? (
          <div className="sidebar-chats" style={chatsHeight ? { flexBasis: chatsHeight } : undefined}>
            <PaneResizer axis="y" label="Resize the chats under the agents" min={80} keep={420} setWidth={setChatsHeight} />
            <SessionsNav current={loc.session} project={loc.project} />
          </div>
        ) : collapsed || !chatsShown ? null : demo === false ? <SessionsNav current={loc.session} project={loc.project} /> : demo === true ? <DemoSessionsNav go={go} /> : null}
        {!collapsed && !chatsShown && !agentsHere && <div className="sidebar-fill" />}

        {!collapsed && <UpdateReady />}
        <div className="sidebar-foot">
          <span title={collapsed ? 'Owner' : undefined} style={{ display: 'flex' }}>
            <MyAvatar
              size={20}
              fallback={
                <span className="avatar avatar-owner" style={{ width: 20, height: 20, fontSize: 9.5 }}>
                  N
                </span>
              }
            />
          </span>
          {!collapsed && (
            <span className="sidebar-user">
              Owner
              <span className="sidebar-conn" title={demo ? 'Showing the Figma demo data' : 'Everything is read from this Mac, Runlog and GitHub'}>
                {' '}
                · {demo ? 'fixtures' : 'local'}
              </span>
            </span>
          )}
          {demo === false && (
            <button
              type="button"
              className="icon-btn theme-toggle"
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              onClick={toggleTheme}
            >
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={15} />
            </button>
          )}
          {demo === false && !collapsed && (
            <>
              <button type="button" className="icon-btn float-toggle" aria-label="Floating chat" title={`Floating chat (${mod}J)`} onClick={toggleHarnessChat}>
                <Icon name="chat" size={15} />
              </button>
              <button type="button" className={`icon-btn float-toggle${terminalOpen ? ' is-on' : ''}`} aria-label="Terminal" aria-pressed={terminalOpen} title={`Terminal: your shell, beside the screen (${mod}æ)`} onClick={toggleTerminal}>
                <Icon name="terminal" size={15} />
              </button>
              <button type="button" className="icon-btn float-toggle" aria-label="Inspect an element" title={`Pick any part of the app to chat about changing it (${mod}⇧C)`} onClick={() => toggleInspect()}>
                <Icon name="eye" size={15} />
              </button>
              <button
                type="button"
                className="icon-btn sidebar-settings"
                aria-label="Settings" data-action="ui.openSettings"
                aria-haspopup="dialog"
                aria-expanded={settingsOpen}
                title={`Settings (${mod},)`}
                onClick={() => setSettingsOpen((o) => !o)}
              >
                <Icon name="sliders" size={15} />
              </button>
            </>
          )}
          {!collapsed && tag && (
            <span className="sidebar-conn sidebar-live sidebar-follow" title={tag.title}>
              {tag.label}
            </span>
          )}
          {!collapsed && held.length > 0 && (
            <span
              className="sidebar-conn sidebar-live sidebar-follow"
              title={liveHeldTitle(held)}
            >
              {liveHeldLabel(held)}
            </span>
          )}
          {!collapsed && linkRelayed(linkPath) && (
            <span className="sidebar-conn sidebar-live sidebar-follow" title={linkPathTitle(linkPath)}>
              {linkPathLabel(linkPath)}
            </span>
          )}
        </div>
        </Mend>
      </aside>
      </Profiler>

      <main className={`main${terminalOpen && demo === false ? ` has-terminal term-at-${terminalLayout.position}${terminalLayout.maximized ? ' term-max' : ''}${terminalUnder ? ` term-span-${terminalUnder}` : ''}` : ''}`} ref={main}>
        {bridgeError && (
          <div className="app-error" role="alert">
            {inBrowser ? bridgeError : <>Neurath could not reach its main process ({bridgeError}). Quit the app and run <code>npm run dev</code> again.</>}
          </div>
        )}
        {preview && preview.branch !== 'dev' && (
          <div className="preview-chip" role="status" title={`This window runs ${preview.root}, not the merged app. It goes back on its own when that preview stops.`}>
            Previewing <b>{preview.branch}</b>, not merged yet
            <button type="button" className="preview-back" onClick={() => void window.neurath.preview.stop()}>
              Back to main
            </button>
          </div>
        )}
        {backendStatus === 'restarting' && (
          <div className="backend-chip" role="status" aria-label="Reconnecting to the backend" title="Reconnecting to the backend (it restarts when its code changes). What you see stays until it answers." />
        )}
        {demo === false && FIXTURE_ROUTES.includes(route) && (
          <div className="demo-badge" title="This screen is not connected to live data yet">
            Demo data · not connected yet
          </div>
        )}
        <Profiler id={demo === false && KEPT_ROUTES.includes(route) ? 'screen:unkept' : `screen:${route}`} onRender={journalRender}>
        <Mend region={`screen:${route}`}>
        {route === 'overview' && demo === true && <Overview go={go} />}
        {route === 'overview' && demo === false && <LiveOverview />}
        {(route === 'conversation' || route === 'handoff') && <Conversation go={go} handoffOpen={route === 'handoff'} />}
        {route === 'conversations' && <Conversations />}
        {route === 'projects' && <Projects />}
        {route === 'team' && <Team />}
        {route === 'project' && loc.project && <Project key={loc.project} id={loc.project} />}
        {route === 'agent' && loc.agent && <AgentProfile key={loc.agent} id={loc.agent} />}
        {route === 'change' && loc.change && <Change key={loc.change.path ?? loc.change.sha} {...loc.change} />}
        {route === 'session' && loc.session && <Session key={`${loc.session.provider}:${loc.session.id}:${loc.session.agent ?? ''}`} {...loc.session} />}
        {route === 'graph' && demo === true && <ResearchGraph go={go} />}
        {demo === false && (route === 'graph' || runlogOpened) && (
          <div className="keep-alive" hidden={route !== 'graph'}>
            {phone ? <PhoneResearch theme={theme} /> : <ResearchRunlog theme={theme} side={side} />}
          </div>
        )}
        {route === 'notebooks' && demo === true && <ResearchNotebooks demo />}
        {demo === false && !phone && (route === 'notebooks' || notebooksOpened) && (
          <div className="keep-alive" hidden={route !== 'notebooks'}>
            <ResearchNotebooks demo={false} />
          </div>
        )}
        {route === 'files' && demo === true && <FileExplorer />}
        {route === 'files' && demo === false && filesRoot && ternOff === true && <LiveFileExplorer defaultRoot={filesRoot} />}
        {route === 'files' && demo === false && filesRoot && ternOff === false && filesView === 'explorer' && (
          <LiveFileExplorer defaultRoot={filesRoot} onTern={() => setFilesView('tern')} />
        )}
        {demo === false && ternOff === false && ternOpened && (
          <div className="keep-alive" hidden={route !== 'files' || filesView !== 'tern'}>
            <TernWorkspace onExplorer={() => setFilesView('explorer')} />
          </div>
        )}
        {route === 'harness' && demo === true && <HarnessEditor live={false} />}
        {route === 'compute' && demo === true && <Compute demo />}
        {route === 'wr-overview' && demo === true && <VentureOverview demo />}
        {route === 'machines' && demo === true && <StateMachines demo />}
        {route === 'architecture' && demo === true && <Architecture demo />}
        {route === 'skills' && demo === true && <Skills demo />}
        {route === 'tracker' && demo === true && <ResearchTracker demo />}
        {route === 'status' && demo === true && <p className="convs-empty muted">Projects reads your real boards, inbox and budgets, so it isn’t part of the demo.</p>}
        {route === 'notes' && demo === true && <p className="convs-empty muted">Notes is your real knowledge base, so it isn’t part of the demo.</p>}
        {route === 'learn' && demo === true && <p className="convs-empty muted">Learn embeds the real Lessons server on devbox, so it isn’t part of the demo.</p>}
        {route === 'tools' && demo === true && <p className="convs-empty muted">Tools counts your agents’ real tool calls, so it isn’t part of the demo.</p>}
        {route === 'life' && demo === true && <p className="convs-empty muted">Life searches your real liked and bookmarked tweets, so it isn’t part of the demo.</p>}
        {route === 'discover' && demo === true && <p className="convs-empty muted">Chats lists the real agent chats on this machine, so it isn’t part of the demo.</p>}
        {route === 'releases' && demo === true && <p className="convs-empty muted">Releases reads the real repository’s history, so it isn’t part of the demo.</p>}{route === 'gridex' && demo === true && <p className="convs-empty muted">Gridex reads the real Gridex API on devbox, so it isn’t part of the demo.</p>}
        {route === 'org' && demo === false && <TeamDiagram />}{route === 'traces' && <TracesScreen trace={loc.trace} demo={demo === true} />}
        </Mend>
        </Profiler>
        {demo === false && (
          <>
            <Kept id="screen:harness" show={route === 'harness'}><HarnessLive /></Kept>
            <Kept id="screen:compute" show={route === 'compute'}><Compute demo={false} /></Kept>
            <Kept id="screen:wr-overview" show={route === 'wr-overview'}><VentureOverview demo={false} /></Kept>
            <Kept id="screen:machines" show={route === 'machines'}><StateMachines demo={false} /></Kept>
            <Kept id="screen:architecture" show={route === 'architecture'}><Architecture demo={false} /></Kept>
            <Kept id="screen:skills" show={route === 'skills'}><Skills demo={false} /></Kept>
            <Kept id="screen:companies" show={route === 'companies'}><Companies /></Kept><Kept id="screen:gridex" show={route === 'gridex'}><Gridex /></Kept>
            <Kept id="screen:tracker" show={route === 'tracker'}><ResearchOrch route="runs"><ResearchTracker demo={false} /></ResearchOrch></Kept>
            <Kept id="screen:status" show={route === 'status'}>{phone ? <PhoneStatus /> : <ProjectsStatus />}</Kept>
            <Kept key={phone ? 'notes' : 'research'} id="screen:notes" show={route === 'notes'}>{phone ? <Notes /> : <ResearchPlatform />}</Kept>
            <Kept id="screen:learn" show={route === 'learn'}><EmbedFrame pane="learn" name="Learn" show={route === 'learn'}><Lessons /></EmbedFrame></Kept>
            <Kept id="screen:paper" show={route === 'paper'}><Paper /></Kept>
            <Kept id="screen:tools" show={route === 'tools'}><Tools /></Kept>
            <Kept id="screen:life" show={route === 'life'}><Life show={route === 'life'} /></Kept>
            <Kept id="screen:discover" show={route === 'discover'}><Discover /></Kept>
            <Kept id="screen:releases" show={route === 'releases'}><Releases /></Kept>
          </>
        )}
        {demo === false && <Mend region="terminal"><TerminalPane /></Mend>}
      </main>
      {phoneNav && <PhoneNav active={active} />}
      <ContextMenus />
      {phone && demo === false && <Mend region="phone-gestures"><PhoneGestures /></Mend>}
      {demo === false && <Mend region="arrivals"><Arrivals /></Mend>}
      {demo === false && <Mend region="safe-mode"><SafeModeBanner /></Mend>}
      {probe && <Mend region="loop-probe"><LoopProbe mode={probe} /></Mend>}
      {demo === false && <Mend region="notifications"><ChatNotifications /></Mend>}
      {demo === false && <Mend region="floating-chat"><FloatingWindows /></Mend>}
      {demo === false && <Mend region="inspector"><Inspector /></Mend>}
      <ContextMenu
        at={menuAt}
        onClose={() => setMenuAt(null)}
        header={menuNav && <NavColorMenu route={menuNav.route} label={menuNav.label} onClose={() => setMenuAt(null)} />}
        items={[
          { label: side === 'left' ? 'Move Primary Side Bar Right' : 'Move Primary Side Bar Left', key: 'm', run: () => setSide(side === 'left' ? 'right' : 'left') },
          {
            label: navIcons ? 'Show Tabs as a List' : 'Show Tabs as Icons at the Top',
            key: 't',
            run: () => setNavIcons(!navIcons),
            disabled: collapsed ? 'The collapsed sidebar already shows its tabs as icons' : undefined
          },
          {
            label: chatsShown ? 'Hide Projects and Chats' : 'Show Projects and Chats',
            key: 'p',
            separator: true,
            run: () => setChatsShown(!chatsShown),
            disabled: collapsed ? 'The collapsed sidebar shows only its tabs' : demo !== false ? 'Not part of the demo' : undefined
          },
          {
            label: listSide === 'sidebar' ? 'Move Agents List Beside Jarvis’s Chat' : 'Move Agents List to the Sidebar',
            key: 'a',
            run: () => setListSide(listSide === 'sidebar' ? 'left' : 'sidebar'),
            disabled: demo !== false ? 'Not part of the demo' : undefined
          },
          {
            label: 'Reset Tab Order',
            key: 'o',
            separator: true,
            run: () => setNavOrder([]),
            disabled: navOrder.length === 0 ? 'Tabs are in their default order; drag one (or ⌥↑/⌥↓) to reorder' : undefined
          },
          { label: collapsed ? 'Show Sidebar' : 'Hide Sidebar', key: 'h', separator: true, run: () => setCollapsed(!collapsed) }
        ]}
      />
      <Settings open={settingsOpen} onClose={closeSettings} />
      {goingTo && <GoToFile filesRoot={filesRoot} onOpen={goTo} onClose={() => setGoingTo(false)} />}
      {searching && <SearchChats onClose={() => setSearching(false)} />}
      <FindPostHost enabled={demo === false} />
    </div>
  )
}

const KEPT_ROUTES: string[] = ['harness','compute', 'wr-overview', 'machines', 'architecture', 'skills', 'companies', 'gridex', 'tracker', 'status', 'notes', 'tools', 'discover']
