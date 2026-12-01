import { spawn } from 'node:child_process'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { checkLogEntry, judgeVerdict, logEntryFile, logEntryText, newestFirst, parseHubHead, parseLogEntry, parseSeat, parseVerdict, type HubResult, type HubVerdict, type HubView } from '../shared/hub'

const JUDGE_TIMEOUT_MS = 30 * 60 * 1000
const MAX_LOG = 50
const running = new Set<string>()

async function mdFiles(dir: string): Promise<string[]> {
  return (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith('.md')).sort()
}

async function readHubAt(folder: string): Promise<HubView | null> {
  const dir = join(folder, 'hub')
  const head = await readFile(join(dir, 'HUB.md'), 'utf8').catch(() => null)
  if (head == null) return null
  const seatFiles = await mdFiles(join(dir, 'seats'))
  const seats = await Promise.all(seatFiles.map(async (f) => parseSeat(f, await readFile(join(dir, 'seats', f), 'utf8').catch(() => ''))))
  const logFiles = (await mdFiles(join(dir, 'log'))).slice(-MAX_LOG)
  const log = await Promise.all(
    logFiles.map(async (f) => {
      const p = join(dir, 'log', f)
      const [text, s] = await Promise.all([readFile(p, 'utf8').catch(() => ''), stat(p).catch(() => null)])
      return parseLogEntry(f, text, (s?.mtime ?? new Date(0)).toISOString())
    })
  )
  const verdict = parseVerdict(await readFile(join(dir, 'judge.json'), 'utf8').catch(() => null))
  return { ok: true, folder, hub: { ...parseHubHead(head, basename(folder)), seats, log: newestFirst(log), verdict } }
}

export async function readHub(folders: unknown): Promise<HubView> {
  const list = Array.isArray(folders) ? folders.filter((f): f is string => typeof f === 'string') : []
  for (const folder of list) {
    const view = await readHubAt(folder)
    if (view) return view
  }
  return { ok: false, reason: list.length ? 'No hub/HUB.md in this project’s folders.' : 'This project has no folders.' }
}

function hubRoots(): string[] {
  return [...new Set([join(homedir(), 'Desktop'), '~/Desktop'])]
}

export async function listHubs(): Promise<HubView[]> {
  const found: HubView[] = []
  for (const root of hubRoots()) {
    const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      if (!e.isDirectory()) continue
      const view = await readHubAt(join(root, e.name))
      if (view) found.push(view)
    }
  }
  return found
}

function runCommand(command: string, cwd: string): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve) => {
    const child = spawn('bash', ['-lc', command], { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    const add = (b: Buffer) => {
      output = (output + b.toString()).slice(-20000)
    }
    child.stdout.on('data', add)
    child.stderr.on('data', add)
    const timer = setTimeout(() => child.kill('SIGTERM'), JUDGE_TIMEOUT_MS)
    child.on('error', (e) => (clearTimeout(timer), resolve({ code: null, output: `${output}\n${e.message}` })))
    child.on('close', (code) => (clearTimeout(timer), resolve({ code, output })))
  })
}

export async function runJudge(folder: unknown): Promise<{ ok: true; verdict: HubVerdict } | { ok: false; reason: string }> {
  if (typeof folder !== 'string') return { ok: false, reason: 'Pass the hub’s folder.' }
  const view = await readHubAt(folder)
  if (!view?.ok) return { ok: false, reason: `No hub/HUB.md in ${folder}.` }
  const command = view.hub.judge
  if (!command) return { ok: false, reason: 'HUB.md has no "Judge: <command>" line.' }
  if (running.has(folder)) return { ok: false, reason: 'The judge is already running for this hub.' }
  running.add(folder)
  try {
    const started = Date.now()
    const { code, output } = await runCommand(command, folder)
    const verdict = judgeVerdict(command, code, output, new Date(), Date.now() - started)
    await writeFile(join(folder, 'hub', 'judge.json'), `${JSON.stringify(verdict, null, 2)}\n`)
    return { ok: true, verdict }
  } finally {
    running.delete(folder)
  }
}

export async function publishLog(folder: unknown, who: unknown, title: unknown, text: unknown): Promise<HubResult> {
  if (typeof folder !== 'string') return { ok: false, reason: 'Pass the hub’s folder.' }
  const bad = checkLogEntry(who, title, text)
  if (bad) return { ok: false, reason: bad }
  const view = await readHubAt(folder)
  if (!view?.ok) return { ok: false, reason: `No hub/HUB.md in ${folder}.` }
  const at = new Date()
  const file = logEntryFile(at, who as string, title as string)
  const dir = join(folder, 'hub', 'log')
  await mkdir(dir, { recursive: true })
  try {
    await writeFile(join(dir, file), logEntryText(who as string, title as string, at, text as string), { flag: 'wx' })
  } catch {
    return { ok: false, reason: `${file} already exists.` }
  }
  return { ok: true, file }
}
