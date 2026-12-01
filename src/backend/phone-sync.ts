import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readMemory } from './jarvis'
import type { JarvisNote } from '../shared/jarvis'
import { readTasks } from './tickets'

const EVERY_MS = 5 * 60_000
const SPLIT = [
  'import json,os,sys',
  'd=json.load(sys.stdin);h=os.path.expanduser("~/.neurath-watch/")',
  'w=d.pop("webpush",None)',
  'def put(n,o):',
  ' t=h+n+".tmp";f=os.open(t,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600);os.write(f,json.dumps(o).encode());os.close(f);os.replace(t,h+n)',
  'put("mac.json",d)',
  'if w: put("webpush.json",w)'
].join('\n')

export function startPhoneSync(dir: string, homedMemory: () => Promise<JarvisNote[] | null> = async () => null): void {
  const tick = async () => {
    let host: string | undefined
    try {
      host = (JSON.parse(readFileSync(join(homedir(), '.neurath', 'phone.json'), 'utf8')) as { devbox?: string }).devbox
    } catch {}
    if (!host) return
    const needsYou = readTasks(dir)
      .filter((t) => t.state === 'needs_you' || t.state === 'failed')
      .slice(-20)
      .map((t) => `${t.title} (${t.state === 'failed' ? 'failed' : 'waiting on him'} since ${t.updatedAt})`)
    let webpush: unknown = null
    try {
      webpush = JSON.parse(readFileSync(join(homedir(), '.neurath', 'webpush.json'), 'utf8'))
    } catch {}
    const memory = (await homedMemory().catch(() => null)) ?? readMemory(dir)
    const body = JSON.stringify({ epoch: Date.now() / 1000, at: new Date().toISOString(), memory, needsYou, webpush })
    const p = spawn('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', host, `mkdir -p ~/.neurath-watch && python3 -c '${SPLIT}'`], { stdio: ['pipe', 'ignore', 'ignore'] })
    p.on('error', () => {})
    const kill = setTimeout(() => p.kill(), 30_000)
    p.on('exit', () => clearTimeout(kill))
    p.stdin.end(body)
  }
  void tick()
  setInterval(() => void tick(), EVERY_MS).unref()
}
