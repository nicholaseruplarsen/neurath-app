import { preloadIdle } from '@/data/preload'
import { chatOpenProps } from '@/data/chat-open'
import { memo, useEffect, useRef, useState, type DragEvent, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { LIST_MAX, LIST_MIN } from '@/data/inbox'
import { Icon } from '@/components/icons'
import { AgentAvatar } from '@/components/AgentAvatar'
import { ContextMenu } from '@/components/ContextMenu'
import { agentMenu, moveAgentToGroup } from '@/data/agent-menu'
import { IconPicker } from '@/components/IconPicker'
import { useAvatars } from '@/data/avatars'
import { useFlip } from '@/data/flip'
import { RiseOnChange } from '@/components/Motion'
import { nameWithModel, personOf } from '../../../shared/inbox'
import { addGroup, ago, ARCHIVED_GROUP, ARCHIVED_OPEN_KEY, arrangeRows, foldedWithArchived, DENSITY_KEY, FOLDED_KEY, type ListDensity, type ListSide, GROUP_OF_KEY, GROUP_PINS_KEY, groupNames, groupOfRow, GROUPED_KEY, GROUPS_KEY, holdOrder, movePin, openFirstUnread, PINS_KEY, reloadInbox, removeGroup, searchRows, unreadTitle, useInbox, type InboxRow, type InboxView } from '@/data/inbox'
import { askName, menuError, type MenuItem } from '@/data/menu'
import { NewOrchestrator } from '@/components/NewOrchestrator'
import { NewCompany } from '@/components/NewCompany'
import { usePersistentState } from '@/data/persist'
import { requestOpenChat } from '@/data/requests'
import { NewAgentPicker } from '@/components/NewAgentPicker'
import { goHome } from '@/data/home'
import { startChatDrag } from '@/data/chat-groups'
import { useRowSwipe } from '@/data/phone'
import { useFollowSelected } from '@/data/follow-selected'
import { useTierRole } from '@/data/tier-roles'
import { OwnedStrip } from '@/components/OwnedStrip'
import { fixedOwner } from '../../../shared/agent-owners'
const SIDE_WORD: Record<ListSide, string> = { left: 'Left', right: 'Right', top: 'to the Top', sidebar: 'to the Sidebar' }

const ROLE_TITLE: Record<string, string> = { COO: 'Chief of staff: triages what agents send', Orchestrator: 'Orchestrator: owns a project and routes its work to tasks', Lead: 'Lead: runs part of a project under an orchestrator', Judge: 'Judge: watches other agents\u2019 work and reviews it', SWE: 'Software engineer: a task that builds or fixes', RS: 'Research scientist: a research task', Ops: 'Compute: machines and jobs', SRE: 'Reliability: watches a system and fixes failures' }

const STATE_LABEL: Record<InboxRow['state'], string> ={ working: 'Working', needs_you: 'Needs you', idle: 'Idle', done: 'Done' }

export function InboxList({ inbox, selected, onSelect, side, onSide, onWidth, swipe = false }: { inbox: InboxView | null; selected: string; onSelect: (row: InboxRow) => void; side: ListSide; onSide: (side: ListSide) => void; onWidth: (w: number | null) => void; swipe?: boolean }) {
  const [query, setQuery] = useState('')
  const tierRole = useTierRole()
  const [menuAt, setMenuAt] = useState<{ x: number; y: number; row: InboxRow | null; group: string | null } | null>(null)
  const [picking, setPicking] = useState<{ id: string; name: string } | null>(null)
  const [making, setMaking] = useState(false)
  const [founding, setFounding] = useState(false)
  const [naming, setNaming] = useState(false)
  const [dropOn, setDropOn] = useState<string | null>(null)
  const avatars = useAvatars()
  const other: ListSide = side === 'left' ? 'right' : 'left'
  const moveLabel = side === 'sidebar' ? 'Move Agents List Beside the Chat' : `Move Agents List ${SIDE_WORD[other]}`
  const moves = (['left', 'right', 'top', 'sidebar'] as ListSide[]).filter((s) => s !== side).map((s) => ({ label: `Move Agents List ${SIDE_WORD[s]}`, key: s === 'sidebar' ? 'b' : s[0], run: () => onSide(s) }))
  const [density, setDensity] = usePersistentState<ListDensity>(DENSITY_KEY, 'comfortable')
  const compact = density === 'compact' && side !== 'top'
  const [searching, setSearching] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const held = useRef<string[] | null>(null)
  const [, resort] = useState(0)
  const listed = side === 'top' ? (inbox?.rows ?? []).filter((r) => !r.archived || r.id === selected) : (inbox?.rows ?? [])
  const rows = holdOrder(searchRows(listed, query), held.current)
  const unreadTop = (inbox?.rows ?? []).filter((r) => r.unread > 0 && r.id !== selected).slice(0, 3).map((r) => r.id).join(',')
  useEffect(() => (unreadTop ? preloadIdle(unreadTop.split(',')) : undefined), [unreadTop])
  const [pins, setPins] = usePersistentState<string[]>(PINS_KEY, [])
  const [grouped, setGrouped] = usePersistentState(GROUPED_KEY, false)
  const [foldedGroups, setFolded] = usePersistentState<string[]>(FOLDED_KEY, [])
  const [archivedOpen, setArchivedOpen] = usePersistentState(ARCHIVED_OPEN_KEY, false)
  const folded = foldedWithArchived(foldedGroups, archivedOpen)
  const [moved] = usePersistentState<Record<string, string>>(GROUP_OF_KEY, {})
  const [groupPins, setGroupPins] = usePersistentState<string[]>(GROUP_PINS_KEY, [])
  const [madeGroups] = usePersistentState<string[]>(GROUPS_KEY, [])
  const [ownedTree] = usePersistentState('inbox.ownedTree', true)
  const ownedOf = new Map<string, InboxRow[]>()
  const liveRows = (inbox?.rows ?? []).filter((x) => !x.archived)
  const ownerOf = (x: InboxRow) => {
    const fixed = fixedOwner(x.name)
    if (fixed === undefined) return x.owner
    return fixed === null ? undefined : liveRows.find((o) => o.id !== x.id && o.name === fixed)?.id
  }
  if (ownedTree && side !== 'top' && !query.trim())
    for (const x of inbox?.rows ?? []) {
      const owner = ownerOf(x)
      if (owner && !x.archived) ownedOf.set(owner, [...(ownedOf.get(owner) ?? []), x])
    }
  const { parts, shown } = arrangeRows(rows, pins, side !== 'top' && grouped, folded, side === 'top' || !!query.trim(), moved, groupPins, madeGroups)
  const allGroups = groupNames(inbox?.rows ?? [], moved, madeGroups).filter((g) => g !== ARCHIVED_GROUP)
  const inGroup = new Set(parts.flatMap((p) => (p.kind === 'row' && p.groupPinned ? [p.row.id] : [])))
  const pinsOf = (r: InboxRow) => (pins.includes(r.id) ? 'top' : inGroup.has(r.id) ? 'group' : null)
  const together = (a: InboxRow, b: InboxRow) => pinsOf(a) !== null && pinsOf(a) === pinsOf(b) && (pinsOf(a) === 'top' || groupOfRow(a, moved) === groupOfRow(b, moved))
  const reorder = (a: InboxRow, b: InboxRow) => (pinsOf(a) === 'top' ? setPins : setGroupPins)((p) => movePin(p, a.id, b.id))
  const togglePin = (r: InboxRow) => r.kind !== 'jarvis' && setPins((p) => (p.includes(r.id) ? p.filter((x) => x !== r.id) : [...p, r.id]))
  const toggleFold = (g: string) => (g === ARCHIVED_GROUP ? setArchivedOpen((o) => !o) : setFolded((f) => (f.includes(g) ? f.filter((x) => x !== g) : [...f, g])))
  const dragging = useRef<InboxRow | null>(null)
  const carried = useRef<InboxRow | null>(null)
  const drag = (r: InboxRow) => ({
    draggable: true,
    onDragStart: (e: DragEvent<HTMLElement>) => {
      dragging.current = pinsOf(r) ? r : null
      carried.current = r.kind === 'jarvis' ? null : r
      startChatDrag(e, { provider: 'claude-code', id: r.id, title: r.name, cwd: r.cwd ?? undefined })
    },
    ...(pinsOf(r)
      ? {
          onDragOver: (e: DragEvent<HTMLElement>) => {
            if (!dragging.current || !together(dragging.current, r)) return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'move'
            if (dragging.current.id !== r.id) reorder(dragging.current, r)
          },
          onDrop: (e: DragEvent<HTMLElement>) => e.preventDefault()
        }
      : {}),
    onDragEnd: () => {
      dragging.current = null
      carried.current = null
      setDropOn(null)
    }
  })
  const dropInto = (g: string) => ({
    onDragOver: (e: DragEvent<HTMLElement>) => {
      const r = carried.current
      if (!r || groupOfRow(r, moved) === g) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      if (dropOn !== g) setDropOn(g)
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOn((d) => (d === g ? null : d))
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      e.preventDefault()
      setDropOn(null)
      if (carried.current) moveAgentToGroup(carried.current, g)
    }
  })
  const newGroup = () =>
    askName({
      title: 'New group',
      value: '',
      note: 'An empty group: drag agents onto its header, or use Move to group › on one.',
      save: (name) => {
        addGroup(name, allGroups)
      }
    })
  const listMenu = (group: string | null): MenuItem[] => [
    { label: 'New Group…', key: 'n', run: newGroup },
    { label: 'New Orchestrator…', key: 'o', run: () => setMaking(true) },
    { label: 'New Company…', key: 'y', action: 'local', run: () => setFounding(true) },
    ...(group && madeGroups.includes(group)
      ? [{ label: `Remove ${group}`, key: 'd', disabled: rows.some((r) => r.kind !== 'jarvis' && groupOfRow(r, moved) === group) ? 'Move its agents out first' : undefined, run: () => { try { removeGroup(group, inbox?.rows ?? [], moved) } catch (e) { menuError(e) } } }]
      : []),
    ...view.map((v, i) => (i === 0 ? { ...v, separator: true } : v))
  ]
  const listRef = useRef<HTMLElement>(null)
  useFlip(listRef, parts.map((p) => (p.kind === 'head' ? `h:${p.id}` : p.row.id)).join(' '), { duration: 'calc(var(--dur) * 0.9)', enabled: !query })
  useRowSwipe(listRef, swipe)
  const foldedGroupOf = (id: string) => {
    const r = inbox?.rows.find((x) => x.id === id)
    if (!r || side === 'top' || (!grouped && !r.archived) || query.trim() || r.kind === 'jarvis' || pins.includes(r.id)) return null
    const g = groupOfRow(r, moved)
    return folded.includes(g) ? g : null
  }
  useFollowSelected(listRef, selected, !!inbox?.rows.some((r) => r.id === selected), foldedGroupOf, (g) => (g === ARCHIVED_GROUP ? setArchivedOpen(true) : setFolded((f) => f.filter((x) => x !== g))))
  const swipeActs = (r: InboxRow) => agentMenu(r, { groups: allGroups, open: selected, onIcon: () => undefined, view: [] }).filter((i) => /^(Mark as (un)?read|Archive)$/.test(i.label))
  const view = [
    ...(side !== 'top'
      ? [
          { label: 'Group by Owner', key: 'g', checked: grouped, run: () => setGrouped((g) => !g) },
          { label: 'Compact Rows', key: 'c', checked: compact, run: () => setDensity(compact ? 'comfortable' : 'compact') }
        ]
      : []),
    ...moves
  ]
  const pressed = useRef<string | null>(null)
  const openRow = (r: InboxRow) => (e: MouseEvent) => {
    const byPointer = e.detail > 0
    const same = pressed.current === r.id
    pressed.current = null
    if (!e.isTrusted || (byPointer && !same)) return
    if (e.metaKey) togglePin(r)
    else onSelect(r)
  }
  const release = (el: HTMLElement) => {
    if (el.contains(document.activeElement) || el.matches(':hover')) return
    held.current = null
    resort((n) => n + 1)
  }
  const hold = {
    onFocus: () => {
      held.current ??= rows.map((r) => r.id)
    },
    onBlur: (e: FocusEvent<HTMLElement>) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
      const el = e.currentTarget
      setTimeout(() => release(el))
    },
    onPointerEnter: () => {
      held.current ??= rows.map((r) => r.id)
    },
    onPointerLeave: (e: { currentTarget: HTMLElement }) => {
      const el = e.currentTarget
      setTimeout(() => release(el))
    },
    onPointerDown: (e: { target: EventTarget }) => {
      pressed.current = (e.target as HTMLElement).closest?.('[data-id]')?.getAttribute('data-id') ?? null
    }
  }
  const now = Date.now()
  const walk = (shown: InboxRow[], keys: [string, string]) => (e: KeyboardEvent<HTMLElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[data-row]')]
    const at = items.indexOf(document.activeElement as HTMLButtonElement)
    const from = at >= 0 ? at : shown.findIndex((r) => r.id === selected)
    let to = -1
    if (e.altKey && at >= 0 && (e.key === keys[0] || e.key === keys[1]) && pinsOf(shown[at])) {
      e.preventDefault()
      const mine = shown.filter((r) => together(shown[at], r))
      const over = mine[mine.findIndex((r) => r.id === shown[at].id) + (e.key === keys[1] ? 1 : -1)]
      if (over) reorder(shown[at], over)
      return
    }
    if (e.key === keys[1]) to = Math.min(items.length - 1, from + 1)
    else if (e.key === keys[0]) to = Math.max(0, from - 1)
    else if (e.key === 'Home') to = 0
    else if (e.key === 'End') to = items.length - 1
    else if (e.key === 'Enter' && at >= 0) {
      e.preventDefault()
      if (shown[at].id !== selected) onSelect(shown[at])
      focusComposer(e.currentTarget)
      return
    } else return
    e.preventDefault()
    if (to < 0 || !shown[to]) return
    items[to].focus()
    if (shown[to].id !== selected) onSelect(shown[to])
  }
  return (
    <nav
      ref={listRef}
      className={`ib-list${compact ? ' is-compact' : ''}${side === 'sidebar' ? ' is-sidebar' : ''}`}
      aria-label="Agents"
      onContextMenu={(e) => {
        if ((e.target as HTMLElement).closest('input')) return
        e.preventDefault()
        const id = (e.target as HTMLElement).closest<HTMLElement>('[data-row]')?.dataset.id
        const group = (e.target as HTMLElement).closest<HTMLElement>('[data-group]')?.dataset.group ?? null
        setMenuAt({ x: e.clientX, y: e.clientY, row: rows.find((r) => r.id === id) ?? null, group })
      }}
    >
      <ContextMenu
        at={menuAt}
        onClose={() => setMenuAt(null)}
        label={menuAt?.row ? menuAt.row.name : 'Agents list'}
        items={
          !menuAt ? [] : menuAt.row
            ? agentMenu(menuAt.row, {
                groups: allGroups,
                open: selected,
                onIcon: () => setPicking(menuAt.row),
                iconBlocked: menuAt.row.kind === 'jarvis' ? 'Jarvis is always Arthas' : avatars && !avatars.icons.length ? 'No icons: put the classic Warcraft III icons in ~/.neurath/icons/wc3' : undefined,
                view
              })
            : listMenu(menuAt.group)
        }
      />
      {making && (
        <NewOrchestrator
          parents={(inbox?.rows ?? []).filter((r) => r.kind === 'orchestrator').map((r) => ({ id: r.id, name: r.name }))}
          onClose={() => setMaking(false)}
          onMade={(made) => {
            setMaking(false)
            setGrouped(true)
            void reloadInbox()
            setPicking(made)
          }}
        />
      )}
      {founding && (
        <NewCompany
          onClose={() => setFounding(false)}
          onMade={() => {
            setFounding(false)
            setGrouped(true)
            void reloadInbox()
          }}
        />
      )}
      {naming && (
        <NewAgentPicker
          where="in the Harness chat"
          onClose={() => setNaming(false)}
          onStarted={(id) => {
            requestOpenChat(id)
            goHome()
          }}
        />
      )}
      {picking && (
        <IconPicker
          name={picking.name}
          onClose={() => {
            const id = picking.id
            setPicking(null)
            requestAnimationFrame(() => document.querySelector<HTMLElement>(`.ib-list [data-id="${id}"]`)?.focus())
          }}
        />
      )}
      {side === 'top' ? (
        <div className="ib-strip" {...hold} onKeyDown={walk(shown, ['ArrowLeft', 'ArrowRight'])}>
          {shown.map((r) => (
            <button
              key={r.id}
              {...drag(r)}
              type="button"
              data-row
              data-id={r.id}
              data-flip={r.id}
              tabIndex={r.id === selected ? 0 : -1}
              className={`ib-chip${r.id === selected ? ' is-selected' : ''}`}
              {...chatOpenProps(r.id)}
              data-state={r.state}
              aria-label={`${nameWithModel(r)}${r.unread ? `, ${r.unread} unread` : ''}`}
              title={`${nameWithModel(r)}${r.doing ? ` · ${r.doing}` : ''}\n${STATE_LABEL[r.state]}${r.unread ? ` · ${r.unread} unread` : ''}${r.latest ? `\n${r.latest.text}` : ''}\n${pinHint(r, pins)}`}
              onClick={openRow(r)}
            >
              <AgentAvatar agent={r} size={30} jarvis={r.kind === 'jarvis'} id={r.id} nested />
              {r.state !== 'idle' && r.state !== 'done' && <span className="ib-state" data-state={r.state} aria-hidden />}
              <span className="ib-role" aria-hidden>{tierRole(r)}</span>
              {r.unread > 0 && <span className="ib-chip-unread">{r.unread}</span>}
            </button>
          ))}
          <button type="button" className="icon-btn ib-move" aria-label={moveLabel} title={`${moveLabel} of the chat (right-click for other places)`} onClick={() => onSide(other)}>
            <Icon name="sidebar" size={14} />
          </button>
        </div>
      ) : (
      <>
      <div className="ib-head">
        {searching ? (
          <input
            className="input ib-search"
            autoFocus
            placeholder="Search agents"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setQuery('')
                setSearching(false)
                focusRow(e.currentTarget.closest('nav'))
              } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
                e.preventDefault()
                const nav = e.currentTarget.closest('nav')
                if (!rows.some((r) => r.id === selected) && rows[0]) onSelect(rows[0])
                requestAnimationFrame(() => focusRow(nav))
              }
            }}
            onBlur={() => !query && setSearching(false)}
          />
        ) : (
          <span className="ib-title">
            Agents
            {inbox && inbox.unread > 0 && (
              <button type="button" className="ib-count" aria-label={`${inbox.unread} unread: open the first`} title={unreadTitle(inbox)} onClick={() => openFirstUnread(inbox)}>
                {inbox.unread > 99 ? '99+' : inbox.unread}
              </button>
            )}
          </span>
        )}
        <span className="ib-head-btns">
        {swipe && (
          <button type="button" className="icon-btn" aria-label="Refresh the agents" title="Refresh the agents (or pull the list down)" disabled={refreshing} onClick={() => {
            setRefreshing(true)
            void reloadInbox().finally(() => setRefreshing(false))
          }}>
            <Icon name="refresh" size={14} />
          </button>
        )}
        <button type="button" className="icon-btn" aria-label="New chat" title="Start a new chat with a new agent: pick its face and name" aria-haspopup="dialog" data-action="agent.newNamedChat" onClick={() => setNaming(true)}>
          <Icon name="plus" size={14} />
        </button>
        <button type="button" className={`icon-btn${searching ? ' is-on' : ''}`} aria-label="Search agents" title="Search agents by name, task or message" onClick={() => setSearching((s) => !s)}>
          <Icon name="search" size={14} />
        </button>
        </span>
      </div>
      <ul className="ib-rows" {...hold} onKeyDown={walk(shown, ['ArrowUp', 'ArrowDown'])}>
        {!inbox && <li className="ib-empty muted small">Reading the agents…</li>}
        {inbox && !rows.length && <li className="ib-empty muted small">{query ? 'No agent matches.' : 'No agent has written yet.'}</li>}
        {parts.map((p) => {
          if (p.kind === 'head') {
            const label = (
              <>
                <span className="ib-group-name">{p.label}</span>
                <span className="ib-group-count">{p.count}</span>
                {p.folded && p.unread > 0 && <span className="ib-chip-unread">{p.unread}</span>}
              </>
            )
            return (
              <li key={p.id} data-flip={`h:${p.id}`} className={`ib-group${dropOn === p.label && p.id.startsWith('group:') ? ' is-drop' : ''}`} {...(p.id.startsWith('group:') && p.label !== ARCHIVED_GROUP ? { 'data-group': p.label, ...dropInto(p.label) } : {})}>
                {p.folded === null ? (
                  <span className="ib-group-head">{label}</span>
                ) : (
                  <button type="button" className={`ib-group-head is-fold${p.folded ? ' is-folded' : ''}`} aria-expanded={!p.folded} title={`${p.folded ? 'Show' : 'Hide'} ${p.label}'s ${p.count} agent${p.count === 1 ? '' : 's'}${p.folded ? '' : ' (any that need you stay shown)'}`} onClick={() => toggleFold(p.label)}>
                    <Icon name="chevronDown" size={12} className="ib-group-chev" />
                    {label}
                  </button>
                )}
              </li>
            )
          }
          const r = p.row
          return (
          <li key={r.id} className={swipe ? 'ib-swipe' : undefined}>
            {swipe && (
              <span className="ib-swipe-acts">
                {swipeActs(r).map((a) => (
                  <button
                    key={a.label}
                    type="button"
                    tabIndex={-1}
                    className={`ib-swipe-act${a.label === 'Archive' ? ' is-archive' : ''}`}
                    disabled={!!a.disabled}
                    title={a.disabled ?? `${a.label}: ${r.name}`}
                    aria-label={`${a.label}: ${r.name}`}
                    onClick={(e) => {
                      e.currentTarget.closest('.ib-swipe')?.classList.remove('is-swiped')
                      void Promise.resolve(a.run?.()).catch(menuError)
                    }}
                  >
                    {a.label === 'Archive' ? 'Archive' : a.label === 'Mark as read' ? 'Read' : 'Unread'}
                  </button>
                ))}
              </span>
            )}
            <button
              type="button"
              {...drag(r)}
              data-row
              data-id={r.id}
              data-flip={r.id}
              tabIndex={r.id === selected || (!shown.some((x) => x.id === selected) && r === shown[0]) ? 0 : -1}
              className={`ib-row${r.id === selected ? ' is-selected' : ''}${r.unread ? ' is-unread' : ''}`}
              data-state={r.state}
              onClick={openRow(r)}
              {...chatOpenProps(r.id)}
              title={`${nameWithModel(r)}${tierRole(r) ? ` (${ROLE_TITLE[tierRole(r)!] ?? tierRole(r)})` : ''}${personOf(r.name) ? `, named after ${personOf(r.name)}` : ''}${r.doing ? ` · ${r.doing}` : ''}\n${STATE_LABEL[r.state]}${r.unread ? ` · ${r.unread} unread` : ''}\n${pinHint(r, pins, p.groupPinned)}`}
            >
              <InboxRowBody r={r} compact={compact} pinned={pins.includes(r.id) || !!p.groupPinned} role={tierRole(r) ?? null} at={ago(r.latest?.at ?? r.at, now)} />
            </button>
            {ownedOf.has(r.id) && <OwnedStrip owner={r} owned={ownedOf.get(r.id)!} />}
          </li>
          )
        })}
      </ul>
      {side !== 'sidebar' && <ListResizer side={side} onWidth={onWidth} />}
      </>
      )}
    </nav>
  )
}

