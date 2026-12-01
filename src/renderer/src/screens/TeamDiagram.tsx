import { useRef, type MouseEvent, type PointerEvent } from 'react'
import { HarnessDiagram } from '@/components/HarnessDiagram'
import { DIAGRAM_VIEW_KEY, type DiagramMode } from '@/data/diagram'
import { openAgent } from '@/data/home'
import { openingChat } from '@/data/chat-open'
import { usePersistentState } from '@/data/persist'
import '@/styles/team-diagram.css'

const opensAsChat = (id: string | undefined): id is string => !!id && id !== 'you' && !id.startsWith('judge:')

export function TeamDiagram() {
  const [mode] = usePersistentState<DiagramMode>(DIAGRAM_VIEW_KEY, 'tree')
  const down = useRef<{ x: number; y: number } | null>(null)
  const onPointerDown = (e: PointerEvent) => {
    down.current = { x: e.clientX, y: e.clientY }
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-node]')?.dataset.node
    if (opensAsChat(id)) openingChat(id)
  }
  const onClickCapture = (e: MouseEvent) => {
    const at = down.current
    if (at && Math.hypot(e.clientX - at.x, e.clientY - at.y) > 6) return
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-node]')?.dataset.node
    if (!opensAsChat(id)) return
    e.preventDefault()
    e.stopPropagation()
    openAgent(id)
  }
  return (
    <div className="screen ph-screen ph-team" onPointerDownCapture={onPointerDown} onClickCapture={onClickCapture}>
      <h1 className="ph-screen-title">{mode === 'org' ? 'Organization' : 'Tree'}</h1>
      <HarnessDiagram pane="jarvis" placement="top" />
    </div>
  )
}
