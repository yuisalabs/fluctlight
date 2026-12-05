import { getSettings } from '../settings'
import { chooseAccount } from '../sites/match'
import { LockedError, isLocked } from '../vault/session'
import {
  InsecurePageError,
  LookalikeError,
  NoChoiceError,
  checkPage,
  currentCode,
  fill,
  isLookalike,
  liveAccounts,
  recordFill,
  toasts,
} from './fill'
import { hashText, scheduleClear } from './clipboard'
import { hostUsage, readHistory } from './history'
import { activeTab, openPopupIn, openWindow } from './open-mode'
import { pageAction, type PageOutcome } from './page-action'
import { isFirefox } from './platform'

const PAGES = ['https://*/*', 'http://*/*']

export async function buildMenus(): Promise<void> {
  await chrome.contextMenus.removeAll()
  // Firefox does not count password fields as editable (spec 15.4).
  const contexts = (isFirefox() ? ['editable', 'password'] : ['editable']) as chrome.contextMenus.CreateProperties['contexts']
  chrome.contextMenus.create({ id: 'fill', title: chrome.i18n.getMessage('menuFill'), contexts, documentUrlPatterns: PAGES })
  chrome.contextMenus.create({
    id: 'copy',
    title: chrome.i18n.getMessage('menuCopy'),
    contexts: ['page', 'frame', 'selection', 'link', 'image'],
    documentUrlPatterns: PAGES,
  })
  chrome.contextMenus.create({ id: 'open-window', title: chrome.i18n.getMessage('menuOpenWindow'), contexts: ['action'] })
}

class HandOver extends Error {}

// Spec 15.6: the toolbar popup of the same window shows the unlock screen or the suggestions; failing that, a page toast.
async function handOver(tab: chrome.tabs.Tab): Promise<void> {
  try {
    await openPopupIn(tab.windowId)
  } catch {
    if (tab.id === undefined) return
    await chrome.scripting
      .executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: pageAction, args: [{ mode: 'toast', text: chrome.i18n.getMessage('toastChoose') }] })
      .catch(() => {})
  }
}

const handsOver = (e: unknown) =>
  e instanceof HandOver || e instanceof LockedError || e instanceof NoChoiceError || e instanceof InsecurePageError || e instanceof LookalikeError

// Restricted pages, missing access and pages that changed simply do nothing for the shortcut and the menu (spec 15.1).
async function shortcut(tab: chrome.tabs.Tab, run: () => Promise<unknown>): Promise<void> {
  try {
    await run()
  } catch (e) {
    if (handsOver(e)) await handOver(tab)
  }
}

export async function copyForSite(tab: chrome.tabs.Tab): Promise<void> {
  const url = tab.url
  checkPage(url)
  if (await isLocked()) throw new LockedError()
  const accounts = await liveAccounts()
  const history = await readHistory()
  const account = chooseAccount(accounts, url!, hostUsage(history, url!).fills)
  if (!account) throw new NoChoiceError()
  if ((await getSettings()).lookalikeWarning && isLookalike([url], account, accounts, history)) throw new LookalikeError()
  const { code, expiresAt } = await currentCode(account)
  const now = await chrome.tabs.get(tab.id!).catch(() => null)
  if (!now?.url || new URL(now.url).origin !== new URL(url!).origin) throw new HandOver()
  const [r] = await chrome.scripting.executeScript({
    target: { tabId: tab.id!, frameIds: [0] },
    func: pageAction,
    args: [{ mode: 'copy', code, deadline: expiresAt, ...toasts(code) }],
  })
  const outcome = r?.result as PageOutcome | undefined
  if (outcome === 'expired') throw new HandOver()
  if (outcome === 'copied') await scheduleClear(await hashText(code))
  if (outcome === 'copied' || outcome === 'shown') await recordFill(account.id, url!, 'copy')
}

export function installMenus(): void {
  const build = () => buildMenus().catch(() => {})
  chrome.runtime.onInstalled.addListener(build)
  chrome.runtime.onStartup.addListener(build)
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === 'open-window') return openWindow().catch(() => {})
    if (tab?.id === undefined) return
    const target = { tabId: tab.id, frameId: info.frameId ?? 0 }
    if (info.menuItemId === 'fill') return shortcut(tab, () => fill({ target, source: 'menu' }))
    if (info.menuItemId === 'copy') return shortcut(tab, () => copyForSite(tab))
  })
  chrome.commands.onCommand.addListener(async (command, given) => {
    if (command !== 'fill') return
    const tab = (await activeTab().catch(() => null)) ?? given
    if (tab?.id !== undefined) await shortcut(tab, () => fill({ target: { tabId: tab.id! }, source: 'command' }))
  })
}
