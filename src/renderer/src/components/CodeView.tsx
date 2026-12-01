import { startTransition, useEffect, useState } from 'react'
import { CodeGraph } from '@/components/CodeGraph'
import { CodeMap } from '@/components/CodeMap'
import { usePersistentState } from '@/data/persist'
import { VIEW_KEY, type CodeView as View } from '@/data/code-map'
import type { Pane } from '@/data/task-links'

function Switcher({ view, setView }: { view: View; setView: (v: View) => void }) {
  const [pending, setPending] = useState<View | null>(null)
  useEffect(() => setPending(null), [view])
  const on = pending ?? view
  const choose = (v: View) => {
    if (v === on) return
    setPending(v)
    startTransition(() => setView(v))
  }
  return (
    <span className="view-switch cm-switch" role="radiogroup" aria-label="Show the code as" aria-busy={pending !== null || undefined}>
      <button type="button" role="radio" aria-checked={on === 'map'} className={on === 'map' ? 'is-on' : undefined} onClick={() => choose('map')} title="A map of the repo: folders and files sized by traffic, imports or lines">
        Map
      </button>
      <button type="button" role="radio" aria-checked={on === 'graph'} className={on === 'graph' ? 'is-on' : undefined} onClick={() => choose('graph')} title="The import graph: every file and what it imports, clustered by folder">
        Graph
      </button>
    </span>
  )
}

export function CodeView({ pane, placement }: { pane: Pane; placement: 'top' | 'side' }) {
  const [view, setView] = usePersistentState<View>(VIEW_KEY, 'map')
  const switcher = <Switcher view={view} setView={setView} />
  if (view === 'map') return <CodeMap pane={pane} placement={placement} switcher={switcher} />
  return (
    <div className="cm">
      <div className="cm-tools">{switcher}</div>
      <CodeGraph pane={pane} placement={placement} />
    </div>
  )
}
