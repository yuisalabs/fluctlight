import { Bad, attempt, draftOf, hashOf, isObject, num, str } from './common'
import { registerReader, type Entry } from './registry'

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const position = (s: unknown) => (isObject(s) && isObject(s.order) ? num(s.order.position, Infinity) : Infinity)

registerReader({
  app: '2FAS',
  match: ({ json }) => isObject(json) && Array.isArray(json.services) && !json.servicesEncrypted,
  read: ({ json }) => {
    const file = json as { services: unknown[]; groups?: unknown }
    const groups = new Map(list(file.groups).flatMap((g) => (isObject(g) ? [[g.id, str(g.name)] as const] : [])))
    const sorted = file.services.map((s, i) => ({ s, i })).sort((a, b) => position(a.s) - position(b.s) || a.i - b.i)
    return sorted.map(({ s }): Entry =>
      attempt(() => {
        if (!isObject(s) || !isObject(s.otp)) throw new Bad('bad-field')
        const { otp } = s
        const type = str(otp.tokenType)?.toUpperCase() ?? 'TOTP'
        if (type !== 'TOTP' && type !== 'HOTP' && type !== 'STEAM') throw new Bad('unsupported')
        return draftOf({
          kind: type === 'HOTP' ? 'hotp' : type === 'STEAM' ? 'steam' : 'totp',
          issuer: str(s.name) ?? str(otp.issuer),
          name: str(otp.account) ?? str(otp.label),
          secret: str(s.secret) ?? '',
          hash: hashOf(otp.algorithm),
          digits: num(otp.digits, 6),
          period: num(otp.period, 30),
          counter: num(otp.counter, 0),
          group: groups.get(s.groupId),
        })
      }),
    )
  },
})
