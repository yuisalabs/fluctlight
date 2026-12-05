import { parseOtpUri } from '../otp/uri'
import { Bad, attempt, draftOf, isObject, str } from './common'
import { FileFailure, registerReader, type Entry } from './registry'

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

registerReader({
  app: 'Bitwarden',
  match: ({ json }) => isObject(json) && json.encrypted === true && (Array.isArray(json.items) || typeof json.data === 'string'),
  read: () => {
    throw new FileFailure('needs-unencrypted-export', 'Bitwarden')
  },
})

registerReader({
  app: 'Bitwarden',
  match: ({ json }) => isObject(json) && json.encrypted !== true && Array.isArray(json.items),
  read: ({ json }) => {
    const file = json as { items: unknown[]; folders?: unknown }
    const folders = new Map(list(file.folders).flatMap((f) => (isObject(f) ? [[f.id, str(f.name)] as const] : [])))
    const out: Entry[] = []
    for (const item of file.items) {
      if (!isObject(item) || !isObject(item.login)) continue
      const totp = str(item.login.totp)?.trim()
      if (!totp) continue
      out.push(
        attempt(() => {
          const username = str(item.login && isObject(item.login) ? item.login.username : undefined)
          const steam = /^steam:\/\//i.exec(totp)
          const base = /^otpauth:\/\//i.test(totp)
            ? parseOtpUri(totp)
            : draftOf({ kind: steam ? 'steam' : 'totp', secret: steam ? totp.slice(steam[0].length) : totp })
          if (!base.issuer) base.issuer = str(item.name) ?? ''
          if (!base.name) base.name = username ?? ''
          const group = folders.get(item.folderId)
          if (group) base.group = group
          const note = str(item.notes)
          if (note) base.note = note
          if (item.favorite === true) base.pinned = true
          const sites = list(isObject(item.login) ? item.login.uris : undefined).flatMap((u) => (isObject(u) && str(u.uri) ? [str(u.uri)!] : []))
          if (sites.length) base.sites = sites
          if (!base.secret.length) throw new Bad('bad-field')
          return base
        }),
      )
    }
    return out
  },
})
