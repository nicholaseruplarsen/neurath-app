import type { Route } from '@/data/route'
import { Icon } from '@/components/icons'
import { Avatar, Button, Card, Chip, Ledger, Mono } from '@/components/ui'
import { assignments, best, blocked, changes, nextSteps, objective, type Assignment } from '@/data/fixtures'

const STATUS_TONE: Record<Assignment['status'], 'info' | 'warning' | 'clay' | 'danger' | 'success'> = {
  running: 'info',
  unconfirmed: 'warning',
  review: 'clay',
  blocked: 'danger',
  done: 'success'
}

const WORKER_AVATAR = { codex: 'codex', 'claude-code': 'claude', glm: 'glm', deepseek: 'deepseek' } as const

export function Overview({ go }: { go: (r: Route) => void }) {
  return (
    <div className="screen screen-overview">
      <header className="page-head drag">
        <div className="page-kicker">
          <Mono>{objective.id}</Mono>
          <span>Objective · owned by {objective.owner}</span>
        </div>
        <h1 className="page-title">{objective.title}</h1>
        <p className="page-sub">{objective.started}</p>
        <dl className="protocol no-drag">
          <div>
            <dt>Benchmark</dt>
            <dd>{objective.benchmark}</dd>
          </div>
          <div>
            <dt>Baseline</dt>
            <dd>{objective.baseline}</dd>
          </div>
          <div>
            <dt>Acceptance</dt>
            <dd>{objective.acceptance}</dd>
          </div>
          <div>
            <dt>Budget</dt>
            <dd>{objective.budget}</dd>
          </div>
        </dl>
      </header>

      <div className="overview-grid">
        <div className="overview-main">
          <Card title="Who is doing what" aside={<span className="muted">{assignments.length} assignments</span>}>
            <ul className="assignments">
              {assignments.map((a) => (
                <li key={a.id}>
                  <button type="button" className="assignment" onClick={() => go('conversation')}>
                    <Avatar who={WORKER_AVATAR[a.worker]} size={28} />
                    <div className="assignment-body">
                      <div className="assignment-top">
                        <span className="assignment-title">{a.title}</span>
                        <Chip tone={STATUS_TONE[a.status]} dot>
                          {a.statusLabel}
                        </Chip>
                      </div>
                      <div className="assignment-meta">
                        <span className="handoff-pair">
                          Claude <Icon name="arrowRight" size={12} /> {a.workerLabel}
                        </span>
                        <Mono>{a.id}</Mono>
                        <Mono>{a.sessionId}</Mono>
                        <span className="muted">{a.updated}</span>
                      </div>
                      <Ledger ledger={a.ledger} />
                    </div>
                    <Icon name="chevronRight" className="assignment-chevron" />
                  </button>
                </li>
              ))}
            </ul>
          </Card>

          <Card title="What changed">
            <ul className="feed">
              {changes.map((c) => (
                <li key={c.text} className={`feed-item feed-${c.kind}`}>
                  <span className="feed-when">{c.when}</span>
                  <span className="feed-mark" />
                  <span>{c.text}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <div className="overview-side">
          <Card title="Which result is best" aside={<Button small variant="ghost" onClick={() => go('graph')}>All runs</Button>}>
            <div className="best">
              <div className="best-block best-validated">
                <div className="best-label">
                  <Icon name="check" size={14} /> Best validated
                </div>
                <div className="best-value">{best.validated.value}</div>
                <div className="best-meta">
                  <Mono>{best.validated.run}</Mono> {best.validated.spread}
                </div>
                <div className="best-note">{best.validated.note}</div>
              </div>
              <div className="best-block best-latest">
                <div className="best-label">Latest</div>
                <div className="best-value">{best.latest.value}</div>
                <div className="best-meta">
                  <Mono>{best.latest.run}</Mono> {best.latest.spread}
                </div>
                <div className="best-note">{best.latest.note}</div>
              </div>
            </div>
          </Card>

          <Card title="What is blocked" aside={<Chip tone="warning">{blocked.length}</Chip>}>
            <ul className="blocked">
              {blocked.map((b) => (
                <li key={b.what}>
                  <div className="blocked-what">
                    <Icon name="alert" size={14} /> {b.what}
                  </div>
                  <div className="blocked-why">{b.why}</div>
                  <Button small>{b.action}</Button>
                </li>
              ))}
            </ul>
          </Card>

          <Card title="What happens next">
            <ol className="next">
              {nextSteps.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </div>
  )
}