const InboxRowBody = memo(function InboxRowBody({ r, compact, pinned, role, at }: { r: InboxRow; compact: boolean; pinned: boolean; role: string | null; at: string }) {
  return (
    <>
      <span className="ib-avatar-wrap">
        <AgentAvatar agent={r} size={compact ? 22 : 32} jarvis={r.kind === 'jarvis'} id={r.id} nested />
        {r.state !== 'idle' && r.state !== 'done' && <span className="ib-state" data-state={r.state} aria-label={STATE_LABEL[r.state]} />}
        {!compact && r.unread > 0 && <span className="ib-chip-unread" aria-hidden>{r.unread}</span>}
      </span>
      {compact ? (
        <span className="ib-main">
          <span className="ib-line1">
            <span className="ib-who"><span className="ib-name">{r.name}</span>{role && <span className="ib-name-role" title={ROLE_TITLE[role] ?? role}>{role}</span>}</span>
            {pinned && <Icon name="pin" size={11} className="ib-pin" />}
            {r.unread > 0 ? <span className="ib-chip-unread" aria-hidden>{r.unread > 99 ? '99+' : r.unread}</span> : <span className="ib-at">{at}</span>}
          </span>
        </span>
      ) : (
      <span className="ib-main">
        <span className="ib-line1">
          <span className="ib-who"><span className="ib-name">{r.name}</span>{role && <span className="ib-name-role" title={ROLE_TITLE[role] ?? role}>{role}</span>}</span>
          {pinned && <Icon name="pin" size={11} className="ib-pin" />}
          <span className="ib-at">{at}</span>
        </span>
        <span className="ib-line2">
          <RiseOnChange className="ib-latest" value={r.latest?.at ?? null}>{r.latest ? r.latest.text : r.state === 'working' ? 'Working…' : 'Nothing yet'}</RiseOnChange>
          {r.state === 'needs_you' && <span className="ib-needs">Needs you</span>}
        </span>
      </span>
      )}
    </>
  )
})

