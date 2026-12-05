import { purgeExpired } from '../accounts/ops'
import { isLocked } from '../vault/session'
import { readAccounts, updateAccounts } from '../vault/store'

export const PURGE_ALARM = 'trash-purge'

async function purge(): Promise<void> {
  if (await isLocked()) return
  const now = Date.now()
  const list = await readAccounts()
  if (purgeExpired(list, now).length !== list.length) await updateAccounts((l) => purgeExpired(l, now))
}

// Armed only on browser start and install: re-arming on every worker wake would keep pushing it out.
export function installTrashPurge(): void {
  const arm = () => void chrome.alarms.create(PURGE_ALARM, { delayInMinutes: 1, periodInMinutes: 360 })
  chrome.runtime.onStartup.addListener(arm)
  chrome.runtime.onInstalled.addListener(arm)
  chrome.alarms.onAlarm.addListener((a) => (a.name === PURGE_ALARM ? purge() : undefined))
}
