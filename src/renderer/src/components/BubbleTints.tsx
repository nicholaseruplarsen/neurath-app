import { usePersistentState } from '@/data/persist'
import { useInbox, GROUP_OF_KEY } from '@/data/inbox'
import { BUBBLE_COLORS_KEY, BUBBLE_TINTS_KEY, BUBBLE_TINT_DEFAULTS_KEY, MY_TINT, bubbleGroups, defaultTintOf, factoryTint, tintOf, type BubbleColors, type BubbleTints } from '@/data/bubbles'

export function BubbleTints() {
  const inbox = useInbox()
  const [moved] = usePersistentState<Record<string, string>>(GROUP_OF_KEY, {})
  const [mode, setMode] = usePersistentState<BubbleColors>(BUBBLE_COLORS_KEY, 'mine')
  const [tints, setTints] = usePersistentState<BubbleTints>(BUBBLE_TINTS_KEY, {})
  const [saved, setSaved] = usePersistentState<BubbleTints>(BUBBLE_TINT_DEFAULTS_KEY, {})
  const groups = bubbleGroups(inbox, moved)
  const entries = [{ key: MY_TINT, name: 'You' }, ...groups.map((g) => ({ key: g, name: g }))]
  const pick = (key: string, value: string) => {
    setTints((t) => ({ ...t, [key]: value }))
    if (mode === 'off' || (key !== MY_TINT && mode !== 'group')) setMode(key === MY_TINT ? 'mine' : 'group')
  }
  const reset = (key: string) =>
    setTints((t) => {
      const { [key]: _, ...rest } = t
      return rest
    })
  const changed = entries.filter((e) => tintOf(tints, e.key, saved).toLowerCase() !== defaultTintOf(saved, e.key).toLowerCase())
  const saveAsDefaults = () => {
    const next: BubbleTints = {}
    for (const e of entries) {
      const c = tintOf(tints, e.key, saved)
      if (c.toLowerCase() !== factoryTint(e.key).toLowerCase()) next[e.key] = c
    }
    for (const [k, v] of Object.entries(saved)) if (!(k in next) && !entries.some((e) => e.key === k)) next[k] = v
    setSaved(next)
    setTints({})
  }
  const onFactory = !Object.keys(saved).length && !Object.keys(tints).length
  return (
    <div className="settings-row">
      <div className="settings-label">
        <span>Bubble color for each sender</span>
        <p className="settings-hint">Pick a color and chats update as you pick; picking a group’s color turns on Per group. ↺ puts one color back to your default. {inbox ? '' : 'Loading the groups…'}</p>
        <div className="bubble-tints">
          {entries.map((e) => {
            const color = tintOf(tints, e.key, saved)
            const def = defaultTintOf(saved, e.key)
            const differs = changed.includes(e)
            return (
              <div key={e.key} className="bubble-tint" title={`${e.name}: ${color}${differs ? ` (your default is ${def})` : ' (your default)'}`}>
                <input type="color" aria-label={`${e.name}’s bubble color`} value={color} onChange={(ev) => pick(e.key, ev.target.value)} />
                <span className="bubble-tint-name">{e.name}</span>
                <span className="bubble-tint-sample" style={{ background: `color-mix(in oklab, var(--bubble), ${color} var(--tint-share))` }} aria-hidden />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm bubble-tint-reset"
                  aria-label={`Reset ${e.name}’s color to your default`}
                  title={differs ? `Back to your default, ${def}` : 'Already your default'}
                  disabled={!differs}
                  onClick={() => reset(e.key)}
                >
                  ↺
                </button>
              </div>
            )
          })}
        </div>
        <div className="bubble-tints-foot">
          <button type="button" className="btn btn-ghost btn-sm" disabled={onFactory} title={onFactory ? 'Already the factory colors' : 'Every color back to the colors Neurath ships with, forgetting your defaults'} onClick={() => (setSaved({}), setTints({}))}>
            Reset to factory
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={!changed.length} title={changed.length ? 'Every color back to your defaults' : 'All colors are at your defaults'} onClick={() => setTints({})}>
            Reset to my defaults
          </button>
          <button type="button" className="btn btn-sm" disabled={!changed.length} title={changed.length ? 'Keep these colors as your defaults, which Reset returns to' : 'These colors are already your defaults'} onClick={saveAsDefaults}>
            Save as my defaults
          </button>
        </div>
      </div>
    </div>
  )
}
