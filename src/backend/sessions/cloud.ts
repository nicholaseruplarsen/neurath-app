import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { CloudConfig, CloudSession, CloudStatus } from '../../shared/sessions'
import { parse } from './jsonl'

const run = promisify(execFile)

export function cloudFromEnv(env: NodeJS.ProcessEnv = process.env): CloudConfig {
  const off = env.HARNESS_CLAUDE_DIR && !env.HARNESS_CLOUD_API
  return {
    dir: off ? null : env.HARNESS_CLOUD_DIR || join(homedir(), '.neurath', 'cloud'),
    api: env.HARNESS_CLOUD_API || 'https://api.anthropic.com',
    token: env.HARNESS_CLOUD_TOKEN || null,
    org: env.HARNESS_CLOUD_ORG || null
  }
}

export function cloudStore(dir: string): string {
  return join(dir, 'store')
}

interface Index {
  sessions: Record<string, CloudSession & { synced: string }>
}

export class CloudSessions {
  private status: CloudStatus = { state: 'off' }
  private syncing: Promise<CloudStatus> | null = null
  private index: Index = { sessions: {} }
  private login: { at: number; auth: Promise<{ token: string; org: string | null }>; failed: boolean } | null = null

  constructor(readonly config: CloudConfig) {
    if (!config.dir) return
    this.status = { state: 'waiting' }
    try {
      this.index = JSON.parse(readFileSync(this.indexPath(), 'utf8'))
    } catch {
    }
  }

  private indexPath(): string {
    return join(this.config.dir as string, 'sessions.json')
  }

  meta(id: string): CloudSession | undefined {
    return this.index.sessions[id]
  }

  state(): CloudStatus {
    return this.status
  }

  sync(): Promise<CloudStatus> {
    if (!this.config.dir) return Promise.resolve(this.status)
    this.syncing ??= this.syncOnce().finally(() => (this.syncing = null))
    return this.syncing
  }

