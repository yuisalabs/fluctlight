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
