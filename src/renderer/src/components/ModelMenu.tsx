import { useCallback, useRef, useState } from 'react'
import { Icon } from '@/components/icons'
import { ContextMenu } from '@/components/ContextMenu'
import { matchModel, modelMenuItems, useModelMenuRequest, type ModelOption } from '@/data/model-menu'
import type { AgentStatus, ClaudeOptions } from '../../../shared/agent'

type CodexOptions = { models: { id: string; name: string }[]; model: string }
type Open = { x: number; y: number; above: true; end: true; note: string | null }

export function ModelPicker({ chat, status, provider, codexOptions, setCodexOptions, claudeOptions, setClaudeOptions, models, nameOf, nextModel, lastModel, modelReason, failed }: {
  chat: string | null
  status: AgentStatus | undefined
  provider: string
  codexOptions: CodexOptions | null
  setCodexOptions: (o: CodexOptions) => void
  claudeOptions: ClaudeOptions | null
  setClaudeOptions: (o: ClaudeOptions) => void
  models: ModelOption[]
  nameOf: (id: string | null | undefined) => string | null
  nextModel: string | null
  lastModel: string | null
  modelReason: string | null
  failed: (e: Error) => void
}) {
  const [open, setOpen] = useState<Open | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const codex = provider === 'codex'
  const options: ModelOption[] = codex ? (codexOptions?.models ?? []) : models
  const current = codex ? (codexOptions?.model ?? '') : (claudeOptions?.model ?? '')
  const reason = codex ? (!codexOptions ? 'Loading the installed Codex model catalog' : status?.running || status?.queued.length ? 'Wait for pending turns before changing the model' : null) : modelReason
  const label = codex ? (options.find((o) => o.id === current)?.name ?? (current || 'Codex CLI default')) : (nextModel ?? 'Default model')
  const title = reason ?? (codex
    ? codexOptions?.models.length ? 'Model for this Codex chat' : 'Run Codex CLI once to refresh its model catalog; using its configured model'
    : `${nextModel ? `Runs on ${nextModel} from its next turn` : 'Model for this chat'}${lastModel && lastModel !== nextModel ? `; its last turn ran on ${lastModel}` : ''}`)
  const latest = useRef({ options, reason, codex, chat, setCodexOptions, setClaudeOptions, failed })
  latest.current = { options, reason, codex, chat, setCodexOptions, setClaudeOptions, failed }
  const pick = useCallback((id: string) => {
    const { codex, chat, setCodexOptions, setClaudeOptions, failed } = latest.current
    setOpen(null)
    if (codex) window.neurath.call<CodexOptions>('agent.codexModel', chat, id).then(setCodexOptions, failed)
    else window.neurath.call<ClaudeOptions>('agent.claudeModel', chat, id).then(setClaudeOptions, failed)
  }, [])
  const show = useCallback((note: string | null) => {
    const r = button.current?.getBoundingClientRect()
    if (r) setOpen({ x: r.right, y: r.top - 4, above: true, end: true, note })
  }, [])
  const request = useCallback((query: string) => {
    const hit = query ? matchModel(latest.current.options, query) : null
    if (hit && !latest.current.reason) return pick(hit.id)
    show(query && !hit ? `No model matches “${query}”; pick one` : null)
  }, [])
  useModelMenuRequest(chat, request)
  const items = modelMenuItems({ options, current, defaultName: codex ? null : nameOf(claudeOptions?.fallback), provider: codex ? 'codex' : 'claude', reason, pick })
  return (
    <>
      <button
        ref={button}
        type="button"
        className="model-pick small"
        aria-label={codex ? 'Codex model' : 'Claude model'}
        aria-haspopup="menu"
        aria-expanded={!!open}
        data-menu-anchor
        disabled={!!reason}
        title={title}
        onClick={() => (open ? setOpen(null) : show(null))}
      >
        <span className="model-pick-name">{label}</span>
        <Icon name="chevronDown" size={12} />
      </button>
      <ContextMenu
        at={open}
        items={items}
        label={codex ? 'Codex model for this chat' : 'Model for this chat'}
        header={open?.note ? <div className="menu-heading">{open.note}</div> : undefined}
        onClose={() => setOpen(null)}
      />
    </>
  )
}
