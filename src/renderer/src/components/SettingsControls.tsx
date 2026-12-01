import { useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { step } from '@/data/roving-step'

export function Row({ label, hint, children, htmlFor }: { label: string; hint?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="settings-row">
      <div className="settings-label">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span>{label}</span>}
        {hint && <p className="settings-hint">{hint}</p>}
      </div>
      <div className="settings-control">{children}</div>
    </div>
  )
}

export function Switch({ on, label, onChange, disabled }: { on: boolean; label: string; onChange: (on: boolean) => void; disabled?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`settings-switch${on ? ' is-on' : ''}`}
      disabled={!!disabled}
      title={disabled ?? `${label}: ${on ? 'on' : 'off'}`}
      onClick={() => onChange(!on)}
    >
      <span className="settings-knob" />
    </button>
  )
}

export function Segmented<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const onKey = (e: ReactKeyboardEvent) => {
    const to = step(e.key, options.findIndex((o) => o.value === value), options.length, 'ArrowLeft', 'ArrowRight')
    if (to < 0) return
    e.preventDefault()
    onChange(options[to].value)
    refs.current[to]?.focus()
  }
  return (
    <div className="settings-seg" role="radiogroup" aria-label={label} onKeyDown={onKey}>
      {options.map((o, i) => (
        <button
          key={String(o.value)}
          ref={(el) => void (refs.current[i] = el)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          className={o.value === value ? 'is-selected' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
