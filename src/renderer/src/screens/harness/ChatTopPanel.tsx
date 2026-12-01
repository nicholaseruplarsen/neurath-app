import { memo, Profiler } from 'react'
import { lazyNamed } from '@/data/lazy-screens'
import { journalRender } from '@/data/journal'
import { backendPoll, usePolledPick } from '@/data/polled'
import type { Pane } from '@/data/task-links'
import type { AgentProfile } from '../../../../shared/agent-profile'
import type { TicketView } from '../../../../shared/tickets'

const coordinatorOf = (p: AgentProfile | null) => p?.coordinator?.id ?? null

export const ChatTopPanel = memo(function ChatTopPanel({ chat, own, pane, onOpenTicket }: { chat: string; own: string | null; pane: Pane; onOpenTicket: (t: TicketView) => void }) {
  const { value: profiled } = usePolledPick<AgentProfile | null, string | null>(`agents.profile:${chat}:3`, backendPoll<AgentProfile | null>('agents.profile', chat, 3), 5000, coordinatorOf)
  const coordinator = own ?? profiled ?? chat
  return (
    <Profiler id={`chathead:${pane}`} onRender={journalRender}>
      <ShownTopPanel coordinator={coordinator} pane={pane} onOpenTicket={onOpenTicket} />
    </Profiler>
  )
})

const ShownTopPanel = memo(lazyNamed(() => import('@/components/TopPanel'), 'TopPanel'))
