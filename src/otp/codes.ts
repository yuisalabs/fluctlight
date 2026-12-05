import { FIXED_PARAMS, type Account } from './account'

const STEAM_ALPHABET = '23456789BCDFGHJKMNPQRTVWXY'

type CodeParams = Pick<Account, 'kind' | 'secret' | 'hash' | 'digits' | 'period' | 'counter'>

export async function generateCode(acc: CodeParams, nowMs: number): Promise<string> {
  const { hash, digits, period } = acc.kind === 'steam' || acc.kind === 'battle' ? FIXED_PARAMS[acc.kind] : acc
  const counter = acc.kind === 'hotp' ? (acc.counter ?? 0) : Math.floor(nowMs / 1000 / period)

  const msg = new DataView(new ArrayBuffer(8))
  msg.setBigUint64(0, BigInt(counter))
  const key = await crypto.subtle.importKey('raw', acc.secret, { name: 'HMAC', hash }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg))
  const offset = mac[mac.length - 1] & 15
  let value = new DataView(mac.buffer).getUint32(offset) & 0x7fffffff

  if (acc.kind === 'steam') {
    let out = ''
    for (let i = 0; i < 5; i++, value = Math.floor(value / 26)) out += STEAM_ALPHABET[value % 26]
    return out
  }
  return String(value % 10 ** digits).padStart(digits, '0')
}
