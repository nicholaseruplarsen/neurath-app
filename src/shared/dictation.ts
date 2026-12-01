export interface DictationState {
  id: string
  phase: 'connecting' | 'recording' | 'stopping' | 'done' | 'error'
  text: string
  error: string | null
}
