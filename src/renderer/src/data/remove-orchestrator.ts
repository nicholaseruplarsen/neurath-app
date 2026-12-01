import type { InboxRow } from '../../../shared/inbox'
import { loadPersistent, updatePersistent } from './persist'
import { GROUP_OF_KEY, GROUPS_KEY, groupOfRow, hideRow, inboxNow, reloadInbox } from './inbox'
import { askConfirm } from './menu'

type Removal = { id: string; name: string; openTasks: { id: string; title: string; state: string }[]; failed: number; blocked: string | null }

const STATE: Record<string, string> = { running: 'working', needs_you: 'needs you', failed: 'failed', idle: 'idle' }

export async function removeOrchestrator(row: InboxRow): Promise<void> {
  const r = await window.neurath.call<Removal>('agent.removal', row.id)
  if (r.blocked) throw new Error(`${r.name} can’t be removed: ${r.blocked}`)
  const moved = loadPersistent<Record<string, string>>(GROUP_OF_KEY, {})
  const group = groupOfRow(row, moved)
  const tasks = r.openTasks.length
    ? ` Its ${r.openTasks.length} open task${r.openTasks.length === 1 ? '' : 's'} stay${r.openTasks.length === 1 ? 's' : ''} as they are: ${r.openTasks.map((t) => `${t.title} (${STATE[t.state] ?? t.state})`).join(', ')}.`
    : ' It has no open tasks.'
  const failed = r.failed ? ` Its ${r.failed} failed message${r.failed === 1 ? '' : 's'} stay with the chat.` : ''
  askConfirm({
    title: `Remove ${r.name}?`,
    note: `It leaves the Agents list, the Diagram and the list of orchestrators other agents can reach; its chat is archived (Archived, at the bottom of the list) and its log kept.${tasks}${failed}`,
    action: 'Remove',
    run: async () => {
      const show = hideRow(row.id)
      try {
        await window.neurath.call('agent.removeOrchestrator', r.id)
        await reloadInbox()
      } finally {
        show()
      }
      const left = (inboxNow()?.rows ?? []).some((x) => x.id !== row.id && x.kind !== 'jarvis' && groupOfRow(x, moved) === group)
      if (!left) updatePersistent<string[]>(GROUPS_KEY, [], (l) => l.filter((g) => g !== group))
    }
  })
}