function pinHint(r: InboxRow, pins: string[], groupPinned = false): string {
  if (r.kind === 'jarvis') return 'Always first'
  if (groupPinned && !pins.includes(r.id)) return 'Pinned to its group: drag or ⌥↑/⌥↓ to reorder, Unpin from Group in its menu'
  return pins.includes(r.id) ? 'Pinned: drag or ⌥↑/⌥↓ to reorder, ⌘-click to unpin' : '⌘-click to pin to the top'
}

function focusRow(nav: Element | null) {
  ;(nav?.querySelector<HTMLElement>('[data-row].is-selected') ?? nav?.querySelector<HTMLElement>('[data-row]'))?.focus()
}

function focusComposer(from: HTMLElement) {
  const area = from.closest('.ib') ?? document.querySelector('.screen-jarvis .ib')
  let tries = 0
  const go = () => {
    const box = area?.querySelector<HTMLTextAreaElement>('.hxl-composer textarea')
    if (box && !box.disabled) box.focus()
    else if (++tries < 20) requestAnimationFrame(go)
  }
  requestAnimationFrame(go)
}

export function UnreadBadge({ corner = false }: { corner?: boolean }) {
  const inbox = useInbox()
  if (!inbox?.unread) return null
  return (
    <span
      className={`nav-badge${corner ? ' is-corner' : ''}`}
      aria-label={`${inbox.unread} unread from your agents`}
      title={unreadTitle(inbox)}
      onClick={(e) => {
        e.stopPropagation()
        e.preventDefault()
        openFirstUnread(inbox)
      }}
    >
      {inbox.unread > 99 ? '99+' : inbox.unread}
    </span>
  )
}

