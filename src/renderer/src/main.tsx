import './safe-mode'
import './data/browser-bridge'
import './data/loop-guard'
import { StrictMode, useEffect, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/source-serif-4'
import '@fontsource-variable/geist-mono'
import './styles/tokens.css'
import './styles/app.css'
import './styles/scrollbars.css'
import './data/scrollbars'
import './data/trace-frames'
import './data/chat-open'
import './data/beat'
import './data/still-motion'
import { Root } from './Root'

document.documentElement.dataset.platform = window.neurath.platform

const RELOADED = 'neurath.renderErrorReload'
let started = false
let gen = 0
const remounts: number[] = []

function Started({ children }: { children: ReactNode }): ReactNode {
  useEffect(() => {
    started = true
  }, [])
  return children
}

function tellMirror(error: unknown, componentStack?: string): void {
  const e = error instanceof Error ? error : null
  import.meta.hot?.send('neurath:render-error', { message: e ? `${e.name}: ${e.message}` : String(error), stack: e?.stack ?? '', componentStack: componentStack ?? '' })
}

const hot = import.meta.hot
const reused = hot?.data.root as ReturnType<typeof createRoot> | undefined
const root = reused ?? createRoot(document.getElementById('root')!, {
  onCaughtError(error, info) {
    tellMirror(error, info.componentStack)
    console.error(error)
  },
  onUncaughtError(error, info) {
    tellMirror(error, info.componentStack)
    const message = error instanceof Error ? error.message : String(error)
    if (started) {
      const now = Date.now()
      while (remounts.length && now - remounts[0] > 60_000) remounts.shift()
      if (remounts.length < 3) {
        remounts.push(now)
        console.warn('Render error after the app started (a hot reload, most likely); remounting the app:', error)
        window.dispatchEvent(new CustomEvent('neurath:remount', { detail: 'app' }))
        setTimeout(mount, 300 * 2 ** (remounts.length - 1))
        return
      }
      if (now - Number(sessionStorage.getItem(RELOADED) || 0) > 120_000) {
        sessionStorage.setItem(RELOADED, String(now))
        sessionStorage.setItem('neurath.loadWhy', 'render-error')
        console.warn('Render error still there after remounting; reloading once:', message)
        setTimeout(() => location.reload(), 500)
        return
      }
    }
    reportError(error)
  }
})

function mount(): void {
  root.render(
    <StrictMode key={gen++}>
      <Started>
        <Root />
      </Started>
    </StrictMode>
  )
}
if (hot) hot.data.root = root
if (!reused) mount()
