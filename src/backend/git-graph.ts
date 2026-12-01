import { execFile } from 'node:child_process'
import type { GitChange, GitGraph, GitGraphCommit, GitGraphWorktree } from '../shared/git-graph'
import type { ToolFile, ToolHunk } from '../shared/tools'

function git(dir: string, args: string[]): Promise<string> {
  return new Promise((done, fail) =>
    execFile('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: 5000, maxBuffer: 8 * 1024 * 1024 }, (err, out) => (err ? fail(Object.assign(err, { stdout: out })) : done(out)))
  )
}

export function shownBranches(branches: string[], checkedOut: Set<string>): string[] {
  return branches.filter((b) => b === 'dev' || /^\d+\.\d+$/.test(b) || (checkedOut.has(b) && !/^(codex|gemini)\//.test(b)))
}

export async function gitGraph(dir: string, limit = 80): Promise<GitGraph> {
  const porcelain = await git(dir, ['worktree', 'list', '--porcelain'])
  const checkedOut = new Set([...porcelain.matchAll(/^branch refs\/heads\/(.+)$/gm)].map((m) => m[1]))
  const branches = (await git(dir, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])).split('\n').filter(Boolean)
  const shown = new Set(shownBranches(branches, checkedOut))
  const log = await git(dir, ['log', ...[...shown].map((b) => `refs/heads/${b}`), '--tags', '--topo-order', '-n', String(Math.min(Math.max(limit, 1), 400)), '--format=%H%x1f%P%x1f%s%x1f%ct%x1f%D%x1e'])
  const commits: GitGraphCommit[] = log
    .split('\x1e')
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const [sha, parents, subject, time, decor] = r.split('\x1f')
      const refs = (decor || '')
        .split(', ')
        .map((d) => d.replace(/^HEAD -> /, '').replace(/^tag: /, 'tag:'))
        .filter((d) => d && d !== 'HEAD' && !d.startsWith('origin/') && (d.startsWith('tag:') || shown.has(d)))
      return { sha, parents: parents ? parents.split(' ') : [], subject, time: Number(time) * 1000, refs }
    })
  const worktrees: GitGraphWorktree[] = []
  for (const block of porcelain.split('\n\n')) {
    const path = block.match(/^worktree (.+)$/m)?.[1]
    if (!path) continue
    const head = block.match(/^HEAD (\w+)$/m)?.[1] ?? null
    const branch = block.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? null
    let dirty = 0
    try {
      dirty = (await git(path, ['status', '--porcelain'])).split('\n').filter(Boolean).length
    } catch {
    }
    worktrees.push({ path, head, branch, dirty })
  }
  return { commits, worktrees }
}

function parseDiff(out: string): ToolFile[] {
  const files: ToolFile[] = []
  let file: ToolFile | null = null
  let hunk: ToolHunk | null = null
  for (const line of out.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const m = line.match(/^diff --git a\/(.+) b\/(.+)$/)
      file = { path: m?.[2] ?? line.slice(11), action: 'edit', hunks: [] }
      hunk = null
      files.push(file)
    } else if (!file) continue
    else if (!hunk && line.startsWith('new file')) file.action = 'add'
    else if (!hunk && line.startsWith('deleted file')) file.action = 'delete'
    else if (!hunk && line.startsWith('rename from ')) file.path = line.slice(12)
    else if (!hunk && line.startsWith('rename to ')) file.to = line.slice(10)
    else if (line.startsWith('@@')) {
      const m = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/)
      hunk = { oldStart: Number(m?.[1] ?? 0), newStart: Number(m?.[2] ?? 0), lines: [] }
      file.hunks!.push(hunk)
    } else if (hunk && (line[0] === '+' || line[0] === '-' || line[0] === ' ')) hunk.lines.push(line)
  }
  return files
}

const DIFF = ['--no-color', '--no-ext-diff', '-M']

export async function gitChange(dir: string, target: { path?: string; sha?: string }): Promise<GitChange> {
  if (target.sha) {
    if (!/^[0-9a-f]{7,40}$/i.test(target.sha)) throw new Error('Not a commit')
    const out = await git(dir, ['show', ...DIFF, '--diff-merges=first-parent', '--format=', target.sha])
    return { files: parseDiff(out), base: null }
  }
  const path = target.path ?? ''
  const porcelain = await git(dir, ['worktree', 'list', '--porcelain'])
  if (!porcelain.split('\n').includes(`worktree ${path}`)) throw new Error(`${path} is not one of this repo's worktrees`)
  const base = (await git(path, ['merge-base', 'HEAD', 'dev']).catch(() => 'HEAD')).trim()
  const files = parseDiff(await git(path, ['diff', ...DIFF, base]))
  const untracked = (await git(path, ['ls-files', '--others', '--exclude-standard'])).split('\n').filter(Boolean)
  for (const f of untracked.slice(0, 50)) {
    const out = await git(path, ['diff', ...DIFF, '--no-index', '/dev/null', f]).catch((e: { stdout?: string }) => e.stdout ?? '')
    files.push(...parseDiff(out).map((d) => ({ ...d, path: f, action: 'add' as const })))
  }
  return { files, base: base === 'HEAD' ? null : base }
}
