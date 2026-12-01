import { execFile } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { ChatRegistry, type ManagedChat } from './chats'
import { readTasks } from './tickets'
import { enqueue, type AgentConfig } from './agent'
import { shareWithJarvis, taskEnded, taskStarted } from './coordinator'
import { GOAL_CHECK_MODEL } from './task-goal'
import { goalCondition } from '../shared/goal'


export const CLOUD_HOST = 'cloud'
export const isCloudHost = (where?: string | null) => where?.trim().toLowerCase() === CLOUD_HOST
export const TURN_MARK = '<!-- neurath-turn'
const START_MS = 4 * 60_000
const GOAL_RETRIES = 3

const claudeDir = () => process.env.HARNESS_CLAUDE_DIR || process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
const devCheckout = () => join(homedir(), '.neurath', 'tasks.noindex', 'dev')

function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  for (const k of Object.keys(env)) if (k.startsWith('CLAUDE_CODE_') || k === 'CLAUDECODE' || k === 'CLAUDE_PID' || k === 'CLAUDE_EFFORT') delete env[k]
  delete env.ELECTRON_RUN_AS_NODE
  return env
}

function run(cmd: string, args: string[], opts: { cwd?: string; input?: string; timeout?: number } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(cmd, args, { cwd: opts.cwd, env: cleanEnv(), timeout: opts.timeout ?? 60_000, maxBuffer: 32 << 20 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${cmd} ${args[0] ?? ''}: ${(String(stderr).trim() || err.message).slice(0, 600)}`))
      else resolve(String(stdout))
    })
    if (opts.input !== undefined) child.stdin?.end(opts.input)
  })
}

async function repoOf(dir: string): Promise<string> {
  const url = (await run('git', ['-C', dir, 'remote', 'get-url', 'origin'])).trim()
  const m = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?$/.exec(url)
  if (!m) throw new Error(`${dir}'s origin (${url}) isn’t on GitHub; cloud sessions clone from GitHub`)
  return `${m[1]}/${m[2]}`
}

async function launchDir(cwd: string, repo: string): Promise<string> {
  const dev = devCheckout()
  if (existsSync(dev) && (await repoOf(dev).catch(() => null)) === repo) return dev
  return cwd
}

const PTY_DRIVER = String.raw`
import os, pty, sys, time, re, select, signal
cwd, prompt = sys.argv[1], sys.argv[2]
pid, fd = pty.fork()
if pid == 0:
    os.chdir(cwd)
    os.environ['TERM'] = 'xterm-256color'
    os.execvp('claude', ['claude', '--cloud', prompt])
buf = b''; t0 = time.time(); trusted = False; found = None
while time.time() - t0 < float(sys.argv[3]):
    r, _, _ = select.select([fd], [], [], 1)
    if r:
        try: chunk = os.read(fd, 65536)
        except OSError: break
        if not chunk: break
        buf += chunk
    plain = re.sub(rb'\x1b\[[0-9;?]*[a-zA-Z]', b'', buf)
    flat = plain.replace(b' ', b'')
    if not trusted and b'Yes,Itrustthisfolder' in flat:
        time.sleep(0.5); os.write(fd, b'\x1b[B'); time.sleep(0.3); os.write(fd, b'\r'); trusted = True
    m = re.search(rb'claude\.ai/code/((?:session|cse)_[A-Za-z0-9]+)', plain)
    if m: found = m.group(1).decode(); time.sleep(2); break
try: os.kill(pid, signal.SIGTERM)
except Exception: pass
if found: print(found); sys.exit(0)
tail = re.sub(rb'\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\x07]*\x07', b'', buf).decode('utf-8', 'replace').strip()[-800:]
print(tail, file=sys.stderr); sys.exit(1)
`

async function createSession(dir: string, prompt: string): Promise<string> {
  const out = await run('python3', ['-I', '-c', PTY_DRIVER, dir, prompt, String(START_MS / 1000 - 10)], { timeout: START_MS })
  const id = out.trim().split('\n').at(-1) ?? ''
  if (!/^(session|cse)_\w+$/.test(id)) throw new Error(`claude --cloud printed no session id: ${out.slice(-300)}`)
  return id
}

async function sendToSession(session: string, text: string): Promise<void> {
  const out = await run('claude', ['-p', '--cloud', session, '--output-format', 'json'], { input: text, timeout: 120_000 })
  let r: { ok?: boolean; error?: string }
  try {
    r = JSON.parse(out.trim().split('\n').at(-1) ?? '{}')
  } catch {
    throw new Error(`claude -p --cloud answered ${out.slice(0, 200)}`)
  }
  if (!r.ok) throw new Error(r.error || 'the cloud session refused the message')
}

async function createIssue(repo: string, title: string, chat: string): Promise<number> {
  const body = `Neurath task ${chat}: its cloud session's turn-end reports land here as comments (scripts/cloud-report.mjs). Closed when the task closes.`
  const out = await run('gh', ['api', `repos/${repo}/issues`, '-f', `title=Neurath cloud task: ${title}`.slice(0, 250), '-f', `body=${body}`, '--jq', '.number'])
  const n = Number(out.trim())
  if (!Number.isInteger(n) || n < 1) throw new Error(`gh made no issue: ${out.slice(0, 200)}`)
  return n
}

function preamble(repo: string, issue: number, task: { title: string; done?: string } | undefined): string {
  return [
    `<neurath-cloud>`,
    `neurath-report: ${repo}#${issue}`,
    `You are a Neurath task running as a Claude cloud session. Neurath (Owner's agent app) started you and reads your work back through that GitHub issue: the repo's Stop hook posts your last message of every turn there, so end each turn with the report your coordinator should read (outcome first, then at most 3 bullets, then any question with "Default: <what you'll do>").`,
    `What differs from a local Neurath task:`,
    `- None of Neurath's tools exist here (message_jarvis, log_work, update_ticket, kb_*, app_call, npm run task/ship/shot/screen/smoke, live mirror). Don't look for them; ask in your final message instead.`,
    `- Work on a branch from origin/dev: git fetch origin dev && git checkout -B <short-branch> origin/dev. Never touch a release branch; there is no main.`,
    `- Fresh VM: run npm ci once before lint or type-check (it is fine here, unlike in local worktrees).`,
    `- Ship (instead of npm run ship): npm run lint; npm run parity; npx tsc --noEmit -p tsconfig.node.json and -p tsconfig.web.json if they exist; git commit (end the message with the Co-Authored-By line); git rebase origin/dev; git push -u origin HEAD; open the PR to dev with gh api repos/${repo}/pulls -f base=dev -f head=<branch> -f title=... -f body=...; then merge it with gh api -X PUT repos/${repo}/pulls/<n>/merge -f merge_method=squash. (gh pr ... uses GraphQL, which the cloud proxy refuses: use gh api.) Put the PR URL on the first line of your final message.`,
    `- No screenshots of Owner's window or a headless browser with his backend: write "not checked: <what>" in the PR for any UI you changed.`,
    ...(task?.done ? [`- Done means: ${task.done}`] : []),
    `</neurath-cloud>`,
    ''
  ].join('\n')
}

function mirrorFile(chat: ManagedChat): string {
  const cwd = chat.cwd || homedir()
  return join(claudeDir(), 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${chat.id}.jsonl`)
}

function lastUuid(file: string): string | null {
  try {
    const lines = readFileSync(file, 'utf8').trim().split('\n')
    return (JSON.parse(lines.at(-1) ?? '{}') as { uuid?: string }).uuid ?? null
  } catch {
    return null
  }
}

function mirror(chat: ManagedChat, role: 'user' | 'assistant', text: string, at = new Date().toISOString()): void {
  const file = mirrorFile(chat)
  mkdirSync(dirname(file), { recursive: true })
  const base = { parentUuid: lastUuid(file), isSidechain: false, userType: 'external', cwd: chat.cwd, sessionId: chat.id, version: 'cloud', uuid: randomUUID(), timestamp: at }
  const rec =
    role === 'user'
      ? { ...base, type: 'user', message: { role: 'user', content: text } }
      : { ...base, type: 'assistant', message: { id: `cloud_${base.uuid}`, type: 'message', role: 'assistant', model: 'claude-cloud', content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } } }
  appendFileSync(file, `${JSON.stringify(rec)}\n`)
}

function setCloud(dir: string, id: string, patch: Partial<NonNullable<ManagedChat['cloud']>>): ManagedChat | undefined {
  const reg = new ChatRegistry(dir)
  const c = reg.get(id)
  if (!c?.cloud) return c
  reg.update(id, { cloud: { ...c.cloud, ...patch } })
  return reg.get(id)
}

export async function cloudTurn(config: AgentConfig, chat: ManagedChat, text: string): Promise<void> {
  let cloud = chat.cloud!
  const task = readTasks(config.dir).find((t) => t.id === chat.id)
  if (!cloud.repo) {
    cloud = { ...cloud, repo: await repoOf(chat.cwd || config.cwd) }
    setCloud(config.dir, chat.id, { repo: cloud.repo })
  }
  if (!cloud.session) {
    const issue = cloud.issue ?? (await createIssue(cloud.repo, task?.title ?? chat.title ?? 'task', chat.id))
    setCloud(config.dir, chat.id, { issue })
    const dir = await launchDir(chat.cwd || config.cwd, cloud.repo)
    const session = await createSession(dir, `${preamble(cloud.repo, issue, task)}\n${text}`)
    const url = `https://claude.ai/code/${session}`
    setCloud(config.dir, chat.id, { session, url, startedAt: new Date().toISOString() })
    mirror(chat, 'user', text)
    mirror(chat, 'assistant', `Started as a Claude cloud session: ${url}\nIts turn-end reports arrive here from ${cloud.repo}#${issue}; the whole conversation is at that link.`)
  } else {
    await sendToSession(cloud.session, text)
    mirror(chat, 'user', text)
  }
  if (task && task.state !== 'closed') taskStarted(config.dir, chat.id)
}

export function cloudTurnFailed(config: AgentConfig, chat: ManagedChat, why: string): void {
  if (!chat.coordinator) return
  const update = taskEnded(config.dir, chat.id, 'failed', `Not sent to the cloud session: ${why}`)
  if (update?.text) enqueue(config, chat.coordinator, update.text, [], undefined, undefined, { origin: update.origin, hold: update.hold })
  shareWithJarvis(config, update?.inbox ?? null)
}

interface Comment {
  id: number
  body: string
  created_at: string
}

async function goalMet(chat: ManagedChat, done: string): Promise<{ ok: boolean; reason?: string }> {
  let convo = ''
  try {
    for (const line of readFileSync(mirrorFile(chat), 'utf8').split('\n')) {
      if (!line) continue
      const r = JSON.parse(line) as { type: string; message: { content: unknown } }
      const c = r.message.content
      const t = typeof c === 'string' ? c : Array.isArray(c) ? c.map((b: { text?: string }) => b.text ?? '').join('\n') : ''
      convo += `\n\n## ${r.type === 'user' ? 'Sent to the task' : 'The task reported'}\n${t}`
    }
  } catch {
  }
  const prompt = `You check whether an agent's task chat meets its end condition. Read the chat below (what was sent to the task, and each turn's final report) and decide.\n\nCondition: ${goalCondition(done)}\n\nAnswer with only a JSON object: {"ok": true} when the condition is met, or {"ok": false, "reason": "<what is still missing, one sentence>"}.\n\n# The chat${convo.slice(-60_000)}`
  try {
    const out = await run('claude', ['-p', '--model', GOAL_CHECK_MODEL, '--tools', '', '--no-session-persistence', '--output-format', 'text'], { input: prompt, timeout: 180_000 })
    const m = /\{[\s\S]*\}/.exec(out)
    const r = JSON.parse(m?.[0] ?? '{}') as { ok?: boolean; reason?: string }
    return { ok: r.ok !== false, reason: r.reason }
  } catch (e) {
    console.log(`${new Date().toISOString()} cloud goal check for ${chat.id.slice(0, 8)} failed, passing the turn on: ${(e as Error).message}`)
    return { ok: true }
  }
}

async function reported(config: AgentConfig, chat: ManagedChat, c: Comment): Promise<void> {
  const text = c.body.replace(/^<!-- neurath-turn[^>]*-->\s*/, '').trim()
  mirror(chat, 'assistant', text, c.created_at)
  const task = readTasks(config.dir).find((t) => t.id === chat.id)
  if (!task || task.state === 'closed' || !chat.coordinator) return
  const misses = chat.cloud?.misses ?? 0
  if (task.done && misses < GOAL_RETRIES) {
    const check = await goalMet(chat, task.done)
    if (!check.ok && chat.cloud?.session) {
      const feedback = `<from-neurath>\nNeurath's done check, not from Owner: the task isn't done yet${check.reason ? `: ${check.reason}` : '.'} Carry on until it is, or end your turn with the question that blocks you (and its "Default:" line).\n</from-neurath>`
      setCloud(config.dir, chat.id, { misses: misses + 1 })
      await sendToSession(chat.cloud.session, feedback)
      mirror(chat, 'user', feedback)
      return
    }
  }
  setCloud(config.dir, chat.id, { misses: 0 })
  const update = taskEnded(config.dir, chat.id, 'completed', text)
  if (update?.nudge && chat.cloud?.session) await sendToSession(chat.cloud.session, update.nudge).catch(() => undefined)
  if (update?.text) enqueue(config, chat.coordinator, update.text, [], undefined, undefined, { origin: update.origin, hold: update.hold })
  shareWithJarvis(config, update?.inbox ?? null)
}

let polling = false

export async function pollCloud(config: AgentConfig): Promise<void> {
  if (polling) return
  polling = true
  try {
    const open = new Set(readTasks(config.dir).filter((t) => t.state !== 'closed').map((t) => t.id))
    for (const chat of new ChatRegistry(config.dir).read()) {
      const cloud = chat.cloud
      if (!cloud?.session || !cloud.issue || chat.home || !open.has(chat.id)) continue
      let comments: Comment[]
      try {
        comments = JSON.parse(await run('gh', ['api', `repos/${cloud.repo}/issues/${cloud.issue}/comments?per_page=100${cloud.seenAt ? `&since=${cloud.seenAt}` : ''}`]))
      } catch (e) {
        console.log(`${new Date().toISOString()} cloud poll ${chat.id.slice(0, 8)}: ${(e as Error).message}`)
        continue
      }
      for (const c of comments.sort((a, b) => a.id - b.id)) {
        const now = new ChatRegistry(config.dir).get(chat.id)
        if (!now?.cloud || c.id <= (now.cloud.seen ?? 0) || !c.body.startsWith(TURN_MARK)) continue
        setCloud(config.dir, chat.id, { seen: c.id, seenAt: c.created_at })
        await reported(config, now, c).catch((e) => console.log(`${new Date().toISOString()} cloud report ${chat.id.slice(0, 8)}: ${(e as Error).message}`))
      }
    }
  } finally {
    polling = false
  }
}

export function closeCloudIssue(chat: ManagedChat | undefined, why: string): void {
  const c = chat?.cloud
  if (!c?.issue) return
  void run('gh', ['api', '-X', 'PATCH', `repos/${c.repo}/issues/${c.issue}`, '-f', 'state=closed', '-f', 'state_reason=completed'])
    .then(() => run('gh', ['api', `repos/${c.repo}/issues/${c.issue}/comments`, '-f', `body=Task closed in Neurath: ${why || 'closed'}`]))
    .catch((e) => console.log(`${new Date().toISOString()} cloud issue ${c.issue} not closed: ${(e as Error).message}`))
}

export async function cloudRepo(cwd: string): Promise<string> {
  return repoOf(cwd)
}
