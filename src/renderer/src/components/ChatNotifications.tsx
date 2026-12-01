import { useChatNotifications } from '@/data/chat-notify'
import { useAgentNotifications } from '@/data/agent-notify'

export function ChatNotifications() {
  useChatNotifications()
  useAgentNotifications()
  return null
}
