import { useEffect, useState } from 'react'
import { phoneBuild } from '@/data/phone'

type Plugin = unknown
const KATEX_OPTS = { throwOnError: false, trust: false, strict: 'ignore', output: 'htmlAndMathml' }
let katex: Plugin | null = null
let highlight: Plugin | null = null
let mathLoad: Promise<void> | null = null
let codeLoad: Promise<void> | null = null
let version = 0
const listeners = new Set<() => void>()
const changed = () => {
  version++
  for (const l of listeners) l()
}

export const needsMath = (text: string): boolean => /\$|\\\(|\\\[|\\begin\{/.test(text)
export const needsCode = (text: string): boolean => text.includes('```') || text.includes('~~~')

function loadMath(): Promise<void> {
  return (mathLoad ??= Promise.all([import('rehype-katex'), import('katex/dist/katex.min.css')])
    .then(([m]) => { katex = m.default; changed() })
    .catch((e) => { mathLoad = null; console.warn('KaTeX not loaded:', e) }))
}
function loadCode(): Promise<void> {
  return (codeLoad ??= import('rehype-highlight')
    .then((m) => { highlight = m.default; changed() })
    .catch((e) => { codeLoad = null; console.warn('highlight.js not loaded:', e) }))
}

if (!phoneBuild) {
  void loadMath()
  void loadCode()
}

export function loadedRehype(): unknown[] {
  const out: unknown[] = []
  if (katex) out.push([katex, KATEX_OPTS])
  if (highlight) out.push([highlight, { detect: false }])
  return out
}

export function useMdPlugins(text: string): number {
  const [v, setV] = useState(version)
  const math = needsMath(text) && !katex
  const code = needsCode(text) && !highlight
  useEffect(() => {
    const on = () => setV(version)
    listeners.add(on)
    if (math) void loadMath()
    if (code) void loadCode()
    if (version !== v) on()
    return () => void listeners.delete(on)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [math, code])
  return v
}
