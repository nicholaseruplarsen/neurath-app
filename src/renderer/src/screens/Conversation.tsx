import { useState } from 'react'
import type { Route } from '@/data/route'
import { Icon } from '@/components/icons'
import { ToolActivity } from '@/components/ToolActivity'
import { Avatar, Button, Chip, Ledger, Mono } from '@/components/ui'
import { actorName } from '@/data/ui'
import { assignments, conversation, type TranscriptItem } from '@/data/fixtures'
import { HandoffDialog } from './HandoffDialog'

export function Conversation({ go, handoffOpen }: { go: (r: Route) => void; handoffOpen: boolean }) {
  const [rawOpen, setRawOpen] = useState(false)
  return (
    <div className="screen screen-conversation">
      <div className="conv">
        <header className="conv-head drag">
          <button type="button" className="crumb no-drag" onClick={() => go('overview')}>
            Overview
          </button>
          <span className="crumb-sep">/</span>
          <span className="crumb-current">
            <Mono>{conversation.issue}</Mono> {conversation.title}
          </span>
          <span className="conv-head-spacer" />
          <Chip tone="info" dot>
            Live in {conversation.app}
          </Chip>
        </header>

        <div className="transcript">
          {conversation.transcript.map((item, i) => (
            <TranscriptRow key={i} item={item} />
          ))}
          <div className="typing">
            <Avatar who="codex" size={22} />
            <span className="typing-dots">
              <i />
              <i />
              <i />
            </span>
            <span className="muted">Codex is working · r-048 step 3.1k of 5k</span>
          </div>
        </div>

        <footer className="composer">
          <div className="composer-lock">
            <Icon name="lock" size={14} />
            <span>
              Codex owns this session. Sending a message requires taking over, so nothing is sent while you are only reading.
            </span>
          </div>
          <Button variant="primary" onClick={() => go('handoff')}>
            Take over…
          </Button>
        </footer>
      </div>

      <aside className="rail">
        <div className="rail-head drag">Session</div>
        <section className="rail-block">
          <h4>Identity</h4>
          <dl className="kv">
            <dt>Provider thread</dt>
            <dd>
              <Mono>{conversation.providerThreadId}</Mono>
              <span className="kv-note">{conversation.app}</span>
            </dd>
            <dt>Neurath record</dt>
            <dd>
              <Mono>{conversation.harnessRecord}</Mono>
              <span className="kv-note">{conversation.capture}</span>
            </dd>
            <dt>Started</dt>
            <dd>{conversation.started}</dd>
          </dl>
          <Button small variant="ghost">
            <Icon name="external" size={14} /> Open in {conversation.app}
          </Button>
        </section>

        <section className="rail-block">
          <h4>Execution owner</h4>
          <div className="owner">
            <Avatar who="codex" size={28} />
            <div>
              <div className="owner-name">{conversation.owner}</div>
              <div className="muted small">{conversation.ownerSince} · one owner at a time</div>
            </div>
          </div>
          <div className="rail-note">
            <Icon name="eye" size={14} />
            <span>Viewing never resumes, forks or takes over this thread.</span>
          </div>
        </section>

        <section className="rail-block">
          <h4>Assignment ledger</h4>
          <Ledger ledger={assignments[0].ledger} vertical />
        </section>

        <section className="rail-block">
          <h4>Activity</h4>
          <dl className="kv kv-inline">
            <dt>Turns</dt>
            <dd>{conversation.turns}</dd>
            <dt>Tokens</dt>
            <dd>{conversation.tokens}</dd>
          </dl>
          <p className="muted small">Costs, not progress.</p>
        </section>

        <section className="rail-block rail-details">
          <button type="button" className="details-toggle" onClick={() => setRawOpen((v) => !v)}>
            <Icon name="chevronRight" size={14} className={`chev${rawOpen ? ' is-open' : ''}`} /> Details
          </button>
          {rawOpen && (
            <pre className="raw">
              {JSON.stringify(
                {
                  agent_session: conversation.harnessRecord,
                  provider: 'codex',
                  provider_thread_id: conversation.providerThreadId,
                  capture: 'pty',
                  cli: 'codex-cli 0.136.0',
                  owner: 'codex',
                  delivery: { dispatched: '05:58:01', acknowledged: '05:58:04' }
                },
                null,
                2
              )}
            </pre>
          )}
        </section>
      </aside>

      {handoffOpen && <HandoffDialog onClose={() => go('conversation')} />}
    </div>
  )
}

function TranscriptRow({ item }: { item: TranscriptItem }) {
  if (item.kind === 'event') {
    return (
      <div className="t-event">
        <span className="t-event-line" />
        <span>
          {item.text} · {item.time}
        </span>
        <span className="t-event-line" />
      </div>
    )
  }
  if (item.kind === 'tool') {
    return (
      <ToolActivity
        item={{ kind: 'tool', name: item.name, args: JSON.stringify({ command: item.args }), time: null, status: item.status, output: item.output.join('\n'), view: { kind: 'shell', command: item.args } }}
        execution="idle"
        memoryKey={`demo:${item.time}:${item.name}`}
      />
    )
  }
  return (
    <div className={`t-msg t-msg-card t-msg-${item.from}`}>
      <Avatar who={item.from} size={28} />
      <div className="t-msg-body">
        <div className="t-msg-head">
          <span className="t-msg-from">{actorName(item.from)}</span>
          {item.via && <Chip tone="info">{item.via}</Chip>}
          {item.label && <Chip tone="clay">{item.label}</Chip>}
          <span className="t-time">{item.time}</span>
        </div>
        {item.body.map((p) => (
          <p key={p}>{p}</p>
        ))}
      </div>
    </div>
  )
}
