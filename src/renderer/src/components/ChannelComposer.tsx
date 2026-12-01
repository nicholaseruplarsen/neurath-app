import { DictationButton, DictationNotice } from '@/components/Dictation'
import { useDictation } from '@/data/dictation'
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react'
import { Icon } from '@/components/icons'
import { AttachmentList, PendingChip } from '@/components/Attachments'
import { usePersistentState } from '@/data/persist'
import { plainError } from '@/data/floating-chat'
import { sendToChannel } from '@/data/channels'
import { clipboardImages, onlyFileNames, pastedFiles, useImageDraft } from '@/data/channel-images'

export function ChannelComposer({ project, replyTo, placeholder, onSent }: { project: string; replyTo: string | null; placeholder: string; onSent?: () => void }) {
  const [draft, setDraft] = usePersistentState(`channel.draft:${project}:${replyTo ?? ''}`, '')
  const images = useImageDraft(`channel.images:${project}:${replyTo ?? ''}`)
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [dragging, setDragging] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const clientId = useRef({ id: crypto.randomUUID(), text: '' })
  const mounted = useRef(true)
  useEffect(() => () => void (mounted.current = false), [])
  const dictation = useDictation(`channel.draft:${project}:${replyTo ?? ''}`)
  const reading = images.pending.some((p) => !p.error)
  const ready = (draft.trim() !== '' || images.images.length > 0) && !reading && !sending && !dictation.busy
  const send = async () => {
    const text = draft.trim()
    if (!ready) return
    setSending(true)
    setError(null)
    const signature = `${text}\n${images.images.map((a) => a.id).join(',')}`
    if (clientId.current.text !== signature) clientId.current = { id: crypto.randomUUID(), text: signature }
    try {
      await sendToChannel(
        project,
        text,
        replyTo,
        clientId.current.id,
        images.images.map((a) => ({ id: a.id, name: a.name }))
      )
      clientId.current = { id: crypto.randomUUID(), text: '' }
      setDraft('')
      images.clear()
      onSent?.()
    } catch (e) {
      if (mounted.current) setError(plainError(e))
    } finally {
      if (mounted.current) setSending(false)
    }
  }
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const text = e.clipboardData.getData('text/plain')
    const files = pastedFiles(e.clipboardData)
    if (files.length) {
      images.add(files)
      if (onlyFileNames(text, files)) e.preventDefault()
    } else if (!text) void clipboardImages().then((found) => found.length > 0 && images.add(found))
  }
  const hasFiles = (e: DragEvent) => [...e.dataTransfer.types].includes('Files')
  return (
    <div
      className={`pc-composer${dragging ? ' is-dragging' : ''}`}
      onDragOver={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        setDragging(false)
        images.add([...e.dataTransfer.files])
      }}
    >
      <DictationNotice dictation={dictation} />
      {error && (
        <p className="continue-error small" role="alert">
          Not sent: {error}
        </p>
      )}
      <div className="pc-box">
        {(images.images.length > 0 || images.pending.length > 0) && (
          <div className="pc-box-files">
            <AttachmentList attachments={images.images} onRemove={images.remove} />
            {images.pending.map((p) => (
              <PendingChip key={p.key} name={p.name} error={p.error} onRemove={() => images.dismiss(p.key)} />
            ))}
          </div>
        )}
        <div className="pc-box-row">
          <textarea
            className="input-bare"
            readOnly={dictation.busy}
            aria-label={placeholder}
            placeholder={placeholder}
            value={draft}
            rows={1}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void send()
              }
            }}
            onPaste={onPaste}
            disabled={sending}
          />
          <DictationButton dictation={dictation} disabledReason={sending ? "Sending…" : null} />
          <button type="button" className="pc-send" aria-label="Send" onClick={() => void send()} disabled={!ready} title={dictation.busy ? 'Stop dictation before sending' : ready ? 'Send (Enter)' : reading ? 'Reading the images…' : 'Type a message first'}>
            <Icon name="enter" size={14} />
          </button>
        </div>
      </div>
      <div className="pc-box-bar">
        <input
          ref={picker}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          multiple
          hidden
          aria-hidden
          tabIndex={-1}
          onChange={(e) => {
            images.add([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
        <button type="button" className="icon-btn" aria-label="Add images" title="Add images (or paste them)" onClick={() => picker.current?.click()}>
          <Icon name="plus" size={14} />
        </button>
      </div>
    </div>
  )
}
