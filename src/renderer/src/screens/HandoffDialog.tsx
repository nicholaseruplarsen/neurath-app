import { useEffect } from 'react'
import { Icon } from '@/components/icons'
import { Avatar, Button, Mono } from '@/components/ui'
import { conversation } from '@/data/fixtures'

export function HandoffDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="scrim" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="handoff-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="handoff-title" className="dialog-title">
          Take over this session?
        </h2>
        <p className="dialog-lead">
          A session has exactly one execution owner. Taking over pauses Codex after its current tool call and makes you the owner until
          you hand it back.
        </p>

        <div className="handoff">
          <div className="handoff-party">
            <Avatar who="codex" size={36} />
            <div>
              <div className="handoff-name">Codex</div>
              <div className="muted small">current owner</div>
            </div>
          </div>
          <Icon name="chevronRight" size={18} className="handoff-arrow" />
          <div className="handoff-party">
            <Avatar who="owner" size={36} />
            <div>
              <div className="handoff-name">You</div>
              <div className="muted small">new owner</div>
            </div>
          </div>
        </div>

        <ul className="dialog-facts">
          <li>
            <Icon name="pause" size={14} />
            <span>Codex finishes its running command (<Mono>r-048</Mono>, step 3.1k) and then waits.</span>
          </li>
          <li>
            <Icon name="alert" size={14} />
            <span>The undelivered assignment <Mono>ISS-19</Mono> is not resent automatically.</span>
          </li>
          <li>
            <Icon name="check" size={14} />
            <span>The handoff is recorded on <Mono>{conversation.harnessRecord}</Mono> and shown to Claude.</span>
          </li>
        </ul>

        <div className="dialog-actions">
          <Button variant="ghost" onClick={onClose}>
            Keep reading
          </Button>
          <Button variant="primary" onClick={onClose}>
            Take over
          </Button>
        </div>
      </div>
    </div>
  )
}
