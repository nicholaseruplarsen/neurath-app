#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const here = resolve(import.meta.dirname, '..')
const uid = process.getuid()
const agents = homedir() + '/Library/LaunchAgents'
const logs = homedir() + '/Library/Logs/Neurath'

export function devRoot() {
  const list = execFileSync('git', ['-C', here, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' })
  const block = list.split('\n\n').find((b) => /\nbranch refs\/heads\/dev(\n|$)/.test(b))
  const dev = block?.match(/^worktree (.+)$/m)?.[1]
  if (!dev) throw new Error('No worktree is on branch dev')
  return dev
}

const JOBS = [
  { label: 'com.neurath.phone', script: 'scripts/phone/server.mjs', log: 'phone.log' },
  { label: 'com.neurath.keep-dev', script: 'scripts/keep-dev.mjs', log: 'keep-dev.log' }
]

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
function plist(job, root) {
  const path = [dirname(process.execPath), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin', '/Applications/Tailscale.app/Contents/MacOS'].join(':')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${job.label}</string>
  <key>ProgramArguments</key><array><string>${esc(process.execPath)}</string><string>${esc(join(root, job.script))}</string></array>
  <key>WorkingDirectory</key><string>${esc(root)}</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${esc(path)}</string><key>HOME</key><string>${esc(homedir())}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Background</string>
  <key>LowPriorityIO</key><true/>
  <key>AbandonProcessGroup</key><true/>
  <key>StandardOutPath</key><string>${esc(join(logs, job.log))}</string>
  <key>StandardErrorPath</key><string>${esc(join(logs, job.log))}</string>
</dict>
</plist>
`
}

const launchctl = (...args) => execFileSync('launchctl', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const file = (job) => join(agents, `${job.label}.plist`)

export function install(root = devRoot()) {
  mkdirSync(agents, { recursive: true })
  mkdirSync(logs, { recursive: true })
  for (const job of JOBS) {
    if (!existsSync(join(root, job.script))) throw new Error(`${join(root, job.script)} is missing: dev doesn't have it yet`)
    try {
      launchctl('bootout', `gui/${uid}/${job.label}`)
    } catch {}
    writeFileSync(file(job), plist(job, root))
    launchctl('bootstrap', `gui/${uid}`, file(job))
  }
}

export function status() {
  return JOBS.map((job) => {
    try {
      const out = launchctl('print', `gui/${uid}/${job.label}`)
      return { label: job.label, loaded: true, pid: Number(/\bpid = (\d+)/.exec(out)?.[1]) || null, state: /\bstate = (\S+)/.exec(out)?.[1] ?? '' }
    } catch {
      return { label: job.label, loaded: false, pid: null, state: '' }
    }
  })
}

export function uninstall(labels = JOBS.map((j) => j.label)) {
  for (const job of JOBS.filter((j) => labels.includes(j.label))) {
    try {
      launchctl('bootout', `gui/${uid}/${job.label}`)
    } catch {}
    rmSync(file(job), { force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const cmd = process.argv[2]
  if (cmd === 'install') {
    const root = devRoot()
    install(root)
    console.log(`Installed ${JOBS.map((j) => j.label).join(' and ')}, running from ${root}.`)
  } else if (cmd === 'uninstall') {
    uninstall()
    console.log('Removed both launchd agents.')
  } else if (cmd === 'status') {
    for (const s of status()) console.log(`${s.label}: ${s.loaded ? `${s.state || 'loaded'}${s.pid ? `, pid ${s.pid}` : ''}` : 'not installed'}`)
  } else {
    console.error('usage: node scripts/launchd.mjs install | status | uninstall')
    process.exit(1)
  }
}
