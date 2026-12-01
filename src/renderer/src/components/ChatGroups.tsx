import { useState, type CSSProperties, type DragEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { SessionPanel } from '@/components/SessionPanel'
import { SplitDivider } from '@/components/SplitDivider'
import { usePersistentState } from '@/data/persist'
import { useSessionNamed } from '@/data/sessions'
import { openFloatingChat } from '@/data/floating-chat'
import { ipcMessage, openInCentre } from '@/data/task-links'
import { MAIN_LEAF, closeLeaf, dropChat, groupsKey, layoutGroups, readChatDrag, setShare, useChatDragging, validTree, zoneAt, type ChatRef, type GroupNode, type Zone } from '@/data/chat-groups'

export function ChatGroups({ screen, main, onResize, onMainDrop }: {
  screen: string
  main: ReactNode
  onResize?: (e: ReactPointerEvent) => void
  onMainDrop?: (chat: ChatRef) => boolean
}) {
  const [saved, setTree] = usePersistentState<GroupNode>(groupsKey(screen), MAIN_LEAF)
  const tree = validTree(saved)
  const dragging = useChatDragging()
  const { leaves, splits } = layoutGroups(tree)
  const single = leaves.length === 1
  const drop = (target: string, zone: Zone, e: DragEvent) => {
    const got = readChatDrag(e)
    if (!got) return
    if (target === 'main' && zone === 'center' && !got.pane && onMainDrop?.(got.chat)) return setTree((t) => closeLeaf(validTree(t), 'main'))
    setTree((t) => dropChat(validTree(t), target, zone, got.chat, got.pane))
  }
  return (
    <div className={`cg${single ? ' is-single' : ''}`} data-dragging={dragging || undefined}>
      {leaves.map(({ leaf, box }) => (
        <Pane key={leaf.key} box={box} paneKey={leaf.key} dragging={dragging} onDrop={drop} split={!single}>
          {leaf.chat ? (
            <GroupChat chat={leaf.chat} paneKey={leaf.key} onClose={() => setTree((t) => closeLeaf(validTree(t), leaf.key))} />
          ) : (
            main
          )}
        </Pane>
      ))}
      {splits.map(({ split, box }) => (
        <div key={split.key} className={`cg-split is-${split.dir}`} style={{ ...boxStyle(box), '--cg-share': `${split.share * 100}%` } as CSSProperties}>
          <SplitDivider
            stacked={split.dir === 'col'}
            label="Resize the chat panes"
            onResize={(d) => setTree((t) => setShare(validTree(t), split.key, d === null ? 0.5 : Math.min(0.85, Math.max(0.15, split.share + d))))}
          />
        </div>
      ))}
      {onResize && <div className="hxl-resize" role="separator" aria-orientation="vertical" aria-label="Resize the chat" onPointerDown={onResize} />}
    </div>
  )
}

const boxStyle = (b: { x: number; y: number; w: number; h: number }): CSSProperties => ({ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` })

const ZONE_WORD: Record<Zone, string> = { left: 'Split left', right: 'Split right', top: 'Split up', bottom: 'Split down', center: 'Open here' }

function Pane({ box, paneKey, dragging, onDrop, split, children }: { box: { x: number; y: number; w: number; h: number }; paneKey: string; dragging: boolean; onDrop: (key: string, zone: Zone, e: DragEvent) => void; split: boolean; children: ReactNode }) {
  const [zone, setZone] = useState<Zone | null>(null)
  return (
    <div className={`cg-pane${split ? ' is-split' : ''}`} style={boxStyle(box)} data-pane={paneKey}>
      {children}
      {dragging && (
        <div
          className="cg-drop"
          onDragOver={(e) => {
            e.preventDefault()
            e.dataTransfer.dropEffect = 'move'
            const z = zoneAt(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY)
            if (z !== zone) setZone(z)
          }}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setZone(null)}
          onDrop={(e) => {
            e.preventDefault()
            const z = zone ?? zoneAt(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY)
            setZone(null)
            onDrop(paneKey, z, e)
          }}
        >
          <div className={`cg-preview${zone ? ` at-${zone}` : ''}`} aria-hidden>
            {zone && <span>{ZONE_WORD[zone]}</span>}
          </div>
        </div>
      )}
    </div>
  )
}

function GroupChat({ chat, paneKey, onClose }: { chat: ChatRef; paneKey: string; onClose: () => void }) {
  const session = useSessionNamed(chat.provider, chat.id)
  const [error, setError] = useState<string | null>(null)
  const cwd = session?.cwd ?? chat.cwd ?? ''
  const openInChat = async () => {
    setError(null)
    try {
      await openInCentre(chat.id, cwd)
      window.location.hash = '/harness'
    } catch (e) {
      setError(ipcMessage(e))
    }
  }
  return (
    <div className="cg-chat">
      <SessionPanel
        provider={chat.provider}
        id={chat.id}
        title={session?.title ?? chat.title ?? 'Chat'}
        box={session?.box}
        cwd={cwd}
        onClose={onClose}
        closeTitle={paneKey === 'main' ? 'Close this chat and show this screen’s own again' : 'Close this pane'}
        onOpenChat={() => void openInChat()}
        openError={error}
        dragPane={paneKey}
        menuExtra={[
          { label: 'Open in Harness Chat', key: 'o', run: () => openInChat() },
          { label: 'Pop Out', key: 'p', run: () => openFloatingChat({ provider: chat.provider, id: chat.id }) },
          { label: paneKey === 'main' ? 'Show This Screen’s Chat' : 'Close Pane', key: 'w', separator: true, run: onClose }
        ]}
      />
    </div>
  )
}
