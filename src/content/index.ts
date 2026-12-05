import { startChip } from './chip'

const FLAG = '__xthenticatorChip'
const w = globalThis as unknown as Record<string, unknown>

if (!w[FLAG]) {
  w[FLAG] = true
  startChip()
}
