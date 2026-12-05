import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = join(import.meta.dirname, '..', 'tests', 'fixtures')
mkdirSync(dir, { recursive: true })
const put = (name: string, data: string | Uint8Array) => writeFileSync(join(dir, name), data)
const json = (name: string, value: unknown) => put(name, JSON.stringify(value, null, 2))

const B32 = 'JBSWY3DPEHPK3PXP'
const B32_2 = 'GEZDGNBVGY3TQOJQ'
const B32_3 = 'MFRGGZDFMZTWQ2LK'

function varint(n: number): number[] {
  const out: number[] = []
  for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128)
  return [...out, n]
}
const field = (no: number, wire: number, body: number[]) => [...varint(no * 8 + wire), ...body]
const bytesField = (no: number, b: Uint8Array | number[]) => field(no, 2, [...varint(b.length), ...b])
const textField = (no: number, s: string) => bytesField(no, new TextEncoder().encode(s))
const intField = (no: number, n: number) => field(no, 0, varint(n))

function migrationLink(entries: { secret: number[]; name: string; issuer: string; algo: number; digits: number; type: number; counter?: number }[]) {
  const payload = [
    ...entries.flatMap((e) =>
      bytesField(1, [
        ...bytesField(1, e.secret),
        ...textField(2, e.name),
        ...textField(3, e.issuer),
        ...intField(4, e.algo),
        ...intField(5, e.digits),
        ...intField(6, e.type),
        ...(e.counter === undefined ? [] : intField(7, e.counter)),
      ]),
    ),
    ...intField(2, 1),
    ...intField(3, 1),
    ...intField(4, 0),
  ]
  return `otpauth-migration://offline?data=${encodeURIComponent(btoa(String.fromCharCode(...payload)))}`
}
const raw = (s: string) => [...new TextEncoder().encode(s)]

put(
  'links.txt',
  [
    `otpauth://totp/Example:alice@example.com?secret=${B32}&issuer=Example`,
    `otpauth://hotp/Bank:bob?secret=${B32_2}&counter=7&digits=8&algorithm=SHA256`,
    'not a link',
    'otpauth://totp/Broken?secret=%%%',
    `otpauth://totp/Late:carol?secret=${B32_3}&period=60`,
  ].join('\n'),
)

put(
  'google-migration.txt',
  migrationLink([
    { secret: raw('12345678901234567890'), name: 'Example:alice@example.com', issuer: 'Example', algo: 1, digits: 1, type: 2 },
    { secret: raw('abcdefghij'), name: 'bob', issuer: 'Bank', algo: 2, digits: 2, type: 1, counter: 5 },
    { secret: raw('zzzzzzzzzz'), name: 'seven', issuer: 'Odd', algo: 1, digits: 3, type: 2 },
    { secret: raw('md5md5md5md'), name: 'old', issuer: 'Legacy', algo: 4, digits: 1, type: 2 },
  ]) + '\n',
)

json('cxf.json', {
  version: { major: 1, minor: 0 },
  exporterRpId: 'example.org',
  exporterDisplayName: 'Example Exporter',
  timestamp: 1700000000,
  accounts: [
    {
      id: 'YWNj',
      username: 'alice',
      email: 'alice@example.com',
      collections: [],
      items: [
        {
          id: 'aXRlbTE',
          title: 'Example',
          subtitle: 'alice@example.com',
          favorite: true,
          tags: ['Work', 'Other'],
          scope: { urls: ['https://www.example.com/login'] },
          credentials: [
            { type: 'password', username: 'alice', password: 'hunter2' },
            { type: 'totp', secret: B32, period: 30, digits: 6, algorithm: 'sha1', username: 'alice@example.com', issuer: 'Example' },
          ],
        },
        {
          id: 'aXRlbTI',
          title: 'Only password',
          credentials: [{ type: 'password', password: 'x' }],
        },
        {
          id: 'aXRlbTM',
          title: 'Strong',
          credentials: [{ type: 'totp', secret: B32_2, period: 60, digits: 8, algorithm: 'sha256', issuer: 'Strong' }],
        },
        {
          id: 'aXRlbTQ',
          title: 'Odd',
          credentials: [{ type: 'totp', secret: B32_3, period: 30, digits: 6, algorithm: 'md5', issuer: 'Odd' }],
        },
      ],
    },
  ],
})