  async call(path: string, init: { method?: string; body?: unknown; form?: FormData; beta?: string } = {}): Promise<any> {
    if (!this.config.dir) throw new CloudError('Neurath doesn’t reach the Claude API in this setup.')
    if (!this.login || Date.now() - this.login.at > (this.login.failed ? 60_000 : 5 * 60_000)) {
      const read = this.auth()
      this.login = { at: Date.now(), auth: read, failed: false }
      read.catch(() => this.login?.auth === read && (this.login.failed = true))
    }
    const auth = await this.login.auth
    const method = init.method ?? 'GET'
    const request = () =>
      fetch(this.config.api + path, {
        method,
        headers: {
          Authorization: `Bearer ${auth.token}`,
          'anthropic-version': '2023-06-01',
          'anthropic-beta': init.beta ? `ccr-byoc-2025-07-29,${init.beta}` : 'ccr-byoc-2025-07-29',
          ...(auth.org ? { 'x-organization-uuid': auth.org } : {}),
          ...(init.body !== undefined ? { 'content-type': 'application/json' } : {})
        },
        ...(init.form ? { body: init.form } : init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        signal: AbortSignal.timeout(30_000)
      })
    const r = method === 'GET' ? await retried(request) : await request()
    if (r.status === 401) {
      this.login = null
      throw new CloudError('Your Claude login has expired. Run any claude command once to renew it.')
    }
    if (!r.ok) {
      const said = await r.json().then((b: any) => b?.error?.message ?? b?.message, () => null)
      throw new CloudError(`The Claude API answered ${r.status}${typeof said === 'string' && said ? `: ${said}` : '.'}`)
    }
    const text = await r.text()
    return text.trim() ? JSON.parse(text) : null
  }

  private async syncOnce(): Promise<CloudStatus> {
    const dir = this.config.dir as string
    try {
      const get = (path: string): Promise<any> => this.call(path)
      const listed = [...(await pages(get, '/v1/sessions?limit=100')), ...(await pages(get, '/v1/sessions?limit=100&tags=config:hearth'))]
      const store = join(cloudStore(dir), 'projects', 'cloud')
      mkdirSync(store, { recursive: true })
      let copied = 0
      for (const s of listed) {
        if (!s?.id || s.environment_kind === 'bridge') continue
        const meta: CloudSession = {
          title: typeof s.title === 'string' && s.title ? s.title : 'Untitled cloud session',
          url: typeof s.session_url === 'string' && s.session_url ? s.session_url : null,
          status: typeof s.session_status === 'string' ? s.session_status : null,
          coordinator: Array.isArray(s.tags) && s.tags.includes('config:hearth-channel-session'),
          updatedAt: s.updated_at
        }
        const known = this.index.sessions[s.id]
        if (known?.updatedAt === s.updated_at && known.synced && known.url) {
          this.index.sessions[s.id] = { ...meta, url: meta.url ?? known.url, synced: known.synced }
          continue
        }
        meta.url ??= await get(`/v1/sessions/${encodeURIComponent(s.id)}`).then((one) => (typeof one?.session_url === 'string' && one.session_url ? one.session_url : null))
        const events = await pages(get, `/v1/sessions/${encodeURIComponent(s.id)}/events?limit=1000`)
        const file = join(store, `${s.id}.jsonl`)
        writeFileSync(`${file}.tmp`, asLog(s.id, meta.title, events))
        renameSync(`${file}.tmp`, file)
        const at = new Date(s.updated_at)
        if (!Number.isNaN(at.getTime())) utimesSync(file, at, at)
        this.index.sessions[s.id] = { ...meta, synced: new Date().toISOString() }
        copied++
      }
      this.status = { state: 'ok', at: new Date().toISOString(), sessions: Object.keys(this.index.sessions).length, copied }
    } catch (err) {
      const reason = err instanceof CloudError ? err.message : `Couldn’t reach the sessions API: ${err instanceof Error ? err.message : String(err)}`
      this.status = { state: 'error', at: new Date().toISOString(), reason }
    }
    try {
      writeFileSync(`${this.indexPath()}.tmp`, JSON.stringify(this.index))
      renameSync(`${this.indexPath()}.tmp`, this.indexPath())
    } catch {
    }
    return this.status
  }

  private async auth(): Promise<{ token: string; org: string | null }> {
    if (this.config.token) return { token: this.config.token, org: this.config.org }
    let raw: string
    try {
      raw = (await run('security', ['find-generic-password', '-s', 'Claude Code-credentials', '-w'], { timeout: 60_000 })).stdout
    } catch {
      throw new CloudError('No Claude login in the Keychain, or access to it was declined. Sign in with claude once, then allow Neurath when macOS asks.')
    }
    const token = parse(raw)?.claudeAiOauth?.accessToken
    if (typeof token !== 'string') throw new CloudError('The Keychain’s Claude login has no claude.ai sign-in in it.')
    let org = this.config.org
    try {
      org ??= JSON.parse(readFileSync(join(homedir(), '.claude.json'), 'utf8')).oauthAccount?.organizationUuid ?? null
    } catch {
    }
    return { token, org }
  }
}

export class CloudError extends Error {}

async function retried(request: () => Promise<Response>): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await request()
    } catch (err) {
      if (attempt >= 3) throw err
      await new Promise((r) => setTimeout(r, 1000 * attempt))
    }
  }
}

async function pages(get: (path: string) => Promise<any>, path: string): Promise<any[]> {
  const out: any[] = []
  let after: string | null = null
  for (let i = 0; i < 50; i++) {
    const page = await get(after ? `${path}&after_id=${encodeURIComponent(after)}` : path)
    const data = Array.isArray(page?.data) ? page.data : []
    out.push(...data)
    if (!page?.has_more || !page.last_id || page.last_id === after) break
    after = page.last_id
  }
  return out
}

function asLog(id: string, title: string, events: any[]): string {
  const lines = [JSON.stringify({ type: 'custom-title', customTitle: title, sessionId: id })]
  for (const e of events) {
    const timestamp = e?.created_at ?? null
    if ((e?.type === 'user' || e?.type === 'assistant') && e.message) {
      lines.push(
        JSON.stringify({
          type: e.type,
          uuid: e.uuid,
          sessionId: id,
          timestamp,
          cwd: null,
          isSidechain: Boolean(e.parent_tool_use_id),
          ...(e.isMeta ? { isMeta: true } : {}),
          ...(e.tool_use_result !== undefined ? { toolUseResult: e.tool_use_result } : {}),
          message: e.message
        })
      )
    } else if (e?.type === 'system' && e.subtype === 'compact_boundary') {
      const m = e.compact_metadata ?? {}
      lines.push(JSON.stringify({ type: 'system', subtype: 'compact_boundary', sessionId: id, timestamp, compactMetadata: { trigger: m.trigger, preTokens: m.pre_tokens } }))
    }
  }
  return lines.join('\n') + '\n'
}
