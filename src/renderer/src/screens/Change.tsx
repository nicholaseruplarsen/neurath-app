import type { GitChange } from '../../../shared/git-graph'
import { usePolled } from '@/data/polled'
import { usePersistentState } from '@/data/persist'
import { chatWorking, useWorktreeChats } from '@/data/worktree-chats'
import { diffStat } from '../../../shared/tools'
import { FileDiff } from '@/components/ToolActivity'
import { Session } from './Session'

export function Change({ path, sha }: { path?: string; sha?: string }) {
  const key = path ? `wt:${path}` : `commit:${sha}`
  const change = usePolled<GitChange>(`repo.change:${key}`, () => window.neurath.call('repo.change', { path, sha }) as Promise<GitChange>, path ? 4000 : 600_000)
  const name = path ? path.split('/').pop() : sha?.slice(0, 7)
  const files = change.value?.files ?? []
  const stat = diffStat(files)

  return (
    <div className={`screen screen-change${path ? '' : ' is-commit'}`}>
      {path && (
        <div className="change-chat">
          <ChangeChat key={path} path={path} name={name ?? path} />
        </div>
      )}
      <section className="change-diff" aria-label="Changes">
        <header className="change-diff-head">
          <span>{path ? `Changes in ${name}` : `Commit ${name}`}</span>
          {path && <span className="muted small">{change.value?.base ? `since ${change.value.base.slice(0, 7)} on dev, uncommitted included` : 'uncommitted'}</span>}
          <span className="conv-head-spacer" />
          {files.length > 0 && (
            <span className="small">
              {files.length === 1 ? '1 file' : `${files.length} files`} <span className="change-add">+{stat.added}</span> <span className="change-del">−{stat.removed}</span>
            </span>
          )}
        </header>
        <div className="change-files">
          {change.error && !change.value && <p className="convs-empty muted">Can't read the changes: {change.error}</p>}
          {!change.error && !change.value && <p className="convs-empty muted">Reading the changes…</p>}
          {change.value && files.length === 0 && <p className="convs-empty muted">No changes</p>}
          {files.map((f, i) => (
            <FileDiff key={`${f.path}:${i}`} file={f} cwd={path ?? null} state="ok" memoryKey={`change.${key}.${f.path}`} />
          ))}
        </div>
      </section>
    </div>
  )
}

function ChangeChat({ path, name }: { path: string; name: string }) {
  const { chats, error } = useWorktreeChats(path)
  const [pick, setPick] = usePersistentState<string | null>(`change.chat:${path}`, null)
  const chat = chats?.find((c) => c.id === pick) ?? chats?.[0]
  const now = Date.now()
  return (
    <>
      {chats && chats.length > 1 && (
        <div className="change-chats" role="tablist" aria-label={`Chats that worked in ${name}`}>
          {chats.map((c) => (
            <button
              key={`${c.provider}:${c.id}`}
              type="button"
              role="tab"
              aria-selected={c.id === chat?.id}
              className={`change-chat-tab${c.id === chat?.id ? ' is-on' : ''}`}
              onClick={() => setPick(c.id)}
              title={`${c.title}\n${c.worked ? 'Worked here' : 'Only ran commands naming this folder'}${c.viaSubagent ? ', through a subagent' : ''}; last on ${new Date(c.lastAt).toLocaleString()}${c.archived ? '; archived' : ''}`}
            >
              {chatWorking(c, now) && <span className="change-chat-live" aria-label="working now" />}
              <span className="change-chat-name">{c.title}</span>
            </button>
          ))}
        </div>
      )}
      {chat ? (
        <Session key={`${chat.provider}:${chat.id}`} provider={chat.provider} id={chat.id} />
      ) : (
        <p className="convs-empty muted">
          {error && !chats ? `Can't look for the chats that worked in ${name}: ${error}` : chats ? `No chat on this machine has worked in ${name}.` : `Looking for the chat that worked in ${name}…`}
        </p>
      )}
    </>
  )
}
