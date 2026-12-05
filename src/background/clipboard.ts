import { sha256Hex } from '../crypto/aead'
import { CLEAR_MESSAGE, clearClipboardIf } from '../offscreen/clipboard'
import { getSettings } from '../settings'
import { isFirefox } from './platform'

export const CLEAR_ALARM = 'clipboard-clear'
const OFFSCREEN_PAGE = 'src/offscreen/clipboard.html'

type Pending = { hash: string; due: number }

export const hashText = (text: string): Promise<string> => sha256Hex(new TextEncoder().encode(text))

// Only the hash and the due time are kept (spec 7.1); a newer copy replaces the pending record.
export async function scheduleClear(hash: string): Promise<void> {
  const s = await getSettings()
  if (!s.clipboardClear) return
  const due = Date.now() + s.clipboardClearSeconds * 1000
  await chrome.storage.session.set({ clipboard: { hash, due } satisfies Pending })
  await chrome.alarms.create(CLEAR_ALARM, { when: due })
}

async function viaOffscreen(hash: string): Promise<void> {
  try {
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_PAGE,
      reasons: [chrome.offscreen.Reason.CLIPBOARD],
      justification: 'Clear a copied one-time code from the clipboard',
    })
  } catch {
    // A document left open by an earlier run is reused.
  }
  try {
    await chrome.runtime.sendMessage({ t: CLEAR_MESSAGE, hash })
  } finally {
    await chrome.offscreen.closeDocument().catch(() => {})
  }
}

async function clearDue(): Promise<void> {
  const pending = (await chrome.storage.session.get('clipboard')).clipboard as Pending | undefined
  if (!pending) return
  if (pending.due > Date.now()) return void (await chrome.alarms.create(CLEAR_ALARM, { when: pending.due }))
  await chrome.storage.session.remove('clipboard')
  if (!(await chrome.permissions.contains({ permissions: ['clipboardRead'] }))) return
  // Firefox has no offscreen API; its background is a page with its own document.
  if (isFirefox()) await clearClipboardIf(pending.hash)
  else await viaOffscreen(pending.hash)
}

export function installClipboard(): void {
  chrome.alarms.onAlarm.addListener((a) => (a.name === CLEAR_ALARM ? clearDue().catch(() => {}) : undefined))
}
