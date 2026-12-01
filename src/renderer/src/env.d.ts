import type { NeurathApi } from '../../preload'

declare global {
  interface Window {
    neurath: NeurathApi
  }
}
