#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { isUiChange } from './proof.mjs'

const PROJECTS = join(homedir(), '.claude', 'projects')
const SKILL_PATH = /docs\/agent-skills\/([\w./-]+\.md)/g
const BASH_READ = /\b(?:cat|sed|head|tail|less|bat)\b[^|;&<>]*docs\/agent-skills\/[^|;&<>]*/g

export function skillsRead(text) {
  const read = new Set()
  for (const line of text.split('\n')) {
    if (!line.includes('"tool_use"') || !line.includes('agent-skills/')) continue
    let msg
    try { msg = JSON.parse(line).message } catch { continue }
    for (const part of Array.isArray(msg?.content) ? msg.content : []) {
      if (part.type !== 'tool_use') continue
      const opened = part.name === 'Read' ? String(part.input?.file_path ?? '')
        : part.name === 'Bash' ? (String(part.input?.command ?? '').match(BASH_READ) ?? []).join(' ') : ''
      for (const m of opened.matchAll(SKILL_PATH)) if (m[1] !== 'README.md') read.add(m[1])
    }
  }
  return [...read]
}

function transcriptOf(session) {
  if (!session || !existsSync(PROJECTS)) return null
  for (const dir of readdirSync(PROJECTS)) {
    const f = join(PROJECTS, dir, `${session}.jsonl`)
    if (existsSync(f)) return f
  }
  return null
}

export function suggest(files) {
  const all = files.map((f) => (existsSync(f) ? readFileSync(f, 'utf8') : '')).join('\n')
  if (/transition|animation|@keyframes|transform|--dur|--ease|drag/i.test(all))
    return 'motion, transitions or jank → docs/agent-skills/emil/emil-design-eng/SKILL.md'
  if (/components\/ui\/|shadcn|<Dialog|<Popover|<Select|<Dropdown/.test(all))
    return 'components → docs/agent-skills/shadcn/SKILL.md'
  return 'layout, type, copy and states → docs/agent-skills/arc/SKILL.md (review list: arc/checklist.md)'
}

export function checkSkills(files, body, root, session = process.env.CLAUDE_CODE_SESSION_ID) {
  if (!isUiChange(files)) return
  const ui = files.filter((f) => f.startsWith('src/renderer/')).map((f) => join(root, f))
  const hint = `Open the skill for this change, read what applies, then ship again: ${suggest(ui)}. The list is docs/agent-skills/README.md.`
  const line = body.match(/^\s*Skills:\s*(.+)$/im)?.[1] ?? ''
  const named = [...line.matchAll(/([\w-]+(?:\/[\w.-]+)*\.md)/g)].map((m) => m[1].replace(/^docs\/agent-skills\//, ''))
  if (!named.length) throw new Error(`This changes the UI: add a line to the PR body like "Skills: arc/SKILL.md, emil/emil-design-eng/SKILL.md" naming the docs/agent-skills files you read. ${hint}`)
  const file = transcriptOf(session)
  if (!file) return console.warn(`skills: no transcript for session ${session ?? '(none)'}; the Skills line is not checked against it`)
  const read = skillsRead(readFileSync(file, 'utf8'))
  if (!read.length) throw new Error(`This changes the UI, but this chat read no docs/agent-skills file (the Skills line names ${named.join(', ')}). ${hint}`)
  const unread = named.filter((n) => !read.some((r) => r === n || r.endsWith(`/${n}`)))
  if (unread.length) throw new Error(`The Skills line names ${unread.join(', ')}, which this chat never opened (it read ${read.join(', ')}). Name only what you read, or read it, and ship again.`)
}

const changed = (oid) => {
  try { return oid ? execFileSync('git', ['show', '--name-only', '--format=', oid], { encoding: 'utf8' }).split('\n').filter(Boolean) : [] } catch { return [] }
}

function adoption(since = 877) {
  const prs = JSON.parse(execFileSync('gh', ['pr', 'list', '--state', 'merged', '--base', 'dev', '--limit', '200', '--json', 'number,title,headRefName,mergeCommit'], { encoding: 'utf8' }))
    .filter((p) => p.number > since && isUiChange(changed(p.mergeCommit?.oid)))
  const from = new Date(JSON.parse(execFileSync('gh', ['pr', 'view', String(since), '--json', 'mergedAt'], { encoding: 'utf8' })).mergedAt).getTime()
  const transcripts = []
  for (const dir of existsSync(PROJECTS) ? readdirSync(PROJECTS) : []) {
    const d = join(PROJECTS, dir)
    if (!statSync(d).isDirectory()) continue
    for (const f of readdirSync(d)) if (f.endsWith('.jsonl') && statSync(join(d, f)).mtimeMs > from) transcripts.push(join(d, f))
  }
  const texts = transcripts.map((f) => readFileSync(f, 'utf8')).filter((t) => t.includes('run task -- '))
  let yes = 0, unknown = 0
  for (const p of prs.sort((a, b) => a.number - b.number)) {
    const made = new RegExp(`run task -- ${p.headRefName.replace(/[.]/g, '\\.')}\\b(?![-\\w])`)
    const mine = texts.filter((t) => made.test(t))
    const read = [...new Set(mine.flatMap(skillsRead))]
    if (!mine.length) unknown++
    else if (read.length) yes++
    console.log(`#${p.number} ${mine.length ? (read.length ? `read ${read.join(', ')}` : 'read none') : 'no transcript here'}  ${p.title}`)
  }
  console.log(`\n${yes} of ${prs.length} UI PRs merged since #${since} read a skill${unknown ? ` (${unknown} with no transcript on this machine)` : ''}.`)
}

if (process.argv[1]?.endsWith('skills-check.mjs') && process.argv[2] === 'adoption') adoption(Number(process.argv[3]) || 877)
