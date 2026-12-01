import { execFileSync, spawn } from 'node:child_process'
import { dirname } from 'node:path'
import type { Suggestion } from '../shared/judge'
import { nativeCommand } from './agent'
import { devCheckout } from './dev-instructions'
import { parse } from './sessions/jsonl'

const MODEL = 'claude-sonnet-5-5'
const TIMEOUT_MS = 180_000
const COMMITS = 120

export interface Verdict {
  done: boolean
  evidence: string
}

function devDir(repo: string): string {
  try {
    const common = execFileSync('git', ['-C', repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim()
    return devCheckout(dirname(common)) ?? repo
  } catch {
    return repo
  }
}

function commitsSince(dir: string, since: string): string {
  try {
    return execFileSync('git', ['-C', dir, 'log', 'HEAD', `--since=${since}`, `-${COMMITS}`, '--format=%h %ad %s', '--date=short'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).trim()
  } catch {
    return ''
  }
}

export async function checkOnDev(bin: string, repo: string, s: Suggestion, wrote: string): Promise<Verdict> {
  const cwd = devDir(repo)
  const commits = commitsSince(cwd, wrote)
  const prompt = `A review written ${wrote} suggested the change below for the repo in your working folder, which is at current dev. Decide whether dev already does what it asks: read the code it would touch, and the commits merged since the review. Count it done only when the change it asks for is substantially there; a partial or different change is not done.

Commits on dev since the review (newest first):
${commits || '(none)'}

The suggestion: ${s.title}
Why: ${s.why}
The message it would send:
${s.message}${s.details ? `\n\nIts evidence:\n${s.details}` : ''}

End your answer with one line of JSON and nothing after it: {"done": true or false, "evidence": "one sentence: the commit or file that does it, or what is still missing"}`
  const [command, argv] = nativeCommand(bin, ['-p', '--model', MODEL, '--effort', 'low', '--output-format', 'json', '--tools', 'Read,Grep,Glob', '--no-session-persistence'])
  const out = await new Promise<string>((done, fail) => {
    const child = spawn(command, argv, { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => (child.kill(), fail(new Error('The check against dev took over 3 minutes'))), TIMEOUT_MS)
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.on('error', (e) => (clearTimeout(timer), fail(new Error(`Could not start ${bin}: ${e.message}`))))
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) done(stdout)
      else fail(new Error(stderr.trim().split('\n').at(-1) || `The check against dev ended with code ${code}`))
    })
    child.stdin.end(prompt)
  })
  const result = parse(out.trim())
  const text = result?.type === 'result' && typeof result.result === 'string' ? result.result : ''
  for (const m of [...text.matchAll(/\{\s*"done"\s*:\s*(true|false)[\s\S]*?\}/g)].reverse()) {
    try {
      const v = JSON.parse(m[0])
      return { done: v.done === true, evidence: typeof v.evidence === 'string' ? v.evidence : '' }
    } catch {
      return { done: m[1] === 'true', evidence: '' }
    }
  }
  throw new Error(`The check against dev gave no verdict: ${text.slice(-200)}`)
}
