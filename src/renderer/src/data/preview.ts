import { useEffect, useState } from 'react'
import type { Preview } from '../../../shared/preview'

export function usePreview(): Preview | null {
  const [preview, setPreview] = useState<Preview | null>(null)
  useEffect(() => {
    let alive = true
    const set = (p: Preview | null) => alive && setPreview(p)
    window.neurath.preview.state().then(set, () => undefined)
    const off = window.neurath.preview.onChange(set)
    return () => {
      alive = false
      off()
    }
  }, [])
  return preview
}
