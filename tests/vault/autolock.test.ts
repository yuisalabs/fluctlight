import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../support/chrome-fake'
import { PASSWORD } from '../support/vault'
import { isLocked, lock } from '../../src/vault/session'
import { setupVault } from '../../src/vault/store'
import { unlock } from '../../src/vault/lock'
import {
  AUTOLOCK_ALARM,
  DEFAULT_LOCK_TIMING,
  checkAutoLock,
  getLockTiming,
  installAutoLock,
  lockDeadline,
  recordActivity,
  setLockTiming,
} from '../../src/vault/autolock'

vi.mock('../../src/crypto/kdf', async (orig) => ({
  ...(await orig<typeof import('../../src/crypto/kdf')>()),
  KDF_DEFAULT: { m: 8, t: 1, p: 1 },
}))

const T0 = 10_000_000
const MIN = 60_000
let fake: ReturnType<typeof installChromeFake>

beforeEach(async () => {
  fake = installChromeFake()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T0)
  await setupVault(PASSWORD)
})
afterEach(() => {
  vi.useRealTimers()
})

it('defaults to 15 minutes and arms on setup', async () => {
  expect(DEFAULT_LOCK_TIMING).toEqual({ minutes: 15 })
  expect(await getLockTiming()).toEqual({ minutes: 15 })
  expect(fake.alarms.get(AUTOLOCK_ALARM)?.scheduledTime).toBe(T0 + 15 * MIN)
})

it('computes a deadline only for minute timings', () => {
  expect(lockDeadline({ minutes: 5 }, T0)).toBe(T0 + 5 * MIN)
  expect(lockDeadline('never', T0)).toBeNull()
  expect(lockDeadline('on-close', T0)).toBeNull()
})

it('rejects custom minutes outside 1-1440', async () => {
  for (const minutes of [0, 1441, 2.5, Number.NaN]) {
    await expect(setLockTiming({ minutes })).rejects.toThrow(RangeError)
  }
  expect(await getLockTiming()).toEqual({ minutes: 15 })
  await setLockTiming({ minutes: 1440 })
  expect(await getLockTiming()).toEqual({ minutes: 1440 })
})

it('activity pushes the alarm out', async () => {
  await setLockTiming({ minutes: 5 })
  await recordActivity(T0 + 2 * MIN)
  expect(fake.alarms.get(AUTOLOCK_ALARM)?.scheduledTime).toBe(T0 + 7 * MIN)
})

it('activity while locked is ignored', async () => {
  await lock()
  await recordActivity(T0 + MIN)
  expect(fake.session.has('lastActivity')).toBe(false)
})

it('alarm firing at the deadline locks', async () => {
  installAutoLock()
  await setLockTiming({ minutes: 5 })
  vi.setSystemTime(T0 + 5 * MIN)
  await fake.fireAlarm(AUTOLOCK_ALARM)
  expect(await isLocked()).toBe(true)
})

it('check before the deadline keeps it unlocked', async () => {
  await setLockTiming({ minutes: 5 })
  await checkAutoLock(T0 + 5 * MIN - 1)
  expect(await isLocked()).toBe(false)
})

it('never and on-close arm no alarm and never lock on check', async () => {
  for (const t of ['never', 'on-close'] as const) {
    await setLockTiming(t)
    expect(fake.alarms.has(AUTOLOCK_ALARM)).toBe(false)
    await checkAutoLock(T0 + 10_000 * MIN)
    expect(await isLocked()).toBe(false)
  }
})

describe('changing the timing', () => {
  it('re-arms from the last real activity, not from now', async () => {
    await recordActivity(T0 + MIN)
    await setLockTiming({ minutes: 60 }, T0 + 3 * MIN)
    expect(fake.alarms.get(AUTOLOCK_ALARM)?.scheduledTime).toBe(T0 + 61 * MIN)
    expect(fake.session.get('lastActivity')).toBe(T0 + MIN)
  })

  it('locks at once when the new deadline already passed', async () => {
    await setLockTiming({ minutes: 60 }, T0 + 10 * MIN)
    expect(await isLocked()).toBe(false)
    await setLockTiming({ minutes: 5 }, T0 + 10 * MIN)
    expect(await isLocked()).toBe(true)
  })
})

it('unlock re-arms from the unlock time', async () => {
  await lock()
  vi.setSystemTime(T0 + 100 * MIN)
  await unlock(PASSWORD)
  expect(fake.alarms.get(AUTOLOCK_ALARM)?.scheduledTime).toBe(T0 + 115 * MIN)
})
