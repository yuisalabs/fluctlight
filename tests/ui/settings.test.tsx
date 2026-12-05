import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { render } from 'solid-js/web'
import { createStore, type SetStoreFunction } from 'solid-js/store'
import type { Request } from '../../src/background/protocol'
import { DEFAULT_SETTINGS } from '../../src/settings'

const send = vi.fn()
vi.mock('../../src/background/client', async (orig) => ({
  ...(await orig<typeof import('../../src/background/client')>()),
  send: (r: unknown) => send(r),
}))
const exportEncrypted = vi.fn(async (_a: unknown, _p: string) => '{"format":"xthenticator-backup"}')
vi.mock('../../src/backup/encrypted', async (orig) => ({
  ...(await orig<typeof import('../../src/backup/encrypted')>()),
  exportEncrypted: (a: unknown, p: string) => exportEncrypted(a, p),
}))

const { ViewContext } = await import('../../src/ui/view')
const { Settings } = await import('../../src/ui/screens/settings')
const { Backup } = await import('../../src/ui/screens/backup')

type Changes = { vault: number; settings: number; history: number; clock: number; tab: number }
let root: HTMLDivElement
let dispose: (() => void) | undefined
let setChanges: SetStoreFunction<Changes>
let prefs: typeof DEFAULT_SETTINGS
let granted: boolean
let permissionListeners: (() => void)[]
const request = vi.fn()
const contains = vi.fn()
const ORIGINS = ['https://*/*', 'http://localhost/*']

