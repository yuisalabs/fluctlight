import { MAX_IMPORT_BYTES, importFile } from '../import'
import type { AccountDraft } from '../otp/account'
import type { Failure } from './add-logic'

export type PickedFile = { name: string; size: number; bytes: () => Promise<Uint8Array> }
export type ImportRun = { drafts: AccountDraft[]; failures: Failure[] }

// Files run strictly in order; a password prompt pauses the run until `ask` answers (null = Cancel).
export async function runImport(files: PickedFile[], ask: (file: string, wrong: boolean) => Promise<string | null>): Promise<ImportRun> {
  const drafts: AccountDraft[] = []
  const failures: Failure[] = []
  for (const f of files) {
    if (f.size > MAX_IMPORT_BYTES) {
      failures.push({ source: f.name, reason: 'too-large', file: true })
      continue
    }
    let bytes: Uint8Array
    try {
      bytes = await f.bytes()
    } catch {
      failures.push({ source: f.name, reason: 'unreadable', file: true })
      continue
    }
    const r = await importFile(f.name, bytes, (wrong) => ask(f.name, !!wrong))
    drafts.push(...r.drafts)
    failures.push(...r.failures.map((x) => ({ ...x, file: x.source === f.name })))
  }
  return { drafts, failures }
}

// Spec 9.1: cancelling the only file, with nothing else happening, just closes the form.
export const onlyCancelled = (count: number, r: ImportRun) =>
  count === 1 && !r.drafts.length && r.failures.length === 1 && r.failures[0].reason === 'needs-password'
