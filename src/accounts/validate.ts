export type AccountEditField = 'issuer' | 'name' | 'digits' | 'period' | 'counter' | 'group'

export class AccountEditError extends Error {
  override name = 'AccountEditError'
  constructor(readonly field: AccountEditField) {
    super(`invalid ${field}`)
  }
}

export function normalizeGroup(group: string | undefined): string | undefined {
  const g = group?.trim()
  if (!g) return undefined
  if ([...g].length > 64) throw new AccountEditError('group')
  return g
}

export function checkInt(field: AccountEditField, v: number, min: number, max = Infinity): number {
  if (!Number.isInteger(v) || v < min || v > max) throw new AccountEditError(field)
  return v
}
