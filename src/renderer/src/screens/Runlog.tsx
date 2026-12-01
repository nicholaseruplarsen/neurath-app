import { useEffect, useRef, useState } from 'react'
import { Icon } from '@/components/icons'
import { Button, Mono } from '@/components/ui'
import { everyVisible } from '@/data/visible'
import { RUNLOG_SIDEBAR_RIGHT_CSS, installRunlogMemory, setRunlogTheme } from '@/data/runlog-memory'
import type { Theme } from '@/data/theme'
import { RUNLOG_PARTITION, type RunlogStatus } from '../../../shared/runlog'

const RUNLOG_PAGES = ['/app/#/graph', '/trax/', '/']

export function Runlog({ theme, side = 'left', onAddress }: { theme: Theme; side?: 'left' | 'right'; onAddress?: (url: string) => void }) {
  const [status, setStatus] = useState<RunlogStatus | null>(null)
  const view = useRef<Electron.WebviewTag | null>(null)
  const [noUi, setNoUi] = useState(false)
  const [stage, setStage] = useState(0)
  const atRoot = stage
  const stageNow = useRef(stage)
  stageNow.current = stage
  useEffect(() => {
    if (!noUi) return
    const t = setTimeout(() => {
      setStage(0)
      setNoUi(false)
    }, 30_000)
    return () => clearTimeout(t)
  }, [noUi])

  useEffect(() => {
    if (status?.reachable) return
    let alive = true
    const check = () => window.neurath.runlog.status().then((s) => alive && setStatus(s))
    if (!status) check()
    const stop = everyVisible(check, 3000)
    return () => {
      alive = false
      stop()
    }
  }, [status, noUi, atRoot])

  useEffect(() => {
    const el = view.current
    if (!el || !status?.reachable) return
    const onFail = (e: Electron.DidFailLoadEvent) => {
      if (e.isMainFrame && e.errorCode !== -3) setStatus({ reachable: false, url: status.url, error: e.errorDescription })
    }
    el.addEventListener('did-fail-load', onFail)
    return () => {
      el.removeEventListener('did-fail-load', onFail)
    }
  }, [status, noUi, atRoot])

  const addressNow = useRef(onAddress)
  addressNow.current = onAddress
  useEffect(() => {
    const el = view.current
    if (!el || !status?.reachable) return
    const onNav = (e: { url: string; isMainFrame?: boolean; httpResponseCode?: number }) => {
      if (e.isMainFrame === false) return
      if (e.httpResponseCode === 404) {
        if (stageNow.current < RUNLOG_PAGES.length - 1) setStage(stageNow.current + 1)
        else setNoUi(true)
      }
      addressNow.current?.(e.url)
    }
    el.addEventListener('did-navigate', onNav)
    el.addEventListener('did-navigate-in-page', onNav)
    return () => {
      el.removeEventListener('did-navigate', onNav)
      el.removeEventListener('did-navigate-in-page', onNav)
    }
  }, [status, noUi, atRoot])

  const [busy, setBusy] = useState(false)
  const reconnect = async () => {
    if (busy) return
    setBusy(true)
    try {
      setStatus(await window.neurath.call<RunlogStatus>('runlog.reconnect'))
    } catch (e) {
      setStatus({ reachable: false, url: status?.url ?? '', error: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  const ready = useRef(false)
  const themeNow = useRef(theme)
  themeNow.current = theme
  const syncTheme = (el: Electron.WebviewTag) => {
    el.executeJavaScript(`(${setRunlogTheme.toString()})(${JSON.stringify(themeNow.current)})`).catch(() => undefined)
  }
  const sideNow = useRef(side)
  sideNow.current = side
  const sideCss = useRef<string | null>(null)
  const syncSide = (el: Electron.WebviewTag) => {
    const key = sideCss.current
    sideCss.current = null
    if (key) el.removeInsertedCSS(key).catch(() => undefined)
    if (sideNow.current === 'left') el.insertCSS(RUNLOG_SIDEBAR_RIGHT_CSS).then((k) => (sideCss.current = k), () => undefined)
  }
  useEffect(() => {
    const el = view.current
    if (!el || !status?.reachable) return
    ready.current = false
    const onReady = () => {
      ready.current = true
      el.executeJavaScript(`(${installRunlogMemory.toString()})()`).catch(() => undefined)
      syncTheme(el)
      sideCss.current = null
      syncSide(el)
    }
    el.addEventListener('dom-ready', onReady)
    return () => {
      el.removeEventListener('dom-ready', onReady)
    }
  }, [status, noUi, atRoot])
  useEffect(() => {
    if (view.current && ready.current) syncTheme(view.current)
  }, [theme])
  useEffect(() => {
    if (view.current && ready.current) syncSide(view.current)
  }, [side])

  return (
    <div className="screen screen-runlog" data-source="runlog" data-state={status ? (status.reachable ? 'live' : 'offline') : 'connecting'}>
      {status?.reachable && noUi && (
        <div className="tk-placeholder" role="status" data-state="no-ui">
          <Icon name="flask" size={22} />
          <h2>Runlog’s view is on its way</h2>
          <p className="muted">Platform is building it into the research platform. It will show here by itself once it is ready.</p>
          <p className="muted">Until then: the research orchestrator’s chat is beside this pane, the gauge button above shows theories and calibration, and Notes holds every research direction.</p>
          <Button small onClick={() => (window.location.hash = '/notes')}>
            Open Notes
          </Button>
        </div>
      )}
      {status?.reachable && !noUi && <webview ref={view} className="tk-webview" key={stage} src={`${status.url}${RUNLOG_PAGES[stage]}`} partition={RUNLOG_PARTITION} />}
      {status && !status.reachable && (
        <div className="tk-offline" role="status">
          <p>
            Runlog is not reachable at <Mono>{status.url}</Mono> ({status.error}).
          </p>
          <p className="muted small">
            It runs on devbox and reaches this Mac through an ssh tunnel. Reconnect reopens that tunnel and checks again; this screen also opens it by itself as soon as it answers.
          </p>
          <div className="tk-offline-actions">
            <Button small variant="primary" onClick={() => void reconnect()}>
              {busy ? 'Reconnecting…' : 'Reconnect'}
            </Button>
            <Button small variant="ghost" onClick={() => (window.location.hash = '/runs')}>
              Open Runs instead
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
