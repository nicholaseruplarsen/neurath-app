import { execFile } from 'node:child_process'
import { createDecipheriv, createHash, pbkdf2Sync, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { WebSocket } from 'undici'
import type { DictationState } from '../shared/dictation'

const run = promisify(execFile)
const COOKIE_NAMES = ['sessionKey', 'sessionKeyV3', 'sessionKeyLC', 'sessionKeyV3LC', 'lastActiveOrg', 'routingHint', 'cf_clearance', '__cf_bm', '__Host-ant_trusted_device', 'anthropic-device-id']

async function claudeLogin(): Promise<{ cookie: string; org?: string }> {
  if (process.platform !== 'darwin') throw new Error('Claude dictation currently needs Claude Desktop signed in on this Mac.')
  let rows: { host_key: string; name: string; value: string; encrypted_value: Uint8Array }[]
  let version: number
  try {
    const db = new DatabaseSync(join(homedir(), 'Library/Application Support/Claude/Cookies'), { readOnly: true })
    try {
      version = Number((db.prepare("SELECT value FROM meta WHERE key = 'version'").get() as { value: string }).value)
      rows = db.prepare(`SELECT host_key, name, value, encrypted_value FROM cookies
        WHERE host_key IN ('.claude.ai', 'claude.ai') AND name IN (${COOKIE_NAMES.map(() => '?').join(',')})
        AND (expires_utc = 0 OR expires_utc > ?)`).all(...COOKIE_NAMES, (Date.now() + 11644473600000) * 1000) as typeof rows
    } finally { db.close() }
  } catch { throw new Error('Open Claude Desktop and sign in, then try dictation again.') }
  if (!rows.some((r) => r.name === 'sessionKey' || r.name === 'sessionKeyV3')) throw new Error('Open Claude Desktop and sign in, then try dictation again.')
  let password: string
  try {
    password = (await run('/usr/bin/security', ['find-generic-password', '-s', 'Claude Safe Storage', '-w'], { timeout: 60_000, maxBuffer: 16_384 })).stdout.trim()
  } catch { throw new Error('Allow Neurath to read Claude Safe Storage when macOS asks, then try dictation again.') }
  const key = pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1')
  const cookies = new Map<string, string>()
  try {
    for (const row of rows) {
      let value = row.value
      if (!value) {
        const encrypted = Buffer.from(row.encrypted_value)
        if (encrypted.subarray(0, 3).toString() !== 'v10') throw new Error('Unsupported cookie format')
        const decipher = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, 32))
        let plain = Buffer.concat([decipher.update(encrypted.subarray(3)), decipher.final()])
        if (version >= 24) {
          if (!plain.subarray(0, 32).equals(createHash('sha256').update(row.host_key).digest())) throw new Error('Cookie host mismatch')
          plain = plain.subarray(32)
        }
        value = plain.toString('utf8')
      }
      if (/[\r\n;]/.test(value)) throw new Error('Invalid cookie')
      cookies.set(row.name, value)
    }
  } catch { throw new Error('Could not read this Claude login format. Open Claude Desktop and sign in again.') }
  finally { key.fill(0) }
  const org = cookies.get('lastActiveOrg')
  return { cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; '), org: org && /^[a-f0-9-]{36}$/i.test(org) ? org : undefined }
}

interface Stream {
  id: string
  ws: WebSocket | null
  text: string
  interim: string
  error: string | null
  phase: DictationState['phase']
  touched: number
  started: number
  timer: ReturnType<typeof setInterval> | null
  finish: (() => void) | null
}

export class Dictation {
  private current: Stream | null = null

