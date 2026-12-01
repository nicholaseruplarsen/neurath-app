import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { ContextMenu } from '@/components/ContextMenu'
import { usePersistentState } from '@/data/persist'
import { bytes } from '@/data/wsl'
import type { MenuItem } from '@/data/menu'
import type { WslSample } from '../../../shared/wsl-monitor'

type SortKey = 'cpu' | 'mem' | 'name'
const SORT_KEY = 'wsl.sort'

const coreColor = (c: number) => {
  const v = Math.min(100, Math.max(0, c))
  return v < 50 ? `color-mix(in oklab, var(--warning) ${v * 2}%, var(--success))` : `color-mix(in oklab, var(--danger) ${(v - 50) * 2}%, var(--warning))`
}

export function WslCoreTiles({ s }: { s: WslSample }) {
  return (
    <div className="wm-cores is-inline" title={`${s.cpuName} · load ${s.load.map((l) => l.toFixed(1)).join(' · ')}`}>
      {s.cores.map((c, i) => (
        <div key={i} className="wm-core" title={`Core ${i}: ${c} % busy`} style={{ background: coreColor(c) }}>
          {c}
        </div>
      ))}
    </div>
  )
}

export function WslProcs({ s }: { s: WslSample }) {
  const [sort, setSort] = usePersistentState<SortKey>(SORT_KEY, 'cpu')
  const [picked, setPicked] = useState<number | null>(null)
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null)
  const rows = useRef<HTMLTableSectionElement>(null)
  const procs = useMemo(() => {
    const p = [...s.procs]
    if (sort === 'mem') p.sort((a, b) => b.mem - a.mem)
    else if (sort === 'name') p.sort((a, b) => a.name.localeCompare(b.name))
    return p
  }, [s, sort])

  const listKeys = (e: KeyboardEvent) => {
    if (!procs.length || e.altKey) return
    const i = procs.findIndex((p) => p.pid === picked)
    const go = (n: number) => {
      e.preventDefault()
      e.stopPropagation()
      const p = procs[Math.max(0, Math.min(procs.length - 1, n))]
      setPicked(p.pid)
      rows.current?.querySelector<HTMLElement>(`[data-pid="${p.pid}"]`)?.focus()
    }
    if (e.key === 'ArrowDown') go(i + 1)
    else if (e.key === 'ArrowUp') go(i < 0 ? 0 : i - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(procs.length - 1)
  }
  const procMenu = (p: (typeof procs)[number]) => (e: MouseEvent) => {
    e.preventDefault()
    setPicked(p.pid)
    setMenu({
      at: { x: e.clientX, y: e.clientY },
      items: [
        { label: 'Copy command', run: () => navigator.clipboard.writeText(p.cmd || p.name) },
        { label: 'Copy PID', run: () => navigator.clipboard.writeText(String(p.pid)) },
        { label: 'Copy ssh to watch it', run: () => navigator.clipboard.writeText(`ssh -t devbox top -p ${p.pid}`) }
      ]
    })
  }

  return (
    <div className="wc-chart">
      <div className="wc-title">
        <b>Busiest processes</b> <span className="wc-now">{procs.length}</span>
      </div>
      <div className="wm-procs-scroll">
      <table className="wm-procs small">
        <thead>
          <tr>
            <Th k="name" sort={sort} setSort={setSort}>
              Process
            </Th>
            <th className="wm-user">User</th>
            <Th k="cpu" sort={sort} setSort={setSort} num>
              CPU
            </Th>
            <Th k="mem" sort={sort} setSort={setSort} num>
              Memory
            </Th>
          </tr>
        </thead>
        <tbody ref={rows} onKeyDown={listKeys}>
          {procs.map((p) => (
            <tr
              key={p.pid}
              data-pid={p.pid}
              tabIndex={picked === p.pid || (picked === null && p === procs[0]) ? 0 : -1}
              aria-selected={picked === p.pid}
              className={picked === p.pid ? 'is-on' : undefined}
              data-action="local"
              onClick={() => setPicked(p.pid)}
              onContextMenu={procMenu(p)}
            >
              <td className="wm-cmd" title={`${p.cmd || p.name}\nPID ${p.pid}`}>
                <b>{p.name}</b> <span className="muted">{p.cmd.replace(/^\S*\//, '').slice(p.name.length).trim() || ''}</span>
              </td>
              <td className="muted wm-user">{p.user}</td>
              <td className="num">{p.cpu.toFixed(0)} %</td>
              <td className="num">{bytes(p.mem)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <ContextMenu at={menu?.at ?? null} items={menu?.items ?? []} onClose={() => setMenu(null)} label="Process" />
    </div>
  )
}

function Th({ k, sort, setSort, num, children }: { k: SortKey; sort: SortKey; setSort: (k: SortKey) => void; num?: boolean; children: string }) {
  return (
    <th className={num ? 'num' : undefined} aria-sort={sort === k ? 'descending' : 'none'}>
      <button type="button" className={`wm-sort${sort === k ? ' is-on' : ''}`} onClick={() => setSort(k)} title={`Sort by ${children.toLowerCase()}`}>
        {children}
      </button>
    </th>
  )
}
