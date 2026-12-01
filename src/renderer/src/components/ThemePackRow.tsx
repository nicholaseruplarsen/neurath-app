import { usePersistentState } from '@/data/persist'
import { usePolled } from '@/data/polled'
import { THEME_PACK_KEY, useThemePackError } from '@/data/theme-pack'
import { Row } from '@/components/SettingsControls'
import type { ThemePackSummary } from '../../../shared/themes'

const NONE_HINT = 'None yet: make a folder ~/.neurath/themes/<id>/ with a theme.json of token overrides (optionally theme.css and icons/<name>.svg).'
const SOME_HINT = 'Laid over the look above. Add your own as a folder in ~/.neurath/themes/ with a theme.json of token overrides, and optionally theme.css and icons (themes/README.md). It reloads when the window regains focus.'

export function ThemePackRow() {
  const [pack, setPack] = usePersistentState(THEME_PACK_KEY, '')
  const packs = usePolled<ThemePackSummary[]>('themes.list', () => window.neurath.call<ThemePackSummary[]>('themes.list'), 30_000)
  const problem = useThemePackError()
  const list = packs.value ?? []
  const why = packs.error ? `Theme packs couldn’t be listed: ${packs.error}` : !packs.loaded ? 'Listing theme packs' : null
  return (
    <Row label="Theme pack" htmlFor="settings-theme-pack" hint={problem ?? why ?? (list.length ? SOME_HINT : NONE_HINT)}>
      <select id="settings-theme-pack" className="input settings-select" value={pack} disabled={!!why} title={why ?? 'Theme pack'} onChange={(e) => setPack(e.target.value)}>
        <option value="">Default</option>
        {pack && !list.some((p) => p.id === pack) && <option value={pack}>{pack} (missing)</option>}
        {list.map((p) => (
          <option key={p.id} value={p.id} disabled={!!p.error} title={p.error ?? undefined}>
            {p.error ? `${p.name} (broken)` : p.name}
          </option>
        ))}
      </select>
    </Row>
  )
}
