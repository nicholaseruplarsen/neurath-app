import { useRef, useState, type ReactNode } from 'react'
import type { Polled } from '@/data/polled'
import { Chip, Mono } from '@/components/ui'
import { Icon } from '@/components/icons'
import { R2Prefixes } from '@/screens/compute/R2Prefixes'
import {
  boxSeries,
  clusterShape,
  sparkPath,
  useBoxMetrics,
  type BoxMetrics,
  isLive,
  RUNPOD_SETUP,
  sinceIso,
  SKY_SETUP,
  skyCall,
  skyCancel,
  skyDown,
  skyStartServer,
  skyTone,
  span,
  type SkyActionResult,
  type SkyCluster,
  type SkySection,
  type SkyView
} from '@/data/skypilot'

type Ok = Extract<SkyView, { state: 'ok' }>

const failure = (e: unknown): SkyActionResult => ({ ok: false, output: e instanceof Error ? e.message : String(e) })

export function SkyPane({ demo, sky, section, open, lead }: { demo: boolean; sky: Polled<SkyView | null>; section: SkySection; open: (s: SkySection) => void; lead?: ReactNode }) {
  const { value, error, reload } = sky
  if (demo || value === null || value.state !== 'ok')
    return (
      <>
        {section === 'overview' && lead}
        {section !== 'overview' && <Head title={SKY_TITLE[section]} />}
        {demo && <p className="sky-note">SkyPilot is not part of the demo: it only shows real clusters and jobs.</p>}
        {!demo && value === null && (error ? (
          <p className="sky-error" role="alert">
            {error}
          </p>
        ) : <p className="sky-note">Asking SkyPilot…</p>)}
        {!demo && value?.state === 'offline' && (
          <>
            <p className="sky-note">{value.message}</p>
            <StartServer reload={reload} />
          </>
        )}
        {!demo && value?.state === 'not-installed' && (
          <>
            <p className="sky-note">
              Neurath ran <Mono>{value.command}</Mono> and found no such program. SkyPilot rents the machine each experiment needs from RunPod or vast.ai, runs it, and gives the machine back. Install it with both, then this tab shows what it is running.
            </p>
            <pre className="sky-pre">{SKY_SETUP}</pre>
          </>
        )}
        {!demo && section === 'volumes' && <R2Prefixes />}
      </>
    )
  return (
    <>
      {value.offline && (
        <div className="sky-offline">
          <p className="sky-note">{value.offline}</p>
          <StartServer reload={reload} />
        </div>
      )}
      {section === 'overview' && <Overview view={value} open={open} lead={lead} />}
      {section === 'devspaces' && <Devspaces view={value} reload={reload} />}
      {section === 'jobs' && <Jobs view={value} reload={reload} />}
      {section === 'infra' && <Infra view={value} />}
      {section === 'volumes' && <Volumes view={value} />}
    </>
  )
}

const SKY_TITLE: Record<SkySection, string> = { overview: 'Overview', devspaces: 'Devspaces', jobs: 'Managed jobs', endpoints: 'Endpoints', sandboxes: 'Sandboxes', infra: 'Infra', quota: 'Quota', volumes: 'Volumes', team: 'Team' }

