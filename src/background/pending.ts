import { serial } from '../vault/session'
import { fill, samePage, type FillResult } from './fill'

const PENDING_TTL = 2 * 60_000

type Pending = { accountId: string; tabId: number; url: string; once?: string; expiresAt: number }

const session = () => chrome.storage.session

// Spec 15.2 step 3: the view parks the fill before asking for site access, because the prompt may close the popup.
export async function parkFill(p: Omit<Pending, 'expiresAt'>): Promise<void> {
  await session().set({ pendingFill: { ...p, expiresAt: Date.now() + PENDING_TTL } satisfies Pending })
}

export const dropPendingFill = (): Promise<void> => session().remove('pendingFill')

// Taken and deleted in one queued step, so the view and the permission event can never both run it.
const take = (): Promise<Pending | undefined> =>
  serial(async () => {
    const p = (await session().get('pendingFill')).pendingFill as Pending | undefined
    await session().remove('pendingFill')
    return p && p.expiresAt > Date.now() ? p : undefined
  })

export async function runPendingFill(): Promise<FillResult | null> {
  const p = await take()
  if (!p) return null
  const tab = await chrome.tabs.get(p.tabId).catch(() => null)
  if (!tab?.url || !samePage(tab.url, p.url)) return null
  return fill({ target: { tabId: p.tabId }, source: 'list', accountId: p.accountId, once: p.once, expectUrl: p.url })
}

const dropFor = (tabId: number) =>
  session()
    .get('pendingFill')
    .then(({ pendingFill }) => ((pendingFill as Pending | undefined)?.tabId === tabId ? dropPendingFill() : undefined))
    .catch(() => {})

export function installPendingFill(): void {
  chrome.permissions.onAdded.addListener((granted) => {
    if (granted.origins?.length) runPendingFill().catch(() => {})
  })
  // A navigation or reload starts a new document: the parked fill belonged to the old one.
  chrome.tabs.onUpdated.addListener((tabId, change) => {
    if (change.status === 'loading' || change.url !== undefined) dropFor(tabId)
  })
  chrome.tabs.onRemoved.addListener((tabId) => dropFor(tabId))
}