const mount = (f: () => unknown, kind: 'popup' | 'window' = 'window') => {
  root = document.body.appendChild(document.createElement('div'))
  dispose = render(() => {
    const [changes, set] = createStore<Changes>({ vault: 0, settings: 0, history: 0, clock: 0, tab: 0 })
    setChanges = set
    return <ViewContext.Provider value={{ kind, changes }}>{f() as never}</ViewContext.Provider>
  }, root)
}
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}
const button = (text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement | undefined
const control = (label: string) => [...root.querySelectorAll('label')].find((l) => l.textContent === label)!.control as HTMLInputElement
const type = (el: HTMLInputElement, v: string) => {
  el.value = v
  el.dispatchEvent(new InputEvent('input', { bubbles: true }))
}
const click = (el: HTMLInputElement) => el.click()
const alerts = () => [...root.querySelectorAll('[role=alert]')].map((a) => a.textContent).filter(Boolean)
const sent = (t: string) => send.mock.calls.map(([r]) => r).filter((r) => r.t === t)
const screen = (timing: unknown = { minutes: 15 }, hasRecoveryCode = false) =>
  mount(() => <Settings back={() => {}} go={() => {}} timing={timing as never} hasRecoveryCode={hasRecoveryCode} />)

beforeEach(() => {
  prefs = { ...DEFAULT_SETTINGS }
  granted = true
  permissionListeners = []
  send.mockReset()
  exportEncrypted.mockClear()
  request.mockReset().mockImplementation(async () => granted)
  contains.mockReset().mockResolvedValue(false)
  vi.stubGlobal('chrome', {
    runtime: { getManifest: () => ({ optional_host_permissions: ORIGINS }) },
    permissions: {
      request,
      contains,
      onAdded: { addListener: (f: () => void) => permissionListeners.push(f), removeListener: () => {} },
      onRemoved: { addListener: (f: () => void) => permissionListeners.push(f), removeListener: () => {} },
    },
  })
  send.mockImplementation(async (r: Request & Record<string, unknown>) => {
    if (r.t === 'settings') return prefs
    if (r.t === 'set-settings') return { ...prefs, ...(r.patch as object) }
    if (r.t === 'accounts') return []
    return null
  })
})
afterEach(() => {
  dispose?.()
  dispose = undefined
  root.remove()
  vi.unstubAllGlobals()
})

it('shows the defaults: auto-lock 15, chip on, clock on, clipboard off with no delay choice, popup', async () => {
  screen()
  await settle()
  expect(control('After 15 minutes of inactivity').checked).toBe(true)
  expect(control('Show the chip beside one-time-code fields').checked).toBe(true)
  expect(control('Warn about look-alike addresses').checked).toBe(true)
  expect(control('Correct the device clock using public time servers').checked).toBe(true)
  expect(control('Clear the clipboard after copying').checked).toBe(false)
  expect(root.textContent).not.toContain('Clear after')
  expect(control('Popup').checked).toBe(true)
  expect(root.textContent).not.toContain('Side panel')
  expect(root.textContent).toContain('sends no account data')
  expect(root.textContent).toContain('device clock is used as it is')
})

it('popup: the clipboard toggle hands off to the task window without asking for the permission', async () => {
  const close = vi.spyOn(window, 'close').mockImplementation(() => {})
  mount(() => <Settings back={() => {}} go={() => {}} timing={{ minutes: 15 }} hasRecoveryCode={false} />, 'popup')
  await settle()
  const box = control('Clear the clipboard after copying')
  click(box)
  await settle()
  expect(request).not.toHaveBeenCalled()
  expect(box.checked).toBe(false)
  expect(sent('open-task')).toEqual([{ t: 'open-task', task: 'clipboard' }])
  expect(sent('set-settings')).toEqual([])
  expect(close).toHaveBeenCalled()
})

it('a stored value outside the allowed set never reaches the screen: the background normalizes it', async () => {
  const { normalizeSettings } = await import('../../src/settings')
  prefs = normalizeSettings({ clipboardClearSeconds: 7, openMode: 'tab', chip: 'yes' })
  screen()
  await settle()
  expect(control('Show the chip beside one-time-code fields').checked).toBe(true)
  expect(control('Popup').checked).toBe(true)
  expect(control('Clear the clipboard after copying').checked).toBe(false)
})

it('a stored clear delay outside the choices shows the default 30 seconds', async () => {
  const { normalizeSettings } = await import('../../src/settings')
  prefs = normalizeSettings({ clipboardClear: true, clipboardClearSeconds: 7 })
  screen()
  await settle()
  expect(control('Clear the clipboard after copying').checked).toBe(true)
  expect(control('30 seconds').checked).toBe(true)
})

it('the clock toggle sends the setting, and a failed save puts the box back with an error', async () => {
  screen()
  await settle()
  click(control('Correct the device clock using public time servers'))
  await settle()
  expect(sent('set-settings')).toEqual([{ t: 'set-settings', patch: { clockCorrection: false } }])
  send.mockImplementation(async () => {
    throw new Error('x')
  })
  const box = control('Warn about look-alike addresses')
  click(box)
  await settle()
  expect(box.checked).toBe(true)
  expect(alerts()).toEqual(['Could not save that change. Try again in a moment.'])
})

it('clipboard clearing asks for clipboardRead first and stays off when refused', async () => {
  granted = false
  screen()
  await settle()
  const box = control('Clear the clipboard after copying')
  click(box)
  expect(request).toHaveBeenCalledWith({ permissions: ['clipboardRead'] })
  await settle()
  expect(box.checked).toBe(false)
  expect(sent('set-settings')).toEqual([])
  expect(alerts()).toEqual(['The clipboard permission was not granted, so clearing stays off.'])

  granted = true
  click(box)
  await settle()
  expect(sent('set-settings')).toEqual([{ t: 'set-settings', patch: { clipboardClear: true } }])
  prefs = { ...prefs, clipboardClear: true }
  setChanges('settings', 1)
  await settle()
  click(control('2 minutes'))
  await settle()
  expect(sent('set-settings').at(-1)).toEqual({ t: 'set-settings', patch: { clipboardClearSeconds: 120 } })
})

it('the chip shows the all-sites access state, asks from the click, and follows permission changes', async () => {
  screen()
  await settle()
  expect(root.textContent).toContain('Access to all sites: not allowed')
  expect(root.textContent).toContain('appears only after access to all sites is allowed')
  button('Allow access')!.click()
  expect(request).toHaveBeenCalledWith({ origins: ORIGINS })
  contains.mockResolvedValue(true)
  permissionListeners.forEach((f) => f())
  await settle()
  expect(root.textContent).toContain('Access to all sites: allowed')
  expect(button('Allow access')).toBeUndefined()
  click(control('Show the chip beside one-time-code fields'))
  await settle()
  expect(sent('set-settings')).toEqual([{ t: 'set-settings', patch: { chip: false } }])
})

it('custom auto-lock: saves 30 when chosen, rejects bad minutes and reverts, accepts a valid number', async () => {
  screen()
  await settle()
  click(control('Custom'))
  await settle()
  expect(sent('set-lock-timing')).toEqual([{ t: 'set-lock-timing', timing: { minutes: 30 } }])
  root.remove()
  dispose?.()
  screen({ minutes: 45 })
  await settle()
  const field = control('Minutes (1 to 1440)')
  expect(field.value).toBe('45')
  send.mockClear()
  for (const bad of ['0', '1441', '2.5', '']) {
    type(field, bad)
    field.dispatchEvent(new FocusEvent('blur'))
    await settle()
    expect(field.value).toBe('45')
    expect(alerts()).toEqual(['Enter a whole number of minutes from 1 to 1440.'])
  }
  expect(sent('set-lock-timing')).toEqual([])
  type(field, '90')
  field.dispatchEvent(new FocusEvent('blur'))
  await settle()
  expect(sent('set-lock-timing')).toEqual([{ t: 'set-lock-timing', timing: { minutes: 90 } }])
  expect(alerts()).toEqual([])
})

it('no automatic lock shows its note; presets and on-close send the matching timing', async () => {
  screen('never')
  await settle()
  expect(root.textContent).toContain('stays unlocked until you lock it')
  click(control('After 5 minutes of inactivity'))
  click(control('When all views close'))
  await settle()
  expect(sent('set-lock-timing').map((r) => r.timing)).toEqual([{ minutes: 5 }, 'on-close'])
})

it('change password: no current password, 8 code points, both fields match, fields cleared each time', async () => {
  screen()
  await settle()
  const [pw, again] = [control('New master password'), control('Repeat the password')]
  type(pw, '🔑🔑🔑🔑🔑🔑🔑')
  type(again, '🔑🔑🔑🔑🔑🔑🔑')
  button('Change password')!.click()
  await settle()
  expect(alerts()).toEqual(['The password needs at least 8 characters.'])
  expect(pw.value + again.value).toBe('')
  type(pw, '12345678')
  type(again, '12345679')
  button('Change password')!.click()
  await settle()
  expect(alerts()).toEqual(['The two passwords are different.'])
  expect(sent('change-password')).toEqual([])
  type(pw, '🔑🔑🔑🔑🔑🔑🔑🔑')
  type(again, '🔑🔑🔑🔑🔑🔑🔑🔑')
  button('Change password')!.click()
  await settle()
  expect(sent('change-password')).toEqual([{ t: 'change-password', password: '🔑🔑🔑🔑🔑🔑🔑🔑' }])
  expect(root.querySelector('[role=status]')!.textContent).toBe('Password changed.')
  expect(pw.value + again.value).toBe('')
})

it('recovery code: replacing warns first, and Cancel leaves the current code alone', async () => {
  screen({ minutes: 15 }, true)
  await settle()
  expect(root.textContent).toContain('A recovery code is set.')
  button('Replace recovery code')!.click()
  await settle()
  expect(root.textContent).toContain('stops working once you confirm the new one')
  expect(root.textContent).not.toContain('Save your recovery code')
  button('Continue')!.click()
  await settle()
  expect(root.textContent).toContain('Save your recovery code')
  button('Cancel')!.click()
  await settle()
  expect(root.textContent).toContain('A recovery code is set.')
  expect(sent('commit-recovery')).toEqual([])
})

it('without a recovery code, create opens the step directly', async () => {
  screen()
  await settle()
  expect(root.textContent).toContain('No recovery code yet.')
  button('Create recovery code')!.click()
  await settle()
  expect(root.textContent).toContain('Save your recovery code')
})

it('a settings load failure shows an error', async () => {
  send.mockImplementation(async () => {
    throw new Error('x')
  })
  screen()
  await settle()
  expect(alerts()).toEqual(['Settings could not be loaded. Close this view and open it again.'])
})

it('lock now and the entries for trash and backup', async () => {
  const go = vi.fn()
  mount(() => <Settings back={() => {}} go={go} timing={{ minutes: 15 }} hasRecoveryCode={false} />)
  await settle()
  button('Lock now')!.click()
  button('Trash')!.click()
  button('Backup and restore')!.click()
  expect(sent('lock')).toHaveLength(1)
  expect(go.mock.calls).toEqual([[{ name: 'trash' }], [{ name: 'backup' }]])
})

const downloads: string[] = []
const stubDownload = () => {
  downloads.length = 0
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }))
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download)
  })
}

