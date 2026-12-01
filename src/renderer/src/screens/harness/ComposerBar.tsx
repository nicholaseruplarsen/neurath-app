import { useRef } from 'react'
import { useLaunchReserve } from '@/data/launch-reserve'
import { Icon } from '@/components/icons'
import { DictationButton } from '@/components/Dictation'
import type { useDictation } from '@/data/dictation'
import { ChatStatsStrip } from '@/components/ChatStatsStrip'
import { ApiCreditsDot } from '@/components/ApiCredits'
import { AttachmentChip, PendingChip } from '@/components/Attachments'
import type { useStaging } from '@/data/staging'
import { ModelPicker } from '@/components/ModelMenu'
import { GroupStrip } from '@/components/GroupStrip'
import { useIsGroup } from '@/data/groups'
import { DraftHas } from './Composer'
import { LIMITS, formatBytes } from '../../../../shared/attachments'
import type { AgentStatus, AgentView, ClaudeOptions } from '../../../../shared/agent'

type CodexOptions = { models: { id: string; name: string }[]; model: string }

export function StagedChips({ staging }: { staging: ReturnType<typeof useStaging> }) {
  if (!staging.staged.length && !staging.pending.length) return null
  return (
    <div className="att-list hxl-staged" aria-label="Attachments to send">
      {staging.staged.map((a) => (
        <AttachmentChip key={a.key} attachment={a} onRemove={() => staging.remove(a.key)} />
      ))}
      {staging.pending.map((p) => (
        <PendingChip key={p.key} name={p.name} error={p.error} onRemove={() => staging.dismiss(p.key)} />
      ))}
    </div>
  )
}

export function ComposerBar({ chat, status, view, provider, phone, codexOptions, setCodexOptions, claudeOptions, setClaudeOptions, models, nameOf, modelReason, nextModel, lastModel, failed, dictation, submitting, checking, draftKey, sendable, send, add, stop }: {
  chat: string | null
  status: AgentStatus | undefined
  view: AgentView | null
  provider: string
  phone: boolean
  codexOptions: CodexOptions | null
  setCodexOptions: (o: CodexOptions) => void
  claudeOptions: ClaudeOptions | null
  setClaudeOptions: (o: ClaudeOptions) => void
  models: { id: string; name: string }[]
  nameOf: (id: string | null | undefined) => string | null
  modelReason: string | null
  nextModel: string | null
  lastModel: string | null
  failed: (e: Error) => void
  dictation: ReturnType<typeof useDictation>
  submitting: string | null
  checking: boolean
  draftKey: string
  sendable: (hasDraft: boolean) => boolean
  send: () => void
  add: (files: File[]) => void
  stop?: () => void
}) {
  const picker = useRef<HTMLInputElement>(null)
  const group = useIsGroup(chat)
  const bar = useRef<HTMLDivElement>(null)
  useLaunchReserve(bar)
  return (
    <div className="hxl-composer-bar" ref={bar}>
      {chat && (
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          aria-hidden
          tabIndex={-1}
          onChange={(e) => {
            add([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
      )}
      <button
        type="button"
        className="btn btn-ghost btn-sm hxl-attach"
        onClick={() => picker.current?.click()}
        disabled={!chat}
        title={chat ? `Attach images, PDFs or text files (up to ${LIMITS.files}, ${formatBytes(LIMITS.totalBytes)} in all)` : 'Loading the chat…'}
        aria-label="Attach files"
      >
        <Icon name={phone ? 'plus' : 'paperclip'} size={phone ? 20 : 14} />
      </button>
      {view && !group && <ChatStatsStrip usage={view.usage} chat={chat && chat !== 'new' ? chat : null} ring={provider !== 'codex'} />}
      {group && chat && <GroupStrip chat={chat} />}
      <span className="conv-head-spacer" />
      {view && !group && <ModelPicker {...{ chat, status, provider, codexOptions, setCodexOptions, claudeOptions, setClaudeOptions, models, nameOf, nextModel, lastModel, modelReason, failed }} />}
      {phone && <ApiCreditsDot />}
      <DictationButton dictation={dictation} disabledReason={!chat ? 'Loading the chat…' : submitting === chat ? 'Sending…' : null} />
      <DraftHas draftKey={draftKey}>
        {(hasDraft) => {
          const can = sendable(hasDraft)
          if (stop && status?.running && !hasDraft)
            return (
              <button
                type="button"
                className="hxl-send hxl-stop"
                aria-label="Stop"
                onMouseDown={(e) => e.preventDefault()}
                onClick={stop}
                title="Stop (Esc): interrupt this turn; queued messages still run"
              >
                <Icon name="stop" size={13} />
              </button>
            )
          return (
            <button
              type="button"
              className="hxl-send"
              aria-label="Send"
              onMouseDown={(e) => e.preventDefault()}
              onClick={send}
              disabled={!can}
              title={
                dictation.busy ? 'Stop dictation before sending' : !chat ? 'Loading the chat…' : submitting === chat ? 'Sending…' : checking ? 'Wait until the attachments are checked' : can ? 'Send (Enter)' : 'Type a message or attach a file first'
              }
            >
              <Icon name="arrowUp" size={15} />
            </button>
          )
        }}
      </DraftHas>
    </div>
  )
}
