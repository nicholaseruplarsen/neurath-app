import { loadPersistent, updatePersistent } from './persist'
import { requestOpenChat } from './requests'
import { centrePane, centreProfileOpen, showInPane } from './pane-profile'
import { profileHash } from '../../../shared/agent-profile'
import type { InboxView } from '../../../shared/inbox'

export const HOME_ROUTE = '/harness'
export const HOME_LABEL = 'New chat'
const SELECTED_KEY = 'jarvis.inbox.selected'

export const onHome = () => /^(harness)?([/?]|$)/.test(window.location.hash.replace(/^#\/?/, ''))

export function goHome(): void {
  if (!onHome()) window.location.hash = HOME_ROUTE
}

let jarvisChat: string | null = null

async function findJarvis(): Promise<string | null> {
  if (jarvisChat) return jarvisChat
  const view = await window.neurath.call<InboxView | null>('inbox.view').catch(() => null)
  jarvisChat = view?.rows.find((r) => r.kind === 'jarvis')?.id ?? null
  return jarvisChat
}

export function openAgent(id: string | null): void {
  if (id && window.location.hash.replace(/^#\/?/, '').startsWith('agent/')) {
    window.location.hash = profileHash(id)
    return
  }
  updatePersistent<string | null>(SELECTED_KEY, null, id)
  const card = id && onHome() ? centreProfileOpen() : null
  goHome()
  if (card && id) {
    requestOpenChat(id)
    setTimeout(() => (centrePane() ?? card).isConnected && showInPane(centrePane() ?? card, id, true), 0)
    return
  }
  if (id) return requestOpenChat(id)
  void findJarvis().then((j) => j && requestOpenChat(j))
}

export async function openJarvisFirst(asked: () => boolean): Promise<boolean> {
  const j = await findJarvis()
  if (j && !asked()) requestOpenChat(j)
  return !!j
}

const MOVED: [from: string, to: string][] = [
  ['jarvis.sideWidth', 'harness.gridWidth'],
  ['jarvis.areas', 'harness.areas'],
  ['jarvis.areas.splitShare', 'harness.areas.splitShare'],
  ['jarvis.areas.coordinator', 'harness.areas.coordinator'],
  ['chatGroups.jarvis', 'chatGroups.harness']
]
const FILLED: [from: string, to: string][] = [
  ['jarvis.grid.selected', 'harness.grid.selected'],
  ['jarvis.grid.task', 'harness.grid.task']
]
const MIGRATED_KEY = 'home.migrated'

export function migrateHomeKeys(): void {
  if (loadPersistent(MIGRATED_KEY, false)) return
  const had = (k: string) => loadPersistent<unknown>(k, undefined) !== undefined
  for (const [from, to] of MOVED) if (had(from)) updatePersistent<unknown>(to, null, loadPersistent<unknown>(from, null))
  for (const [from, to] of FILLED) if (had(from) && loadPersistent<unknown>(to, null) === null) updatePersistent<unknown>(to, null, loadPersistent<unknown>(from, null))
  if (had('jarvis.areas')) updatePersistent<boolean | null>('harness.grid', null, true)
  updatePersistent(MIGRATED_KEY, false, true)
}
