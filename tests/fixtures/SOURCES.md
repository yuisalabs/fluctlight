# Fixture sources

Every file is written by `bun scripts/make-fixtures.ts` with fake secrets only (`JBSWY3DPEHPK3PXP`, `GEZDGNBVGY3TQOJQ`, `MFRGGZDFMZTWQ2LK`, RFC 6238 seed bytes). Layouts follow each upstream app's own documentation or source.

| File | Format | Upstream reference | How made |
|:---|:---|:---|:---|
| links.txt | otpauth links, one per line | https://github.com/google/google-authenticator/wiki/Key-Uri-Format | Hand-written lines plus a junk line and a link with bad percent-encoding. |
| google-migration.txt | Google Authenticator `otpauth-migration://` | Community layout: https://github.com/dim13/otpauth (MigrationPayload, OtpParameters, algorithm and digit enums) | The script encodes the protobuf with a tiny varint writer. One entry uses digit code 3 and one MD5, both must be rejected. |
| cxf.json | FIDO Credential Exchange Format | https://fidoalliance.org/specs/cx/cxf-v1.0-rd-20250313.html (Header, Account, Item, TOTP credential) | Hand-built per the spec layout: a password credential, an item without TOTP, SHA-256/8 digits, and an `md5` algorithm entry that must be ignored with a reason. |
| aegis-plain.json | Aegis vault export, unencrypted (`header.slots` null) | https://github.com/beemdevelopment/Aegis/blob/master/docs/vault.md | Built per the vault.md layout (content version 3, group uuids). Includes a Yandex entry (unsupported) and 12 digits (out of range). |
| 2fas-plain.2fas | 2FAS backup, unencrypted | https://github.com/twofas/2fas-android (`BackupContent`, `BackupService`, `BackupGroup` in data/services) | Built per those classes. Services are shuffled so order comes from `order.position`; one SHA224 entry. |
| bitwarden-plain.json | Bitwarden JSON export | https://bitwarden.com/help/export-your-data/ | Hand-built: otpauth link, `steam://` value, bare secret, item without TOTP, a secure note, a broken link. |
| bitwarden-encrypted.json | Bitwarden encrypted export | same | Only the outer shape (`encrypted: true` plus `data`), no real ciphertext. |
| freeotp-plus.json | FreeOTP+ JSON export (`tokens` + `tokenOrder`) | https://github.com/helloworld1/FreeOTPPlus (token-data: `SavedTokens`, legacy `Token`, `MigrationUtil.convertSavedTokens`) | Built per the `Token` serialised field names; secrets are signed byte arrays. One token is missing from the order, one uses MD5. |
| freeotp1-tokens.xml | FreeOTP 1.x token preferences (Android SharedPreferences XML) | https://github.com/freeotp/freeotp-android (`TokenPersistence`, `Token`, `Adapter` keys `tokens`/`tokenOrder`) | Same token JSON as above as XML-escaped string values, plus a legacy otpauth-link value. |
| freeotp1-truncated.xml | Truncated variant | same | The XML above with the closing tag removed. |
| andotp-plain.json | andOTP plain JSON export | https://github.com/andOTP/andOTP (`Entry.java` toJSON / JSON constructor) | Built per those keys. MOTP entry and an HOTP entry without a counter must fail. |
| raivo.json | Raivo OTP JSON (the file inside Raivo's export archive) | https://github.com/raivo-otp/ios-application (`Password.getExportFields`, `DataExportFeature`) | Built per `getExportFields`: every value is a string. |
| raivo-export.zip | Raivo export archive | same | Not a real archive: a zip local-header prefix with the file name `raivo-otp-export.json`, enough to be recognised. |
| authy-dump.json | Authy dump from community tools (name plus otpauth link; no official format) | https://www.authy.com/ (no published format) | Hand-built list of `{ name, otpauth }`. |
| proton.json | Proton Authenticator plain export | https://github.com/protonpass/proton-pass-common (proton-authenticator `entry/exporter.rs`) | Built per `AuthenticatorEntriesExport`: `version`, `entries[].content.{uri,entry_type,name}`, `note`. Steam entries use `steam://SECRET`. |
| proton-encrypted.json | Proton Authenticator password-protected export | same (`EncryptedExport`: `version`, `salt`, `content`) | Only the outer shape, no real ciphertext. |
| sda-account.maFile | Steam Desktop Authenticator account file | https://github.com/Jessecar96/SteamDesktopAuthenticator (account JSON written by the app; keys `shared_secret`, `account_name`, `identity_secret`, ...) | Built with the app's key names and fake values; only `shared_secret` (Base64) and `account_name` are read. |
| sda-manifest.json | SDA `manifest.json` | same (`Manifest.cs`: `encrypted`, `first_run`, `entries[].filename`) | Built per `Manifest.cs`. |
| sda-encrypted.maFile | Encrypted SDA account file | same | Base64-shaped text with the `.maFile` extension, no real ciphertext. |
| authenticator-ext-plain.json | Authenticator browser extension plain backup | https://github.com/Authenticator-Extension/Authenticator (`src/models/storage.ts` export/import, `OTPType`, `OTPAlgorithm`) | Built per the exported entry fields: totp, hotp, hex, hhex, steam, battle and a GOST entry; entries shuffled against `index`. |
| 2fa-authenticator-plain.json | 2FA Authenticator plain backup | https://github.com/authenticator-sh/2fa (`src/utils/backup-file.ts` `buildPlainBackupFile`, `src/types` `Account`) | Built per `Account`: group, pinned, `type: "steam"`, sites; one SHA224 entry. |
