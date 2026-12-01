#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const sh = (cmd, args, input) => execFileSync(cmd, args, { encoding: 'utf8', input, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'inherit'] }).trim()
const git = (...a) => sh('git', a)

const parseV = (t) => (/^v?(\d+)\.(\d+)\.(\d+)$/.exec(t) || []).slice(1).map(Number)
export const cmpV = (a, b) => parseV(a).reduce((r, x, i) => r || x - parseV(b)[i], 0)
export const previousTag = (tags, tag) => tags.filter((t) => cmpV(t, tag) < 0).sort(cmpV).at(-1)

function notesFor(prev, to) {
  const list = prev ? sh('node', [join(import.meta.dirname, 'release-notes.mjs'), prev, to]) : ''
  const file = join(mkdtempSync(join(tmpdir(), 'relnotes-')), 'notes.md')
  writeFileSync(file, list ? `Changes since ${prev}:\n\n${list}\n` : 'Release.\n')
  return file
}
const createRelease = (tag, prev, latest) =>
  sh('gh', ['release', 'create', tag, '--verify-tag', '--title', `Neurath ${tag.slice(1)}`, '--notes-file', notesFor(prev, tag), `--latest=${latest}`])

git('fetch', '-q', 'origin', '+refs/tags/v*:refs/tags/v*', 'dev')
const tags = git('tag', '-l', 'v*').split('\n').filter((t) => parseV(t).length === 3).sort(cmpV)
const [arg, sha = 'origin/dev'] = process.argv.slice(2)

if (arg === '--backfill') {
  const have = new Set(sh('gh', ['release', 'list', '-L', '500', '--json', 'tagName', '-q', '.[].tagName']).split('\n'))
  const newest = tags.at(-1)
  for (const t of tags.filter((t) => !have.has(t))) {
    createRelease(t, previousTag(tags, t), t === newest)
    console.log(`created ${t}`)
  }
  if (have.has(newest)) sh('gh', ['release', 'edit', newest, '--latest'])
  console.log(`Latest: ${newest}`)
} else if (parseV(arg ?? '').length === 3) {
  const [maj, min] = parseV(arg)
  const tag = `v${arg.replace(/^v/, '')}`
  const commit = git('rev-parse', `${sha}^{commit}`)
  if (tag.endsWith('.0')) git('push', '-q', 'origin', `${commit}:refs/heads/${maj}.${min}`)
  git('tag', tag, commit)
  git('push', '-q', 'origin', tag)
  createRelease(tag, previousTag(tags, tag), true)
  console.log(`Published ${tag} at ${commit.slice(0, 8)}, GitHub Release marked Latest.`)
} else {
  console.error('Usage: npm run publish-release -- <x.y.z> [sha, default origin/dev] | --backfill')
  process.exit(2)
}