function ListResizer({ side, onWidth }: { side: ListSide; onWidth: (w: number | null) => void }) {
  const [dragging, setDragging] = useState(false)
  const clamp = (w: number) => Math.round(Math.max(LIST_MIN, Math.min(LIST_MAX, w)))
  const dir = side === 'right' ? -1 : 1
  return (
    <div
      className={`ib-resizer${dragging ? ' is-dragging' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the agents list"
      title="Drag to resize · double-click to reset"
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        const target = e.currentTarget
        const from = target.parentElement!.getBoundingClientRect().width
        const start = e.clientX
        target.setPointerCapture(e.pointerId)
        setDragging(true)
        document.body.classList.add('is-resizing')
        const move = (ev: PointerEvent) => onWidth(clamp(from + dir * (ev.clientX - start)))
        const up = () => {
          target.removeEventListener('pointermove', move)
          target.removeEventListener('pointerup', up)
          target.removeEventListener('pointercancel', up)
          document.body.classList.remove('is-resizing')
          setDragging(false)
        }
        target.addEventListener('pointermove', move)
        target.addEventListener('pointerup', up)
        target.addEventListener('pointercancel', up)
      }}
      onDoubleClick={() => onWidth(null)}
      onKeyDown={(e) => {
        const step = (e.shiftKey ? 48 : 16) * dir
        const now = e.currentTarget.parentElement!.getBoundingClientRect().width
        if (e.key === 'ArrowRight') onWidth(clamp(now + step))
        else if (e.key === 'ArrowLeft') onWidth(clamp(now - step))
        else return
        e.preventDefault()
      }}
    />
  )
}