function StartServer({ reload }: { reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<SkyActionResult | null>(null)
  return (
    <div className="sky-card-actions">
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        disabled={busy}
        title={busy ? 'Starting… (sky api start)' : 'Runs sky api start'}
        onClick={async () => {
          setBusy(true)
          setSaid(null)
          const r = await skyStartServer().catch(failure)
          setSaid(r.ok ? null : r)
          await reload()
          setBusy(false)
        }}
      >
        {busy ? 'Starting…' : 'Start API server'}
      </button>
      {said && (
        <span className="sky-error" role="alert">
          {said.output}
        </span>
      )}
    </div>
  )
}

export function Head({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="sky-head">
      <h2>{title}</h2>
      {children}
    </div>
  )
}

function Err({ children }: { children: string | null }) {
  return children ? (
    <p className="sky-error" role="alert">
      {children}
    </p>
  ) : null
}

function Overview({ view, open, lead }: { view: Ok; open: (s: SkySection) => void; lead?: ReactNode }) {
  const up = view.clusters.filter((c) => c.status === 'UP').length
  const live = view.jobs.filter(isLive)
  const count = (cloud: string, list: { cloud: string | null }[]) => list.filter((x) => x.cloud?.toLowerCase() === cloud.toLowerCase()).length
  return (
    <>
      {lead}
      <Head title="SkyPilot">
        <span className="sky-spacer" />
        <span className="muted small">{view.version ? `SkyPilot ${view.version}` : 'SkyPilot'} · its API server on {view.host ?? 'this computer'}</span>
      </Head>
      <div className="sky-tiles">
        <Tile label="Devspaces up" value={String(up)} sub={`of ${view.clusters.length} cluster${view.clusters.length === 1 ? '' : 's'}`} />
        <Tile label="Active jobs" value={String(live.length)} sub={`of ${view.jobs.length} managed job${view.jobs.length === 1 ? '' : 's'}`} />
        <Tile label="Recoveries" value={String(view.jobs.reduce((n, j) => n + j.recoveries, 0))} sub="jobs restarted after losing a machine" />
        <Tile label="Infra enabled" value={String(view.infra.length)} sub={view.infra.map((i) => i.name).join(', ') || 'none yet'} />
      </div>
      <Err>{view.infraError}</Err>
      {view.infra.length === 0 && !view.infraError ? (
        <p className="sky-note">No cloud is enabled yet. The Infra section says how to add one.</p>
      ) : (
        <table className="sky-table">
          <thead>
            <tr>
              <th>Infra</th>
              <th>Can run</th>
              <th>Devspaces</th>
              <th>Active jobs</th>
            </tr>
          </thead>
          <tbody>
            {view.infra.map((i) => (
              <tr key={i.name} data-infra={i.name}>
                <td className="sky-name">{i.name}</td>
                <td className="muted">{i.capabilities.join(', ') || 'n/a'}</td>
                <td>{count(i.name, view.clusters)}</td>
                <td>{count(i.name, live)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {view.clusters.length === 0 && view.jobs.length === 0 && (
        <p className="sky-note">
          Nothing is launched.{' '}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => open('devspaces')}>
            Start a devspace
          </button>{' '}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => open('jobs')}>
            Send a job
          </button>
        </p>
      )}
    </>
  )
}

export function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="sky-tile">
      <div className="sky-tile-label">{label}</div>
      <div className="sky-tile-value">{value}</div>
      <div className="sky-tile-sub">{sub}</div>
    </div>
  )
}

function LaunchForm({ kind, view, done, close }: { kind: 'devspace' | 'job'; view: Ok; done: () => void; close: () => void }) {
  const [name, setName] = useState('')
  const [gpus, setGpus] = useState('')
  const [infra, setInfra] = useState('')
  const [idle, setIdle] = useState('30')
  const [command, setCommand] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<SkyActionResult | null>(null)
  const missing = !name.trim() ? 'Give it a name' : kind === 'job' && !command.trim() ? 'Give it a command to run' : view.infra.length === 0 ? 'No cloud is enabled; see Infra' : null

  const submit = async () => {
    setBusy(true)
    setResult(null)
    const spec = { name: name.trim(), gpus: gpus.trim(), infra, idleMinutes: Number(idle) || 0, command }
    const r = await skyCall(kind === 'job' ? 'skypilot.launchJob' : 'skypilot.launch', spec).catch(failure)
    setBusy(false)
    setResult(r)
    if (r.ok) done()
  }

  return (
    <form
      className="sky-form"
      data-launch={kind}
      onSubmit={(e) => {
        e.preventDefault()
        if (!missing && !busy) void submit()
      }}
    >
      <label>
        Name
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'job' ? 'mamba-fold3' : 'agent-xgboost'} spellCheck={false} autoFocus />
      </label>
      <label>
        GPUs (blank for CPU only)
        <input className="input" value={gpus} onChange={(e) => setGpus(e.target.value)} placeholder="RTX4090:1" spellCheck={false} />
      </label>
      <label>
        Infra
        <select className="input" value={infra} onChange={(e) => setInfra(e.target.value)}>
          <option value="">Cheapest enabled</option>
          {view.infra.map((i) => (
            <option key={i.name} value={i.name.toLowerCase()}>
              {i.name}
            </option>
          ))}
        </select>
      </label>
      {kind === 'devspace' ? (
        <label>
          Tear down after idle minutes (0 keeps it)
          <input className="input" value={idle} onChange={(e) => setIdle(e.target.value.replace(/\D/g, ''))} inputMode="numeric" />
        </label>
      ) : (
        <label className="sky-wide">
          Command
          <input className="input" value={command} onChange={(e) => setCommand(e.target.value)} placeholder="python train.py --fold 3" spellCheck={false} />
        </label>
      )}
      <div className="sky-form-foot">
        <button type="submit" className="btn btn-primary btn-sm" disabled={!!missing || busy} title={missing ?? undefined}>
          {busy ? 'Asking SkyPilot…' : kind === 'job' ? 'Launch job (rents a machine)' : 'Launch devspace (rents a machine)'}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={close}>
          Close
        </button>
        {missing && <span className="sky-note">{missing}</span>}
        {result && <span className={result.ok ? 'sky-note' : 'sky-error'}>{result.ok ? `Sent. ${result.output}` : result.output}</span>}
      </div>
    </form>
  )
}

function Confirmed({ label, sure, run }: { label: string; sure: string; run: () => Promise<SkyActionResult> }) {
  const [state, setState] = useState<'idle' | 'asking' | 'busy'>('idle')
  const [failed, setFailed] = useState<string | null>(null)
  if (state === 'asking')
    return (
      <>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={async () => {
            setState('busy')
            const r = await run().catch(failure)
            setFailed(r.ok ? null : r.output)
            setState('idle')
          }}
        >
          {sure}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setState('idle')}>
          Keep
        </button>
      </>
    )
  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm" disabled={state === 'busy'} title={state === 'busy' ? 'Asking SkyPilot…' : undefined} onClick={() => setState('asking')}>
        {state === 'busy' ? 'Asking…' : label}
      </button>
      {failed && <span className="sky-error small">{failed}</span>}
    </>
  )
}

