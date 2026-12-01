import { useState, type ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { Avatar, Button } from '@/components/ui'
import { actorName } from '@/data/ui'
import { codeLines, editingLines, fileTree, pendingEdit, taskGroups, type TaskGroup } from '@/data/fixtures'

const KW = new Set(['def', 'return', 'if', 'not', 'in', 'for', 'import', 'from', 'with', 'as', 'elif', 'else', 'and', 'or', 'True', 'False', 'None'])

function highlight(line: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /("""[^]*?"""|"(?:[^"\\]|\\.)*"|#.*$|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b|\s+|.)/g
  let m: RegExpExecArray | null
  let i = 0
  while ((m = re.exec(line))) {
    const t = m[0]
    let cls: string | undefined
    if (t.startsWith('"')) cls = 'tok-str'
    else if (t.startsWith('#')) cls = 'tok-com'
    else if (/^\d/.test(t)) cls = 'tok-num'
    else if (KW.has(t)) cls = 'tok-kw'
    else if (/^[A-Z][A-Z_]+$/.test(t)) cls = 'tok-const'
    out.push(cls ? <span key={i++} className={cls}>{t}</span> : t)
  }
  return out
}

export function FileExplorer() {
  return (
    <div className="screen screen-files">
      <header className="tern-tabs drag">
        <span className="tern-tab">Default</span>
        <span className="tern-tab is-active">
          <Icon name="file" size={13} /> snr_eval.py
          <Avatar who="codex" size={14} ring />
        </span>
        <button type="button" className="icon-btn no-drag" aria-label="New tab">
          <Icon name="plus" size={14} />
        </button>
      </header>

      <div className="tern-body">
        <div className="tree">
          <div className="tree-head">
            <Icon name="folder" size={14} /> project
          </div>
          <div className="agent-banner">
            <span className="agent-banner-avatars">
              <Avatar who="codex" size={16} />
              <Avatar who="claude" size={16} />
            </span>
            {fileTree.filter((f) => f.agent).length} files being edited by agents
          </div>
          <ul className="tree-list">
            {fileTree.map((f) => (
              <li
                key={`${f.depth}-${f.name}`}
                className={`tree-row${f.selected ? ' is-selected' : ''}${f.agent ? ' is-agent' : ''}`}
                style={{ paddingLeft: 10 + f.depth * 16 }}
              >
                {f.dir ? (
                  <Icon name="chevronRight" size={12} className={`tree-chev${f.open ? ' is-open' : ''}`} />
                ) : (
                  <span className="tree-chev" />
                )}
                <Icon name={f.dir ? 'folder' : 'file'} size={14} className="tree-icon" />
                <span className={`tree-name${f.git === 'modified' ? ' git-mod' : ''}`}>{f.name}</span>
                {f.agent && (
                  <span className="tree-agent" title={`${actorName(f.agent)} is editing this file`}>
                    <Avatar who={f.agent} size={16} ring />
                  </span>
                )}
                {f.git === 'modified' && <span className="git-dot" />}
                {f.git === 'untracked' && <span className="git-q">?</span>}
              </li>
            ))}
          </ul>
          <div className="tree-foot">
            <Icon name="branch" size={13} /> issue-31-snr-retry <span className="git-mod">+4</span> ?3
          </div>
        </div>

        <div className="editor">
          <div className="editor-path">
            ~/Desktop/project/infra/<b>snr_eval.py</b>
            <span className="conv-head-spacer" />
            <span className="editor-agent">
              <Avatar who="codex" size={16} ring /> Codex is editing lines 24–26
            </span>
          </div>
          <div className="code">
            {codeLines.map((l, i) => {
              const n = i + 1
              return (
                <div key={n}>
                  <div className={`code-line${editingLines.includes(n) ? ' is-editing' : ''}`}>
                    <span className="code-gutter">{n}</span>
                    <span className="code-text">{highlight(l)}</span>
                  </div>
                  {n === pendingEdit.line && (
                    <div className="pending">
                      <div className="pending-head">
                        <Avatar who="codex" size={16} /> Proposed by {pendingEdit.author} · waiting for Claude’s review
                      </div>
                      <div className="code-line is-added">
                        <span className="code-gutter">+</span>
                        <span className="code-text">{highlight(pendingEdit.text)}</span>
                      </div>
                      <div className="pending-foot">
                        <span className="muted small">{pendingEdit.note}</span>
                        <span className="conv-head-spacer" />
                        <Button small variant="ghost">Reject</Button>
                        <Button small>Accept</Button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        <div className="terms">
          <div className="term">
            <div className="term-head">
              <Icon name="terminal" size={13} /> zsh · project
            </div>
            <pre className="term-body">
              <span className="term-prompt">you@mac ~/Desktop/project $</span> pytest tests/test_snr_eval.py -q{'\n'}
              <span className="tok-str">....</span>
              <span className="tok-err">F</span>
              <span className="tok-str">..</span>
              {'\n'}FAILED tests/test_snr_eval.py::test_match_retries_on_timeout{'\n'}1 failed, 6 passed in 2.31s{'\n'}
              <span className="term-prompt">you@mac ~/Desktop/project $</span> <span className="term-cursor" />
            </pre>
          </div>
          <div className="term">
            <div className="term-head">
              <Avatar who="codex" size={14} /> codex · as_c41d09
            </div>
            <pre className="term-body">
              {'› adding run_with_retry() to infra/snr_eval.py\n› edit infra/snr_eval.py (lines 24–26)\n› writing tests/test_snr_eval.py::test_match_retries_on_timeout\n'}
              <span className="muted">  waiting for the pending edit review</span>
            </pre>
          </div>
        </div>
      </div>

      <TaskMap />
    </div>
  )
}

const STATE_LABEL = { verified: 'Tests pass', progress: 'In progress', failing: 'Tests failing', todo: 'Not started' }

function TaskMap() {
  const [hover, setHover] = useState<{ group: string; id: string; state: TaskGroup['tasks'][number]['state'] } | null>(null)
  const total = taskGroups.reduce((s, g) => s + g.tasks.length, 0)
  const verified = taskGroups.reduce((s, g) => s + g.tasks.filter((t) => t.state === 'verified').length, 0)
  return (
    <div className="taskmap">
      <div className="taskmap-head">
        <span className="taskmap-title">Scoped tasks</span>
        <span className="muted small">
          {((verified / total) * 100).toFixed(1)}% verified ({verified}/{total}) · each square is one task with its own tests
        </span>
        <span className="conv-head-spacer" />
        <span className={`taskmap-tip${hover ? ' is-on' : ''}`}>
          {hover ? `${hover.id} · ${hover.group} · ${STATE_LABEL[hover.state]}` : ''}
        </span>
        {(['verified', 'progress', 'failing', 'todo'] as const).map((s) => (
          <span key={s} className="taskmap-key">
            <i className={`sq sq-${s}`} /> {STATE_LABEL[s]}
          </span>
        ))}
      </div>
      <div className="taskmap-groups">
        {taskGroups.map((g) => (
          <div key={g.name} className="taskmap-group" style={{ flexGrow: g.tasks.length }}>
            <div className="taskmap-group-name">{g.name}</div>
            <div className="taskmap-squares">
              {g.tasks.map((t) => (
                <i
                  key={t.id}
                  className={`sq sq-${t.state}`}
                  onMouseEnter={() => setHover({ group: g.name, ...t })}
                  onMouseLeave={() => setHover(null)}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
