import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { render } from 'solid-js/web'
import type { ViewState } from '../../src/background/protocol'

const send = vi.fn()
vi.mock('../../src/background/client', async (orig) => ({ ...(await orig<typeof import('../../src/background/client')>()), send: (r: unknown) => send(r) }))

const { RequestError } = await import('../../src/background/client')
const { Unlock } = await import('../../src/ui/screens/unlock')
const { Setup } = await import('../../src/ui/screens/setup')
const { RecoveryStep } = await import('../../src/ui/screens/recovery-step')

let root: HTMLDivElement
let dispose: () => void
const mount = (f: () => unknown) => {
  root = document.body.appendChild(document.createElement('div'))
  dispose = render(f as () => never, root)
}
const tick = () => new Promise((r) => setTimeout(r, 0))
const input = (label: string) => [...root.querySelectorAll('label')].find((l) => l.textContent === label)!.control as HTMLInputElement
const type = (el: HTMLInputElement, v: string) => {
  el.value = v
  el.dispatchEvent(new InputEvent('input', { bubbles: true }))
}
const button = (text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent === text)
const submit = () => root.querySelector('form')!.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))

const STATE: ViewState = { hasVault: true, locked: true, hasRecoveryCode: false, lockTiming: { minutes: 15 } }

beforeEach(() => send.mockReset())
afterEach(() => {
  dispose()
  root.remove()
})

it('unlock: forgot link only with a recovery code, footer rule, field focused and cleared, wrong password announced', async () => {
  mount(() => <Unlock state={STATE} forgot={() => {}} />)
  await tick()
  expect(button('Forgot your password? Use the recovery code')).toBeUndefined()
  expect(root.textContent).toContain('Locks after 15 minutes without activity.')
  const field = input('Master password')
  expect(document.activeElement).toBe(field)
  submit()
  expect(send).not.toHaveBeenCalled()
  send.mockRejectedValueOnce(new RequestError('BadSecretError'))
  type(field, 'not-it-at-all')
  submit()
  expect(field.value).toBe('')
  await tick()
  expect(send).toHaveBeenCalledWith({ t: 'unlock', password: 'not-it-at-all' })
  expect(root.querySelector('[role=alert]')!.textContent).toBe('That password is not correct.')
  dispose()
  root.remove()
  mount(() => <Unlock state={{ ...STATE, hasRecoveryCode: true, lockTiming: 'on-close' }} forgot={() => {}} />)
  expect(button('Forgot your password? Use the recovery code')).toBeDefined()
  expect(root.textContent).toContain('Locks when every xthenticator view is closed.')
})

it('setup: a short or mismatched password shows an error, clears both fields and creates nothing', async () => {
  const setFlow = vi.fn()
  mount(() => <Setup setFlow={setFlow} />)
  type(input('Master password'), 'abc')
  type(input('Repeat the password'), 'abc')
  submit()
  expect(root.querySelector('[role=alert]')!.textContent).toBe('The password needs at least 8 characters.')
  expect(input('Master password').value).toBe('')
  expect(input('Repeat the password').value).toBe('')
  type(input('Master password'), 'long enough 1')
  type(input('Repeat the password'), 'long enough 2')
  submit()
  expect(root.querySelector('[role=alert]')!.textContent).toBe('The two passwords are different.')
  expect(send).not.toHaveBeenCalled()
  send.mockResolvedValueOnce(null)
  type(input('Master password'), 'long enough 1')
  type(input('Repeat the password'), 'long enough 1')
  submit()
  await tick()
  expect(send).toHaveBeenCalledWith({ t: 'setup', password: 'long enough 1' })
  expect(setFlow.mock.calls).toEqual([['setup-creating'], ['setup-recovery']])
})

it('recovery step: no download in the popup, continue waits for the last 4, a lock discards the code', async () => {
  const unlock = vi.fn()
  mount(() => <RecoveryStep kind="popup" done={() => {}} unlock={unlock} />)
  expect(button('Download')).toBeUndefined()
  const code = root.querySelector('.code')!.textContent!.trim()
  expect(code).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/)
  const go = button('Continue') as HTMLButtonElement
  expect(go.disabled).toBe(true)
  type(input('Type the last 4 characters of the code'), code.slice(-4).toLowerCase())
  expect(go.disabled).toBe(false)
  send.mockRejectedValueOnce(new RequestError('LockedError'))
  submit()
  await tick()
  expect(send).toHaveBeenCalledWith({ t: 'commit-recovery', code })
  expect(root.textContent).not.toContain(code)
  expect(root.querySelector('[role=alert]')!.textContent).toContain('your previous code still works')
  button('Go to unlock')!.click()
  expect(unlock).toHaveBeenCalled()
})

it('recovery step outside the popup offers download, and Cancel when given', () => {
  mount(() => <RecoveryStep kind="window" done={() => {}} unlock={() => {}} cancel={() => {}} />)
  expect(button('Download')).toBeDefined()
  expect(button('Cancel')).toBeDefined()
})
