import type { Account } from '../otp/account'

export function filterAccounts(list: Account[], query: string): Account[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  return list.filter((a) => {
    if (a.trashedAt !== undefined) return false
    const hay = [a.issuer, a.name, a.group ?? '', a.note].join('\n').toLowerCase()
    return terms.every((t) => hay.includes(t))
  })
}

export function sortForList(list: Account[], byName: boolean): Account[] {
  if (!byName) return [...list]
  const key = (a: Account) => `${a.issuer}\n${a.name}`
  return [...list].sort((a, b) => key(a).localeCompare(key(b), undefined, { sensitivity: 'base' }))
}
