import { Bad, attempt, draftOf, hashOf, isObject, num, str } from './common'
import { registerReader } from './registry'

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

registerReader({
  app: 'Aegis',
  match: ({ json }) => isObject(json) && isObject(json.header) && json.header.slots === null && isObject(json.db),
  read: ({ json }) => {
    const db = (json as { db: Record<string, unknown> }).db
    const groups = new Map(list(db.groups).flatMap((g) => (isObject(g) ? [[g.uuid, str(g.name)] as const] : [])))
    return list(db.entries).map((e) =>
      attempt(() => {
        if (!isObject(e) || !isObject(e.info)) throw new Bad('bad-field')
        const { info } = e
        if (e.type !== 'totp' && e.type !== 'hotp' && e.type !== 'steam') throw new Bad('unsupported')
        return draftOf({
          kind: e.type,
          issuer: str(e.issuer),
          name: str(e.name),
          secret: str(info.secret) ?? '',
          hash: hashOf(info.algo),
          digits: num(info.digits, 6),
          period: num(info.period, 30),
          counter: num(info.counter, 0),
          group: groups.get(list(e.groups)[0]),
          note: str(e.note),
          pinned: e.favorite === true,
        })
      }),
    )
  },
})
