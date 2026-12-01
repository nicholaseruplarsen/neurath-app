import { WSL_KERNEL_IRQ, WSL_UNSPLIT, type WslMetric, type WslPoint } from '../shared/wsl-monitor'

export type PsRow = [number, number, number, number, number, number, number, number, (number | string)?, string?, string?, string?]

interface Proc {
  ppid: number
  user: string
  name: string
  cmd: string
}

const GROUPS_KEPT_PER_METRIC = 12
const INTERPRETER = /(^|\/)(python[\d.]*|node|bun|deno|uv|nice|timeout|nohup|flock|bash|sh|zsh)$/
const MONITOR = /btop-graphs|btop --stream/

function groupByOwnCommand(p: Proc, owner: string | null): string | null {
  const cmd = p.cmd
  if (/\.neurath-away\/app\/index\.js/.test(cmd)) return 'Neurath backend'
  if (p.name === 'sshd' || cmd.startsWith('sshd')) return 'sshd'
  if (MONITOR.test(cmd)) return 'Monitor'
  if (owner && p.user && p.user !== owner) return p.user === 'root' ? 'System' : p.user
  if (/^python|\/python[\d.]*$/.test(p.name) || /(^|\/)python[\d.]*\s/.test(cmd)) return researchJobName(cmd)
  return null
}

function researchJobName(cmd: string): string {
  const a = cmd.split(/\s+/).filter(Boolean)
  while (a.length && (INTERPRETER.test(a[0]) || /(^|\/)\.?venv[^/]*\/bin\/python/.test(a[0]))) a.shift()
  const m = a.indexOf('-m')
  if (m >= 0 && a[m + 1]) return a[m + 1]
  if (a[0] === '-c' || a[0] === '-') return 'python (inline)'
  const script = a.find((x) => !x.startsWith('-'))
  if (!script) return 'python'
  return script.split('/').pop()!.replace(/\.py$/, '') || 'python'
}

const isChat = (p: Proc) => /(^|\/)claude(\s|$)/.test(p.cmd) || p.name === 'claude' || /\.neurath-away\/app\/runner\.js/.test(p.cmd)

function groupByName(p: Proc): string {
  if (p.name === 'node' || /(^|\/)node$/.test(p.cmd.split(' ')[0] ?? '')) {
    const script = p.cmd.split(/\s+/).slice(1).find((x) => !x.startsWith('-'))
    if (script) return `node ${script.split('/').pop()}`
  }
  return p.name || 'unknown'
}

export class WslGrouper {
  private procs = new Map<number, Proc>()
  private lastNetShareByGroup: Record<string, number> | null = null

  point(line: { t: number; cpu: number; cores: number[]; cpuTemp: number | null; ram: [number, number]; io: [number, number]; net: [number, number]; gpus: { util: number; temp: number; vram: [number, number] }[]; ps?: PsRow[]; psNet?: boolean; irq?: number; reaped?: [number, number][] }): WslPoint | undefined {
    const ps = line.ps
    if (!ps) return undefined
    const live = new Set<number>()
    const withReaped = typeof ps[0]?.[8] === 'number'
    const at = withReaped ? 9 : 8
    for (const r of ps) {
      live.add(r[0])
      const known = this.procs.get(r[0])
      if (r[at] !== undefined) this.procs.set(r[0], { ppid: r[1], user: String(r[at] ?? ''), name: String(r[at + 1] ?? ''), cmd: String(r[at + 2] ?? '') })
      else if (known) known.ppid = r[1]
    }
    for (const pid of this.procs.keys()) if (!live.has(pid)) this.procs.delete(pid)
    const owner = [...this.procs.values()].find((p) => MONITOR.test(p.cmd))?.user ?? null

    const memo = new Map<number, string>()
    const groupOf = (pid: number): string => {
      const hit = memo.get(pid)
      if (hit) return hit
      const p = this.procs.get(pid)
      let g = p ? groupByOwnCommand(p, owner) : null
      if (!g && p) {
        for (let q: Proc | undefined = p, depth = 0; q && depth < 40; q = this.procs.get(q.ppid), depth++) {
          if (isChat(q)) {
            g = 'Chats'
            break
          }
        }
        g ??= groupByName(p)
      }
      g ??= 'Other'
      memo.set(pid, g)
      return g
    }

    const gpu = line.gpus[0] ?? null
    const totals: Record<WslMetric, number> = {
      cpu: line.cpu * Math.max(1, line.cores.length),
      mem: line.ram[0],
      io: line.io[0] + line.io[1],
      net: line.net[0] + line.net[1]
    }
    const irq = Math.max(0, line.irq ?? 0)
    const own = ps.reduce((a, r) => a + Math.max(0, r[2]), 0)
    const reapedBy = new Map<number, number>(line.reaped ?? [])
    if (withReaped) for (const r of ps) reapedBy.set(r[0], Math.max(0, Number(r[8]) || 0))
    let reaped = 0
    for (const v of reapedBy.values()) reaped += Math.max(0, v)
    const reapedScale = reaped > 0 ? Math.max(0, Math.min(1, (totals.cpu - own - irq) / reaped)) : 0

    const sums: Record<WslMetric, Record<string, number>> = { cpu: {}, mem: {}, io: {}, net: {} }
    for (const r of ps) {
      const g = groupOf(r[0])
      const add = (m: WslMetric, v: number) => v > 0 && (sums[m][g] = (sums[m][g] ?? 0) + v)
      add('cpu', r[2] + Math.max(0, reapedBy.get(r[0]) ?? 0) * reapedScale)
      add('mem', r[3])
      add('io', r[4] + r[5])
      add('net', r[6] + r[7])
    }
    if (irq > 0) sums.cpu[WSL_KERNEL_IRQ] = irq
    if (line.psNet) {
      const sum = Object.values(sums.net).reduce((a, b) => a + b, 0)
      this.lastNetShareByGroup = sum > 0 ? Object.fromEntries(Object.entries(sums.net).map(([g, v]) => [g, v / sum])) : {}
    }
    const share = this.lastNetShareByGroup ?? {}
    sums.net = Object.fromEntries(Object.entries(share).map(([g, s]) => [g, s * totals.net]))

    const groups = {} as Record<WslMetric, Record<string, number>>
    for (const m of ['cpu', 'mem', 'io', 'net'] as WslMetric[]) groups[m] = biggestWithOther(sums[m], totals[m], WSL_UNSPLIT[m].label)
    return { t: line.t, cpuTemp: line.cpuTemp, gpu: gpu ? gpu.util : null, gpuTemp: gpu ? gpu.temp : null, vram: gpu ? gpu.vram[0] : null, totals, groups }
  }
}

function biggestWithOther(sums: Record<string, number>, total: number, unsplit: string): Record<string, number> {
  const sorted = Object.entries(sums).sort((a, b) => b[1] - a[1])
  const out: Record<string, number> = {}
  let named = 0
  let small = 0
  sorted.forEach(([g, v], i) => {
    if (i < GROUPS_KEPT_PER_METRIC && g !== 'Other') out[g] = round(v)
    else small += v
    named += v
  })
  if (small > 0) out.Other = round(small)
  const rest = total - named
  if (rest > Math.max(0.5, total * 0.005)) out[unsplit] = round(rest)
  return out
}

const round = (v: number) => (v >= 100 ? Math.round(v) : Math.round(v * 10) / 10)
