import { beforeEach, expect, it } from 'vitest'
import { findTargets } from '../../src/content/fields'

const page = (html: string) => {
  document.body.innerHTML = html
  return findTargets(document)
}

beforeEach(() => {
  document.body.innerHTML = ''
})

it('autocomplete=one-time-code is a target', () => {
  const t = page('<form><input id="c" autocomplete="one-time-code"></form>')
  expect(t).toHaveLength(1)
  expect(t[0].inputs[0].id).toBe('c')
})

it('name, label and numeric length hints are targets', () => {
  expect(page('<input name="login_otp">')).toHaveLength(1)
  expect(page('<label for="x">Verification code</label><input id="x">')).toHaveLength(1)
  expect(page('<input inputmode="numeric" maxlength="6">')).toHaveLength(1)
})

it('email and current-password fields are not', () => {
  expect(page('<input type="email" name="otp_email"><input type="password" autocomplete="current-password" name="otp"><input type="search" name="otp">')).toEqual([])
  expect(page('<input type="tel" autocomplete="tel" name="otp"><input autocomplete="username" name="verification"><input name="phone" inputmode="numeric" maxlength="6">')).toEqual([])
  expect(page('<input type="text" name="q"><input hidden name="otp"><input style="display:none" name="totp"><input disabled name="otp">')).toEqual([])
})

it('six single-digit inputs form one target', () => {
  const t = page('<form>' + '<input maxlength="1">'.repeat(6) + '</form>')
  expect(t).toHaveLength(1)
  expect(t[0].inputs).toHaveLength(6)
})

it('boxes in separate wrappers group, two stray boxes do not', () => {
  expect(page('<div>' + '<span><input maxlength="1"></span>'.repeat(6) + '</div>')[0].inputs).toHaveLength(6)
  expect(page('<div><input maxlength="1"><input maxlength="1"></div>')).toEqual([])
})

it('at most three targets per document', () => {
  expect(page('<input name="otp">'.repeat(5))).toHaveLength(3)
})
