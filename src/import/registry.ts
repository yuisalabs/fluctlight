import type { AccountDraft } from '../otp/account'

export type ImportFailure =
  | 'unsupported'
  | 'bad-password'
  | 'corrupt'
  | 'too-expensive'
  | 'bad-field'
  | 'needs-unencrypted-export'
  | 'manifest-file'
  | 'too-large'
  | 'needs-password'

export type ImportFile = { name: string; bytes: Uint8Array; text: string; json: unknown }
export type Rejected = { rejected: ImportFailure }
export type Entry = AccountDraft | Rejected
/** `wrong` is true when the previous password for this file did not open it. */
export type AskPassword = (wrong?: boolean) => Promise<string | null>

export type Reader = {
  app: string
  /** Shapes must not overlap between readers; the first match wins. */
  match(f: ImportFile): boolean
  read(f: ImportFile, askPassword: AskPassword): Entry[] | Promise<Entry[]>
}

export class FileFailure extends Error {
  override name = 'FileFailure'
  constructor(
    readonly reason: ImportFailure,
    readonly app?: string,
  ) {
    super(reason)
  }
}

const readers: Reader[] = []

export function registerReader(r: Reader): void {
  readers.push(r)
}

export const findReader = (f: ImportFile) =>
  readers.find((r) => {
    try {
      return r.match(f)
    } catch {
      return false
    }
  })
