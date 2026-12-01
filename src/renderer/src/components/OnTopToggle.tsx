import { useEffect, useState } from 'react'
import { Icon } from '@/components/icons'
import { floatWindowId } from '@/data/float-pins'

export function OnTopToggle() {
  const id = floatWindowId()
  const api = window.neurath.float
  const [on, setOn] = useState(false)
  useEffect(() => {
    if (id && api?.isOnTop) void api.isOnTop(id).then(setOn)
  }, [id, api])
  if (!id || !api?.onTop) return null
  return (
    <button
      type="button"
      className={`icon-btn${on ? ' is-on' : ''}`}
      data-action="ui.popOutOnTop"
      aria-label="Always on top"
      aria-pressed={on}
      title={on ? 'Always on top: on. Click to make it a normal window' : 'Always on top: keep this window above other windows'}
      onClick={() => void api.onTop(id).then(setOn)}
    >
      <Icon name="pin" size={13} />
    </button>
  )
}
