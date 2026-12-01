import { useRef, type KeyboardEvent } from 'react'
import { usePersistentState } from '@/data/persist'
import { RAW_FORMAT_KEY, rawFormat, useAsSent, type RawFormat } from '@/data/raw-format'

const FORMATS: { id: RawFormat; label: string; title: string }[] = [
  { id: 'markdown', label: 'Markdown', title: 'The message’s exact text: tags, markdown and all' },
  { id: 'sent', label: 'As sent', title: 'The message as the agent that received it read it: the tag it came in, its signature line and all' }
]

export function RawMessage({ markdown, reply, chat, getText, preRef }: { markdown: string; reply: boolean; chat?: string; getText: () => Promise<string>; preRef: { current: HTMLPreElement | null } }) {
  const [stored, setFormat] = usePersistentState<unknown>(RAW_FORMAT_KEY, 'markdown')
  const format = rawFormat(stored)
  const [sent, retry] = useAsSent(format === 'sent' && reply, chat, getText)
  const buttons = useRef<Partial<Record<RawFormat, HTMLButtonElement | null>>>({})
  const key = (e: KeyboardEvent) => {
    const to = ({ ArrowLeft: 'markdown', ArrowRight: 'sent', Home: 'markdown', End: 'sent' } as Record<string, RawFormat>)[e.key]
    if (!to) return
    e.preventDefault()
    setFormat(to)
    buttons.current[to]?.focus()
  }
  const shown = format === 'markdown' || !reply ? markdown : sent.state === 'found' ? sent.sent.text : null
  return (
    <div className="t-msg-raw">
      <div className="seg t-msg-raw-seg" role="radiogroup" aria-label="Raw format" onKeyDown={key}>
        {FORMATS.map((f) => (
          <button
            key={f.id}
            ref={(el) => void (buttons.current[f.id] = el)}
            type="button"
            role="radio"
            aria-checked={f.id === format}
            tabIndex={f.id === format ? 0 : -1}
            className={f.id === format ? 'is-on' : undefined}
            title={f.title}
            onClick={() => setFormat(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>
      {format === 'sent' && reply && sent.state === 'found' && sent.sent.to && <div className="t-msg-raw-note">Delivered to {sent.sent.to}</div>}
      {shown !== null ? (
        <pre ref={preRef}>{shown}</pre>
      ) : (
        <div className="t-msg-raw-note t-msg-raw-empty">
          {sent.state === 'loading' ? (
            'Looking it up in the message log…'
          ) : sent.state === 'none' ? (
            'Not delivered to another agent: this reply was read only here.'
          ) : sent.state === 'error' ? (
            <>
              Couldn’t look it up: {sent.error}
              <button type="button" className="btn btn-ghost btn-sm" onClick={retry}>
                Retry
              </button>
            </>
          ) : null}
        </div>
      )}
    </div>
  )
}
