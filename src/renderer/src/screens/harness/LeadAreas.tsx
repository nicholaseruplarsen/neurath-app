import { useMemo, type ReactNode } from 'react'
import { AreasContext, type AreasScope } from '@/data/areas'
import { onNeurath } from '@/data/live-agents'
import { ownedBy } from '@/data/orchestrator'
import { usePolled } from '@/data/polled'
import { useTasks } from '@/data/tasks'
import { ChatGrid, type GridScope } from './ChatGrid'
import type { InboxRow } from '../../../../shared/inbox'
import type { SessionSummary } from '../../../../shared/sessions'
import type { Orchestrator } from '../../../../shared/venture'

const PER_LEAD = 6

export function LeadAreas({ row, neurath, children }: { row: InboxRow | null; neurath: AreasScope; children: ReactNode }) {
  const lead = row && row.kind === 'orchestrator' && !(row.scope === null && onNeurath(row.cwd)) ? row : null
  const tasks = useTasks(lead?.id ?? null).value
  const venture = lead?.scope === 'venture'
  const { value: orchestrator } = usePolled<Orchestrator | null>(
    `lead.members:${venture ? lead!.id : ''}`,
    () => (venture ? window.neurath.call<Orchestrator | null>('venture.orchestrator') : Promise.resolve(null)),
    30_000
  )
  const taskIds = (tasks ?? []).map((t) => t.id).sort().join(' ')
  const members = orchestrator && orchestrator.id === lead?.id ? orchestrator : null
  const membersSig = members ? JSON.stringify(members) : ''
  const areas = useMemo(() => {
    if (!lead) return neurath
    const ids = new Set(taskIds ? taskIds.split(' ') : [])
    const groups = [
      { id: lead.id, label: lead.name, owns: (s: SessionSummary) => ids.has(s.id) },
      ...(members?.members.map((m) => ({ id: m.id, label: m.title.replace(/^Venture\s+/i, ''), owns: ownedBy(m, members.root) })) ?? [])
    ]
    const scope: GridScope = {
      pane: 'harness',
      label: `${lead.name}’s chats`,
      empty: `${lead.name} hasn’t started any chats yet.`,
      takes: () => false,
      pinned: groups.map((g) => g.id),
      groups,
      per: PER_LEAD
    }
    return { ...neurath, sessions: <ChatGrid key={lead.id} scope={scope} /> }
  }, [lead?.id, lead?.name, taskIds, membersSig, neurath]) // eslint-disable-line react-hooks/exhaustive-deps
  return <AreasContext.Provider value={areas}>{children}</AreasContext.Provider>
}
