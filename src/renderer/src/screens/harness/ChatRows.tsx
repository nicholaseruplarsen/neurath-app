import { Profiler, memo, type ComponentProps, type ReactNode, type RefObject } from 'react'
import { Icon } from '@/components/icons'
import { useKeyboardUp } from '@/data/phone'
import type { ChatRow } from '@/data/chat-rows'
import { sameSegment } from '@/data/drawn'
import { journalRender } from '@/data/journal'
import { useLiveText } from '@/data/live-reply'
import type { Laid } from '@/data/plan'
import type { Segment } from '@/data/tool-runs'
import { Row } from '@/screens/Session'

export const DrawnSeg = memo(
  function DrawnSeg({ seg, render }: { seg: Segment<Laid<ChatRow>>; sig: string; render: (seg: Segment<Laid<ChatRow>>) => ReactNode }) {
    return <>{render(seg)}</>
  },
  (a, b) => a.sig === b.sig && sameSegment(a.seg, b.seg)
)

export function HideKeyboardButton({ box }: { box: RefObject<HTMLTextAreaElement | null> }) {
  if (!useKeyboardUp()) return null
  return (
    <button type="button" className="icon-btn hxl-kb-hide" data-action="local" aria-label="Hide the keyboard" title="Hide the keyboard (or drag the messages down)" onPointerDown={(e) => e.preventDefault()} onClick={() => box.current?.blur()}>
      <Icon name="chevronDown" size={16} />
    </button>
  )
}

export function LiveTextRow(props: Omit<ComponentProps<typeof Row>, 'item'>) {
  const text = useLiveText()
  return (
    <Profiler id="stream" onRender={journalRender}>
      <Row {...props} item={{ kind: 'message', role: 'assistant', time: null, text }} />
    </Profiler>
  )
}
