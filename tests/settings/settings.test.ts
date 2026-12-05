import { beforeEach, expect, it } from 'vitest'
import { installChromeFake } from '../support/chrome-fake'
import { DEFAULT_SETTINGS, getSettings, installSettings, normalizeSettings, setSettings } from '../../src/settings'

let fake: ReturnType<typeof installChromeFake>
beforeEach(() => {
  fake = installChromeFake()
})

it('defaults match the spec', async () => {
  expect(DEFAULT_SETTINGS).toEqual({
    chip: true,
    lookalikeWarning: true,
    clipboardClear: false,
    clipboardClearSeconds: 30,
    clockCorrection: true,
    openMode: 'popup',
  })
  expect(await getSettings()).toEqual(DEFAULT_SETTINGS)
})

it('normalizes unknown and wrong-typed stored values to defaults', () => {
  expect(normalizeSettings({ chip: 'yes', clipboardClearSeconds: 45, openMode: 'tab', clockCorrection: false, junk: 1 })).toEqual({
    ...DEFAULT_SETTINGS,
    clockCorrection: false,
  })
  expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS)
  expect(normalizeSettings({ clipboardClearSeconds: 300, openMode: 'sidepanel' })).toMatchObject({ clipboardClearSeconds: 300, openMode: 'sidepanel' })
})

it('saves valid changes and rejects invalid ones', async () => {
  expect(await setSettings({ chip: false, openMode: 'window' })).toMatchObject({ chip: false, openMode: 'window' })
  expect(fake.local.get('settings')).toMatchObject({ chip: false, openMode: 'window' })
  await expect(setSettings({ clipboardClearSeconds: 10 as 30 })).rejects.toThrow(RangeError)
  await expect(setSettings({ nope: true } as never)).rejects.toThrow(RangeError)
  expect(await getSettings()).toMatchObject({ chip: false, clipboardClearSeconds: 30 })
})

it('clipboard clearing needs the clipboard-read permission and turns off when it is revoked', async () => {
  installSettings()
  await expect(setSettings({ clipboardClear: true })).rejects.toThrow('clipboardRead')
  fake.granted.add('clipboardRead')
  await setSettings({ clipboardClear: true })
  fake.revoke('clipboardRead')
  await new Promise((r) => setTimeout(r, 0))
  expect((await getSettings()).clipboardClear).toBe(false)
})