it('backup: needs 8 code points that match; success downloads the dated file and shows its name', async () => {
  stubDownload()
  mount(() => <Backup back={() => {}} go={() => {}} />)
  await settle()
  const [pw, again] = [control('Backup password'), control('Repeat the backup password')]
  type(pw, '🔑🔑🔑🔑🔑🔑🔑')
  type(again, '🔑🔑🔑🔑🔑🔑🔑')
  button('Create backup')!.click()
  await settle()
  expect(alerts()).toEqual(['The password needs at least 8 characters.'])
  type(pw, 'longenough')
  type(again, 'different1')
  button('Create backup')!.click()
  await settle()
  expect(alerts()).toEqual(['The two passwords are different.'])
  expect(exportEncrypted).not.toHaveBeenCalled()

  type(pw, 'longenough')
  type(again, 'longenough')
  button('Create backup')!.click()
  await settle()
  const { backupFileName } = await import('../../src/backup/encrypted')
  const name = backupFileName(new Date())
  expect(exportEncrypted).toHaveBeenCalledWith([], 'longenough')
  expect(downloads).toEqual([name])
  expect(root.querySelector('[role=status]')!.textContent).toContain(name)
  expect(pw.value + again.value).toBe('')
  expect(name).toMatch(/^xthenticator-backup-\d{4}-\d{2}-\d{2}\.json$/)
})

