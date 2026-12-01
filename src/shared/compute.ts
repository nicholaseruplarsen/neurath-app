export interface BoardConfig {
  configPath: string
  board: string | null
  ssh: string | null
  error: string | null
}

export interface FleetGpu {
  index: number
  name: string
  util: number | null
  mem_used: number | null
  mem_total: number | null
  power: number | null
  power_limit: number | null
  temp: number | null
}

export interface FleetMachine {
  kind: 'own' | 'rent'
  vendor: string
  name: string
  gpu: string
  count: number
  price: number | null
  note?: string
  state: string
  error?: string
  status_vendor?: string
  label?: string
  gpus?: FleetGpu[]
  procs?: { pid: number; mem: number | null; name: string }[]
  load?: { load1: number | null; cpus: number } | null
}

export interface Fleet {
  ts: number
  machines: FleetMachine[]
  notes: string[]
}

export interface Offer {
  kind: 'rent' | 'own'
  vendor: string
  gpu: string
  gpus: number
  tier: string
  price: number
  median_price?: number | null
  offers?: number
  available: number
  vram: number
  vram_total: number
  bw: number
  bw_total: number
  bf16: number
  bf16_total: number
  perf: number
  unit: string
  perf_source: 'measured' | 'benchmark' | 'est' | 'inferred'
  value: number | null
  usd_per_gb: number
  trend_24h?: number | null
  trend_24h_hours?: number | null
  trend_7d?: number | null
  trend_7d_hours?: number | null
  link?: string | null
  link_bw?: number | null
  cpu_per_gpu?: number | null
  ram_per_gpu?: number | null
  inet_down?: number | null
  reliability?: number | null
  location?: string | null
  cuda?: number | null
  note?: string
}

export interface Best {
  results: Offer[]
  prices_updated: number | null
}

export interface Workload {
  id: string
  kind: string
  about: string
  measured_on?: Record<string, number>
}

export interface Benchmark {
  bf16: number
  fp16: number
  fp32: number
  bw: number
  vram: number
  src: string
  from?: string
}

export interface Run {
  ts: number
  source: string
  ok: number
  rows: number
  error: string | null
}

export interface LatestRow {
  vendor: string
  gpu: string
  gpus: number
  tier: string
  min_price: number
  median_price: number
  n: number
  n_available: number
}

export interface HistoryPoint {
  ts: number
  vendor: string
  gpus: number
  tier: string
  min_price: number
  median_price: number
}
