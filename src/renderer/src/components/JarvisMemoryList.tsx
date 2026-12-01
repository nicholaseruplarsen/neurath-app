import { NOTE_LABEL, useJarvis } from '@/data/jarvis'
import { ago } from '@/data/inbox'

export function JarvisMemoryList() {
  const { value, error } = useJarvis()
  const notes = value?.memory ?? null
  if (!notes) return <p className="muted jm-state">{error ? `Can’t read Jarvis’s memory: ${error}` : 'Reading Jarvis’s memory…'}</p>
  if (!notes.length) return <p className="muted jm-state">Jarvis hasn’t remembered anything yet.</p>
  const sorted = [...notes].sort((a, b) => b.at.localeCompare(a.at))
  return (
    <div className="jm-list">
      <h3 className="jm-head muted">
        What Jarvis remembers · {notes.length} note{notes.length === 1 ? '' : 's'} · read-only
      </h3>
      <ol>
        {sorted.map((n) => (
          <li key={n.id} className="jm-note">
            <span className="jm-kind">{NOTE_LABEL[n.kind] ?? n.kind}</span>
            <span className="jm-text">{n.text}</span>
            <span className="jm-meta muted">
              <code>{n.id}</code> · <time dateTime={n.at} title={n.at}>{n.at.slice(0, 10)}, {ago(n.at)} ago</time>
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}
