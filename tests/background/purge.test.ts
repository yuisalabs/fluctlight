import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installChromeFake } from '../support/chrome-fake'
import { PASSWORD, account } from '../support/vault'
import { PURGE_ALARM, installTrashPurge } from '../../src/background/purge'
import { lock } from '../../src/vault/session'
import { readAccounts, setupVault, updateAccounts } from '../../src/vault/store'
import { unlock } from '../../src/vault/lock'

vi.mock('../../src/crypto/kdf', async (orig) => ({
  ...(await orig<typeof import('../../src/crypto/kdf')>()),
  KDF_DEFAULT: { m: 8, t: 1, p: 1 },
}))

const DAY = 86_400_000
const T0 = 100 * DAY
let fake: ReturnType<typeof installChromeFake>

beforeEach(async () => {
  fake = installChromeFake()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T0)
  await setupVault(PASSWORD)
  await updateAccounts(() => [{ ...account('old'), trashedAt: T0 - 30 * DAY }, { ...account('new'), trashedAt: T0 - DAY }, account('live')])
  installTrashPurge()
})
afterEach(() => {
  vi.useRealTimers()
})

it('arms 1 minute after browser start, then every 6 hours', async () => {
  await fake.startup()
  expect(fake.alarms.get(PURGE_ALARM)).toMatchObject({ scheduledTime: T0 + 60_000, periodInMinutes: 360 })
})

it('deletes accounts trashed 30 days ago and skips quietly while locked', async () => {
  await fake.startup()
  await lock()
  await fake.fireAlarm(PURGE_ALARM)
  await unlock(PASSWORD)
  expect(await readAccounts()).toHaveLength(3)
  await fake.fireAlarm(PURGE_ALARM)
  expect((await readAccounts()).map((a) => a.id)).toEqual(['new', 'live'])
})

it('re-arms a missing purge alarm when the worker starts', async () => {
  fake.alarms.clear()
  installTrashPurge()
  await new Promise((r) => setTimeout(r, 0))
  expect(fake.alarms.get(PURGE_ALARM)).toMatchObject({ periodInMinutes: 360 })
})

it('a purge that finds the vault locked is skipped without error', async () => {
  await fake.startup()
  await lock()
  await expect(fake.fireAlarm(PURGE_ALARM)).resolves.toBeUndefined()
})