const aegisEntry = (type: string, name: string, issuer: string, info: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  type, uuid: crypto.randomUUID(), name, issuer, note: '', icon: null, favorite: false, info, groups: [], ...extra,
})
json('aegis-plain.json', {
  version: 1,
  header: { slots: null, params: null },
  db: {
    version: 3,
    entries: [
      aegisEntry('totp', 'alice@example.com', 'Example', { secret: B32, algo: 'SHA1', digits: 6, period: 30 }, { note: 'work login', favorite: true, groups: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'] }),
      aegisEntry('hotp', 'bob', 'Bank', { secret: B32_2, algo: 'SHA256', digits: 8, counter: 12 }),
      aegisEntry('steam', 'gabe', 'Steam', { secret: B32_3, algo: 'SHA1', digits: 5, period: 30 }),
      aegisEntry('yandex', 'ivan', 'Yandex', { secret: B32, algo: 'SHA256', digits: 8, period: 30, pin: '1234' }),
      aegisEntry('totp', 'long', 'Digits', { secret: B32, algo: 'SHA1', digits: 12, period: 30 }),
      aegisEntry('totp', 'carol', 'Last', { secret: B32_2, algo: 'SHA512', digits: 7, period: 45 }),
    ],
    groups: [
      { uuid: '11111111-1111-4111-8111-111111111111', name: 'Work' },
      { uuid: '22222222-2222-4222-8222-222222222222', name: 'Second' },
    ],
  },
})

const twofasService = (name: string, position: number, otp: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  name, secret: B32, updatedAt: 1700000000000, serviceTypeID: null, otp, order: { position }, badge: null, icon: null, groupId: null, ...extra,
})
json('2fas-plain.2fas', {
  services: [
    twofasService('Third', 2, { account: 'carol', issuer: 'Third', digits: 6, period: 30, algorithm: 'SHA1', tokenType: 'TOTP' }, { secret: B32_3 }),
    twofasService('First', 0, { account: 'alice@example.com', issuer: 'First', digits: 6, period: 30, algorithm: 'SHA1', tokenType: 'TOTP' }, { groupId: 'g1' }),
    twofasService('Second', 1, { account: 'bob', digits: 8, period: 60, algorithm: 'SHA256', tokenType: 'HOTP', counter: 3 }, { secret: B32_2 }),
    twofasService('Steam', 3, { account: 'gabe', digits: 5, period: 30, algorithm: 'SHA1', tokenType: 'STEAM' }),
    twofasService('Odd', 4, { account: 'x', digits: 6, period: 30, algorithm: 'SHA224', tokenType: 'TOTP' }),
  ],
  groups: [{ id: 'g1', name: 'Personal', isExpanded: true, updatedAt: 1700000000000 }],
  updatedAt: 1700000000000,
  schemaVersion: 4,
  appVersionCode: 1,
  appVersionName: '1.0',
  appOrigin: 'android',
  reference: null,
  servicesEncrypted: null,
})

json('bitwarden-plain.json', {
  encrypted: false,
  folders: [{ id: 'f1', name: 'Finance' }],
  items: [
    { id: 'i1', folderId: 'f1', type: 1, name: 'Example', notes: 'remember', favorite: true,
      login: { username: 'alice@example.com', password: 'pw', totp: `otpauth://totp/alice%40example.com?secret=${B32}&period=30`, uris: [{ match: null, uri: 'https://www.Example.com/login' }, { match: null, uri: 'androidapp://com.example' }] } },
    { id: 'i2', folderId: null, type: 1, name: 'Gaming', notes: null, favorite: false, login: { username: 'gabe', totp: `steam://${B32_3}`, uris: [] } },
    { id: 'i3', folderId: null, type: 1, name: 'Bare', notes: null, favorite: false, login: { username: 'bob', totp: B32_2, uris: [] } },
    { id: 'i4', folderId: null, type: 1, name: 'No totp', notes: null, favorite: false, login: { username: 'zed', password: 'x', totp: null, uris: [] } },
    { id: 'i5', folderId: null, type: 2, name: 'A note', notes: 'text', favorite: false, secureNote: { type: 0 } },
    { id: 'i6', folderId: null, type: 1, name: 'Broken', notes: null, favorite: false, login: { username: 'q', totp: 'otpauth://totp/Broken?secret=%%%' } },
  ],
})
json('bitwarden-encrypted.json', {
  encrypted: true,
  encKeyValidation_DO_NOT_EDIT: '2.AAAAAAAAAAAAAAAAAAAAAA==|AAAA|AAAA',
  data: '2.AAAAAAAAAAAAAAAAAAAAAA==|AAAA|AAAA',
})
