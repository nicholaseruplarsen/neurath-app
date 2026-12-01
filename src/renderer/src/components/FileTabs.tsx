import { useState, type ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { ContextMenu } from '@/components/ContextMenu'
import type { MenuItem } from '@/data/menu'
import { FILE_DRAG_TYPE } from '@/data/file-splits'
import { SetiIcon } from '@/components/SetiIcon'
import '@/styles/file-tabs.css'

const base = (p: string) => p.slice(p.lastIndexOf('/') + 1)

export function TabIcon({ path }: { path: string }) {
  return <SetiIcon path={path} className="lf-tab-icon" />
}

export function FileTabs({
  tabs,
  active,
  dirty,
  root,
  onPick,
  onClose,
  menu,
  end
}: {
  tabs: string[]
  active: string | null
  dirty: boolean
  root: string
  onPick: (path: string) => void
  onClose: (path: string) => void
  menu: MenuItem[]
  end?: ReactNode
}) {
  const [at, setAt] = useState<{ x: number; y: number; end?: boolean } | null>(null)
  const [ctx, setCtx] = useState<{ x: number; y: number; path: string } | null>(null)
  const names = tabs.map(base)
  const label = (p: string, i: number) => (names.filter((n) => n === names[i]).length > 1 ? `${names[i]} · ${p.split('/').slice(-2, -1)[0] ?? ''}` : names[i])
  return (
    <div className="lf-tabs" role="tablist" aria-label="Open files">
      <div className="lf-tabs-scroll">
        {tabs.map((p, i) => {
          const on = p === active
          return (
            <div
              key={p}
              role="tab"
              aria-selected={on}
              tabIndex={on ? 0 : -1}
              className={`lf-tab${on ? ' is-active' : ''}${on && dirty ? ' is-dirty' : ''}`}
              title={`${root.replace(/\/$/, '')}/${p}`}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(FILE_DRAG_TYPE, p)
                e.dataTransfer.effectAllowed = 'copy'
              }}
              onClick={() => !on && onPick(p)}
              onAuxClick={(e) => e.button === 1 && onClose(p)}
              data-action="local"
              onContextMenu={(e) => {
                e.preventDefault()
                setCtx({ x: e.clientX, y: e.clientY, path: p })
              }}
              onKeyDown={(e) => {
                const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
                if (step) {
                  e.preventDefault()
                  const next = tabs[(i + step + tabs.length) % tabs.length]
                  onPick(next)
                } else if (e.key === 'Enter' && !on) onPick(p)
              }}
            >
              <TabIcon path={p} />
              <span className="lf-tab-name">{label(p, i)}</span>
              <button
                type="button"
                className="lf-tab-close"
                aria-label={`Close ${names[i]}`}
                title={on && dirty ? 'Unsaved changes are kept for next time · close (⌘W)' : 'Close (⌘W)'}
                onClick={(e) => {
                  e.stopPropagation()
                  onClose(p)
                }}
              >
                <span className="lf-tab-dot" aria-hidden />
                <Icon name="close" size={12} />
              </button>
            </div>
          )
        })}
      </div>
      <span className="lf-tabs-end">
        {end}
        <button
          type="button"
          className="icon-btn lf-tabs-more"
          aria-label="More actions"
          title="More actions"
          data-action="local"
          disabled={menu.length === 0}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            setAt({ x: r.right, y: r.bottom + 4, end: true })
          }}
        >
          <span aria-hidden>⋯</span>
        </button>
      </span>
      <ContextMenu at={at} items={menu} onClose={() => setAt(null)} label="File actions" />
      <ContextMenu
        at={ctx}
        label="Tab actions"
        onClose={() => setCtx(null)}
        items={
          ctx
            ? [
                { label: 'Close', key: '⌘W', action: 'local', run: () => onClose(ctx.path) },
                { label: 'Close others', action: 'local', disabled: tabs.length < 2 ? 'No other tabs' : undefined, run: () => tabs.filter((t) => t !== ctx.path).forEach(onClose) },
                { label: 'Close all', action: 'local', run: () => tabs.forEach(onClose) },
                { label: '', separator: true },
                { label: 'Copy path', action: 'local', run: () => void navigator.clipboard.writeText(`${root.replace(/\/$/, '')}/${ctx.path}`) },
                { label: 'Copy relative path', action: 'local', run: () => void navigator.clipboard.writeText(ctx.path) }
              ]
            : []
        }
      />
    </div>
  )
}

export function Crumbs({ path, children }: { path: string; children?: ReactNode }) {
  const parts = path.split('/')
  const file = parts.pop()!
  return (
    <div className="lf-crumbs small">
      {parts.map((d, i) => (
        <span key={i} className="lf-crumb">
          {d}
          <Icon name="chevronRight" size={11} className="lf-crumb-sep" />
        </span>
      ))}
      <span className="lf-crumb is-file">
        <TabIcon path={path} />
        {file}
      </span>
      <span className="conv-head-spacer" />
      {children}
    </div>
  )
}
