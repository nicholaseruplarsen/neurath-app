#!/usr/bin/env node

import { execFileSync } from 'node:child_process'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

const [from, to = 'origin/dev'] = process.argv.slice(2)
if (!from) {
  console.error('Usage: npm run release-notes -- <previous tag, e.g. v2.1.0> [to ref, default origin/dev]\nPrints the release notes list: each PR with its GitHub link and, when ship recorded one, its live before/after in Neurath.')
  process.exit(2)
}
git('fetch', '-q', 'origin', '+refs/snapshots/*:refs/snapshots/*', '+refs/tags/v*:refs/tags/v*', 'dev')
const repo = git('remote', 'get-url', 'origin').replace(/^.*github\.com[:/]/, '').replace(/\.git$/, '')
const live = new Set(git('for-each-ref', '--format=%(refname:lstrip=2)', 'refs/snapshots/').split('\n').filter(Boolean).map(Number))
const prs = git('log', '--first-parent', '--format=%s', `${from}..${to}`)
  .split('\n')
  .flatMap((s) => {
    const m = /^(.*) \(#(\d+)\)$/.exec(s)
    return m && !/^Release \d+\.\d+\.\d+$/.test(m[1]) ? [{ title: m[1], n: Number(m[2]) }] : []
  })
  .reverse()
for (const p of prs) console.log(`- ${p.title} ([#${p.n}](https://github.com/${repo}/pull/${p.n}))${live.has(p.n) ? ` · [live before/after](neurath://releases/${p.n})` : ''}`)
console.error(`${prs.length} PRs, ${prs.filter((p) => live.has(p.n)).length} with a live before/after.`)
