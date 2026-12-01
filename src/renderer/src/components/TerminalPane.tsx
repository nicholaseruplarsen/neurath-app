import { Fragment, useEffect, useRef, useState, type DragEvent, type RefObject } from 'react'
import { Icon } from '@/components/icons'
import { ContextMenu } from '@/components/ContextMenu'
import { PaneResizer } from '@/components/PaneResizer'
import { SplitDivider } from '@/components/SplitDivider'
import { usePersistentState } from '@/data/persist'
import {
  EMPTY_LAYOUT,
  SEND_EVENT,
  TERMINAL_DEFAULT_HEIGHT,
  TERMINAL_DEFAULT_WIDTH,
  TERMINAL_HEIGHT,
  TERMINAL_LAYOUT,
  TERMINAL_OPEN,
  TERMINAL_SPAN,
  TERMINAL_WIDTH,
  TERM_DOCKS,
  TOGGLE_EVENT,
  addTab,
  dockOf,
  dockTerminal,
  dockZones,
  endShell,
  focusedTerminal,
  insertIntoChat,
  isTerminalKey,
  lastCommandBlock,
  lastCommandLine,
  mergeTab,
  moveTerm,
  onTerminalChange,
  pasteIntoTerminal,
  removeTerm,
  reorderTab,
  screenBlock,
  selectionBlock,
  splitTerm,
  terminalSelection,
  useLocalTerminal,
  type ShellState,
  type TermDock,
  type TermLayout,
  type TermSpan
} from '@/data/local-terminal'
import { CONTEXT_LINES, DEFAULT_CONTEXT_LINES, TERMINAL_AUTO, TERMINAL_LINES, TERMINAL_PRIVATE, setTerminalShared, useTerminalContextSync } from '@/data/terminal-context'

const mod = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+'
const CLOSE_MS = 160
const DRAG_TYPE = 'application/x-neurath-terminal-tab'

interface Info {
  title: string
  busy: boolean
  state: ShellState
}
interface Controls {
  focus: () => void
  restart: () => void
  clear: () => void
}

