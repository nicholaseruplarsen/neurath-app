export type Slot<V> = { value: V | null; error: string | null; epoch: number; loading: boolean }

export const wants = <V>(slot: Slot<V> | undefined, epoch: number): boolean => !slot || (!slot.loading && slot.epoch < epoch)

export const started = <V>(slot: Slot<V> | undefined, epoch: number): Slot<V> => ({ value: slot?.value ?? null, error: slot?.error ?? null, epoch, loading: true })

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b)

export function settled<V>(slot: Slot<V>, reply: { value: V } | { error: string }): Slot<V> {
  if ('error' in reply) return { ...slot, loading: false, error: reply.error }
  if (same(slot.value, reply.value) && slot.error === null) return slot.loading ? { ...slot, loading: false } : slot
  return { ...slot, value: reply.value, error: null, loading: false }
}

export const replaced = <V>(slot: Slot<V> | undefined, value: V, epoch: number): Slot<V> => ({ value, error: null, epoch: slot?.epoch ?? epoch, loading: slot?.loading ?? false })
