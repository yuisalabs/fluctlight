import type { LockTiming } from '../vault/autolock'

export const LOCK_PRESETS = [5, 15, 60] as const
export const CUSTOM_DEFAULT = 30

export const parseMinutes = (text: string): number | null => {
  const s = text.trim()
  const n = Number(s)
  return /^\d+$/.test(s) && n >= 1 && n <= 1440 ? n : null
}

export const lockChoice = (timing: LockTiming): string =>
  typeof timing === 'string' ? timing : (LOCK_PRESETS as readonly number[]).includes(timing.minutes) ? String(timing.minutes) : 'custom'
