import { useEffect } from 'react'
import { Icon } from '@/components/icons'
import '@/styles/phone-screens.css'

export function PhoneBack({ label, onBack }: { label: string; onBack: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && onBack()
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onBack])
  return (
    <button type="button" className="ph-backbar" data-action="local" onClick={onBack}>
      <Icon name="chevronLeft" size={20} />
      <span>{label}</span>
    </button>
  )
}