export function TerminalPane() {
  const [open, setOpen] = usePersistentState(TERMINAL_OPEN, false)
  const [height, setHeight] = usePersistentState(TERMINAL_HEIGHT, TERMINAL_DEFAULT_HEIGHT)
  const [width, setWidth] = usePersistentState(TERMINAL_WIDTH, TERMINAL_DEFAULT_WIDTH)
  const [span] = usePersistentState<TermSpan>(TERMINAL_SPAN, 'full')
  const [layout, setLayout] = usePersistentState<TermLayout>(TERMINAL_LAYOUT, EMPTY_LAYOUT)
  const [closing, setClosing] = useState(false)
  const pane = useRef<HTMLElement>(null)
  const controls = useRef(new Map<string, Controls>())
  const [infos, setInfos] = useState<Record<string, Info>>({})
  const cameFrom = useRef<HTMLElement | null>(null)
  const [, setTick] = useState(0)
  useEffect(() => onTerminalChange(() => setTick((t) => t + 1)), [])
  const [note, setNote] = useState('')
  useEffect(() => {
    if (!note) return
    const t = setTimeout(() => setNote(''), 3500)
    return () => clearTimeout(t)
  }, [note])
  const [menu, setMenu] = useState<{ x: number; y: number; term?: string } | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const [dropOn, setDropOn] = useState<string | null>(null)
  const [zones, setZones] = useState<ReturnType<typeof dockZones>>([])
  useTerminalContextSync()
  const [autoContext, setAutoContext] = usePersistentState(TERMINAL_AUTO, true)
  const [contextLines, setContextLines] = usePersistentState(TERMINAL_LINES, DEFAULT_CONTEXT_LINES)
  const [hidden] = usePersistentState<Record<string, boolean>>(TERMINAL_PRIVATE, {})

  const activeTab = layout.tabs.find((t) => t.id === layout.active) ?? layout.tabs[0]
  const focusedKey = () => {
    const f = focusedTerminal()
    return f && activeTab?.terms.includes(f) ? f : (activeTab?.terms[0] ?? null)
  }
  const focusTerm = (key = focusedKey()) => {
    if (key) requestAnimationFrame(() => requestAnimationFrame(() => controls.current.get(key)?.focus()))
  }

  const inTerminal = () => !!pane.current?.querySelector('.term-groups')?.contains(document.activeElement)
  const show = () => {
    if (!inTerminal()) cameFrom.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setClosing(false)
    setOpen(true)
    if (!layout.tabs.length) setLayout(addTab(layout))
    focusTerm()
  }
  const hide = () => {
    const back = inTerminal() ? cameFrom.current : null
    setClosing(true)
    setTimeout(() => {
      setOpen(false)
      setClosing(false)
    }, CLOSE_MS)
    if (back?.isConnected) back.focus()
  }
  const keys = useRef({ open, show, hide, focusTerm })
  keys.current = { open, show, hide, focusTerm }
  useEffect(() => {
    const toggle = (fromKey: boolean) => {
      const k = keys.current
      if (!k.open) k.show()
      else if (fromKey && !inTerminal()) {
        cameFrom.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        k.focusTerm()
      } else k.hide()
    }
    const onKey = (e: KeyboardEvent) => {
      if (!isTerminalKey(e)) return
      e.preventDefault()
      toggle(true)
    }
    const onToggle = () => toggle(false)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener(TOGGLE_EVENT, onToggle)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener(TOGGLE_EVENT, onToggle)
    }
  }, [])
  useEffect(() => {
    if (open && !closing && !layout.tabs.length) setLayout((l) => (l.tabs.length ? l : addTab(l)))
  }, [open, closing, layout.tabs.length])

  const send = (block: string | null, what: string) => {
    if (!block) return setNote(`No ${what} to add`)
    const where = insertIntoChat(block)
    if (where) setNote(`Added the ${what} to ${where}`)
    else
      void navigator.clipboard.writeText(block).then(
        () => setNote(`No chat box on screen: the ${what} is on the clipboard`),
        () => setNote('No chat box on screen')
      )
  }
  const sendBest = () => {
    const sel = selectionBlock()
    if (sel) return send(sel, 'selection')
    send(lastCommandBlock(), 'last command')
  }
  const sendRef = useRef(sendBest)
  sendRef.current = sendBest
  useEffect(() => {
    const on = () => sendRef.current()
    window.addEventListener(SEND_EVENT, on)
    return () => window.removeEventListener(SEND_EVENT, on)
  }, [])

  const newTab = () => {
    const next = addTab(layout)
    setLayout(next)
    focusTerm(next.tabs[next.tabs.length - 1].terms[0])
  }
  const split = (after = focusedKey() ?? undefined) => {
    const [next, key] = splitTerm(layout, after)
    setLayout(next)
    focusTerm(key)
  }
  const closeAll = () => {
    hide()
    setTimeout(() => setLayout((l) => ({ ...l, tabs: [], active: null })), CLOSE_MS)
  }
  const endTerm = (key: string) => {
    const info = infos[key]
    if (info?.busy && !confirm(`A command is still running in this terminal${info.title ? ` (${info.title})` : ''}. End it anyway?`)) return
    endShell(key)
    const next = removeTerm(layout, key)
    if (!next.tabs.length) return closeAll()
    setLayout(next)
    focusTerm(next.tabs.find((t) => t.id === next.active)?.terms[0])
  }
  const endTab = (id: string) => {
    const tab = layout.tabs.find((t) => t.id === id)
    if (!tab) return
    const running = tab.terms.filter((k) => infos[k]?.busy)
    if (running.length && !confirm(`${running.length === 1 ? 'A command is' : `${running.length} commands are`} still running in this tab. Close it anyway?`)) return
    tab.terms.forEach(endShell)
    const next = tab.terms.reduce(removeTerm, layout)
    if (!next.tabs.length) return closeAll()
    setLayout(next)
  }
  const selectTab = (id: string) => {
    setLayout({ ...layout, active: id })
    focusTerm(layout.tabs.find((t) => t.id === id)?.terms[0])
  }
  const moveTo = (at: TermDock) => {
    dockTerminal(at)
    focusTerm()
  }
  const toggleMax = () => setLayout({ ...layout, maximized: !layout.maximized })

  const dragStart = (e: DragEvent, id: string) => {
    e.dataTransfer.setData(DRAG_TYPE, id)
    e.dataTransfer.effectAllowed = 'move'
    requestAnimationFrame(() => {
      const main = pane.current?.parentElement
      setZones(main ? dockZones(main, pane.current, layout, span, height, width) : [])
      setDragging(id)
    })
  }
  const dragEnd = () => {
    setDragging(null)
    setDropOn(null)
  }
  const over = (e: DragEvent, target: string) => {
    if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (dropOn !== target) setDropOn(target)
  }
  const drop = (e: DragEvent, act: (id: string) => void) => {
    const id = e.dataTransfer.getData(DRAG_TYPE)
    e.preventDefault()
    dragEnd()
    if (id) act(id)
  }

  if (!layout.tabs.length && !open) return null
  const key = focusedKey()
  const info = key ? infos[key] : undefined
  const hasSelection = !!terminalSelection().trim()
  const last = lastCommandLine()
  const sendTitle = hasSelection
    ? `Put the selection into the chat box you last typed in (${mod}Enter in the terminal)`
    : last !== null
      ? `Put the last command (${last || 'its output'}) and its output into the chat box you last typed in (${mod}Enter in the terminal)`
      : 'Select text in the terminal, or run a command, to add it to a chat'
  const tabTitle = (id: string) => {
    const tab = layout.tabs.find((t) => t.id === id)!
    const lead = key && tab.terms.includes(key) ? key : tab.terms[0]
    return infos[lead]?.title || 'zsh'
  }
  const side = layout.position !== 'bottom'
  const menuTerm = menu?.term
  const menuTab = menuTerm ? layout.tabs.find((t) => t.terms.includes(menuTerm)) : undefined
  return (
    <>
      <section
        ref={pane}
        className={`term-pane at-${layout.position}${layout.maximized ? ' is-max' : ''}${closing ? ' is-closing' : ''}`}
        hidden={!open}
        aria-label="Terminal"
      >
        {!layout.maximized && (
          <PaneResizer
            key={layout.position}
            axis={side ? 'x' : 'y'}
            flip={layout.position === 'left'}
            min={side ? 280 : 120}
            keep={side ? 360 : 160}
            label="Resize terminal"
            setWidth={(v) => (side ? setWidth(v ?? TERMINAL_DEFAULT_WIDTH) : setHeight(v ?? TERMINAL_DEFAULT_HEIGHT))}
          />
        )}
        <header
          className="term-head"
          onContextMenu={(e) => {
            if ((e.target as HTMLElement).closest('.term-tab')) return
            e.preventDefault()
            setMenu({ x: e.clientX, y: e.clientY })
          }}
          onDoubleClick={(e) => !(e.target as HTMLElement).closest('button, .term-tab') && toggleMax()}
        >
          <div className="term-tabs" role="tablist" aria-label="Terminals" onDragOver={(e) => over(e, 'tabs:end')} onDrop={(e) => drop(e, (id) => setLayout(reorderTab(layout, id, null)))}>
            {layout.tabs.map((t, i) => {
              const selected = t.id === activeTab?.id
              const busy = t.terms.some((k) => infos[k]?.busy)
              const name = tabTitle(t.id)
              return (
                <div
                  key={t.id}
                  role="tab"
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  className={`term-tab${selected ? ' is-active' : ''}${dropOn === `tab:${t.id}` && dragging !== t.id ? ' is-drop' : ''}`}
                  title={`${name}${t.terms.length > 1 ? ` · ${t.terms.length} split` : ''}\nDrag to reorder, onto the terminals to split them, or to an edge to move the panel`}
                  draggable
                  data-tab={t.id}
                  onDragStart={(e) => dragStart(e, t.id)}
                  onDragEnd={dragEnd}
                  onDragOver={(e) => {
                    e.stopPropagation()
                    over(e, `tab:${t.id}`)
                  }}
                  onDrop={(e) => {
                    e.stopPropagation()
                    drop(e, (id) => setLayout(reorderTab(layout, id, t.id)))
                  }}
                  onClick={() => selectTab(t.id)}
                  onAuxClick={(e) => e.button === 1 && endTab(t.id)}
                  onKeyDown={(e) => {
                    const go = (j: number) => {
                      e.preventDefault()
                      const to = layout.tabs[(j + layout.tabs.length) % layout.tabs.length]
                      setLayout({ ...layout, active: to.id })
                      requestAnimationFrame(() => pane.current?.querySelector<HTMLElement>(`[data-tab="${to.id}"]`)?.focus())
                    }
                    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') go(i + 1)
                    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') go(i - 1)
                    else if (e.key === 'Home') go(0)
                    else if (e.key === 'End') go(layout.tabs.length - 1)
                    else if (e.key === 'Enter') focusTerm(t.terms[0])
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    setLayout({ ...layout, active: t.id })
                    setMenu({ x: e.clientX, y: e.clientY, term: t.terms[0] })
                  }}
                >
                  <Icon name={t.terms.length > 1 ? 'split' : 'terminal'} size={12} />
                  <span className="term-tab-title">{name}</span>
                  {busy && <span className="term-tab-busy" aria-label="running" />}
                  <button
                    type="button"
                    className="term-tab-close"
                    aria-label={`Close ${name}`}
                    title="Close this tab and end its shells (or middle-click the tab)"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.stopPropagation()
                      endTab(t.id)
                    }}
                  >
                    <Icon name="close" size={11} />
                  </button>
                </div>
              )
            })}
          </div>
          <span className="term-note small muted" role="status">
            {note}
          </span>
          <button type="button" className="btn btn-secondary btn-sm term-send" aria-label="Add to chat" disabled={!hasSelection && last === null} title={sendTitle} onMouseDown={(e) => e.preventDefault()} onClick={sendBest}>
            <Icon name="chat" size={12} />
            {!side && <span>{hasSelection ? 'Add selection to chat' : 'Add output to chat'}</span>}
          </button>
          <button type="button" className="icon-btn" aria-label="New terminal" title="New terminal, in a tab of its own" onClick={newTab}>
            <Icon name="plus" size={13} />
          </button>
          <button type="button" className="icon-btn" aria-label="Split terminal" title={key ? (side ? 'Split: a new terminal under this one' : 'Split: a new terminal beside this one') : 'No terminal to split'} disabled={!key} onClick={() => split()}>
            <Icon name="split" size={13} />
          </button>
          <button type="button" className="icon-btn" aria-label="End terminal" title={key ? `End this terminal${info?.title ? ` (${info.title})` : ''}` : 'No terminal is open'} disabled={!key} onClick={() => key && endTerm(key)}>
            <Icon name="trash" size={13} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={layout.maximized ? 'Restore panel size' : 'Maximize panel'}
            aria-pressed={layout.maximized}
            title={layout.maximized ? 'Restore the panel’s size (or double-click the header)' : 'Maximize the panel over the screen (or double-click the header)'}
            onClick={toggleMax}
          >
            <Icon name={layout.maximized ? 'collapse' : 'expand'} size={13} />
          </button>
          <button type="button" className="icon-btn" aria-label="Hide terminal" title={`Hide the terminal; the shells keep running (${mod}æ)`} onClick={hide}>
            <Icon name="chevronDown" size={14} />
          </button>
        </header>
        <div className="term-groups">
          {layout.tabs.map((t) => {
            const sizes = t.sizes?.length === t.terms.length ? t.sizes : t.terms.map(() => 1 / t.terms.length)
            return (
              <div
                key={t.id}
                className={`term-group${side ? ' is-stacked' : ''}${dropOn === `group:${t.id}` ? ' is-drop' : ''}`}
                hidden={t.id !== activeTab?.id}
                onDragOver={(e) => dragging && dragging !== t.id && over(e, `group:${t.id}`)}
                onDragLeave={() => dropOn === `group:${t.id}` && setDropOn(null)}
                onDrop={(e) => drop(e, (id) => setLayout(mergeTab(layout, id, t.id)))}
              >
                {t.terms.map((k, i) => (
                  <Fragment key={k}>
                    {i > 0 && (
                      <SplitDivider
                        stacked={side}
                        onResize={(share) => {
                          const next = [...sizes]
                          const pair = next[i - 1] + next[i]
                          const a = Math.min(pair - 0.08, Math.max(0.08, share === null ? pair / 2 : next[i - 1] + share))
                          next[i - 1] = a
                          next[i] = pair - a
                          setLayout((l) => ({ ...l, tabs: l.tabs.map((x) => (x.id === t.id ? { ...x, sizes: next } : x)) }))
                        }}
                      />
                    )}
                    <TerminalView
                      termKey={k}
                      grow={sizes[i]}
                      controls={controls}
                      onInfo={(inf) => setInfos((m) => (m[k]?.title === inf.title && m[k]?.busy === inf.busy && m[k]?.state === inf.state ? m : { ...m, [k]: inf }))}
                      onMenu={(x, y) => setMenu({ x, y, term: k })}
                      focusOnStart={open && k === key}
                    />
                  </Fragment>
                ))}
              </div>
            )
          })}
        </div>
      </section>
      {dragging && (
        <div className="term-docks">
          {zones.map((z) => (
            <div
              key={z.at}
              className={`term-dock at-${z.at}${dropOn === `dock:${z.at}` ? ' is-drop' : ''}`}
              style={z.zone}
              onDragOver={(e) => over(e, `dock:${z.at}`)}
              onDragLeave={() => dropOn === `dock:${z.at}` && setDropOn(null)}
              onDrop={(e) => drop(e, () => moveTo(z.at))}
            >
              <span className={`term-dock-glyph at-${z.at}${z.hasSide ? ' has-side' : ''}`} aria-hidden>
                <i />
              </span>
              <span>{TERM_DOCKS.find((d) => d.at === z.at)?.label}</span>
            </div>
          ))}
          {zones.map((z) => dropOn === `dock:${z.at}` && <div key={`preview:${z.at}`} className="term-dock-preview" style={z.preview} />)}
        </div>
      )}
      <ContextMenu
          at={menu}
          onClose={() => {
            setMenu(null)
            focusTerm(menuTerm)
          }}
          items={menu ? [
            ...(menuTerm
              ? [
                  { label: 'Copy', key: 'c', disabled: hasSelection ? undefined : 'Nothing is selected', run: () => void navigator.clipboard.writeText(terminalSelection()) },
                  { label: 'Paste', key: 'v', disabled: infos[menuTerm]?.state === 'open' ? undefined : 'No shell is running', run: () => void navigator.clipboard.readText().then((t) => pasteIntoTerminal(t)) },
                  { label: 'Add Selection to Chat', key: 's', separator: true, disabled: hasSelection ? undefined : 'Nothing is selected', run: () => send(selectionBlock(), 'selection') },
                  {
                    label: last ? `Add Last Command to Chat: ${last.length > 40 ? `${last.slice(0, 40)}…` : last}` : 'Add Last Command to Chat',
                    disabled: last === null ? 'No command has finished in this terminal yet' : undefined,
                    run: () => send(lastCommandBlock(), 'last command')
                  },
                  { label: 'Add Screen to Chat', key: 'a', disabled: infos[menuTerm]?.state === 'open' ? undefined : 'No shell is running', run: () => send(screenBlock(), 'screen') },
                  { label: 'Share with Chats', checked: !hidden[menuTerm], run: () => setTerminalShared(menuTerm, !!hidden[menuTerm]) },
                  { label: 'Chats Read the Terminal', items: [
                    { label: 'Attach Last Lines to Messages', checked: autoContext, run: () => setAutoContext(!autoContext) },
                    ...CONTEXT_LINES.map((n) => ({ label: `${n} Lines`, checked: contextLines === n, disabled: autoContext ? undefined : 'Attaching is off', run: () => setContextLines(n) }))
                  ] },
                  { label: side ? 'Split Down' : 'Split Right', key: 'd', separator: true, run: () => split(menuTerm) },
                  { label: 'Move into Its Own Tab', disabled: menuTab && menuTab.terms.length > 1 ? undefined : 'It is the only terminal in its tab', run: () => setLayout(moveTerm(layout, menuTerm, null)) },
                  { label: 'Clear', key: 'k', separator: true, disabled: infos[menuTerm]?.state === 'open' ? undefined : 'No shell is running', run: () => controls.current.get(menuTerm)?.clear() },
                  { label: 'Restart Shell', key: 'r', run: () => controls.current.get(menuTerm)?.restart() },
                  { label: 'End Terminal', key: 'e', danger: true, run: () => endTerm(menuTerm) }
                ]
              : []),
            { label: 'View', separator: !!menuTerm, items: [
              ...TERM_DOCKS.map((d) => ({ label: d.menu, checked: dockOf(layout, span) === d.at, run: () => moveTo(d.at) })),
              { label: layout.maximized ? 'Restore Panel Size' : 'Maximize Panel', key: 'm', separator: true, run: toggleMax }
            ] },
            { label: 'New Terminal', key: 't', run: newTab },
            { label: 'Hide Terminal', key: 'h', run: hide }
          ] : []}
        />
    </>
  )
}

