import { useCallback, useRef, type CSSProperties, type ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { ClaudeGlyph } from '@/components/ProjectMark'
import { ComputeBadge } from '@/components/ComputeAsks'
import { BoardNav } from '@/components/SidebarNav'
import { NAV } from '@/data/nav'
import { applyOrder, flatOrder, groupNav, moveKey, useNavOrder } from '@/data/nav-order'
import { useNavDrag } from '@/data/nav-drag'
import { useFlip } from '@/data/flip'
import { useNavColors } from '@/data/nav-colors'
import { inBrowser } from '@/data/browser-bridge'
import { warmTab } from '@/data/warm'
import { NOTES_VIEW_KEY } from '@/data/notes'
import { COMPUTE_SECTION_KEY, type ComputeSection } from '@/data/compute-home'
import { updatePersistent, usePersistentState } from '@/data/persist'
import type { Route } from '@/data/route'
import { currentSub, NAV_SUBTABS, type SubTabs } from '@/data/nav-subtabs'
import { WR_TAB_KEY } from '@/data/venture-tabs'
import { LIFE_VIEW_KEY } from '@/data/life'

type NavItem = (typeof NAV)[number]
type NavEntry = NavItem | { route: 'board' }
const NAV_GROUPS = groupNav<NavEntry>([...NAV], (n) => n.route, (n) => 'child' in n && !!n.child)
const mod = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+'

export function NavTabs({ active, route, homeOpen, demo, iconsOnly, navIcons, openTab, children }: { active: Route; route: Route; homeOpen: boolean; demo: boolean | null; iconsOnly: boolean; navIcons: boolean; openTab: (i: number) => void; children?: ReactNode }) {
  const [order, setOrder] = useNavOrder()
  const groups = applyOrder(NAV_GROUPS, order)
  const ref = useRef<HTMLElement>(null)
  const latest = useRef(groups)
  latest.current = groups
  const move = useCallback((key: string, to: number) => setOrder(flatOrder(moveKey(latest.current, key, to))), [setOrder])
  useNavDrag(ref, move, !navIcons)
  useFlip(ref, flatOrder(groups).join(' '))
  const navColor = useNavColors()
  const [computeSection, setComputeSection] = usePersistentState<ComputeSection>(COMPUTE_SECTION_KEY, 'overview')
  const [wrTab, setWrTab] = usePersistentState<string>(WR_TAB_KEY, 'data')
  const [lifeView, setLifeView] = usePersistentState<string>(LIFE_VIEW_KEY, 'dashboard')
  const stored: Record<string, [string, (v: string) => void]> = { [COMPUTE_SECTION_KEY]: [computeSection, (v) => setComputeSection(v as ComputeSection)], [WR_TAB_KEY]: [wrTab, setWrTab], [LIFE_VIEW_KEY]: [lifeView, setLifeView] }
  const kidsOf = (r: string) => groups.find((g) => g.item.route === r)?.children ?? []
  const hasKids = (r: string) => kidsOf(r).length > 0
  const isOpen = (r: string) => active === r || kidsOf(r).some((c) => c.item.route === active)
  const reorderHint = navIcons ? '' : '\nDrag or ⌥↑/⌥↓ to reorder'

  const tab = (item: NavItem, child = false, i = 0) => (
    <button
      key={item.route}
      type="button"
      className={`nav-item${child ? ' is-child nav-sub' : ''}${active === item.route ? (NAV_SUBTABS[item.route] ? ' is-open' : ' is-active') : ''}`}
      style={child ? { ...navColor(item.route), '--i': i } as CSSProperties : navColor(item.route)}
      aria-expanded={!child && (NAV_SUBTABS[item.route] || hasKids(item.route)) ? isOpen(item.route) : undefined}
      aria-label={iconsOnly ? item.label : undefined}
      aria-keyshortcuts={navIcons ? undefined : 'Alt+ArrowUp Alt+ArrowDown'}
      data-route={item.route}
      data-drag={child ? item.route : undefined}
      data-flip={child ? item.route : undefined}
      title={`${item.route === 'status' ? 'Status: where every project stands' : inBrowser || !item.key ? item.label : `${item.label} (${mod}${item.key}${item.route === 'files' ? ` or ⇧${mod}F` : ''})`}${reorderHint}`}
      onPointerEnter={active === item.route ? undefined : () => warmTab(item.route)}
      onClick={() => {
        if (item.route === 'compute') setComputeSection('overview')
        if (item.route === 'notes') updatePersistent<string>(NOTES_VIEW_KEY, 'read', (v) => (v === 'read' ? 'tracker' : v))
        openTab(NAV.indexOf(item))
      }}
    >
      {item.glyph ? <ClaudeGlyph name={item.glyph} fallback={item.icon} /> : <Icon name={item.icon} />}
      {!iconsOnly && <span>{item.label}</span>}
      {item.route === 'compute' && demo === false && <ComputeBadge />}
    </button>
  )

  const sub = (parent: NavItem, s: SubTabs) => {
    const cur = currentSub(s, route, s.kind === 'key' ? stored[s.key]?.[0] : undefined)
    return s.items.map((t, i) => (
      <button
        key={t.id}
        type="button"
        className={`nav-item is-child nav-sub${cur === t.id ? ' is-active' : ''}`}
        style={{ '--i': i } as CSSProperties}
        aria-label={iconsOnly ? t.label : undefined}
        aria-current={cur === t.id ? 'page' : undefined}
        data-route={parent.route}
        data-sub={t.id}
        data-action="ui.openScreen"
        disabled={!!t.off}
        title={t.off ?? (t.title ? `${t.label}: ${t.title}` : t.label)}
        onClick={() => {
          if (s.kind === 'route') window.location.hash = `#/${t.id}`
          else {
            stored[s.key]?.[1](t.id)
            openTab(NAV.indexOf(parent))
          }
        }}
      >
        <Icon name={t.icon} />
        {!iconsOnly && <span>{t.label}</span>}
      </button>
    ))
  }

  return (
    <nav className="nav" ref={ref}>
      {children}
      {groups.map((g) => (
        <div key={g.key} className="nav-group" data-drag={g.key} data-flip={g.key}>
          {g.item.route === 'board' ? demo === false && <BoardNav homeOpen={homeOpen} iconsOnly={iconsOnly} /> : tab(g.item as NavItem)}
          {isOpen(g.item.route) && (
            <div className="nav-subs" role="group" aria-label={`${(g.item as NavItem).label ?? ''} sections`}>
              {g.children.map((c, i) => tab(c.item as NavItem, true, i))}
              {g.item.route !== 'board' && NAV_SUBTABS[g.item.route as Route] && sub(g.item as NavItem, NAV_SUBTABS[g.item.route as Route] as SubTabs)}
            </div>
          )}
        </div>
      ))}
    </nav>
  )
}