  async start(): Promise<DictationState> {
    if (this.current && !['done', 'error'].includes(this.current.phase)) throw new Error('Dictation is already active in another message box.')
    const stream: Stream = { id: randomUUID(), ws: null, text: '', interim: '', error: null, phase: 'connecting', touched: Date.now(), started: Date.now(), timer: null, finish: null }
    this.current = stream
    try {
      const login = await claudeLogin()
      if (this.current !== stream || stream.phase !== 'connecting') throw new Error('Dictation was cancelled.')
      const url = new URL('wss://claude.ai/api/ws/speech_to_text/voice_stream')
      url.search = new URLSearchParams({ encoding: 'linear16', sample_rate: '16000', channels: '1', endpointing_ms: '300', utterance_end_ms: '1000', language: 'en', use_conversation_engine: 'true', stt_provider: 'deepgram-nova3', client_platform: 'desktop_app', ...(login.org ? { organization_uuid: login.org } : {}) }).toString()
      const ws = new WebSocket(url, { headers: { Cookie: login.cookie, Origin: 'https://claude.ai' } })
      stream.ws = ws
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => { fail('Claude dictation took too long to connect. Try again.'); ws.close() }, 15_000)
        const fail = (message: string) => {
          clearTimeout(timeout)
          this.fail(stream, message)
          reject(new Error(message))
        }
        ws.onopen = () => {
          clearTimeout(timeout)
          if (stream.phase !== 'connecting') { ws.close(); reject(new Error('Dictation was cancelled.')); return }
          stream.phase = 'recording'
          stream.touched = Date.now()
          resolve()
        }
        ws.onmessage = (event) => {
          if (typeof event.data !== 'string' || stream.phase === 'done' || stream.phase === 'error') return
          let frame: { type?: string; data?: string }
          try { frame = JSON.parse(event.data) } catch { return }
          if ((frame.type === 'TranscriptText' || frame.type === 'TranscriptInterim') && typeof frame.data === 'string') stream.interim = frame.data
          else if (frame.type === 'TranscriptEndpoint') this.commit(stream)
          else if (frame.type === 'TranscriptError' || frame.type === 'error') fail('Claude could not transcribe this recording. Your received words were kept; try again.')
        }
        ws.onerror = () => fail('Claude dictation could not connect or lost its connection. Check your connection and Claude Desktop login, then try again.')
        ws.onclose = () => {
          clearTimeout(timeout)
          if (stream.phase === 'connecting') { fail('Claude declined the dictation connection. Open Claude Desktop and check that its mic works, then try again.'); return }
          if (stream.phase === 'recording') this.fail(stream, 'Claude dictation disconnected. Your received words were kept; try again.')
          if (stream.phase === 'stopping') { this.commit(stream); stream.phase = 'done' }
          this.cleanup(stream)
          stream.finish?.()
        }
      })
      stream.timer = setInterval(() => {
        if (Date.now() - stream.touched > 12_000 || Date.now() - stream.started > 600_000) {
          this.fail(stream, 'Dictation stopped after inactivity or its ten-minute limit. Your received words were kept.')
        } else if (stream.phase === 'recording' && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'KeepAlive' }))
      }, 4000)
      stream.timer.unref()
      return this.snapshot(stream)
    } catch (error) {
      this.fail(stream, error instanceof Error ? error.message : 'Could not start Claude dictation.')
      throw new Error(stream.error ?? 'Could not start Claude dictation.')
    }
  }

  write(id: string, audio: Uint8Array): void {
    const stream = this.get(id)
    if (stream.phase !== 'recording' || stream.ws?.readyState !== WebSocket.OPEN) throw new Error(stream.error ?? 'Dictation is no longer recording.')
    if (!(audio instanceof Uint8Array) || audio.byteLength > 64_000 || audio.byteLength % 2) throw new Error('Invalid dictation audio frame.')
    if (stream.ws.bufferedAmount > 640_000) { this.fail(stream, 'The dictation connection fell behind. Your received words were kept; try again.'); throw new Error(stream.error!) }
    stream.touched = Date.now()
    stream.ws.send(audio)
  }

  read(id: string): DictationState { return this.snapshot(this.get(id)) }

  async stop(id: string): Promise<DictationState> {
    const stream = this.get(id)
    if (stream.phase !== 'recording') return this.snapshot(stream)
    stream.phase = 'stopping'
    this.cleanup(stream)
    await new Promise<void>((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        stream.finish = null
        this.commit(stream)
        if (stream.phase !== 'error') stream.phase = 'done'
        stream.ws?.close()
        resolve()
      }
      const timeout = setTimeout(finish, 2000)
      stream.finish = finish
      try { stream.ws?.send(JSON.stringify({ type: 'CloseStream' })) } catch { finish() }
    })
    return this.snapshot(stream)
  }

  cancel(id: string): void {
    const stream = this.get(id)
    stream.phase = 'done'
    stream.text = ''; stream.interim = ''
    this.cleanup(stream)
    stream.ws?.close()
    stream.finish?.()
  }

  private get(id: string): Stream {
    if (!this.current || this.current.id !== id) throw new Error('This dictation session has ended. Start the microphone again.')
    return this.current
  }
  private commit(stream: Stream): void {
    if (stream.interim.trim()) stream.text = [stream.text, stream.interim.trim()].filter(Boolean).join(' ')
    stream.interim = ''
  }
  private cleanup(stream: Stream): void { if (stream.timer) clearInterval(stream.timer); stream.timer = null }
  private fail(stream: Stream, message: string): void {
    if (stream.phase === 'done' || stream.phase === 'error') return
    this.commit(stream); stream.error = message; stream.phase = 'error'
    this.cleanup(stream); stream.ws?.close(); stream.finish?.()
  }
  private snapshot(stream: Stream): DictationState {
    return { id: stream.id, phase: stream.phase, text: [stream.text, stream.interim].filter(Boolean).join(' '), error: stream.error }
  }
}
