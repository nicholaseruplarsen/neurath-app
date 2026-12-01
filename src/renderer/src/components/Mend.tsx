import { Component, Profiler, createContext, type ErrorInfo, type ReactNode } from 'react'
import { journalReload } from '@/data/journal'
import { clearRegion, guardRegion, nextRegionId, openRecovery, regionCommit } from '@/data/loop-guard'
import { describeTrip, type LoopTrip } from '../../../shared/loop-guard'

const TRIES = 3
const WINDOW_MS = 60_000

const afterHotUpdate = new Set<() => void>()
import.meta.hot?.on('vite:afterUpdate', () => afterHotUpdate.forEach((f) => f()))

const MendDepth = createContext(0)

interface State {
  error: Error | null
  gen: number
  tries: number[]
  where: string
  loop: LoopTrip | null
  recovery: string
}

export class Mend extends Component<{ region: string; children: ReactNode; className?: string }, State> {
  static contextType = MendDepth
  declare context: number
  state: State = { error: null, gen: 0, tries: [], where: '', loop: null, recovery: '' }
  private timer: ReturnType<typeof setTimeout> | null = null
  private readonly guardId = nextRegionId()
  private unguard: (() => void) | null = null

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    this.setState({ where: whereItThrew(error, info) })
    journalReload('R', this.props.region)
    ;(globalThis as { __lastMend?: { at: number; region: string; error: string } }).__lastMend = { at: performance.now(), region: this.props.region, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) }
    const now = Date.now()
    const tries = this.state.tries.filter((t) => now - t < WINDOW_MS)
    if (tries.length >= TRIES) return
    const wait = 150 * 2 ** tries.length
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.setState((s) => ({ error: null, gen: s.gen + 1, tries: [...tries, Date.now()] }))
    }, wait)
  }

  componentDidMount(): void {
    afterHotUpdate.add(this.retryAfterFix)
    this.unguard = guardRegion(this.guardId, this.props.region, (this.context ?? 0) + 1, (loop) => this.setState({ loop }))
  }

  componentWillUnmount(): void {
    afterHotUpdate.delete(this.retryAfterFix)
    if (this.timer) clearTimeout(this.timer)
    this.unguard?.()
    this.unguard = null
  }

  private retryAfterFix = (): void => {
    if (this.state.error) this.retry()
  }

  private retry = (): void => {
    clearRegion(this.guardId)
    this.setState((s) => ({ error: null, loop: null, recovery: '', gen: s.gen + 1, tries: [] }))
  }

  private recover = (): void => {
    const loop = this.state.loop
    this.setState({ recovery: 'Opening the recovery dialog…' })
    openRecovery(loop ? `The loop guard stopped ${this.props.region}: ${describeTrip(loop)}.` : `${this.props.region} hit an error.`).then(
      () => this.setState({ recovery: '' }),
      (e: Error) => this.setState({ recovery: `The recovery dialog didn’t open: ${e.message}. View › Recover Window… opens it too.` })
    )
  }

  render(): ReactNode {
    const { error, gen, loop } = this.state
    if (loop) return <LoopStopped trip={loop} className={this.props.className} note={this.state.recovery} onRetry={this.retry} onRecover={this.recover} />
    if (!error)
      return (
        <MendDepth.Provider value={(this.context ?? 0) + 1}>
          <Profiler id={String(this.guardId)} onRender={regionCommit}>
            <MendKey key={gen}>{this.props.children}</MendKey>
          </Profiler>
        </MendDepth.Provider>
      )
    const now = Date.now()
    if (this.state.tries.filter((t) => now - t < WINDOW_MS).length < TRIES) return <div className={`mend is-waiting ${this.props.className ?? ''}`} aria-busy="true" />
    return (
      <div className={`mend ${this.props.className ?? ''}`} role="alert">
        <div className="mend-title">This part of the window hit an error</div>
        <div className="mend-error">{`${error.name}: ${error.message}`}</div>
        {this.state.where && <pre className="mend-where muted small">{this.state.where}</pre>}
        <button type="button" className="btn" onClick={this.retry}>
          Retry
        </button>
      </div>
    )
  }
}

function LoopStopped({ trip, className, note, onRetry, onRecover }: { trip: LoopTrip; className?: string; note: string; onRetry: () => void; onRecover: () => void }) {
  const opening = note.startsWith('Opening')
  return (
    <div className={`mend ${className ?? ''}`} role="alert">
      <div className="mend-title">This part of the window was stuck in a loop, so it was stopped</div>
      <div className="mend-error">{describeTrip(trip)}</div>
      {trip.stack && <pre className="mend-where muted small">{trip.stack.split('\n').slice(0, 4).map((l) => l.trim().replace(/\?[^)\s]*/g, '')).join('\n')}</pre>}
      <div className="mend-actions">
        <button type="button" className="btn" onClick={onRetry}>
          Retry
        </button>
        <button type="button" className="btn" onClick={onRecover} disabled={opening} title={opening ? 'Opening it now' : 'Reload, reload in safe mode, or roll back to the last good build'}>
          Recovery options…
        </button>
      </div>
      {note && <div className="muted small" aria-live="polite">{note}</div>}
    </div>
  )
}

function whereItThrew(error: unknown, info: ErrorInfo): string {
  const frames = (error instanceof Error ? (error.stack ?? '') : '').split('\n').filter((l) => l.trim().startsWith('at ')).slice(0, 3)
  const components = (info.componentStack ?? '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 3)
  return [...frames, ...components.map((c) => `in ${c.replace(/^at /, '')}`)].map((l) => l.trim().replace(/\?[^)\s]*/g, '')).join('\n')
}

function MendKey({ children }: { children: ReactNode }) {
  return children
}
