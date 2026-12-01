import { Icon } from '@/components/icons'
import { closeFloatingChat, type FloatTarget } from '@/data/floating-chat'
import { dockOrch, setOrchChat, useScreenOrch } from '@/data/screen-orch'
import '@/styles/orch-pill.css'

const mod = () => (navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+')

export function OrchPill({ running }: { running: boolean }) {
  const o = useScreenOrch()
  if (!o || o.docked) return null
  return (
    <button
      type="button"
      className="float-launch is-orch"
      data-action="ui.orchestratorChat"
      aria-label={`Open the ${o.name} chat`}
      title={`Message ${o.name}, this screen’s orchestrator, from a pop-up (${mod()}U). Its dock button puts it beside the screen.`}
      onClick={() => setOrchChat()}
    >
      <span className={`float-dot${running ? ' is-running' : ''}`} aria-hidden />
      <span>{o.name}</span>
      <kbd className="float-launch-key">{mod()}U</kbd>
    </button>
  )
}

export function DockButton({ target }: { target: FloatTarget | null }) {
  const o = useScreenOrch()
  if (!o || !o.scope || o.docked || target?.id !== o.id) return null
  const scope = o.scope
  return (
    <button
      type="button"
      className="icon-btn"
      data-action="ui.dockOrchestrator"
      aria-label="Dock beside the screen"
      title={`Put ${o.name}’s chat in the side pane beside this screen`}
      onClick={() => {
        dockOrch(scope, true)
        closeFloatingChat()
      }}
    >
      <Icon name="sidebar" size={13} />
    </button>
  )
}
