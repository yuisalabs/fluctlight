import { expect, it } from 'vitest'
import { exportEncrypted } from '../../src/backup/encrypted'
import { passwordError } from '../../src/ui/forms'
import { MIN_PASSWORD_LENGTH, passwordLongEnough } from '../../src/vault/password'

const LOW = { m: 8, t: 1, p: 1 }
const seven = '🔑'.repeat(MIN_PASSWORD_LENGTH - 1)
const eight = '🔑'.repeat(MIN_PASSWORD_LENGTH)

it('one rule counts code points', () => {
  expect(MIN_PASSWORD_LENGTH).toBe(8)
  expect(passwordLongEnough(seven)).toBe(false)
  expect(passwordLongEnough(eight)).toBe(true)
})

it('UI form and backup export use the same rule', async () => {
  expect(passwordError(seven, seven)).toBe('short')
  expect(passwordError(eight, eight)).toBeNull()
  await expect(exportEncrypted([], seven, LOW)).rejects.toThrow()
  await expect(exportEncrypted([], eight, LOW)).resolves.toContain('xthenticator-backup')
})
