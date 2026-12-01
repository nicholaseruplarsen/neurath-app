import { Icon } from './icons'
import type { DictationControl } from '@/data/dictation'
import { COMPOSER } from '@/data/dictation-shortcut'

const shortcut = navigator.platform.startsWith('Mac') ? '⌘D' : 'Ctrl+D'

export function DictationButton({ dictation, disabledReason }: { dictation: DictationControl; disabledReason?: string | null }) {
  const { phase, start, stop, cancel } = dictation
  const label = phase === 'recording' ? 'Stop dictation' : phase === 'connecting' ? 'Connecting to Claude dictation…' : phase === 'stopping' ? 'Finishing dictation…' : 'Dictate with Claude'
  return <span className={`dictation-controls${phase === 'recording' ? ' is-recording' : ''}`}>
    <button type="button" className="icon-btn dictation-mic" aria-label={label} aria-keyshortcuts="Meta+D Control+D" aria-pressed={phase === 'recording'} disabled={phase === 'stopping' || phase === 'connecting' || !!disabledReason} title={disabledReason || `${label} (${shortcut})`} onClick={(event) => {
      if (phase !== 'recording') { void start(); return }
      const textarea = event.currentTarget.closest(COMPOSER)?.querySelector('textarea')
      void stop().then(() => { if (textarea?.isConnected) textarea.focus() })
    }}>
      <Icon name="microphone" size={18} />
    </button>
    {dictation.busy && <button type="button" className="icon-btn" aria-label="Cancel dictation" title="Cancel dictation (Escape)" onClick={cancel}><Icon name="close" size={14} /></button>}
  </span>
}

export function DictationNotice({ dictation }: { dictation: DictationControl }) {
  if (dictation.error) return <p className="dictation-notice small" role="alert">{dictation.error}</p>
  if (!dictation.busy) return null
  return <p className="dictation-notice small muted" role="status">{dictation.phase === 'recording' ? 'Listening. Stop the mic to review and send.' : dictation.phase === 'connecting' ? 'Connecting to Claude. Allow microphone or Keychain access if macOS asks.' : 'Finishing your last words…'}</p>
}
