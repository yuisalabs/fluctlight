import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { render } from 'solid-js/web'
import { createStore } from 'solid-js/store'
import type { Request } from '../../src/background/protocol'

const send = vi.fn()
vi.mock('../../src/background/client', async (orig) => ({
  ...(await orig<typeof import('../../src/background/client')>()),
  send: (r: unknown) => send(r),
  connectView: () => ({ activity: () => {} }),
}))

const { RequestError } = await import('../../src/background/client')
const { ViewContext } = await import('../../src/ui/view')
const { Add } = await import('../../src/ui/screens/add')
const { Review } = await import('../../src/ui/screens/add-review')
const { typedBatch } = await import('../../src/ui/add-logic')

let replies: Record<string, (r: Request & Record<string, unknown>) => unknown>
let root: HTMLDivElement
let dispose: (() => void) | undefined
const mount = (f: () => unknown, kind: 'popup' | 'window' | 'task' = 'window') => {
  root = document.body.appendChild(document.createElement('div'))
  dispose = render(() => {
    const [changes] = createStore({ vault: 0, settings: 0, history: 0, clock: 0, tab: 0 })
    return <ViewContext.Provider value={{ kind, changes }}>{f() as never}</ViewContext.Provider>
  }, root)
}
const settle = async (n = 5) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0))
}
const button = (text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.includes(text)) as HTMLButtonElement
const input = (label: string) => [...root.querySelectorAll('label')].find((l) => l.textContent === label)!.control as HTMLInputElement
const type = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => {
  el.value = v
  el.dispatchEvent(new InputEvent('input', { bubbles: true }))
}
const exact = (text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement
const submit = (b: HTMLButtonElement) => b.closest('form')!.requestSubmit()
const alerts = () => [...root.querySelectorAll('[role=alert]')].map((a) => a.textContent).filter(Boolean)
const sent = (t: string) => send.mock.calls.map(([r]) => r).filter((r) => r.t === t)
const close = vi.fn()
const ADV = { kind: 'totp', hash: 'SHA-1', digits: '6', period: '30', counter: '0' } as const

// jsdom's Blob has no arrayBuffer(); browsers do.
Blob.prototype.arrayBuffer ??= function (this: Blob) {
  return new Promise<ArrayBuffer>((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.readAsArrayBuffer(this)
  })
}

beforeEach(() => {
  send.mockReset()
  close.mockReset()
  vi.spyOn(window, 'close').mockImplementation(close)
  replies = { accounts: () => [] }
  send.mockImplementation(async (r: Request & Record<string, unknown>) => {
    const f = replies[r.t]
    if (!f) throw new Error(`unexpected ${r.t}`)
    return f(r)
  })
})
afterEach(() => {
  dispose?.()
  dispose = undefined
  root.remove()
  vi.restoreAllMocks()
})

it('confirm: one group for the batch, the 500 cap and failure count are shown, the button counts drafts', async () => {
  const links = Array.from({ length: 502 }, (_, i) => `otpauth://totp/S:u${i}?secret=JBSWY3DPEHPK3PXP`).join(' ') + ' otpauth://totp/x?secret=!!'
  const batch = typedBatch(links, ADV)
  if (typeof batch === 'string') throw new Error(batch)
  const save = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue({ added: 499, duplicates: 1 })
  const done = vi.fn()
  mount(() => <Review batch={batch} save={save} done={done} back={() => {}} />)
  await settle()
  expect(root.querySelectorAll('fieldset.draft')).toHaveLength(500)
  expect(root.textContent).toContain('Only the first 500 accounts were read')
  expect(root.textContent).toContain('1 item could not be read')
  const add = button('Add 500 accounts')
  type(input('Group for these accounts'), 'x'.repeat(65))
  submit(add)
  await settle()
  expect(alerts()).toEqual(['The group name can have at most 64 characters.'])
  expect(save).not.toHaveBeenCalled()
  type(input('Group for these accounts'), 'Work')
  submit(add)
  await settle()
  expect(alerts()).toEqual(['Could not save the accounts. Try again in a moment.'])
  submit(add)
  await settle()
  expect(save.mock.calls[1][0][0]).toMatchObject({ issuer: 'S', name: 'u0', group: 'Work' })
  expect(done).toHaveBeenCalledWith({ added: 499, duplicates: 1, failures: batch.failures, capped: true })
})

it('enter secret → confirm → result → Done returns to the list', async () => {
  replies.add = (r) => ({ added: (r.drafts as unknown[]).length, duplicates: 0 })
  const back = vi.fn()
  mount(() => <Add back={back} />)
  button('Enter secret').click()
  await settle()
  const field = input('Secret key or otpauth link')
  expect(document.activeElement).toBe(field)
  expect(button('Next').disabled).toBe(true)
  type(field, 'not!valid')
  submit(button('Next'))
  expect(alerts()).toEqual(['The secret key is not valid.'])
  expect(field.getAttribute('aria-invalid')).toBe('true')
  type(field, 'JBSWY3DPEHPK3PXP')
  submit(button('Next'))
  await settle()
  type(input('Service name'), 'Mail')
  submit(button('Add account'))
  await settle()
  expect(sent('add')[0].drafts[0]).toMatchObject({ kind: 'totp', issuer: 'Mail', secret: 'SGVsbG8h3q2+7w==' })
  expect(root.querySelector('[role=status]')!.textContent).toBe('1 account added.')
  button('Done').click()
  expect(back).toHaveBeenCalled()
})

it('scan this tab: issues a one-time key, asks for the capture and closes the popup; a failure explains what to do', async () => {
  replies['issue-one-time-key'] = () => 'tok'
  replies.capture = () => null
  mount(() => <Add back={() => {}} />, 'popup')
  button('Scan QR on this tab').click()
  await settle()
  expect(sent('capture')).toEqual([{ t: 'capture', token: 'tok' }])
  expect(close).toHaveBeenCalled()
  replies.capture = () => Promise.reject(new RequestError('CaptureError'))
  button('Scan QR on this tab').click()
  await settle()
  expect(alerts()[0]).toMatch(/open xthenticator from the toolbar there/)
})

it('the popup hands file choosing and a first camera use to the task window; a failed open shows an error', async () => {
  replies['open-task'] = () => null
  Object.defineProperty(navigator, 'permissions', { value: { query: async () => ({ state: 'prompt' }) }, configurable: true })
  mount(() => <Add back={() => {}} />, 'popup')
  button('Scan with camera').click()
  await settle()
  expect(sent('open-task')).toEqual([{ t: 'open-task', task: 'camera' }])
  button('From image').click()
  await settle()
  button('Choose images').click()
  await settle()
  expect(sent('open-task')[1]).toEqual({ t: 'open-task', task: 'image' })
  replies['open-task'] = () => Promise.reject(new RequestError('no-reply'))
  button('Back').click()
  button('Import from another app').click()
  await settle()
  button('Choose files').click()
  await settle()
  expect(alerts()).toEqual(['Could not open a separate window for this. Try again in a moment.'])
})

it('an image that cannot be read goes straight to the result, reported by file name', async () => {
  vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('bad image')))
  mount(() => <Add back={() => {}} option="image" />)
  const file = new File(['x'], 'shot.png', { type: 'image/png' })
  const picker = root.querySelector('input[type=file]') as HTMLInputElement
  Object.defineProperty(picker, 'files', { value: [file], configurable: true })
  picker.dispatchEvent(new Event('change', { bubbles: true }))
  await settle(10)
  expect(root.textContent).toContain('No accounts were added.')
  expect(root.textContent).toContain('shot.png: The image could not be read.')
  vi.unstubAllGlobals()
})

