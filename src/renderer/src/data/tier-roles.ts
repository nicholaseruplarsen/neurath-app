import { useMemo } from 'react'
import { useDiagram } from './diagram'
import { tierRoles } from './org-layout'

export function useTierRole(): (row: { id: string; name: string; role?: string | null }) => string | null {
  const { value } = useDiagram()
  const roles = useMemo(() => tierRoles(value?.nodes ?? []), [value])
  return (row) => roles.get(row.id) ?? roles.get(`judge:${row.name.toLowerCase()}`) ?? row.role ?? null
}
