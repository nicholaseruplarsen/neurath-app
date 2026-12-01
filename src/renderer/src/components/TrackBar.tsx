import { askName, menuError } from '@/data/menu'
import { when } from '@/data/platform'
import { reopenTrack, useTrackList } from '@/data/tracks'
import type { TrackRecord, ValidatorVerdict } from '../../../shared/tracks'

const STATE_LABEL = { open: 'Open', saturated: 'Saturated', reopened: 'Reopened' } as const
const STATE_HINT = {
  open: 'Still being researched. It becomes saturated when the internal and external validators both say so.',
  saturated: 'The internal and external validators agree there is nothing more to learn here. Reopen it with a reason when that changes.',
  reopened: 'Reopened after being saturated. Both validators have to agree again.'
} as const

export function TrackBar({ id, record: given, onChange }: { id: string; record?: TrackRecord; onChange?: () => void }) {
  const list = useTrackList()
  const record = given ?? list.value?.find((t) => t.id === id)?.record
  if (!record) return list.error ? <p className="tk-bar muted">Track state unavailable: {list.error}</p> : null
  const s = record.state
  const reopen = () =>
    askName({
      title: 'Reopen this track?',
      value: '',
      note: 'Say what reopens it: a new idea, result or doubt. Both validators then have to agree again.',
      save: async (why) => {
        if (!why.trim()) throw new Error('Say why, in a few words')
        try {
          await reopenTrack(id, why.trim())
          await list.reload()
          onChange?.()
        } catch (e) {
          menuError(e)
        }
      }
    })
  return (
    <div className="tk-bar" aria-label="Track state">
      <span className={`tk-state is-${s}`} title={STATE_HINT[s]}>
        {STATE_LABEL[s]}
      </span>
      {record.since && (
        <span className="muted" title={record.reason ?? undefined}>
          since {when(record.since)}
          {record.by ? ` · ${record.by}` : ''}
        </span>
      )}
      <Validator name="Internal" v={record.validators.internal} how="The track’s lead gives this with tracks.validate after checking what is left to learn." />
      <Validator name="External" v={record.validators.external} how="The research-quality judge gives this after an adversarial audit of the track." />
      <button type="button" className="btn btn-ghost btn-sm tk-reopen" disabled={s !== 'saturated'} title={s === 'saturated' ? 'Reopen the track with a reason' : 'Only a saturated track can be reopened'} onClick={reopen}>
        Reopen…
      </button>
    </div>
  )
}

function Validator({ name, v, how }: { name: string; v: ValidatorVerdict | null; how: string }) {
  const text = v ? `${v.verdict === 'saturated' ? 'saturated' : 'not saturated'}` : 'no verdict'
  return (
    <span className={`tk-validator is-${v?.verdict ?? 'none'}`} title={v ? `${name} validator, ${v.by}, ${when(v.at)}:\n${v.note}` : `${name} validator: no verdict yet. ${how}`}>
      {name}: {text}
    </span>
  )
}
