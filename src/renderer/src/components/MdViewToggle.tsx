import { useRef } from 'react'
import type { MdView } from '@/data/markdown-view'

const MD_VIEWS: { id: MdView; label: string; title: string }[] = [
  { id: 'preview', label: 'Preview', title: 'Show the file rendered: headings, lists, tables, code and images' },
  { id: 'markdown', label: 'Markdown', title: 'Show and edit the file’s Markdown source' }
]

export function MdViewToggle({ view, setView }: { view: MdView; setView: (v: MdView) => void }) {
  const viewButtons = useRef<Partial<Record<MdView, HTMLButtonElement | null>>>({})
  return (
    <div
      className="seg lf-md-seg"
      role="radiogroup"
      aria-label="Show as"
      onKeyDown={(e) => {
        const to = ({ ArrowLeft: 'preview', ArrowRight: 'markdown', Home: 'preview', End: 'markdown' } as Record<string, MdView>)[e.key]
        if (!to) return
        e.preventDefault()
        setView(to)
        viewButtons.current[to]?.focus()
      }}
    >
      {MD_VIEWS.map((v) => (
        <button
          key={v.id}
          ref={(el) => void (viewButtons.current[v.id] = el)}
          type="button"
          role="radio"
          aria-checked={v.id === view}
          tabIndex={v.id === view ? 0 : -1}
          className={v.id === view ? 'is-on' : undefined}
          title={v.title}
          onClick={() => setView(v.id)}
        >
          {v.label}
        </button>
      ))}
    </div>
  )
}
