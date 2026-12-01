import { useEffect } from 'react'
import { polledAnswer } from './polled'
import { everyVisible } from './visible'
import { untimedCall } from './journal'
import { openingLeft } from './opening'
import type { BoatSync } from '../../../shared/boat'

const load = () => untimedCall<BoatSync>('boat.sync')

export function useBoatSync(): void {
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const run = () => {
      clearTimeout(t)
      t = setTimeout(() => void polledAnswer('boat.sync', load).catch(() => undefined), openingLeft())
    }
    run()
    const stop = everyVisible(run, 10_000)
    return () => {
      stop()
      clearTimeout(t)
    }
  }, [])
}
