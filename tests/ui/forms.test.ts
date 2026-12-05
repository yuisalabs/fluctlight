import { expect, it } from 'vitest'
import { lastFourMatches, passwordError } from '../../src/ui/forms'

it('setup validation: at least 8 characters, both entries equal', () => {
  expect(passwordError('short', 'short')).toBe('short')
  expect(passwordError('1234567', '1234567')).toBe('short')
  expect(passwordError('12345678', '12345679')).toBe('mismatch')
  expect(passwordError('12345678', '12345678')).toBeNull()
  expect(passwordError('', '')).toBe('short')
})

it('password length counts characters, not UTF-16 units', () => {
  expect(passwordError('🔑🔑🔑🔑', '🔑🔑🔑🔑')).toBe('short')
})

it('recovery last 4 matching is forgiving: case, spaces, hyphens, I/L as 1, O as 0', () => {
  const code = 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-0A1B'
  expect(lastFourMatches(code, '0A1B')).toBe(true)
  expect(lastFourMatches(code, '0a1b')).toBe(true)
  expect(lastFourMatches(code, ' oa-lb ')).toBe(true)
  expect(lastFourMatches(code, 'Oaib')).toBe(true)
  expect(lastFourMatches(code, '0A1')).toBe(false)
  expect(lastFourMatches(code, '0A1B5')).toBe(false)
  expect(lastFourMatches(code, '2345')).toBe(false)
  expect(lastFourMatches(code, '')).toBe(false)
})