function Devspaces({ view, reload }: { view: Ok; reload: () => Promise<void> }) {
  const { value: boxes } = useBoxMetrics()
  const [adding, setAdding] = useState(false)
  return (
    <>
      <Head title="Devspaces">
        <span className="sky-spacer" />
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAdding((a) => !a)} aria-expanded={adding}>
          <Icon name="plus" /> New devspace
        </button>
      </Head>
      {adding && <LaunchForm kind="devspace" view={view} done={() => void reload()} close={() => setAdding(false)} />}
      <Err>{view.clustersError}</Err>
      {view.clusters.length === 0 && !view.clustersError && <p className="sky-note">No devspaces. One is a machine that stays up for you or an agent to work on, until it has sat idle.</p>}
      <div className="sky-cards">
        {view.clusters.map((c) => (
          <Devspace key={c.name} cluster={c} reload={reload} box={boxes?.[c.name] ?? null} />
        ))}
      </div>
    </>
  )
}

function Devspace({ cluster: c, reload, box }: { cluster: SkyCluster; reload: () => Promise<void>; box: BoxMetrics[string] | null }) {
  const [copied, setCopied] = useState(false)
  const touched = useRef(false)
  return (
    <section className="sky-card" data-cluster={c.name}>
      <div className="sky-card-top">
        <span className="sky-card-name">{c.name}</span>
        <span className="sky-spacer" />
        <Chip tone={skyTone(c.status)} dot>
          {c.status}
        </Chip>
      </div>
      <div className="sky-card-shape">{clusterShape(c)}</div>
      <div className="sky-card-meta">
        {[c.where, c.nodes > 1 && `${c.nodes} nodes`, c.launchedAt && `started ${sinceIso(c.launchedAt)} ago`, c.autostopMinutes === null ? 'no autostop' : `${c.autodown ? 'torn down' : 'stops'} after ${c.autostopMinutes}m idle`].filter(Boolean).join(' · ')}
      </div>
      {c.status === 'UP' && <BoxCharts box={box} />}
      <div className="sky-card-actions">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          title={`Copies "ssh ${c.name}", which SkyPilot set up in ~/.ssh/config`}
          onClick={() => {
            void navigator.clipboard.writeText(`ssh ${c.name}`).then(() => {
              touched.current = true
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            })
          }}
        >
          <Icon name="terminal" /> <span key={copied ? 'copied' : 'ssh'} className={touched.current ? 'swap-in' : undefined}>{copied ? 'Copied' : 'SSH'}</span>
        </button>
        <Confirmed
          label="Tear down"
          sure={`Tear down ${c.name}`}
          run={async () => {
            const r = await skyDown(c.name)
            await reload()
            return r
          }}
        />
      </div>
    </section>
  )
}

export function BoxCharts({ box }: { box: BoxMetrics[string] | null }) {
  if (!box || !box.samples.length)
    return <p className="sky-box-note muted small">{box?.error ? `No samples: ${box.error}` : 'Sampling CPU, RAM and GPU every 15 s over ssh; the first sample arrives within a minute.'}</p>
  const now = Date.now()
  const rows = boxSeries(box.samples)
  return (
    <div className="sky-box" title={box.live ? 'Sampled every 15 s over one ssh; the last hour' : `Not sampling now${box.error ? `: ${box.error}` : ''}; the last hour`}>
      {rows.map((r) => (
        <div key={r.label} className="sky-box-row">
          <span className="sky-box-label">{r.label}</span>
          <svg className="sky-box-spark" viewBox="0 0 120 20" preserveAspectRatio="none" role="img" aria-label={`${r.label} ${r.range}`}>
            <title>{`${r.label}, ${r.range}`}</title>
            <path d={sparkPath(r.points, now, 120, 20)} />
          </svg>
          <span className="sky-box-now">{r.now}</span>
        </div>
      ))}
      {!box.live && <span className="sky-box-note muted small">{box.error ? `Not sampling: ${box.error}` : 'Not sampling'}</span>}
    </div>
  )
}

