import { randomBytes } from '../crypto/aead'
import { serial, takeOneTimeKey } from '../vault/session'
import { activeTab } from './open-mode'

export class CaptureError extends Error {
  override name = 'CaptureError'
}

export type Capture = { image: string; token: string; tabId: number }

const CAPTURE_PAGE = 'src/pages/capture.html'
const keyOf = (id: string) => `capture:${id}`

// Spec 8.2: the screenshot waits under a random per-request id until the capture page takes it.
export async function captureTab(token: string): Promise<void> {
  const tab = await activeTab().catch(() => null)
  if (tab?.id === undefined) throw new CaptureError()
  let image: string
  try {
    image = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' })
  } catch {
    throw new CaptureError()
  }
  const id = [...randomBytes(16)].map((b) => b.toString(16).padStart(2, '0')).join('')
  await chrome.storage.session.set({ [keyOf(id)]: { image, token, tabId: tab.id } satisfies Capture })
  try {
    await chrome.tabs.create({ windowId: tab.windowId, url: chrome.runtime.getURL(`${CAPTURE_PAGE}#${id}`) })
  } catch {
    await chrome.storage.session.remove(keyOf(id))
    await serial(() => takeOneTimeKey(token)).catch(() => {})
    throw new CaptureError()
  }
  await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {})
}

// For the capture page: reads and deletes in one go, so the screenshot never outlives its first read.
export async function takeCapture(id: string): Promise<Capture | null> {
  const key = keyOf(id)
  const value = (await chrome.storage.session.get(key))[key] as Capture | undefined
  await chrome.storage.session.remove(key)
  return value ?? null
}
