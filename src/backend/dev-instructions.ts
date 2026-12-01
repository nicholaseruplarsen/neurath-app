import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const LINKS = ['CLAUDE.local.md', 'AGENTS.override.md']

export function devCheckout(app: string): string | null {
  let list = ''
  try {
    list = execFileSync('git', ['-C', app, 'worktree', 'list', '--porcelain'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 })
  } catch {
    return null
  }
  const block = list.split('\n\n').find((b) => /^branch refs\/heads\/dev$/m.test(b))
  const dev = block?.match(/^worktree (.+)$/m)?.[1]
  return dev && dev !== app && existsSync(join(dev, 'CLAUDE.md')) ? dev : null
}

export function useDevInstructions(repo: string): string | null {
  const common = gitCommonDir(repo)
  const app = common && dirname(common)
  const dev = app && devCheckout(app)
  if (!app || !dev) return null
  const target = join(dev, 'CLAUDE.md')
  for (const name of LINKS) {
    const file = join(app, name)
    let current: string | null = null
    try {
      current = lstatSync(file).isSymbolicLink() ? readlinkSync(file) : 'not a link'
    } catch {}
    if (current === target) continue
    if (current === 'not a link') continue
    if (current) unlinkSync(file)
    symlinkSync(target, file)
  }
  const settings = join(app, '.claude', 'settings.local.json')
  let json: Record<string, unknown> = {}
  try {
    json = JSON.parse(readFileSync(settings, 'utf8'))
  } catch (e) {
    if (existsSync(settings)) throw new Error(`${settings} isn't valid JSON: ${(e as Error).message}`)
  }
  const excludes = Array.isArray(json.claudeMdExcludes) ? (json.claudeMdExcludes as string[]) : []
  const release = join(app, 'CLAUDE.md')
  if (!excludes.includes(release)) {
    mkdirSync(dirname(settings), { recursive: true })
    writeFileSync(settings, JSON.stringify({ ...json, claudeMdExcludes: [...excludes, release] }, null, 2) + '\n')
  }
  ignore(common, [...LINKS, '.claude/settings.local.json'])
  return dev
}

export function gitCommonDir(repo: string): string | null {
  try {
    return execFileSync('git', ['-C', repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 }).trim() || null
  } catch {
    return null
  }
}

function ignore(common: string, names: string[]): void {
  const file = join(common, 'info', 'exclude')
  const have = existsSync(file) ? readFileSync(file, 'utf8') : ''
  const missing = names.map((n) => `/${n}`).filter((n) => !have.split('\n').includes(n))
  if (!missing.length) return
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, `${have && !have.endsWith('\n') ? '\n' : ''}# Neurath: dev's instructions for sessions in the app checkout (src/backend/dev-instructions.ts)\n${missing.join('\n')}\n`)
}