function Jobs({ view, reload }: { view: Ok; reload: () => Promise<void> }) {
  const [adding, setAdding] = useState(false)
  const recovered = view.jobs.reduce((n, j) => n + j.recoveries, 0)
  return (
    <>
      <Head title="Managed jobs">
        {recovered > 0 && <Chip tone="success">{recovered} lost machines recovered</Chip>}
        <span className="sky-spacer" />
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAdding((a) => !a)} aria-expanded={adding}>
          <Icon name="plus" /> New job
        </button>
      </Head>
      {adding && <LaunchForm kind="job" view={view} done={() => void reload()} close={() => setAdding(false)} />}
      <Err>{view.jobsError}</Err>
      {view.jobs.length === 0 && !view.jobsError && (
        <p className="sky-note">No managed jobs. One is a single experiment: SkyPilot rents a machine for it, restarts it if the machine is lost, and gives the machine back when it ends.</p>
      )}
      {view.jobs.length > 0 && (
        <table className="sky-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>User</th>
              <th>Resources</th>
              <th>Duration</th>
              <th>Recoveries</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {view.jobs.map((j, i) => (
              <tr key={`${j.id}:${i}`} data-job={j.id}>
                <td className="sky-name">
                  {j.name ?? `job-${j.id}`}
                  <span className="sky-sub">#{j.id}</span>
                </td>
                <td className="muted">{j.user ?? 'n/a'}</td>
                <td>
                  <span className="sky-name">{j.resources ?? 'n/a'}</span>
                  {j.where && <span className="sky-sub">{j.where}</span>}
                </td>
                <td>{j.durationSeconds === null ? 'n/a' : span(j.durationSeconds)}</td>
                <td className={j.recoveries ? undefined : 'muted'}>{j.recoveries}</td>
                <td>
                  <Chip tone={skyTone(j.status)} dot>
                    {j.status}
                  </Chip>
                </td>
                <td className="sky-act">
                  {isLive(j) && (
                    <Confirmed
                      label="Cancel"
                      sure={`Cancel #${j.id}`}
                      run={async () => {
                        const r = await skyCancel(j.id)
                        await reload()
                        return r
                      }}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}

function Infra({ view }: { view: Ok }) {
  const has = (name: string) => view.infra.some((i) => i.name.toLowerCase() === name)
  return (
    <>
      <Head title="Infra">
        <span className="sky-spacer" />
        <span className="muted small">From sky check · asked every five minutes</span>
      </Head>
      <Err>{view.infraError}</Err>
      {view.infra.length > 0 && (
        <table className="sky-table">
          <thead>
            <tr>
              <th>Cloud</th>
              <th>Can run</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {view.infra.map((i) => (
              <tr key={i.name} data-infra={i.name}>
                <td className="sky-name">{i.name}</td>
                <td className="muted">{i.capabilities.join(', ') || 'n/a'}</td>
                <td>
                  <Chip tone="success" dot>
                    Enabled
                  </Chip>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {view.infra.length === 0 && !view.infraError && <p className="sky-note">No cloud is enabled. SkyPilot enables one when it finds working credentials for it.</p>}
      {!has('runpod') && (
        <>
          <p className="sky-note">RunPod is not enabled: SkyPilot found no RunPod API key. Run this in a terminal and paste a key from RunPod's Settings page.</p>
          <pre className="sky-pre">{RUNPOD_SETUP}</pre>
        </>
      )}
      {!has('vast') && <p className="sky-note">vast.ai is not enabled: SkyPilot found no key in ~/.config/vastai/vast_api_key.</p>}
    </>
  )
}

function Volumes({ view }: { view: Ok }) {
  return (
    <>
      <Head title="Volumes" />
      <Err>{view.volumesError}</Err>
      {view.volumes.length === 0 && !view.volumesError && (
        <p className="sky-note">No volumes. One is storage that outlives the machines that mount it, made with sky volumes apply.</p>
      )}
      {view.volumes.length > 0 && (
        <table className="sky-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Type</th>
              <th>Infra</th>
              <th>Size</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {view.volumes.map((v) => (
              <tr key={v.name} data-volume={v.name}>
                <td className="sky-name">{v.name}</td>
                <td className="muted">{v.type ?? 'n/a'}</td>
                <td className="muted">{v.where ?? 'n/a'}</td>
                <td>{v.size ?? 'n/a'}</td>
                <td>{v.status ? <Chip tone={skyTone(v.status)}>{v.status}</Chip> : 'n/a'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <R2Prefixes />
    </>
  )
}
