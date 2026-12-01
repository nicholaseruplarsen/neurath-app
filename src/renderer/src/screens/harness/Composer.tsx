import { memo, type ClipboardEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { AttachmentImages, AttachmentList } from '@/components/Attachments'
import { PendingHead } from '@/components/ChatQueue'
import { Icon } from '@/components/icons'
import { HopSlot } from '@/components/SendHops'
import { MentionMenu } from '@/components/MentionMenu'
import { PendingText } from '@/components/ReplyQuote'
import { SlashMenu } from '@/components/SlashMenu'
import { useMentionMenu } from '@/data/mention-menu'
import { useSlashMenu } from '@/data/slash-menu'
import { useCaretMemory } from '@/data/caret'
import { useKeepKeyboard } from '@/data/keep-keyboard'
import { usePersistentSelect, usePersistentState } from '@/data/persist'
import type { Attachment } from '../../../../shared/attachments'

export const RedrawnOnlyWhenSigChanges = memo(
  function RedrawnOnlyWhenSigChanges({ children }: { sig: string; children: ReactNode }) {
    return <>{children}</>
  },
  (a, b) => a.sig === b.sig
)

const returnTypesNewline = (): boolean => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches

export function DraftHas({ draftKey, children }: { draftKey: string; children: (hasDraft: boolean) => ReactNode }) {
  const hasDraft = usePersistentSelect(draftKey, '', (d: string) => d.trim().length > 0)
  return <>{children(hasDraft)}</>
}

export function SendingMessage({ message, label = 'Sent', chat, nonce }: { message: { text: string; attachments: Attachment[] }; label?: string; chat?: string | null; nonce?: string | null }) {
  return (
    <div className="t-msg t-msg-owner hxl-queued">
      <PendingHead />
      <AttachmentImages attachments={message.attachments} />
      {(message.text || message.attachments.some((a) => a.kind !== 'image')) && (
        <div className="t-msg-body">
          {message.text && <PendingText text={message.text} />}
          <AttachmentList attachments={message.attachments.filter((a) => a.kind !== 'image')} />
        </div>
      )}
      <div className="hxl-queued-foot">
        <HopSlot chat={chat} text={message.text} label={label} nonce={nonce}>
          <span className="muted small msg-sent">
            <Icon name="check" size={14} />
            {label}
          </span>
        </HopSlot>
      </div>
    </div>
  )
}

export function MessageBox({ draftKey, box, slashCommands, busy, send, recall, onEscape, label, placeholder, disabled, onPaste, children }: {
  draftKey: string
  box: RefObject<HTMLTextAreaElement | null>
  chat: string | null
  slashCommands: boolean
  busy: boolean
  send: () => void
  recall?: () => boolean
  onEscape?: () => boolean
  label: string
  placeholder: string
  disabled: boolean
  onPaste: (e: ClipboardEvent<HTMLTextAreaElement>) => void
  children?: ReactNode
}) {
  const [draft, setDraft] = usePersistentState(draftKey, '')
  useCaretMemory(draftKey, box)
  useKeepKeyboard(box, draft)
  const slash = useSlashMenu(slashCommands ? draft : '', (d) => setDraft(d), send)
  const mention = useMentionMenu(draft, (d) => setDraft(d), box)
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (busy) { if (e.key === 'Enter') e.preventDefault(); return }
    if (slash.onKey(e) || mention.onKey(e)) return
    if (e.key === 'Escape' && onEscape?.()) {
      e.preventDefault()
      return
    }
    if (e.key === 'ArrowUp' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !draft && recall?.()) {
      e.preventDefault()
      return
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !returnTypesNewline()) {
      e.preventDefault()
      send()
    }
  }
  return (
    <>
      <SlashMenu menu={slash} />
      <MentionMenu menu={mention} />
      {children}
      <textarea
        className="input-bare"
        readOnly={busy}
        ref={box}
        aria-label={label}
        placeholder={placeholder}
        disabled={disabled}
        value={draft}
        rows={3}
        enterKeyHint={returnTypesNewline() ? 'enter' : undefined}
        onChange={(e) => {
          setDraft(e.target.value)
          mention.track()
        }}
        onSelect={mention.track}
        onKeyDown={onKey}
        onPaste={onPaste}
      />
    </>
  )
}
