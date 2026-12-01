export interface SkyCluster {
  name: string
  status: string
  resources: string | null
  where: string | null
  cloud: string | null
  accelerators: string | null
  cpus: string | null
  memory: string | null
  nodes: number
  launchedAt: string | null
  autostopMinutes: number | null
  autodown: boolean
  user: string | null
}

export interface SkyJob {
  id: number
  name: string | null
  status: string
  resources: string | null
  where: string | null
  cloud: string | null
  user: string | null
  submittedAt: string | null
  durationSeconds: number | null
  recoveries: number
}

export interface SkyInfra {
  name: string
  capabilities: string[]
}

export interface SkyVolume {
  name: string
  type: string | null
  where: string | null
  size: string | null
  status: string | null
}

export interface R2Prefix {
  bucket: string
  prefix: string
  bytes: number
  objects: number
  lastModified: string | null
}

export type R2Volumes =
  | { state: 'waiting' }
  | { state: 'error'; at: string; reason: string }
  | { state: 'ok'; at: string; prefixes: R2Prefix[]; truncated: string[] }

export interface SkyLaunch {
  name: string
  gpus: string
  infra: string
  idleMinutes?: number
  command?: string
}

export interface SkyActionResult {
  ok: boolean
  output: string
}

export type SkyView =
  | { state: 'not-installed'; command: string }
  | { state: 'offline'; command: string; message: string; host?: string }
  | {
      state: 'ok'
      command: string
      version: string | null
      clusters: SkyCluster[]
      clustersError: string | null
      jobs: SkyJob[]
      jobsError: string | null
      infra: SkyInfra[]
      infraError: string | null
      volumes: SkyVolume[]
      volumesError: string | null
      offline: string | null
      at: string
      host?: string
    }

export interface BoxSample {
  t: number
  cpu: number | null
  ramUsedGb: number | null
  ramTotalGb: number | null
  gpus: number
  gpu: number | null
  vramUsedGb: number | null
  vramTotalGb: number | null
  powerW: number | null
  powerLimitW: number | null
}

export type BoxMetrics = Record<string, { samples: BoxSample[]; live: boolean; error: string | null }>
