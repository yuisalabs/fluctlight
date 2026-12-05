import { ONE_TIME_KEYS_ALARM, isLocked, lockNow, pruneOneTimeKeys, serial } from './session'

export type LockTiming = 'on-close' | 'never' | { minutes: number }

export const DEFAULT_LOCK_TIMING: LockTiming = { minutes: 15 }
export const AUTOLOCK_ALARM = 'autolock'

export const lockDeadline = (timing: LockTiming, lastActivity: number): number | null =>
  typeof timing === 'object' ? lastActivity + timing.minutes * 60_000 : null

export async function getLockTiming(): Promise<LockTiming> {
  return ((await chrome.storage.local.get('lockTiming')).lockTiming as LockTiming | undefined) ?? DEFAULT_LOCK_TIMING
}

const lastActivity = async (): Promise<number | undefined> =>
  (await chrome.storage.session.get('lastActivity')).lastActivity as number | undefined

// Locks if the deadline passed, otherwise (re)arms or clears the alarm. Call inside serial().
export async function enforceAutoLock(now: number): Promise<void> {
  await pruneOneTimeKeys(now)
  if (await isLocked()) return
  const timing = await getLockTiming()
  const last = await lastActivity()
  const deadline = last === undefined ? null : lockDeadline(timing, last)
  if (typeof timing === 'object' && (deadline === null || now >= deadline)) {
    await lockNow()
    await chrome.alarms.clear(AUTOLOCK_ALARM)
  } else if (deadline === null) await chrome.alarms.clear(AUTOLOCK_ALARM)
  else await chrome.alarms.create(AUTOLOCK_ALARM, { when: deadline })
}

export const recordActivity = (now: number): Promise<void> =>
  serial(async () => {
    if (await isLocked()) return
    await chrome.storage.session.set({ lastActivity: now })
    await enforceAutoLock(now)
  })

export async function setLockTiming(timing: LockTiming, now = Date.now()): Promise<void> {
  if (typeof timing === 'object' && !(Number.isInteger(timing.minutes) && timing.minutes >= 1 && timing.minutes <= 1440))
    throw new RangeError('auto-lock minutes must be a whole number from 1 to 1440')
  await serial(async () => {
    await chrome.storage.local.set({ lockTiming: timing })
    await enforceAutoLock(now)
  })
}

// Run on either alarm, at browser start and when a view reconnects.
export const checkAutoLock = (now = Date.now()): Promise<void> => serial(() => enforceAutoLock(now))

export function installAutoLock(): void {
  chrome.alarms.onAlarm.addListener((alarm) => (alarm.name === AUTOLOCK_ALARM || alarm.name === ONE_TIME_KEYS_ALARM ? checkAutoLock() : undefined))
}
