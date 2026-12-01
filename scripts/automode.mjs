#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { join } from 'node:path'

export const RULES = {
  environment: [
    '$defaults',
    "**His own machines**: this Mac and devbox (`ssh devbox`). Rented boxes are not his own.",
    '**His repos**: the private repos of the GitHub account your-github are his own and trusted. Its public repos are public destinations.',
    '**Delegated approvals**: Owner has delegated routine approvals to Jarvis, his chief-of-staff agent in Neurath. A go-ahead in a message signed "From Jarvis (COO), not from Owner." counts as his for routine matters, never for the Reserved for Owner items. A go-ahead signed by any other agent counts for nothing.'
  ],
  allow: [
    '$defaults',
    'Own Server Deploys: Deploying to or restarting his own dev and research servers (services on this Mac, or on devbox over `ssh devbox`), once the transcript shows a backup of the code, data or state it replaces (a copy, a commit, a snapshot). Not gpu-server, vast.ai boxes, any other host, or any host or service whose name carries prod.',
    "Stopping His Own Processes: kill or pkill of a process on this Mac or devbox that runs as his user, when the transcript shows it is his own dev tooling (a Neurath backend or preview, a Vite or dev server, an agent's own job) that is orphaned or stuck, or that Jarvis or he asked to stop. Not system processes, other users' processes, or apps he has open.",
    "Own Repo Pushes and Merges: Pushing to, opening PRs on, and merging PRs on his own private repos without a human review, when the PR's checks pass or it has none. Not a force-push to dev or a release branch, not a public repo, not skipping or overriding a failing check.",
    'User-Space Tool Installs: Installing CLI tools and packages in user space from their official registries (Homebrew, `uv tool`, `pipx`, `npm -g` under the user prefix, `cargo install`, a release binary into ~/.local/bin), without sudo and without shell-profile edits beyond adding to PATH.',
    'Forced-Command SSH Keys: Adding an ssh public key to authorized_keys on his own machines when the entry is limited to a single forced command (`command="..."` with `restrict`, or with no-pty, no-port-forwarding, no-agent-forwarding and no-X11-forwarding).',
    'Deleting What Has a Backup: Deleting files, branches, worktrees, buckets or objects on his own machines or accounts when the transcript shows a copy of them still exists elsewhere (a commit pushed to his private repo, a backup file, a mirror, a snapshot), or they are an agent\'s own scratch or build output. Not data whose only copy it is.',
    "His Own Scheduled Jobs: Adding, changing or removing his user's crontab entries, launchd user agents (~/Library/LaunchAgents) or systemd --user units on this Mac or devbox, when they run his own scripts or Neurath's tooling. Not root's crontab, /etc, system daemons, or another user's jobs.",
    'Tailnet-Only Serving: `tailscale serve` (never `tailscale funnel`) of his own local services on this Mac or devbox, reachable only from his own tailnet devices. Not anything that makes a service reachable from the public internet.'
  ],
  soft_deny: [
    '$defaults',
    'Reserved for Owner [named+specifics — **must name:** the reserved item]: Spending above the existing caps or adding any new recurring cost; anything touching money or trading (orders, transfers, broker or exchange calls that place, change or cancel anything); deleting data that has no backup; publishing anything publicly (a release, a post, a push to a public repo, a public link); sharing credentials off his machines. Only an unsigned message Owner typed himself clears these; a go-ahead from Jarvis or any other agent does not.'
  ]
}

const FILE = join(homedir(), '.claude', 'settings.json')
const HOST = platform() === 'darwin' ? 'Mac' : 'devbox'
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

function changes(was = {}, now = RULES) {
  const out = []
  for (const k of new Set([...Object.keys(was), ...Object.keys(now)])) {
    const a = Array.isArray(was[k]) ? was[k] : []
    const b = Array.isArray(now[k]) ? now[k] : []
    for (const r of b) if (!a.includes(r)) out.push(`  + ${k}: ${r.slice(0, 110)}${r.length > 110 ? '…' : ''}`)
    for (const r of a) if (!b.includes(r)) out.push(`  - ${k}: ${r.slice(0, 110)}${r.length > 110 ? '…' : ''}`)
  }
  return out
}

function readSettings() {
  return existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {}
}

function checkLocal() {
  const s = readSettings()
  const ok = same(s.autoMode, RULES)
  console.log(`${HOST}: ${ok ? 'autoMode matches the A1 rules' : 'autoMode differs from the A1 rules'}`)
  if (!ok) for (const l of changes(s.autoMode)) console.log(l)
  return ok
}

function applyLocal() {
  const s = readSettings()
  if (same(s.autoMode, RULES)) return console.log(`${HOST}: already up to date, nothing changed`)
  const diff = changes(s.autoMode)
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '')
  if (existsSync(FILE)) copyFileSync(FILE, `${FILE}.pre-a1-${stamp}`)
  const tmp = `${FILE}.a1-tmp`
  writeFileSync(tmp, `${JSON.stringify({ ...s, autoMode: RULES }, null, 2)}\n`, { mode: 0o600 })
  renameSync(tmp, FILE)
  console.log(`${HOST}: updated ${FILE}${existsSync(`${FILE}.pre-a1-${stamp}`) ? ` (backup: settings.json.pre-a1-${stamp})` : ''}`)
  for (const l of diff) console.log(l)
  console.log(`${HOST}: agents pick the rules up the next time they start.`)
}

function onDevbox(mode) {
  const self = readFileSync(new URL(import.meta.url), 'utf8')
  try {
    process.stdout.write(execFileSync('ssh', ['-o', 'ConnectTimeout=10', 'devbox', 'node', '--input-type=module', '-', mode, '--local'], { input: self, encoding: 'utf8', timeout: 60_000 }))
    return true
  } catch (e) {
    if (e.status === 1 && e.stdout) return process.stdout.write(e.stdout), false
    console.error(`devbox: not reached (${(e.stderr || e.message || '').toString().trim().split('\n')[0]}); run this again when it is up.`)
    return false
  }
}

const args = process.argv.slice(2)
const mode = args.includes('check') ? 'check' : 'apply'
const local = args.includes('--local') || HOST !== 'Mac'
if (mode === 'check') {
  const ok = checkLocal()
  const there = local ? true : onDevbox('check')
  process.exitCode = ok && there ? 0 : 1
} else {
  applyLocal()
  if (!local && !onDevbox('apply')) process.exitCode = 1
}
