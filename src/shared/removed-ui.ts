// What a screen or component of a feature that isn't part of this release renders.
import { createElement } from 'react'

export function NotInRelease() {
  return createElement('div', { className: 'empty', style: { padding: 24, opacity: 0.7 } }, 'Not part of this release.')
}
