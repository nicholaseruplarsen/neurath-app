import { useEffect, useState } from 'react'
import { everyVisible } from '@/data/visible'

const POLL_MS = 1500
const first = new Map<string, number>()

export function inputsSuffix(base: number | undefined, stamp: number | null): string {
  return stamp !== null && base !== undefined && stamp > base ? `\0${stamp}` : ''
}

export function useTexInputs(file: string, machine?: string): string {
  const key = `${machine ?? 'mac'}:${file}`
  const [stamp, setStamp] = useState<number | null>(null)
  useEffect(() => {
    let alive = true
    const look = () => {
      if (document.hidden) return
      window.neurath.call<number>('tex.inputs', file, machine).then(
        (s) => {
          if (!alive) return
          if (!first.has(key)) first.set(key, s)
          setStamp(s)
        },
        () => undefined
      )
    }
    look()
    const stop = everyVisible(look, POLL_MS)
    return () => {
      alive = false
      stop()
    }
  }, [file, machine, key])
  return inputsSuffix(first.get(key), stamp)
}