it('import: wrong password shows the error and allows a retry; Cancel skips; one save; failures listed by file', async () => {
  replies.add = (r) => ({ added: (r.drafts as unknown[]).length, duplicates: 1 })
  const fixture = (name: string) => new File([readFileSync(`tests/fixtures/${name}`)], name)
  mount(() => <Add back={() => {}} option="import" />, 'task')
  const picker = root.querySelector('input[type=file]') as HTMLInputElement
  Object.defineProperty(picker, 'files', { value: [fixture('2fas-encrypted.2fas'), fixture('aegis-encrypted.json'), fixture('sda-manifest.json')], configurable: true })
  picker.dispatchEvent(new Event('change', { bubbles: true }))
  await vi.waitFor(() => expect(root.textContent).toContain('2fas-encrypted.2fas is encrypted.'))
  const field = input('Backup password')
  expect(document.activeElement).toBe(field)
  expect(exact('Import').disabled).toBe(true)
  type(field, 'wrong one')
  submit(exact('Import'))
  await vi.waitFor(() => expect(alerts()).toEqual(['That password did not open the backup.']))
  expect(input('Backup password').value).toBe('')
  type(input('Backup password'), 'correct horse battery')
  submit(exact('Import'))
  await vi.waitFor(() => expect(root.textContent).toContain('aegis-encrypted.json is encrypted.'))
  expect(alerts()).toEqual([])
  button('Cancel').click()
  await vi.waitFor(() => expect(root.querySelector('[role=status]')?.textContent).toMatch(/accounts? added/))
  expect(sent('add')).toHaveLength(1)
  expect(root.textContent).toContain('1 already in xthenticator, skipped.')
  expect(root.textContent).toContain('aegis-encrypted.json: Encrypted, skipped without a password.')
  expect(root.textContent).toContain('sda-manifest.json: This file holds no keys.')
}, 20000)

it('import: cancelling the only file just closes the form', async () => {
  mount(() => <Add back={() => {}} option="import" />, 'task')
  const picker = root.querySelector('input[type=file]') as HTMLInputElement
  Object.defineProperty(picker, 'files', { value: [new File([readFileSync('tests/fixtures/2fas-encrypted.2fas')], 'a.2fas')], configurable: true })
  picker.dispatchEvent(new Event('change', { bubbles: true }))
  await vi.waitFor(() => expect(button('Cancel')).toBeTruthy())
  button('Cancel').click()
  await settle()
  expect(root.querySelector('form')).toBeNull()
  expect(button('Choose files').disabled).toBe(false)
  expect(sent('add')).toEqual([])
})
