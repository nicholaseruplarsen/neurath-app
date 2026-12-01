import { hideRow, reloadInbox } from './inbox'

export async function archiveChat(id: string): Promise<void> {
  const show = hideRow(id)
  try {
    await window.neurath.call('agent.closeCard', id, false)
    await reloadInbox()
  } finally {
    show()
  }
}
