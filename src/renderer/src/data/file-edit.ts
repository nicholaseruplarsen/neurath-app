import { useCallback, useEffect, useRef, type SetStateAction } from 'react'
import { usePersistentState } from './persist'

import { commitsNow, typed, type Edit } from './file-edit-core'

export type { Edit } from './file-edit-core'

export const IDLE_MS = 500

export function useBufferedEdit(key: string) {
  const [edit, setStored] = usePersistentState<Edit>(key, null)
  const live = useRef<Edit>(edit)
  const shown = useRef<Edit>(edit)
  const timer = useRef<number | undefined>(undefined)
  const keyRef = useRef(key)
  if (keyRef.current !== key) {
    keyRef.current = key
    live.current = edit
  }
  shown.current = edit
  if (timer.current === undefined) live.current = edit

  const flush = useCallback(() => {
    window.clearTimeout(timer.current)
    timer.current = undefined
    if (live.current !== shown.current) setStored(live.current)
  }, [setStored])

  const setEdit = useCallback(
    (v: SetStateAction<Edit>) => {
      window.clearTimeout(timer.current)
      timer.current = undefined
      const next = typeof v === 'function' ? v(live.current) : v
      live.current = next
      setStored(next)
    },
    [setStored]
  )

  const type = useCallback(
    (text: string, disk: string | undefined) => {
      const next = typed(live.current, text, disk)
      live.current = next
      window.clearTimeout(timer.current)
      if (commitsNow(shown.current, next)) {
        timer.current = undefined
        setStored(next)
        return
      }
      timer.current = window.setTimeout(flush, IDLE_MS)
    },
    [flush, setStored]
  )

  useEffect(() => flush, [key, flush])
  return { edit, live, setEdit, type, flush }
}
