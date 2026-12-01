import { useEffect, useRef, useState } from 'react'
import { loadPersistent, updatePersistent } from './persist'
import { recordDictation, type DictationRecording } from './dictation-recorder'
import type { DictationState } from '../../../shared/dictation'
import { everyVisible } from './visible'

type Phase = 'idle' | 'connecting' | 'recording' | 'stopping'
interface Recording {
  key: string
  base: string
  painted: string
  id: string | null
  recorder: DictationRecording | null
  queue: Promise<void>
  pendingBytes: number
  stopPolling: (() => void) | null
  cancelled: boolean
  stopping: boolean
}
let owner: Recording | null = null
const plainError = (e: unknown) => (e instanceof Error ? e.message : 'Dictation failed. Try again.').replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export function useDictation(key: string) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState<string | null>(null)
  const recording = useRef<Recording | null>(null)
  const alive = useRef(true)
  const current = (r: Recording) => alive.current && recording.current === r && !r.cancelled
  const paint = (r: Recording, text: string) => {
    if (!current(r) || !text.trim()) return
    if (loadPersistent<string>(r.key, '') !== r.painted) {
      finish(r, 'The draft changed while dictating. Your edits were kept; start the mic again to continue.')
      return
    }
    r.painted = r.base + (r.base && !/\s$/.test(r.base) ? ' ' : '') + text
    updatePersistent<string>(r.key, '', r.painted)
  }
  const dispose = (r: Recording) => {
    r.cancelled = true
    r.stopPolling?.()
    r.recorder?.cancel()
    if (r.id) void window.neurath.call('dictation.cancel', r.id).catch(() => {})
    if (owner === r) owner = null
    if (recording.current === r) recording.current = null
  }
  const finish = (r: Recording, message?: string) => {
    if (!current(r)) return
    dispose(r)
    setPhase('idle'); setError(message ?? null)
  }
  const stop = async () => {
    const r = recording.current
    if (!r || r.stopping || r.cancelled) return
    r.stopping = true
    setPhase('stopping')
    r.stopPolling?.()
    try {
      await r.recorder?.stop()
      await r.queue
      if (!current(r)) return
      if (!r.id) { finish(r); return }
      const result = await window.neurath.call<DictationState>('dictation.stop', r.id)
      paint(r, result.text)
      finish(r, result.error ?? (!result.text.trim() ? 'No speech was received. Try the microphone again.' : undefined))
    } catch (e) { finish(r, plainError(e)) }
  }
  const start = async () => {
    if (recording.current) return
    if (owner) { setError('Stop dictation in the other message box first.'); return }
    const base = loadPersistent<string>(key, '')
    const r: Recording = { key, base, painted: base, id: null, recorder: null, queue: Promise.resolve(), pendingBytes: 0, stopPolling: null, cancelled: false, stopping: false }
    recording.current = r; owner = r
    setPhase('connecting'); setError(null)
    try {
      const recorder = await recordDictation((audio) => {
        if (!current(r) || !r.id) return
        r.pendingBytes += audio.byteLength
        if (r.pendingBytes > 640_000) { finish(r, 'The connection fell behind. Your received words were kept; try again.'); return }
        r.queue = r.queue.then(async () => {
          if (current(r)) await window.neurath.call('dictation.write', r.id, audio)
        }).catch((e) => finish(r, plainError(e))).finally(() => { r.pendingBytes -= audio.byteLength })
      }, () => { if (current(r)) void stop() })
      if (!current(r)) { recorder.cancel(); return }
      r.recorder = recorder
      const result = await window.neurath.call<DictationState>('dictation.start')
      r.id = result.id
      if (!current(r)) { void window.neurath.call('dictation.cancel', result.id).catch(() => {}); return }
      recorder.begin()
      setPhase('recording')
      let reading = false
      const poll = async () => {
        if (!current(r) || r.stopping || reading) return
        reading = true
        try {
          const result = await window.neurath.call<DictationState>('dictation.read', r.id)
          if (!current(r) || r.stopping) return
          paint(r, result.text)
          if (result.phase === 'error' || result.phase === 'done') finish(r, result.error ?? undefined)
        } catch (e) { finish(r, plainError(e)) } finally { reading = false }
      }
      r.stopPolling = everyVisible(() => void poll(), 150)
      void poll()
    } catch (e) { finish(r, plainError(e)) }
  }
  const cancel = () => {
    const r = recording.current
    if (!r) return
    updatePersistent<string>(r.key, '', (draft) => draft === r.painted ? r.base : draft)
    finish(r)
  }
  useEffect(() => {
    alive.current = true
    setPhase('idle'); setError(null)
    const leave = () => { const r = recording.current; if (r) dispose(r) }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && recording.current) { e.preventDefault(); e.stopImmediatePropagation(); cancel() }
    }
    window.addEventListener('keydown', escape, true)
    window.addEventListener('pagehide', leave)
    return () => {
      alive.current = false
      leave()
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('pagehide', leave)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return { phase, busy: phase !== 'idle', error, start, stop, cancel }
}
export type DictationControl = ReturnType<typeof useDictation>
