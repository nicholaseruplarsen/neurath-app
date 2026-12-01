import { useInbox } from '@/data/inbox'

export function useIsGroup(chat: string | null | undefined): boolean {
  const inbox = useInbox()
  return !!chat && !!inbox?.rows.some((r) => r.id === chat && r.role === 'Group')
}
