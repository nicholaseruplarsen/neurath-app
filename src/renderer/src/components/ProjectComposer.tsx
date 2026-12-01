import { requestOpenChat } from '@/data/requests'
import { DictationButton, DictationNotice } from '@/components/Dictation'
import { useDictation } from '@/data/dictation'
import { useEffect, useRef, useState } from 'react'
import { Icon } from '@/components/icons'
import { usePersistentState } from '@/data/persist'
import { plainError } from '@/data/floating-chat'
import { projectFolders } from '@/data/projects'
import { tildePath, useSessions } from '@/data/sessions'
import type { ClaudeProject } from '../../../shared/projects'

export function ProjectComposer({ project }: { project: ClaudeProject }) {
  const { sessions, loaded } = useSessions()
  const folders = projectFolders(project, sessions)
  const [draft, setDraft] = usePersistentState(`project.draft:${project.id}`, '')
  const [picked, setPicked] = usePersistentState<string | null>(`project.folder:${project.id}`, null)
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const nonce = useRef(crypto.randomUUID())
  const mounted = useRef(true)
  useEffect(() => () => void (mounted.current = false), [])
  const dictation = useDictation(`project.draft:${project.id}`)
  const folder = picked && folders.includes(picked) ? picked : (folders[0] ?? null)
  const send = async () => {
    const text = draft.trim()
    if (!text || !folder || sending || dictation.busy) return
    setSending(true)
    setError(null)
    try {
      const opened = await window.neurath.call<{ sessionId: string | null }>('agent.newProjectChat', { id: project.id, name: project.name }, folder, text, nonce.current)
      nonce.current = crypto.randomUUID()
      setDraft('')
      if (mounted.current) {
        if (opened.sessionId) requestOpenChat(opened.sessionId)
        window.location.hash = '/harness'
      }
    } catch (e) {
      if (mounted.current) setError(plainError(e))
    } finally {
      if (mounted.current) setSending(false)
    }
  }
  return (
    <div className="project-composer">
      <div className="hxl-composer continue-box">
        <textarea
          className="input-bare"
          readOnly={dictation.busy}
          aria-label={`Start a chat in ${project.name}`}
          placeholder={dictation.phase === 'recording' ? 'Listening…' : `Start a new chat in ${project.name}…`}
          value={draft}
          rows={1}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void send()
            }
          }}
          disabled={!folder || sending}
        />
        <div className="hxl-composer-bar">
          {folder ? (
            <label className="project-folder" title="The folder this chat runs in">
              <Icon name="folder" size={14} />
              <select className="input-bare" aria-label="Folder" value={folder} onChange={(e) => setPicked(e.target.value)}>
                {folders.map((f) => (
                  <option key={f} value={f}>
                    {tildePath(f)}
                    {project.folders.includes(f) ? '' : ' (not used by this project yet)'}
                  </option>
                ))}
              </select>
            </label>
          ) : !loaded ? (
            <span className="continue-note small muted">Finding the folders Claude Code chats ran in…</span>
          ) : (
            <span className="continue-note small muted">No Claude Code chat on this Mac says which folder it ran in, so there’s no folder to start one in.</span>
          )}
          <span className="conv-head-spacer" />
          <DictationButton dictation={dictation} disabledReason={!folder ? "No folder to start this chat in" : sending ? "Sending…" : null} />
          <button type="button" className="hxl-send" aria-label="Send" onClick={() => void send()} disabled={dictation.busy || !draft.trim() || sending || !folder} title={dictation.busy ? 'Stop dictation before sending' : !folder ? 'No folder to run in' : draft.trim() ? 'Send (Enter)' : 'Type a message first'}>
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
