import { useEffect, useState } from 'react'
import type { ClaudeIcons } from '../../../shared/projects'
import { phoneBuild } from '@/data/phone'

export const CLAUDE_ICON_FAMILY = 'Neurath Claude Icons'

let loading: Promise<Record<string, number> | null> | null = null

function load(): Promise<Record<string, number> | null> {
  loading ??= window.neurath
    .call<ClaudeIcons | null>('projects.icons')
    .then(async (icons) => {
      if (!icons) return null
      const bytes = Uint8Array.from(atob(icons.font), (c) => c.charCodeAt(0))
      const face = new FontFace(CLAUDE_ICON_FAMILY, bytes, { weight: '400 700' })
      await face.load()
      document.fonts.add(face)
      return icons.codepoints
    })
    .catch(() => null)
  return loading
}

let faceCss: Promise<string> | null = null
export function claudeIconFontFace(): Promise<string> {
  faceCss ??= window.neurath
    .call<ClaudeIcons | null>('projects.icons')
    .then((icons) => (icons ? `@font-face { font-family: "${CLAUDE_ICON_FAMILY}"; font-weight: 400 700; src: url("data:application/octet-stream;base64,${icons.font}"); }` : ''))
    .catch(() => {
      faceCss = null
      return ''
    })
  return faceCss
}

export function useClaudeIcons(): Record<string, number> | null {
  const [codepoints, setCodepoints] = useState<Record<string, number> | null>(null)
  useEffect(() => {
    let alive = true
    if (!phoneBuild) load().then((c) => alive && setCodepoints(c))
    return () => {
      alive = false
    }
  }, [])
  return codepoints
}
