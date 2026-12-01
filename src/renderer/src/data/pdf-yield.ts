import { sliceAt } from './pdf-render'

type Sched = { isInputPending?: () => boolean }
const inputPending = () => Boolean((navigator as Navigator & { scheduling?: Sched }).scheduling?.isInputPending?.())

export function whenIdleWithoutInput(cont: () => void): void {
  if (!window.requestIdleCallback) return void requestAnimationFrame(() => cont())
  requestIdleCallback((d) => (sliceAt(inputPending(), d.didTimeout ? null : d.timeRemaining()) === 'run' ? cont() : whenIdleWithoutInput(cont)), { timeout: 200 })
}
