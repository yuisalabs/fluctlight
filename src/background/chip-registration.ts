import { getSettings } from '../settings'

export const CHIP_SCRIPT_ID = 'chip'
const HTTPS = ['https://*/*']
const MATCHES = [...HTTPS, 'http://localhost/*', 'http://127.0.0.1/*']

let queue: Promise<unknown> = Promise.resolve()

// Registration changes run one at a time; `refresh` re-registers so an updated script file replaces the persisted one.
export function syncChipRegistration(refresh = false): Promise<void> {
  const run = async () => {
    const want = (await getSettings()).chip && (await chrome.permissions.contains({ origins: HTTPS }))
    const have = (await chrome.scripting.getRegisteredContentScripts({ ids: [CHIP_SCRIPT_ID] })).length > 0
    if (have && (!want || refresh)) await chrome.scripting.unregisterContentScripts({ ids: [CHIP_SCRIPT_ID] })
    if (want && (!have || refresh))
      await chrome.scripting.registerContentScripts([
        { id: CHIP_SCRIPT_ID, js: ['content.js'], matches: MATCHES, allFrames: true, runAt: 'document_idle', persistAcrossSessions: true },
      ])
  }
  const next = queue.then(run, run)
  queue = next.catch(() => {})
  return next
}

export function installChipRegistration(): void {
  const sync = (refresh = false) => syncChipRegistration(refresh).catch(() => {})
  chrome.permissions.onAdded.addListener(() => void sync())
  chrome.permissions.onRemoved.addListener(() => void sync())
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) void sync()
  })
  chrome.runtime.onInstalled.addListener(() => void sync(true))
  void sync()
}
