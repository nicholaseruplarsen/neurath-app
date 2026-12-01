export interface BoatBox {
  id: string
  name: string
  state: string
  vcpu: number
  memoryGB: number
}

export type BoatSync = { ok: true; boxes: BoatBox[] } | { ok: false; reason: string }
