import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, watch, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'
import { joinProfiles, type CpuProfile } from '../shared/cpuprofile'
import { heapSnapshotsOnRequest } from './heap-snapshot'

const PINS = join(homedir(), '.neurath', 'journal', 'pins')
const INTERVAL_US = 10_000
const PIECE_MS = 15_000
const KEEP_MS = 30_000
const KEEP_FILES = 10
const REQUEST = 'want-window-profile'

export function profileWindow(win: BrowserWindow): void {
  heapSnapshotsOnRequest(win)
  const wc = win.webContents
  const dbg = wc.debugger
  let pieces: CpuProfile[] = []
  let running = false
  let attached = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let chain: Promise<unknown> = Promise.resolve()
  const queue = <T>(fn: () => Promise<T>): Promise<T | undefined> => {
    const p = chain.then(fn, fn).catch((e) => {
      console.warn('[neurath] window profiler:', e instanceof Error ? e.message : e)
      return undefined
    })
    chain = p
    return p
  }

  const attach = async (): Promise<boolean> => {
    if (attached) return true
    if (wc.isDestroyed()) return false
    try {
      if (!dbg.isAttached()) dbg.attach('1.3')
      await dbg.sendCommand('Profiler.enable')
      await dbg.sendCommand('Profiler.setSamplingInterval', { interval: INTERVAL_US })
      attached = true
    } catch (e) {
      console.warn('[neurath] window profiler: cannot attach:', e instanceof Error ? e.message : e)
    }
    return attached
  }

  const stopPiece = async (): Promise<void> => {
    if (!running) return
    running = false
    const { profile } = (await dbg.sendCommand('Profiler.stop')) as { profile: CpuProfile }
    const cut = profile.endTime - KEEP_MS * 1000
    pieces = [...pieces, profile].filter((p) => p.endTime >= cut).slice(-2)
  }

  const startPiece = async (): Promise<void> => {
    if (running || !win.isFocused() || !(await attach())) return
    await dbg.sendCommand('Profiler.start')
    running = true
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void queue(roll), PIECE_MS)
  }

  const roll = async (): Promise<void> => {
    await stopPiece()
    await startPiece()
  }

  const pin = async (): Promise<void> => {
    await stopPiece()
    const last = pieces[pieces.length - 1]
    const joined = last ? joinProfiles(pieces, last.endTime - KEEP_MS * 1000) : null
    await startPiece()
    if (!joined) return
    mkdirSync(PINS, { recursive: true })
    writeFileSync(join(PINS, `window-${new Date().toISOString().replace(/[:.]/g, '-')}.cpuprofile`), JSON.stringify(joined))
    const profiles = readdirSync(PINS).filter((f) => f.endsWith('.cpuprofile')).flatMap((f) => {
      try {
        return [{ path: join(PINS, f), at: statSync(join(PINS, f)).mtimeMs }]
      } catch {
        return []
      }
    })
    for (const f of profiles.sort((a, b) => b.at - a.at).slice(KEEP_FILES))
      try {
        unlinkSync(f.path)
      } catch {}
  }

  mkdirSync(PINS, { recursive: true })
  const watcher = watch(PINS, (_kind, name) => {
    if (name !== REQUEST || !existsSync(join(PINS, REQUEST))) return
    try {
      unlinkSync(join(PINS, REQUEST))
    } catch {}
    void queue(pin)
  })
  win.on('closed', () => watcher.close())
  win.on('focus', () => void queue(startPiece))
  win.on('blur', () => void queue(stopPiece))
  wc.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && !input.isAutoRepeat && input.shift && !input.alt && (input.meta || input.control) && input.key.toLowerCase() === 'l') void queue(pin)
  })
  dbg.on('detach', () => {
    attached = false
    running = false
  })
  wc.on('did-finish-load', () =>
    void queue(async () => {
      running = false
      pieces = []
      await startPiece()
    })
  )
  win.on('closed', () => {
    if (timer) clearTimeout(timer)
  })
}
