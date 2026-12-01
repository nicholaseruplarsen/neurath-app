import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { showsHeadTabs, useChatTabs, useTabKeys } from '@/data/chat-tabs'
import { ChatTabPicker, HeadTabsContext } from '@/components/ChatTabs'
import { ChatGroups } from '@/components/ChatGroups'
import { InboxList } from '@/components/Inbox'
import { MainBoard } from '@/components/MainBoard'
import { Mend } from '@/components/Mend'
import { SIDEBAR_VIEW_KEY, type SidebarView } from '@/data/board'
import { BOARD_CHAT_KEY, closeBoardChat } from '@/data/board-topics'
import { Icon } from '@/components/icons'
import { lazyNamed } from '@/data/lazy-screens'
import { useCentre, useWide } from '@/data/agent-view'
import type { AreasScope } from '@/data/areas'
import { openAgent } from '@/data/home'
import { LIST_SIDE_KEY, LIST_WIDTH, markRead, useInbox, type ListSide } from '@/data/inbox'
import { JarvisLinksContext, useJarvis } from '@/data/jarvis'
import { onNeurath } from '@/data/live-agents'

const SideArea = lazyNamed(() => import('@/components/Areas'), 'SideArea')
const SpeedPanel = lazyNamed(() => import('@/components/SpeedPanel'), 'SpeedPanel')
import { usePersistentState } from '@/data/persist'
import { usePhoneLayout } from '@/data/phone'
import { useScrollMemory } from '@/data/scroll'
import { GRID_KEY, gridKeys } from '@/data/task-links'
import { sidePaneOpenProps } from '@/data/chat-open'
import { useHomeChat } from '@/data/tasks'
import { ChatGrid, type GridScope } from './harness/ChatGrid'
import { ChatPane } from './harness/ChatPane'
import { LeadAreas } from './harness/LeadAreas'
import { PhoneHome } from './PhoneHome'

function MainChatTabs({ children }: { children: ReactNode }) {
  const centre = useCentre()
  const root = useRef<HTMLDivElement>(null)
  const tabs = useChatTabs('main', centre ? { provider: 'claude-code', id: centre } : null, (t) => t !== 'harness' && !t.newIn && openAgent(t.id), undefined, 'replace')
  useTabKeys(root, tabs)
  return (
    <div className="main-chat-tabs" ref={root}>
      {!showsHeadTabs(tabs) && <ChatTabPicker tabs={tabs} like={centre} />}
      <HeadTabsContext.Provider value={tabs}>{children}</HeadTabsContext.Provider>
    </div>
  )
}

export function HarnessLive() {
  return usePhoneLayout() ? <PhoneHome /> : <HomeDesk />
}

function HomeDesk() {
  const [gridChoice, setGrid] = usePersistentState<boolean | null>(GRID_KEY, null)
  const gridWide = useWide(1500)
  const grid = gridChoice ?? gridWide
  const [gridW, setGridW] = usePersistentState('harness.gridWidth', 460)
  const [gridOpening, setGridOpening] = useState(false)
  const inbox = useInbox()
  const { value: jarvis } = useJarvis()
  const [listSide, setListSide] = usePersistentState<ListSide>(LIST_SIDE_KEY, 'left')
  const [listW, setListW] = usePersistentState<number>('jarvis.inbox.width', LIST_WIDTH)
  const [sidebarView] = usePersistentState<SidebarView>(SIDEBAR_VIEW_KEY, 'agents')
  const board = sidebarView === 'board'
  const [boardChat] = usePersistentState<string>(BOARD_CHAT_KEY, '')
  useEffect(() => {
    if (!board && boardChat) closeBoardChat()
  }, [board, boardChat])
  const centre = useCentre()
  const shown = inbox?.rows.find((r) => r.id === centre) ?? null
  const unreadHere = shown?.unread ?? 0
  useEffect(() => {
    if (shown && unreadHere > 0) void markRead(shown.id).catch(() => undefined)
  }, [shown?.id, unreadHere]) // eslint-disable-line react-hooks/exhaustive-deps
  useHomeChat()
  const sideToggle = sidePaneOpenProps(gridKeys('harness').selected, grid, () => import('@/components/Areas'))
  const main = useMemo(
    () => (
      <MainChatTabs>
      <ChatPane
        head={
          <button
            type="button"
            className={`icon-btn hxl-side-toggle${grid ? ' is-on' : ''}`}
            aria-label="Side pane"
            aria-pressed={grid}
            {...sideToggle}
            onClick={() => (setGridOpening(!grid), setGrid(!grid))}
            title={grid ? 'Hide the side pane' : 'Show the side pane: sessions, board, diagram, code, speed, stats, DEVBOX and history'}
          >
            <Icon name="overview" size={15} />
          </button>
        }
      />
      </MainChatTabs>
    ),
    [grid] // eslint-disable-line react-hooks/exhaustive-deps
  )
  const resize = (e: ReactPointerEvent) => {
    e.preventDefault()
    const x0 = e.clientX
    const w0 = gridW
    const move = (m: PointerEvent) => setGridW(Math.max(240, Math.min(window.innerWidth - 560, w0 - (m.clientX - x0))))
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('is-resizing')
    }
    document.body.classList.add('is-resizing')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  return (
    <LeadAreas row={shown} neurath={HARNESS_AREAS}>
    <div className="screen screen-harness screen-harness-live screen-jarvis">
      <div className={`hxl-body${grid ? ' has-grid' : ''}${gridOpening ? ' is-grid-opening' : ''} is-chat-only`} style={{ '--hxl-grid-w': `${gridW}px`, '--ib-w': `${listW}px` } as CSSProperties}>
        <JarvisLinksContext.Provider value={jarvis?.targets ?? null}>
        <div className={`ib${listSide === 'left' ? '' : ` is-${listSide}`}${board ? ` has-board${boardChat ? ' is-board-chat' : ''}` : ''}`}>
        {board && <Mend region="board"><MainBoard grid={grid} gridDown={sideToggle.onPointerDown} onGrid={() => (setGridOpening(!grid), setGrid(!grid))} /></Mend>}
        {listSide !== 'sidebar' && <InboxList inbox={inbox} selected={shown?.id ?? ''} onSelect={(r) => openAgent(r.id)} side={listSide} onSide={setListSide} onWidth={(w) => setListW(w ?? LIST_WIDTH)} />}
        <ChatGroups
          screen="harness"
          onResize={grid ? resize : undefined}
          onMainDrop={(c) => {
            if (!inbox?.rows.some((x) => x.id === c.id)) return false
            openAgent(c.id)
            return true
          }}
          main={main}
        />
        </div>
        </JarvisLinksContext.Provider>
        {grid && <SideArea pane="harness" />}
      </div>
    </div>
    </LeadAreas>
  )
}

const HARNESS_SCOPE: GridScope = { pane: 'harness', label: 'Chats working on Neurath', empty: 'No chat working on Neurath has written to its log in the last hour.', takes: onNeurath }
const HARNESS_AREAS: AreasScope = { pane: 'harness', sessions: <ChatGrid scope={HARNESS_SCOPE} />, label: 'Sessions', speed: <SpeedArea /> }

function SpeedArea() {
  const { ref, onScroll } = useScrollMemory('harness:speed', true)
  return (
    <div className="area-speed-scroll" ref={ref} onScroll={onScroll}>
      <SpeedPanel />
    </div>
  )
}