it('backup: a failed export shows an error and downloads nothing', async () => {
  stubDownload()
  exportEncrypted.mockRejectedValueOnce(new Error('x'))
  mount(() => <Backup back={() => {}} go={() => {}} />)
  await settle()
  type(control('Backup password'), 'longenough')
  type(control('Repeat the backup password'), 'longenough')
  button('Create backup')!.click()
  await settle()
  expect(alerts()).toEqual(['Could not create the backup. Try again in a moment.'])
  expect(downloads).toEqual([])
})

it('backup in the popup hands off to the task window and has no password fields', async () => {
  const close = vi.spyOn(window, 'close').mockImplementation(() => {})
  mount(() => <Backup back={() => {}} go={() => {}} />, 'popup')
  await settle()
  expect(root.querySelector('input')).toBeNull()
  button('Open backup window')!.click()
  await settle()
  expect(sent('open-task')).toEqual([{ t: 'open-task', task: 'backup' }])
  expect(close).toHaveBeenCalled()
})

it('backup: notice about removing the extension, and restore opens the import screen', async () => {
  const go = vi.fn()
  mount(() => <Backup back={() => {}} go={go} />)
  await settle()
  expect(root.textContent).toContain('Removing the extension also removes its accounts')
  button('Restore from a file')!.click()
  expect(go).toHaveBeenCalledWith({ name: 'add', option: 'import' })
})
