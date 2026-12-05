import { attempt, draftOf, hashOf, isObject, num, str } from './common'
import { registerReader, type Entry } from './registry'

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

registerReader({
  app: 'FIDO Credential Exchange',
  match: ({ json }) =>
    isObject(json) && isObject(json.version) && typeof json.version.major === 'number' && Array.isArray(json.accounts),
  read: ({ json }) => {
    const entries: Entry[] = []
    for (const account of list((json as { accounts: unknown }).accounts)) {
      for (const item of list(isObject(account) ? account.items : undefined)) {
        if (!isObject(item)) continue
        for (const cred of list(item.credentials)) {
          if (!isObject(cred) || cred.type !== 'totp') continue
          entries.push(
            attempt(() =>
              draftOf({
                issuer: str(cred.issuer) ?? str(item.title),
                name: str(cred.username) ?? str(item.subtitle),
                secret: str(cred.secret) ?? '',
                hash: hashOf(cred.algorithm),
                digits: num(cred.digits, 6),
                period: num(cred.period, 30),
                group: str(list(item.tags)[0]),
                pinned: item.favorite === true,
                sites: isObject(item.scope) ? list(item.scope.urls).filter((u): u is string => typeof u === 'string') : [],
              }),
            ),
          )
        }
      }
    }
    return entries
  },
})
