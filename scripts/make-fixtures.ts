import { base32Decode } from '../src/otp/base32'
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

let seq = 0
const aegisEntry = (type: string, name: string, issuer: string, info: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  type, uuid: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, name, issuer, note: '', icon: null, favorite: false, info, groups: [], ...extra,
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

const signed = (b: Uint8Array) => [...b].map((x) => (x > 127 ? x - 256 : x))
const freeotpToken = (o: Record<string, unknown>) => ({
  algo: 'SHA1', counter: 0, digits: 6, imageAlt: null, issuerAlt: null, labelAlt: null, period: 30, type: 'TOTP', ...o,
})
const fotpSecret = (s: string) => signed(base32Decode(s))
const fotpTokens = [
  freeotpToken({ issuerExt: 'Late', issuerInt: 'Late', label: 'carol', secret: fotpSecret(B32_3) }),
  freeotpToken({ issuerExt: 'Bank', issuerInt: 'Bank', issuerAlt: 'My Bank', label: 'bob', type: 'HOTP', counter: 4, digits: 8, algo: 'SHA256', secret: fotpSecret(B32_2) }),
  freeotpToken({ issuerExt: 'Example', issuerInt: 'Example', label: 'alice@example.com', secret: fotpSecret(B32), categories: ['Personal'] }),
  freeotpToken({ issuerExt: 'Steam', issuerInt: 'Steam', label: 'gabe', digits: 5, secret: fotpSecret(B32_3) }),
  freeotpToken({ issuerExt: 'Odd', issuerInt: 'Odd', label: 'sha3', algo: 'MD5', secret: fotpSecret(B32) }),
]
json('freeotp-plus.json', {
  tokens: fotpTokens,
  tokenOrder: ['Example:alice@example.com', 'Steam:gabe', 'Bank:bob', 'Odd:sha3'],
})

const xmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const prefs = (values: Record<string, string>) =>
  `<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n${Object.entries(values)
    .map(([k, v]) => `    <string name="${xmlEscape(k)}">${xmlEscape(v)}</string>`)
    .join('\n')}\n</map>\n`
put(
  'freeotp1-tokens.xml',
  prefs({
    'Late:carol': JSON.stringify(fotpTokens[0]),
    'Example:alice@example.com': JSON.stringify(fotpTokens[2]),
    'Old:dave': `otpauth://totp/Old:dave?secret=${B32_2}&issuer=Old&period=45`,
    'Bank:bob': JSON.stringify(fotpTokens[1]),
    tokenOrder: JSON.stringify(['Example:alice@example.com', 'Old:dave', 'Bank:bob']),
  }),
)
put('freeotp1-truncated.xml', prefs({ x: '1' }).replace('</map>\n', ''))

json('andotp-plain.json', [
  { secret: B32, issuer: 'Example', label: 'alice@example.com', digits: 6, type: 'TOTP', algorithm: 'SHA1', thumbnail: 'Default', last_used: 0, used_frequency: 0, period: 30, tags: ['Work', 'Other'] },
  { secret: B32_2, issuer: 'Bank', label: 'bob', digits: 8, type: 'HOTP', algorithm: 'SHA256', thumbnail: 'Default', last_used: 0, used_frequency: 0, counter: 9, tags: [] },
  { secret: B32_3, issuer: 'Steam', label: 'gabe', digits: 5, type: 'STEAM', algorithm: 'SHA1', thumbnail: 'Default', last_used: 0, used_frequency: 0, tags: [] },
  { secret: B32, issuer: 'Moto', label: 'm', digits: 6, type: 'MOTP', algorithm: 'MD5', thumbnail: 'Default', last_used: 0, used_frequency: 0, tags: [] },
  { secret: B32, issuer: 'NoCounter', label: 'n', digits: 6, type: 'HOTP', algorithm: 'SHA1', thumbnail: 'Default', last_used: 0, used_frequency: 0, tags: [] },
])

const raivo = (o: Record<string, string>) => ({
  issuer: '', account: '', secret: B32, algorithm: 'SHA1', digits: '6', kind: 'TOTP', timer: '30', pinned: 'false', counter: '0', iconType: '', iconValue: '', ...o,
})
json('raivo.json', [
  raivo({ issuer: 'Example', account: 'alice@example.com', pinned: 'true' }),
  raivo({ issuer: 'Bank', account: 'bob', secret: B32_2, algorithm: 'SHA256', digits: '8', kind: 'HOTP', counter: '3' }),
  raivo({ issuer: 'Old', account: 'md5', algorithm: 'MD5' }),
  raivo({ issuer: 'Slow', account: 'carol', secret: B32_3, timer: '60' }),
])
put('raivo-export.zip', Uint8Array.from([0x50, 0x4b, 0x03, 0x04, ...new Array(26).fill(0), ...new TextEncoder().encode('raivo-otp-export.json'), 1, 2, 3]))

json('authy-dump.json', [
  { name: 'Example', otpauth: `otpauth://totp/Example:alice?secret=${B32}&issuer=Example` },
  { name: 'Nameless', otpauth: `otpauth://totp/?secret=${B32_2}` },
  { name: 'Bad', otpauth: 'otpauth://totp/Bad?secret=%%%' },
])

const proton = (uri: string, entry_type: string, name: string | null, note: string | null = null) => ({
  id: `entry-${++seq}`, content: { uri, entry_type, name }, note,
})
json('proton.json', {
  version: 1,
  entries: [
    proton(`otpauth://totp/Example:alice@example.com?secret=${B32}&issuer=Example&algorithm=SHA1&digits=6&period=30`, 'Totp', 'alice@example.com', 'work account'),
    proton(`steam://${B32_3}`, 'Steam', 'gabe'),
    proton(`otpauth://totp/?secret=${B32_2}`, 'Totp', 'Nameless'),
    proton('otpauth://totp/Bad?secret=%%%', 'Totp', 'Bad'),
  ],
})
json('proton-encrypted.json', { version: 1, salt: 'AAAAAAAAAAAAAAAAAAAAAA==', content: 'AAAAAAAAAAAAAAAAAAAAAA==' })

json('sda-account.maFile', {
  shared_secret: btoa('12345678901234567890'),
  serial_number: '1234567890123456789',
  revocation_code: 'R12345',
  uri: 'otpauth://totp/Steam:gabe?secret=AAAA&issuer=Steam',
  server_time: 1700000000,
  account_name: 'gabe',
  token_gid: 'abcdef0123456789',
  identity_secret: btoa('identity-secret-not-imported'),
  secret_1: btoa('secret-one-not-imported'),
  status: 1,
  device_id: 'android:00000000-0000-4000-8000-000000000000',
  phone_number_hint: '1234',
  confirm_type: 1,
  fully_enrolled: true,
  Session: { SteamID: 76561190000000000, AccessToken: 'x', RefreshToken: 'y' },
})
json('sda-manifest.json', {
  encrypted: false,
  first_run: false,
  entries: [{ encryption_iv: null, encryption_salt: null, filename: '76561190000000000.maFile', steamid: 76561190000000000 }],
  periodic_checking: false,
  periodic_checking_interval: 5,
  periodic_checking_checkall: false,
  auto_confirm_market_transactions: false,
  auto_confirm_trades: false,
})
put('sda-encrypted.maFile', btoa('not-really-ciphertext-but-base64-shaped-text-for-the-fixture'))

const extEntry = (hash: string, index: number, o: Record<string, unknown>) => ({
  hash, index, type: 'totp', issuer: '', account: '', secret: B32, encrypted: false, counter: 0, period: 30, digits: 6, algorithm: 'SHA1', pinned: false, ...o,
})
json('authenticator-ext-plain.json', {
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1': extEntry('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 3, { type: 'steam', issuer: 'Steam', account: 'gabe', secret: B32_3 }),
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2': extEntry('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 0, { issuer: 'Example', account: 'alice@example.com', pinned: true }),
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3': extEntry('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', 1, { type: 'hotp', issuer: 'Bank', account: 'bob', secret: B32_2, counter: 5, digits: 8, algorithm: 'SHA256' }),
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4': extEntry('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4', 2, { type: 'hex', issuer: 'HexTotp', secret: '3132333435363738393031323334353637383930' }),
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5': extEntry('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5', 4, { type: 'hhex', issuer: 'HexHotp', secret: '3132333435363738393031323334353637383930', counter: 2 }),
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6': extEntry('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6', 5, { type: 'battle', issuer: 'Battle', account: 'b', secret: B32_2 }),
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7': extEntry('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7', 6, { issuer: 'Gost', algorithm: 'GOST3411_2012_256' }),
})

json('2fa-authenticator-plain.json', {
  version: '2.0',
  exportDate: '2026-01-01T00:00:00.000Z',
  accountCount: 4,
  accounts: [
    { id: 'id1', name: 'alice@example.com', issuer: 'Example', secret: B32, algorithm: 'SHA1', digits: 6, period: 30, createdAt: 1, group: 'Work', pinned: true, sites: ['example.com', 'https://www.Test.org/login'] },
    { id: 'id2', name: 'gabe', issuer: 'Steam', secret: B32_3, algorithm: 'SHA1', digits: 5, period: 30, createdAt: 2, type: 'steam' },
    { id: 'id3', name: 'bob', issuer: 'Bank', secret: B32_2, algorithm: 'SHA256', digits: 7, period: 60, createdAt: 3 },
    { id: 'id4', name: 'x', issuer: 'Odd', secret: B32, algorithm: 'SHA224', digits: 6, period: 30, createdAt: 4 },
  ],
})

await import('./make-encrypted-fixtures')
