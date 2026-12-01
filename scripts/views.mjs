#!/usr/bin/env node

import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const R = 'src/renderer/src'
const B = 'src/backend'

const chat = ['agent.ts', 'agents.ts', 'sessions/**', 'chats.ts', 'coordinator.ts', 'channels.ts', 'attachments.ts', 'rewind.ts',
  'codex-runner.ts', 'worktree-chats.ts', 'claude-app.ts', 'claude-projects.ts', 'recall.ts', 'take-over.ts', 'terminals.ts',
  'files.ts', 'dictation.ts', 'tickets.ts', 'gate.ts'].map((f) => `${B}/${f}`)

const harness = ['Harness*', 'Live*', 'Research*', 'Experiments', 'Overview', 'Change', 'Runlog', 'HandoffDialog'].map((f) => `${R}/screens/${f}.tsx`.replace('*.tsx', '*'))

const VIEWS = {
  map: { about: 'directory tree, README and CLAUDE.md: start here', include: ['README.md', 'CLAUDE.md'], tree: true },
  contract: { about: 'shared types, main process, preload: what crosses processes', include: ['src/shared/**', 'src/main/**', 'src/preload/**', `${R}/env.d.ts`] },
  'backend-chat': { about: 'backend: agent runner, sessions, chats, channels, coordinator', include: chat },
  'backend-ops': { about: 'backend: index, judges (speed, research), graph, git, compute, venture', include: [`${B}/**`], exclude: chat },
  harness: { about: 'renderer: Harness and Research screens (live, editor, experiments, graph)', include: harness },
  screens: { about: 'renderer: App.tsx and the other screens (project, session, compute, venture, files)', include: [`${R}/App.tsx`, `${R}/main.tsx`, `${R}/screens/**`], exclude: harness },
  components: { about: 'renderer: components/', include: [`${R}/components/**`] },
  data: { about: 'renderer: data/ (hooks, helpers, fixtures)', include: [`${R}/data/**`] },
  styles: { about: 'renderer: styles/app.css', include: [`${R}/styles/**`] },
  scripts: { about: 'dev tooling: task, ship, preview, live, deps', include: ['scripts/*.mjs', 'package.json', 'electron.vite.config.ts', 'tsconfig.json'] },
}

const EXCLUDE = ['package-lock.json', `${R}/vendor/**`, 'scripts/claude-reference/**', 'scripts/tern-reference/**', 'docs/**', 'build/**',
  'CHAT_EXPERIENCE.md', '*.png', '*.icns', '*.svg']

function run(view, extra, out) {
  const args = ['.', '--token-format', 'raw', '-i', view.include.join(','), '-e', [...EXCLUDE, ...(view.exclude || [])].join(',')]
  if (view.tree) args.push('--full-directory-tree')
  if (out && !extra.includes('-c')) args.push('-O', out)
  else if (!extra.includes('-c')) args.push('-O', '/dev/null')
  const r = spawnSync('code2prompt', [...args, ...extra], { cwd: root, encoding: 'utf8' })
  if (r.status) throw new Error(r.stderr)
  return r.stdout + r.stderr
}

const tokens = (output) => Number(output.match(/Token count:\s*([\d,]+)/)?.[1].replace(/,/g, '') ?? NaN)
const k = (n) => `${Math.round(n / 1000)}K`.padStart(5)

const [name, ...extra] = process.argv.slice(2)
try {
  execFileSync('code2prompt', ['--version'], { stdio: 'ignore' })
} catch {
  console.error('code2prompt is not installed: cargo install code2prompt (or brew install code2prompt)')
  process.exit(1)
}

if (!name || name === '--list') {
  for (const [n, v] of Object.entries(VIEWS)) console.log(`${k(tokens(run(v, [])))}  ${n.padEnd(13)} ${v.about}`)
  console.log('\nnpm run views -- <name>   writes .c2p/<name>.md; read it whole (Read with allow_large)')
  process.exit(0)
}

const view = VIEWS[name] ?? (name.includes('/') || name.includes('*') ? { include: [name, ...extra.filter((a) => !a.startsWith('-'))] } : null)
if (!view) {
  console.error(`No view "${name}". Views: ${Object.keys(VIEWS).join(', ')}, or pass globs.`)
  process.exit(1)
}
const flags = VIEWS[name] ? extra : extra.filter((a) => a.startsWith('-'))
const file = VIEWS[name] ? name : 'custom'
mkdirSync(join(root, '.c2p'), { recursive: true })
const out = join(root, '.c2p', `${file}.md`)
const n = tokens(run(view, flags, out))
console.log(flags.includes('-c') ? `Copied ${name}: ${n.toLocaleString()} tokens` : `${out}\n${n.toLocaleString()} tokens`)
