export interface WslSample {
  t: number
  receivedAt: number
  cpu: number
  cores: number[]
  load: [number, number, number]
  cpuTemp: number | null
  cpuName: string
  ram: [number, number]
  swap: [number, number]
  disk: [number, number]
  io: [number, number]
  net: [number, number]
  gpus: { name: string; util: number; vram: [number, number]; temp: number; power: [number, number] }[]
  procs: { pid: number; name: string; cmd: string; user: string; cpu: number; mem: number }[]
  self: number
  point?: WslPoint
}

export type WslMetric = 'cpu' | 'mem' | 'io' | 'net'

export function sshDeclares(config: string, host: string): boolean {
  return config.split('\n').some((line) => {
    const m = /^\s*host\s+(.+)$/i.exec(line)
    return !!m && m[1].split(/\s+/).some((name) => name.toLowerCase() === host.toLowerCase())
  })
}

export const WSL_KERNEL_IRQ = 'Kernel interrupts'

export const WSL_UNSPLIT: Record<WslMetric, { label: string; why: string }> = {
  cpu: { label: 'Unattributed', why: 'Busy time no process’s counters account for: rounding between btop’s total and the per-process ticks' },
  mem: { label: 'Kernel & caches', why: 'Used memory outside any process’s resident set: kernel, slab, shared and GPU driver memory' },
  io: { label: 'Kernel I/O', why: 'Disk traffic no process is charged for: writeback, swap and filesystem metadata' },
  net: { label: 'Not split', why: 'Traffic ss can’t place on a process: UDP, other users’ sockets and WSL’s own' }
}

export interface WslPoint {
  t: number
  cpuTemp: number | null
  gpu: number | null
  gpuTemp: number | null
  vram: number | null
  totals: Record<WslMetric, number>
  groups: Record<WslMetric, Record<string, number>>
  split?: { io: [number, number]; net: [number, number] }
}

export interface WslHistory {
  rangeSeconds: number
  oldestHeldAt: number | null
  cores: number
  ramTotal: number
  vramTotal: number | null
  points: WslPoint[]
}

export interface WslView {
  state: 'idle' | 'connecting' | 'live' | 'stalled' | 'disconnected'
  host: string
  unset?: boolean
  reason: string | null
  linkUp?: boolean
  stepMs: number
  lastAt: number | null
  cost: number | null
  samples: WslSample[]
}

