import { purgeExpired } from '../accounts/ops'
import { LockedError } from '../vault/session'
import { readAccounts, updateAccounts } from '../vault/store'

export const PURGE_ALARM = 'trash-purge'

async function purge(): Promise<void> {
  const now = Date.now()
  try {
    const list = await readAccounts()
    if (purgeExpired(list, now).length !== list.length) await updateAccounts((l) => purgeExpired(l, now))
  } catch (e) {
    if (!(e instanceof LockedError)) throw e
  }
}

// Armed on browser start and install, and at worker start only if missing: re-arming every wake would keep pushing it out.
export function installTrashPurge(): void {
  const arm = () => chrome.alarms.create(PURGE_ALARM, { delayInMinutes: 1, periodInMinutes: 360 }).catch(() => {})
  chrome.runtime.onStartup.addListener(arm)
  chrome.runtime.onInstalled.addListener(arm)
  chrome.alarms.get(PURGE_ALARM).then((a) => (a ? undefined : arm())).catch(() => {})
  chrome.alarms.onAlarm.addListener((a) => (a.name === PURGE_ALARM ? purge() : undefined))
}
