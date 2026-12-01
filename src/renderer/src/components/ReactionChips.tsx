import { toggleReaction, useReactions, type ReactTarget } from '@/data/reactions'

export function ReactionChips({ target }: { target: ReactTarget | null }) {
  const emojis = useReactions(target?.chat, target?.index)
  if (!target || !emojis.length) return null
  return (
    <div className="t-reactions" role="group" aria-label="Reactions">
      {emojis.map((emoji) => (
        <button key={emoji} type="button" className="t-reaction" aria-pressed="true" aria-label={`Remove reaction ${emoji}`} title={`You reacted ${emoji}; click to remove`} onClick={() => void toggleReaction(target, emoji)}>
          {emoji}
        </button>
      ))}
    </div>
  )
}
