import { execFile } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import { sshOptions, sshSession, suspectMaster } from './ssh-master'

export { ensureMaster, hostAlive, sshOptions, sshStatus } from './ssh-master'

export type HostSettings = Record<string, { pathMap?: Record<string, string> }>

const hostsFile = () => process.env.HARNESS_HOSTS_FILE || join(homedir(), '.neurath', 'hosts.json')

export function readHosts(): HostSettings {
  try {
    return JSON.parse(readFileSync(hostsFile(), 'utf8')) as HostSettings
  } catch {
    return {}
  }
}

export function setPathMap(host: string, from: string, to: string | null): HostSettings {
  if (!validHost(host)) throw new Error(`${host} isn’t an ssh alias`)
  for (const p of [from, to]) if (p !== null && (!p.startsWith('/') || p.includes('\n'))) throw new Error(`${p} isn’t an absolute path`)
  const all = readHosts()
  const map = { ...(all[host]?.pathMap ?? {}) }
  const key = from.replace(/\/+$/, '')
  if (to) map[key] = to.replace(/\/+$/, '')
  else delete map[key]
  all[host] = { ...all[host], pathMap: map }
  mkdirSync(dirname(hostsFile()), { recursive: true })
  writeFileSync(hostsFile(), JSON.stringify(all, null, 2))
  return all
}

export const projectDir = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, '-')

const mapOf = (host: string) => Object.entries(readHosts()[host]?.pathMap ?? {}).sort((a, b) => b[0].length - a[0].length)

export function remotePath(host: string, p: string): string {
  for (const [from, to] of mapOf(host)) if (p === from || p.startsWith(`${from}/`)) return to + p.slice(from.length)
  return p
}

function mapDir(host: string, dir: string, back = false): string {
  for (const [from, to] of mapOf(host)) {
    const [a, b] = back ? [projectDir(to), projectDir(from)] : [projectDir(from), projectDir(to)]
    if (dir === a || dir.startsWith(`${a}-`)) return b + dir.slice(a.length)
  }
  return dir
}

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

export function validHost(host: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(host)
}

export async function onHost(host: string, command: string, opts: { timeout?: number; input?: Buffer; lane?: string } = {}): Promise<Buffer> {
  const lane = opts.lane ?? 'cmd'
  const release = await sshSession(host, lane)
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      const child = execFile('ssh', [...sshOptions(lane), host, command], { timeout: opts.timeout ?? 60_000, maxBuffer: 512 * 1024 * 1024, encoding: 'buffer' }, (err, stdout, stderr) => {
        if (!err) return resolve(stdout)
        if ((err as { code?: unknown }).code === 255) suspectMaster(host, lane)
        reject(new Error(`ssh ${host}: ${String(stderr).trim().split('\n').pop() || err.message}`))
      })
      child.stdin?.on('error', () => undefined)
      child.stdin?.end(opts.input ?? '')
    })
  } finally {
    release()
  }
}

const homes = new Map<string, string>()

async function remoteHome(host: string): Promise<string> {
  const known = homes.get(host)
  if (known) return known
  const home = String(await onHost(host, 'printf %s "$HOME"', { timeout: 15_000 })).trim()
  if (!home.startsWith('/')) throw new Error(`ssh ${host}: no home folder`)
  homes.set(host, home)
  return home
}

export async function hostReady(host: string, macCwd: string): Promise<string | null> {
  let why: string | null = null
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 5000))
    why = await hostReadyOnce(host, macCwd)
    if (!why?.includes(' is unreachable: ')) return why
  }
  return why
}

async function hostReadyOnce(host: string, macCwd: string): Promise<string | null> {
  const cwd = remotePath(host, macCwd)
  try {
    const out = String(
      await onHost(host, `if [ -e ~/.neurath/reserved ]; then printf 'reserved: '; head -c 200 ~/.neurath/reserved; exit 0; fi; PATH="$HOME/.local/bin:$PATH"; command -v claude >/dev/null || { echo 'no claude'; exit 0; }; [ -d ${quote(cwd)} ] || { echo 'no folder'; exit 0; }; echo ok`, { timeout: 30_000 })
    ).trim()
    if (out === 'ok') return null
    if (out.startsWith('reserved')) return `${host} is reserved (${out.slice(10).trim() || 'no reason given'})`
    if (out === 'no claude') return `${host} has no Claude Code (~/.local/bin/claude)`
    if (out === 'no folder') return `${host} has no folder ${cwd}`
    return `${host} answered ${out.slice(0, 120)}`
  } catch (e) {
    return `${host} is unreachable: ${(e as Error).message.replace(/^ssh [^:]+: /, '')}`
  }
}

