import type { SendHop } from './send-trace'

export const RAM_GROUPS = ['backend', 'main', 'renderer', 'gpu', 'network', 'utility', 'chats'] as const
export type RamGroup = (typeof RAM_GROUPS)[number]

export const RAM_LABEL: Record<RamGroup, string> = {
  backend: 'Backend',
  main: 'Electron main',
  renderer: 'Renderer',
  gpu: 'GPU helper',
  network: 'Network helper',
  utility: 'Other Electron helpers',
  chats: 'Backend’s child processes (runners, Claude, tools)'
}

export const LINK_PATHS: Record<string, string> = {
  ssh: 'Mac → devbox: a backend call over the ssh master (Tailscale)',
  route: 'devbox → Mac: a backend call on the route in use',
  bridge: 'devbox → Mac: the route checker’s probe over the Mac’s ssh bridge (Tailscale)',
  tunnel: 'devbox → Mac: the route checker’s probe over the Cloudflare tunnel',
  tailscale: 'devbox → Mac: tailscale ping (every 5 min, direct or relayed)'
}

export interface LinkProbe {
  p: string
  ok: boolean
  ms?: number
  err?: string
  via?: string
}

export interface MeasureSample {
  t: number
  h: string
  rss: Partial<Record<RamGroup, number>>
  cpu?: Partial<Record<RamGroup, number>>
  link?: LinkProbe[]
}

export interface RamHour {
  hour: string
  n: number
  medianMb: number
  peakMb: number
  cpu: number | null
}

export interface RamRow {
  host: string
  group: RamGroup
  label: string
  medianMb: number
  peakMb: number
  cpu: number | null
  hours: RamHour[]
}

export interface RamView {
  since: string
  awakeHours: Record<string, number>
  rows: RamRow[]
  note: string
}

export interface LinkStat {
  path: string
  host: string
  about: string
  n: number
  p50: number | null
  p90: number | null
  loss: number
  via?: string
}

export interface LinkHour extends LinkStat {
  hour: string
}

export interface LinkOutage {
  path: string
  host: string
  from: string
  to: string
  probes: number
  why: string
}

export interface LinkView {
  since: string
  paths: LinkStat[]
  hours: LinkHour[]
  outages: LinkOutage[]
  macFromAway: { at: string; open: boolean; what: string }[]
}

export interface MethodRow {
  host: string
  name: string
  n: number
  p50: number
  p90: number
  max: number
}

export interface MethodsView {
  since: string
  top: MethodRow[]
  hours: { hour: string; rows: MethodRow[] }[]
  note: string
}

export const SEND_STEPS: SendHop[] = ['enter', 'drawn', 'call', 'mac', 'relay', 'away', 'queued', 'picked', 'stdin', 'shown', 'token', 'done']

export interface SendStep {
  k: SendHop
  n: number
  atP50: number
  atP90: number
  gapP50: number
  gapP90: number
}

export interface SlowSend {
  nonce: string
  chat: string
  text?: string
  home?: string
  at: string
  ms: number
  to: SendHop
  slowStep: { k: SendHop; ms: number } | null
}

export interface SendsView {
  since: string
  chat: string | null
  host: string | null
  n: number
  steps: SendStep[]
  slowest: SlowSend[]
  note: string
}

export interface SendsQuery {
  since?: number | string
  chat?: string
  host?: string
}

export interface MeasureView {
  at: string
  sends: SendsView[]
  link: LinkView
  ram: RamView
  methods: MethodsView
}
