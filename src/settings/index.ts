import { serial } from '../vault/session'

export const CLEAR_DELAYS = [30, 60, 120, 300] as const
export const OPEN_MODES = ['popup', 'window', 'sidepanel'] as const

export class PermissionMissingError extends Error {
  override name = 'PermissionMissingError'
}

export type Settings = {
  chip: boolean
  lookalikeWarning: boolean
  clipboardClear: boolean
  clipboardClearSeconds: (typeof CLEAR_DELAYS)[number]
  clockCorrection: boolean
  openMode: (typeof OPEN_MODES)[number]
}

export const DEFAULT_SETTINGS: Settings = {
  chip: true,
  lookalikeWarning: true,
  clipboardClear: false,
  clipboardClearSeconds: 30,
  clockCorrection: true,
  openMode: 'popup',
}

const oneOf = <T>(list: readonly T[], v: unknown, dflt: T): T => (list.includes(v as T) ? (v as T) : dflt)
const bool = (v: unknown, dflt: boolean) => (typeof v === 'boolean' ? v : dflt)

export function normalizeSettings(raw: unknown): Settings {
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_SETTINGS
  return {
    chip: bool(o.chip, d.chip),
    lookalikeWarning: bool(o.lookalikeWarning, d.lookalikeWarning),
    clipboardClear: bool(o.clipboardClear, d.clipboardClear),
    clipboardClearSeconds: oneOf(CLEAR_DELAYS, o.clipboardClearSeconds, d.clipboardClearSeconds),
    clockCorrection: bool(o.clockCorrection, d.clockCorrection),
    openMode: oneOf(OPEN_MODES, o.openMode, d.openMode),
  }
}

export const getSettings = async (): Promise<Settings> => normalizeSettings((await chrome.storage.local.get('settings')).settings)

// Writes run in the vault queue so concurrent changes from several views never drop each other.
export const setSettings = (patch: Partial<Settings>): Promise<Settings> =>
  serial(async () => {
    const next = normalizeSettings({ ...(await getSettings()), ...patch })
    for (const [k, v] of Object.entries(patch)) {
      if (!Object.hasOwn(DEFAULT_SETTINGS, k) || next[k as keyof Settings] !== v) throw new RangeError(`invalid setting ${k}`)
    }
    if (patch.clipboardClear && !(await chrome.permissions.contains({ permissions: ['clipboardRead'] })))
      throw new PermissionMissingError('clipboardRead')
    await chrome.storage.local.set({ settings: next })
    return next
  })

export function installSettings(): void {
  chrome.permissions.onRemoved.addListener((p) => {
    if (p.permissions?.includes('clipboardRead')) setSettings({ clipboardClear: false }).catch(() => {})
  })
}
