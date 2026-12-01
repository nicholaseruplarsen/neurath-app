import { DictationButton, DictationNotice } from '@/components/Dictation'
import { useDictation } from '@/data/dictation'
import { useState } from 'react'
import { Icon } from '@/components/icons'
import { usePersistentState } from '@/data/persist'
import { plainError } from '@/data/floating-chat'
import { continueChat, continueForks, continueTakesOver } from '@/data/continue'
import type { SessionSummary } from '../../../shared/sessions'

export function ContinueComposer({ session }: { session: SessionSummary }) {
  const [draft, setDraft] = usePersistentState(`continue.draft:${session.id}`, '')
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const dictation = useDictation(`continue.draft:${session.id}`)
  const busy = continueForks(session)
  const takeOver = continueTakesOver(session)
  const send = async () => {
    const text = draft.trim()
    if (!text || sending || dictation.busy) return
    setSending(true)
    setError(null)
    try {
      await continueChat(session, text)
      setDraft('')
    } catch (e) {
      setError(plainError(e))
    } finally {
      setSending(false)
    }
  }
  return (
    <div className="continue">
      <div className="hxl-composer continue-box">
        <textarea
          className="input-bare"
          aria-label="Message this chat"
          placeholder={dictation.phase === 'recording' ? 'Listening…' : takeOver ? 'Take over this chat…' : busy ? 'Message a fork of this chat…' : 'Message this chat…'}
          readOnly={dictation.busy}
          value={draft}
          rows={1}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void send()
            }
          }}
          disabled={!session.cwd}
        />
        <div className="hxl-composer-bar">
          <span className="continue-note small muted">
            {!session.cwd
              ? 'Its log doesn’t say which folder it ran in, so it can’t be continued here.'
              : takeOver
                ? 'Running elsewhere: sending takes it over here, as its next turn once any running turn ends.'
                : busy
                ? 'Still being written to elsewhere: sending forks it into a chat of its own here.'
                : `Continues in ${session.cwd.replace(/^\/Users\/[^/]+/, '~')}, and opens in the Harness tab.`}
          </span>
          <span className="conv-head-spacer" />
          <DictationButton dictation={dictation} disabledReason={!session.cwd ? "No folder to continue this chat in" : sending ? "Sending…" : null} />
          <button type="button" className="hxl-send" aria-label="Send" onClick={() => void send()} disabled={dictation.busy || !draft.trim() || sending || !session.cwd} title={dictation.busy ? 'Stop dictation before sending' : draft.trim() ? 'Send (Enter)' : 'Type a message first'}>
            <Icon name="arrowUp" size={15} />
          </button>
        </div>
      </div>
      <DictationNotice dictation={dictation} />
      {error && (
        <p className="continue-error small" role="alert">
          Not sent: {error}
        </p>
      )}
    </div>
  )
}
