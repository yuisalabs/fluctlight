import type { Account } from '../../src/otp/account'

export const PASSWORD = 'correct horse'

export const account = (id: string): Account => ({
  id,
  kind: 'totp',
  issuer: 'Example',
  name: `${id}@example.com`,
  secret: new TextEncoder().encode('12345678901234567890'),
  hash: 'SHA-1',
  digits: 6,
  period: 30,
  note: '',
  pinned: false,
  sites: [],
  createdAt: 1,
  updatedAt: 1,
})