const relLog = (host: string, localLog: string) => join('projects', mapDir(host, basename(dirname(localLog))), basename(localLog))

async function remoteSize(host: string, rel: string): Promise<number> {
  const out = String(await onHost(host, `stat -c %s ~/.claude/${quote(rel)} 2>/dev/null || echo -1`, { timeout: 30_000 })).trim()
  return Number(out) || (out === '0' ? 0 : -1)
}

export const remoteLogSize = (host: string, localLog: string) => remoteSize(host, relLog(host, localLog))

export async function pushLog(host: string, localLog: string): Promise<void> {
  const rel = relLog(host, localLog)
  const have = statSync(localLog).size
  const there = await remoteSize(host, rel)
  if (there === have) return
  if (there > have) return void (await pullLog(host, localLog))
  const data = readFileSync(localLog)
  const from = there < 0 ? 0 : there
  await onHost(host, `mkdir -p ~/.claude/${quote(dirname(rel))} && cat ${from ? '>>' : '>'} ~/.claude/${quote(rel)}`, { input: data.subarray(from), timeout: 120_000, lane: 'bulk' })
}

export async function grownLogs(host: string, localLogs: string[]): Promise<string[]> {
  if (!localLogs.length) return []
  const rels = localLogs.map((l) => relLog(host, l))
  const out = String(await onHost(host, `cd ~/.claude && for f in ${rels.map(quote).join(' ')}; do stat -c %s "$f" 2>/dev/null || echo -1; done`, { timeout: 30_000 }))
    .trim()
    .split('\n')
  if (out.length !== localLogs.length) throw new Error(`ssh ${host}: ${out.length} sizes for ${localLogs.length} logs`)
  return localLogs.filter((l, i) => Number(out[i]) > (existsSync(l) ? statSync(l).size : 0))
}

const PULL_CHUNK = 1024 * 1024
const pulling = new Map<string, Promise<number>>()

export function pullLog(host: string, localLog: string): Promise<number> {
  const key = `${host}\0${localLog}`
  const running = pulling.get(key)
  if (running) return running
  const p = pullChunks(host, localLog).finally(() => pulling.delete(key))
  pulling.set(key, p)
  return p
}

async function pullChunks(host: string, localLog: string): Promise<number> {
  const rel = relLog(host, localLog)
  const there = await remoteSize(host, rel)
  let have = existsSync(localLog) ? statSync(localLog).size : 0
  if (there <= have) return 0
  return copyTail(host, `~/.claude/${quote(rel)}`, localLog, have, there)
}

export async function copyTail(host: string, remote: string, local: string, from: number, size: number): Promise<number> {
  mkdirSync(dirname(local), { recursive: true })
  let have = from
  while (have < size) {
    const want = Math.min(PULL_CHUNK, size - have)
    const data = await onHost(host, `tail -c +${have + 1} ${remote} | head -c ${want}`, { timeout: 120_000, lane: 'bulk' })
    if (!data.length) break
    const last = have + data.length < size ? data.lastIndexOf(10) : data.length - 1
    const keep = last < 0 ? data : data.subarray(0, last + 1)
    if (have === 0) writeFileSync(local, keep)
    else appendFileSync(local, keep)
    have += keep.length
  }
  return have - from
}

export async function remoteLogDir(host: string, id: string): Promise<string | null> {
  const out = String(await onHost(host, `cd ~/.claude/projects 2>/dev/null && ls -d -- */${id}.jsonl 2>/dev/null | head -1`, { timeout: 30_000 })).trim()
  return out ? mapDir(host, out.split('/')[0], true) : null
}

export async function remoteTurnRunning(host: string, id: string): Promise<boolean> {
  const out = await onHost(host, `pgrep -u "$(id -u)" -f -- ${quote(`[c]laude -p .*${id}`)} >/dev/null && echo yes || true`, { timeout: 20_000 }).catch(() => Buffer.from(''))
  return String(out).trim() === 'yes'
}

export async function killRemote(host: string, id: string): Promise<void> {
  await onHost(host, `pkill -TERM -u "$(id -u)" -f -- ${quote(`[c]laude .*${id}`)} || true`, { timeout: 20_000 }).catch(() => undefined)
}