function TerminalView({
  termKey,
  grow,
  controls,
  onInfo,
  onMenu,
  focusOnStart
}: {
  termKey: string
  grow: number
  controls: RefObject<Map<string, Controls>>
  onInfo: (i: Info) => void
  onMenu: (x: number, y: number) => void
  focusOnStart: boolean
}) {
  const body = useRef<HTMLDivElement>(null)
  const focus = useRef<(() => void) | null>(null)
  const { state, error, title, busy, restart, clear } = useLocalTerminal(body, termKey, focus)
  const onInfoRef = useRef(onInfo)
  onInfoRef.current = onInfo
  useEffect(() => onInfoRef.current({ title, busy, state }), [title, busy, state])
  useEffect(() => {
    controls.current.set(termKey, { focus: () => focus.current?.(), restart, clear })
    return () => void controls.current.delete(termKey)
  })
  useEffect(() => {
    if (state === 'open' && focusOnStart && !document.activeElement?.closest('textarea:not(.xterm-helper-textarea), input')) focus.current?.()
  }, [state])
  return (
    <div
      className="term-body"
      ref={body}
      style={{ flexGrow: grow }}
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu(e.clientX, e.clientY)
      }}
    >
      <div className="term-host" />
      {state === 'error' && (
        <div className="term-error" role="alert">
          <p>The shell didn’t start: {error}</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={restart}>
            Try again
          </button>
        </div>
      )}
    </div>
  )
}

