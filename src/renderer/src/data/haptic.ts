let toggle: HTMLLabelElement | null = null

function iosSwitch(): HTMLLabelElement {
  if (toggle?.isConnected) return toggle
  const label = document.createElement('label')
  label.setAttribute('aria-hidden', 'true')
  label.style.cssText = 'position:fixed;left:-200px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden'
  const input = document.createElement('input')
  input.type = 'checkbox'
  input.setAttribute('switch', '')
  input.tabIndex = -1
  label.appendChild(input)
  document.body.appendChild(label)
  toggle = label
  return label
}

function vibrated(ms: number): boolean {
  if (typeof navigator.vibrate !== 'function') return false
  try {
    return navigator.vibrate(ms)
  } catch {
    return false
  }
}

const typingInField = (a: Element | null): boolean => a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || (a instanceof HTMLElement && a.isContentEditable)

export function haptic(ms = 10): void {
  if (vibrated(ms)) return
  if (!/iPhone|iPad/.test(navigator.userAgent)) return
  if (typingInField(document.activeElement)) return
  iosSwitch().click()
}
