import { chatOpenProps } from '@/data/chat-open'
import { useState } from 'react'
import { AgentAvatar } from '@/components/AgentAvatar'
import { Icon } from '@/components/icons'
import { KnowledgePanel } from '@/components/KnowledgePanel'
import { openAgent } from '@/data/home'
import { useInbox } from '@/data/inbox'
import { useScopedOrchestrator } from '@/data/orchestrators'
import type { Theme } from '@/data/theme'
import { ResearchTracker } from '@/screens/ResearchTracker'
import { Runlog } from '@/screens/Runlog'
import '@/styles/phone-research.css'

type Part = 'runs' | 'runlog' | 'theories'
const PARTS: { id: Part; label: string }[] = [
  { id: 'runs', label: 'Experiments' },
  { id: 'runlog', label: 'Runlog' },
  { id: 'theories', label: 'Theories' }
]

export function PhoneResearch({ theme }: { theme: Theme }) {
  const [part, setPart] = useState<Part>('runs')
  const { value: orchestrator, error } = useScopedOrchestrator('research')
  const row = useInbox()?.rows.find((r) => r.id === orchestrator?.id) ?? null
  return (
    <div className="screen ph-screen ph-research">
      <h1 className="ph-screen-title">Research</h1>
      {orchestrator ? (
        <button type="button" className="ph-orch-card" onClick={() => openAgent(orchestrator.id)} {...chatOpenProps(orchestrator.id)}>
          {row && <AgentAvatar agent={row} size={40} id={row.id} />}
          <span className="ph-orch-text">
            <b>{row?.name ?? 'Research orchestrator'}</b>
            <span className="muted">{row?.latest?.text ?? 'Research orchestrator: tell it a hypothesis to test or an experiment to run.'}</span>
          </span>
          {row && row.unread > 0 && <span className="ib-chip-unread">{row.unread}</span>}
          <Icon name="chevronRight" size={16} className="ph-sheet-go" />
        </button>
      ) : (
        <p className="ph-orch-note muted small">{error ? `Can’t find the research orchestrator: ${error}` : 'Finding the research orchestrator…'}</p>
      )}
      <div className="seg ph-research-seg" role="tablist" aria-label="Research views">
        {PARTS.map((p) => (
          <button key={p.id} type="button" role="tab" aria-selected={part === p.id} className={part === p.id ? 'is-on' : undefined} data-action="local" onClick={() => setPart(p.id)}>
            {p.label}
          </button>
        ))}
      </div>
      <div className="ph-research-body">
        {part === 'runs' && <ResearchTracker demo={false} />}
        {part === 'runlog' && <Runlog theme={theme} side="left" />}
        {part === 'theories' && <KnowledgePanel onClose={() => setPart('runs')} />}
      </div>
    </div>
  )
}
