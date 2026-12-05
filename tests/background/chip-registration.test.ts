import { beforeEach, expect, it } from 'vitest'
import { installChromeFake } from '../support/chrome-fake'
import { CHIP_SCRIPT_ID, installChipRegistration, syncChipRegistration } from '../../src/background/chip-registration'
import { setSettings } from '../../src/settings'

const HTTPS = 'https://*/*'
let fx: ReturnType<typeof installChromeFake>
const settle = () => new Promise((r) => setTimeout(r, 20))

beforeEach(() => {
  fx = installChromeFake()
})

it('chip on and access granted registers the script once', async () => {
  fx.granted.add(HTTPS)
  await syncChipRegistration()
  await syncChipRegistration()
  const s = fx.registered.get(CHIP_SCRIPT_ID)!
  expect(fx.registered.size).toBe(1)
  expect(s.js).toEqual(['content.js'])
  expect(s.allFrames).toBe(true)
  expect(s.runAt).toBe('document_idle')
})

it('no access, or chip off, leaves it unregistered', async () => {
  await syncChipRegistration()
  expect(fx.registered.size).toBe(0)
  fx.granted.add(HTTPS)
  await setSettings({ chip: false })
  await syncChipRegistration()
  expect(fx.registered.size).toBe(0)
})

it('follows permission and setting changes', async () => {
  installChipRegistration()
  await settle()
  expect(fx.registered.size).toBe(0)
  fx.granted.add(HTTPS)
  await fx.grantOrigin(HTTPS)
  await settle()
  expect(fx.registered.size).toBe(1)
  await setSettings({ chip: false })
  await settle()
  expect(fx.registered.size).toBe(0)
  await setSettings({ chip: true })
  await settle()
  expect(fx.registered.size).toBe(1)
  fx.revokeOrigin(HTTPS)
  await settle()
  expect(fx.registered.size).toBe(0)
})

it('registers at worker start when already granted, and concurrent syncs do not collide', async () => {
  fx.granted.add(HTTPS)
  await Promise.all([syncChipRegistration(), syncChipRegistration(), syncChipRegistration()])
  expect(fx.registered.size).toBe(1)
  installChipRegistration()
  await settle()
  expect(fx.registered.size).toBe(1)
})

it('refresh replaces the registration', async () => {
  fx.granted.add(HTTPS)
  await syncChipRegistration()
  await syncChipRegistration(true)
  expect(fx.registered.size).toBe(1)
})
