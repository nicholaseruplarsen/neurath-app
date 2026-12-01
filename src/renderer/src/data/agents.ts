import { useCallback, useRef, useState } from 'react'
import { usePolled } from './polled'
import type { AgentsResult, AgentWork, CiState, PrState } from '../../../shared/agents'

export type { AgentsResult, AgentWork }

export interface Agents {
  result: AgentsResult | null
  refresh: () => void
  refreshing: boolean
}

export function useAgents(): Agents {
  const fresh = useRef(false)
  const { value, reload } = usePolled(
    'agents.list',
    () => {
      const ask = fresh.current
      fresh.current = false
      return window.neurath.agents.list(ask)
    },
    10_000
  )
  const [refreshing, setRefreshing] = useState(false)
  const refresh = useCallback(() => {
    fresh.current = true
    setRefreshing(true)
    reload().finally(() => setRefreshing(false))
  }, [reload])
  return { result: value, refresh, refreshing }
}

type Tone = 'neutral' | 'clay' | 'success' | 'warning' | 'danger' | 'info'

export const PR_STATE: Record<PrState, { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  open: { label: 'Open', tone: 'clay' },
  merged: { label: 'Merged', tone: 'success' },
  closed: { label: 'Closed', tone: 'neutral' }
}

export const CI_STATE: Record<Exclude<CiState, 'none'>, { label: string; tone: Tone }> = {
  passing: { label: 'CI passing', tone: 'success' },
  failing: { label: 'CI failing', tone: 'danger' },
  running: { label: 'CI running', tone: 'info' }
}
