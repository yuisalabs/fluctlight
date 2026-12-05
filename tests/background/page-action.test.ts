import { beforeEach, expect, it, vi } from 'vitest'
import { pageAction, type PageArgs } from '../../src/background/page-action'

const TOAST = { copied: 'copied', shown: 'type it' }
const probe = (focusOnly = false) => pageAction({ mode: 'probe', token: 't1', focusOnly })
const fill = (code = '123456', autoSubmit = false) => pageAction({ mode: 'fill', token: 't1', code, autoSubmit, ...TOAST } as PageArgs)
const inputs = () => [...document.querySelectorAll('input')]

beforeEach(() => {
  document.body.innerHTML = ''
  delete (globalThis as Record<string, unknown>).__xthenticatorPin
})

it('fills 6 split single-digit inputs', async () => {
  document.body.innerHTML = `<form>${'<div><input maxlength="1" inputmode="numeric"></div>'.repeat(6)}</form>`
  expect(await probe()).toMatchObject({ field: true })
  expect(await fill()).toBe('filled')
  expect(inputs().map((i) => i.value).join('')).toBe('123456')
})

it('ignores password and email fields', async () => {
  document.body.innerHTML = '<input type="email" name="otp"><input type="password" name="password" autocomplete="current-password">'
  inputs()[1].focus()
  expect(await probe()).toMatchObject({ field: false })
  const write = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true })
  expect(await fill()).toBe('copied')
  expect(write).toHaveBeenCalledWith('123456')
  expect(inputs().map((i) => i.value)).toEqual(['', ''])
})

it('prefers the focused field and fires input and change', async () => {
  document.body.innerHTML = '<input id="a" autocomplete="one-time-code"><input id="b" name="code">'
  const b = inputs()[1]
  b.focus()
  const events: string[] = []
  b.addEventListener('input', () => events.push('input'))
  b.addEventListener('change', () => events.push('change'))
  await probe()
  expect(await fill()).toBe('filled')
  expect(b.value).toBe('123456')
  expect(inputs()[0].value).toBe('')
  expect(events).toEqual(['input', 'change'])
})

it('never picks an input without an OTP signal, such as a search box', async () => {
  document.body.innerHTML = '<input type="search" name="q"><input type="tel" name="phone">'
  expect(await probe()).toMatchObject({ field: false })
})

it('a phone or postcode field is never a code field, while an exact code length is', async () => {
  document.body.innerHTML = '<input type="tel" maxlength="10" inputmode="numeric"><input autocomplete="tel" maxlength="6" inputmode="numeric"><input autocomplete="postal-code" maxlength="6">'
  expect(await probe()).toMatchObject({ field: false })
  document.body.innerHTML = '<input maxlength="6" inputmode="numeric">'
  expect(await pageAction({ mode: 'probe', token: 't1', focusOnly: false, digits: 6 })).toMatchObject({ field: true })
  expect(await pageAction({ mode: 'probe', token: 't1', focusOnly: false, digits: 8 })).toMatchObject({ field: false })
  expect(await probe()).toMatchObject({ field: true })
})

it('address-section hints such as "billing postal-code" or "work tel" are excluded too', async () => {
  document.body.innerHTML = '<input autocomplete="billing postal-code" maxlength="6" inputmode="numeric"><input autocomplete="work tel" maxlength="6" inputmode="numeric">'
  expect(await probe()).toMatchObject({ field: false })
})

it('refuses a single field shorter than the code', async () => {
  document.body.innerHTML = '<input name="otp" maxlength="4">'
  await probe()
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }, configurable: true })
  document.execCommand = () => false
  expect(await fill()).toBe('shown')
  expect(inputs()[0].value).toBe('')
  expect(document.querySelector('[data-xthenticator-toast]')).not.toBeNull()
})

it('abandons the fill when the pinned field disappears or the token differs', async () => {
  document.body.innerHTML = '<input name="otp">'
  await probe()
  expect(await pageAction({ mode: 'fill', token: 'other', code: '1', autoSubmit: false, ...TOAST })).toBe('changed')
  document.body.innerHTML = '<input name="otp">'
  expect(await fill()).toBe('changed')
})

it('a frame without focus, or whose focus is a child frame, does not answer a focus-only probe', async () => {
  document.body.innerHTML = '<input name="otp"><iframe></iframe>'
  vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  expect(await probe(true)).toBeNull()
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  document.querySelector('iframe')!.focus()
  expect(await probe(true)).toBeNull()
  inputs()[0].focus()
  expect(await probe(true)).toMatchObject({ field: true, focused: true })
})

it('auto-submits a code-only form with exactly one submit button', async () => {
  document.body.innerHTML = '<form><label for="c">Verification code</label><input id="c"><button>Go</button></form>'
  const click = vi.fn((e: Event) => e.preventDefault())
  document.querySelector('button')!.addEventListener('click', click)
  await probe()
  expect(await fill('123456', true)).toBe('filled')
  expect(click).toHaveBeenCalledOnce()
})

it('does not auto-submit when the form has other fields, two buttons, or auto-submit is off', async () => {
  const cases = [
    ['<form><input name="otp"><input name="remember-label"><button>Go</button></form>', true],
    ['<form><input name="otp"><button>Go</button><button>Back</button></form>', true],
    ['<form><input name="otp"><button>Go</button></form>', false],
  ] as const
  for (const [html, auto] of cases) {
    document.body.innerHTML = html
    const click = vi.fn((e: Event) => e.preventDefault())
    for (const b of document.querySelectorAll('button')) b.addEventListener('click', click)
    await probe()
    expect(await fill('123456', auto)).toBe('filled')
    expect(click).not.toHaveBeenCalled()
  }
})

it('copy mode copies and shows a toast, unless the code expired', async () => {
  const write = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true })
  expect(await pageAction({ mode: 'copy', code: '654321', deadline: Date.now() - 1, ...TOAST })).toBe('expired')
  expect(await pageAction({ mode: 'copy', code: '654321', deadline: Date.now() + 5000, ...TOAST })).toBe('copied')
  expect(write).toHaveBeenCalledWith('654321')
})
