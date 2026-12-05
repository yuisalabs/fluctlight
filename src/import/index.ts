import type { AccountDraft } from '../otp/account'
import { Bad, finalize } from './common'
import { FileFailure, findReader, type AskPassword, type ImportFailure } from './registry'
import './links'
import './cxf'
import './aegis'
import './twofas'
import './bitwarden'
import './freeotp'
import './appstores'
import './encrypted'
import './freeotp2'
import './ext-encrypted'
import './browser-ext'
import '../backup/encrypted'

export type { ImportFailure } from './registry'
export { FileFailure, registerReader, type Reader, type ImportFile, type Entry, type AskPassword } from './registry'

export type ImportFileFailure = { source: string; reason: ImportFailure; app?: string }
export type ImportResult = { drafts: AccountDraft[]; failures: ImportFileFailure[] }

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024

export async function importFile(name: string, bytes: Uint8Array, askPassword: AskPassword): Promise<ImportResult> {
  const drafts: AccountDraft[] = []
  const failures: ImportFileFailure[] = []
  const fail = (source: string, reason: ImportFailure, app?: string) =>
    failures.push(app ? { source, reason, app } : { source, reason })
  const result = () => ({ drafts, failures })

  if (bytes.length > MAX_IMPORT_BYTES) {
    fail(name, 'too-large')
    return result()
  }
  const text = new TextDecoder().decode(bytes)
  let json: unknown
  if (/^\s*[[{]/.test(text)) {
    try {
      json = JSON.parse(text)
    } catch {
      fail(name, 'corrupt')
      return result()
    }
  }
  const file = { name, bytes, text, json }
  const reader = findReader(file)
  if (!reader) {
    fail(name, 'unsupported')
    return result()
  }

  let entries
  try {
    entries = await reader.read(file, askPassword)
  } catch (e) {
    if (e instanceof FileFailure) fail(name, e.reason, e.app ?? reader.app)
    else fail(name, 'corrupt', reader.app)
    return result()
  }
  entries.forEach((entry, i) => {
    const source = `${name} #${i + 1}`
    if ('rejected' in entry) return fail(source, entry.rejected, reader.app)
    try {
      drafts.push(finalize(entry))
    } catch (e) {
      fail(source, e instanceof Bad ? e.reason : 'bad-field', reader.app)
    }
  })
  return result()
}
