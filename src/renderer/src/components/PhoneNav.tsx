import { useCallback, useEffect, useRef, useState } from 'react'
import { Icon, type IconName } from '@/components/icons'
import { UnreadBadge } from '@/components/Inbox'
import type { Route } from '@/data/route'
import { goHome } from '@/data/home'
import { scrollPageTop } from '@/data/phone-touch'
import { usePersistentState } from '@/data/persist'
import { COMPUTE_SECTION_KEY, type ComputeSection } from '@/data/compute-home'
import { DIAGRAM_VIEW_KEY, type DiagramMode } from '@/data/diagram'

interface Tab {
  route: Route
  label: string
  icon: IconName
  view?: DiagramMode
}

const TABS: Tab[] = [
  { route: 'harness', label: 'Agents', icon: 'agents' },
  { route: 'status', label: 'Vision', icon: 'list' },
  { route: 'graph', label: 'Research', icon: 'flask' },
  { route: 'notes', label: 'Notes', icon: 'book' }
]

const PHONE_MORE: Tab[] = [
  { route: 'org', label: 'Organization', icon: 'agents', view: 'org' },
  { route: 'org', label: 'Tree', icon: 'graph', view: 'tree' },
  { route: 'machines', label: 'State machines', icon: 'branch' },
  { route: 'architecture', label: 'Architecture', icon: 'share' },
  { route: 'skills', label: 'Skills', icon: 'sparkle' },
  { route: 'wr-overview', label: 'Venture', icon: 'owl' },
  { route: 'compute', label: 'Compute', icon: 'chip' },
  { route: 'tools', label: 'Tools', icon: 'wrench' },
  { route: 'releases', label: 'Releases', icon: 'checks' },
  { route: 'files', label: 'File explorer', icon: 'folder' }
]

export function PhoneNav({ active }: { active: Route }) {
  const [more, setMore] = useState(false)
  const close = useCallback(() => setMore(false), [])
  const [, setComputeSection] = usePersistentState<ComputeSection>(COMPUTE_SECTION_KEY, 'overview')
  const [view, setView] = usePersistentState<DiagramMode>(DIAGRAM_VIEW_KEY, 'tree')
  const go = (r: Route, to?: DiagramMode) => {
    setMore(false)
    if (!to && document.querySelector<HTMLElement>('.app')?.dataset.route === r) return scrollPageTop()
    if (to) setView(to)
    if (r === 'compute') setComputeSection('overview')
    if (r === 'harness') goHome()
    else window.location.hash = `/${r}`
  }
  const isOn = (t: Tab) => t.route === active && (!t.view || t.view === view)
  const inMore = PHONE_MORE.some(isOn)
  return (
    <>
      <nav className="ph-nav" aria-label="Screens">
        {TABS.map((t) => (
          <button key={t.route} type="button" className={`ph-nav-tab${active === t.route ? ' is-on' : ''}`} aria-current={active === t.route ? 'page' : undefined} onClick={() => go(t.route)}>
            <span className="ph-nav-icon">
              <Icon name={t.icon} size={22} />
              {t.route === 'harness' && <UnreadBadge corner />}
            </span>
            <span className="ph-nav-label">{t.label}</span>
          </button>
        ))}
        <button type="button" className={`ph-nav-tab${inMore || more ? ' is-on' : ''}`} aria-haspopup="dialog" aria-expanded={more} data-action="local" onClick={() => setMore((m) => !m)}>
          <span className="ph-nav-icon">
            <Icon name="grid" size={22} />
          </span>
          <span className="ph-nav-label">{PHONE_MORE.find(isOn)?.label ?? 'More'}</span>
        </button>
      </nav>
      {more && <MoreSheet isOn={isOn} go={go} close={close} />}
    </>
  )
}

function MoreSheet({ isOn, go, close }: { isOn: (t: Tab) => boolean; go: (r: Route, view?: DiagramMode) => void; close: () => void }) {
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    first.current?.focus()
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [close])
  return (
    <div className="ph-sheet-back" onClick={close}>
      <div className="ph-sheet" role="dialog" aria-label="More screens" onClick={(e) => e.stopPropagation()}>
        <span className="ph-sheet-grip" aria-hidden />
        {PHONE_MORE.map((t, i) => (
          <button key={t.label} ref={i === 0 ? first : undefined} type="button" className={`ph-sheet-item${isOn(t) ? ' is-on' : ''}`} aria-current={isOn(t) ? 'page' : undefined} onClick={() => go(t.route, t.view)}>
            <Icon name={t.icon} size={20} />
            <span>{t.label}</span>
            <Icon name="chevronRight" size={16} className="ph-sheet-go" />
          </button>
        ))}
      </div>
    </div>
  )
}