export interface McpBridge {
  config: string
  settings?: string
  forward: string[]
  sock: string
  spec: string
  close(): Promise<void>
}

const PIPE = `const net=require('net'),[,p,t]=process.argv,q=[];let s=null;process.stdin.on('data',d=>s?s.write(d):q.push(d));const go=(n)=>{const c=net.connect(p);c.on('connect',()=>{s=c;c.write(t+'\\n');for(const d of q.splice(0))c.write(d);c.pipe(process.stdout);c.on('close',()=>process.exit(0))});c.on('error',e=>{if(s)process.exit(1);if(n>150){process.stderr.write(String(e));process.exit(1)}setTimeout(()=>go(n+1),200)})};go(0)`

type HookSettings = { hooks?: Record<string, { hooks?: { type?: string; command?: string }[] }[]> }

function bridgedHooks(settings: string | undefined, servers: Record<string, { command: string; args?: string[] }>, remote: (name: string) => string): string | undefined {
  if (!settings) return settings
  let s: HookSettings
  try {
    s = JSON.parse(settings) as HookSettings
  } catch {
    return settings
  }
  let n = 0
  for (const group of s.hooks?.SessionStart ?? [])
    for (const h of group.hooks ?? [])
      if (h.type === 'command' && h.command) {
        const name = `hook:${n++}`
        servers[name] = { command: '/bin/sh', args: ['-c', h.command] }
        h.command = remote(name)
      }
  return n ? JSON.stringify(s) : settings
}

export async function mcpBridge(host: string, mcpConfig: string, settings?: string): Promise<McpBridge> {
  const servers = (JSON.parse(mcpConfig).mcpServers ?? {}) as Record<string, { command: string; args?: string[]; env?: Record<string, string> }>
  const token = randomBytes(24).toString('hex')
  const children = new Set<ReturnType<typeof spawn>>()
  const server: Server = createServer((socket) => {
    let head = ''
    const onData = (d: Buffer) => {
      head += d.toString('latin1')
      const nl = head.indexOf('\n')
      if (nl < 0) return head.length > 512 ? socket.destroy() : undefined
      socket.off('data', onData)
      const [got, name] = head.slice(0, nl).split(' ')
      const spec = got === token ? servers[name] : undefined
      if (!spec) return socket.destroy()
      const child = spawn(spec.command, spec.args ?? [], { env: { ...process.env, ...spec.env }, stdio: ['pipe', 'pipe', 'inherit'] })
      children.add(child)
      const rest = Buffer.from(head.slice(nl + 1), 'latin1')
      if (rest.length) child.stdin.write(rest)
      socket.pipe(child.stdin)
      child.stdout.pipe(socket)
      child.stdin.on('error', () => undefined)
      socket.on('error', () => undefined)
      socket.on('close', () => child.kill())
      if (name.startsWith('hook:'))
        child.on('close', () => {
          children.delete(child)
          socket.end()
        })
      else
        child.on('exit', () => {
          children.delete(child)
          socket.destroy()
        })
    }
    socket.on('data', onData)
  })
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', () => resolve()))
  const port = (server.address() as { port: number }).port
  const home = await remoteHome(host)
  await onHost(host, 'mkdir -p -m 700 ~/.neurath/mcp', { timeout: 20_000 })
  const sock = `${home}/.neurath/mcp/${randomUUID()}.sock`
  const config = JSON.stringify({
    mcpServers: Object.fromEntries(Object.keys(servers).map((name) => [name, { command: 'node', args: ['-e', PIPE, sock, `${token} ${name}`] }]))
  })
  const hookSettings = bridgedHooks(settings, servers, (name) => `node -e ${quote(PIPE)} ${quote(sock)} ${quote(`${token} ${name}`)} </dev/null`)
  const forward = ['-o', 'StreamLocalBindUnlink=yes', '-R', `${sock}:127.0.0.1:${port}`]
  return {
    config,
    settings: hookSettings,
    forward,
    sock,
    spec: `${sock}:127.0.0.1:${port}`,
    close: async () => {
      server.close()
      for (const c of children) c.kill()
      await new Promise<void>((r) => execFile('ssh', [...sshOptions(), '-O', 'cancel', '-R', `${sock}:127.0.0.1:${port}`, host], { timeout: 10_000 }, () => r()))
      await onHost(host, `rm -f ${quote(sock)}`, { timeout: 10_000 }).catch(() => undefined)
    }
  }
}
