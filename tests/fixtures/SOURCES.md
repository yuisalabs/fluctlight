# Fixture sources

Every file is written by `bun scripts/make-fixtures.ts` with fake secrets only (`JBSWY3DPEHPK3PXP`, `GEZDGNBVGY3TQOJQ`, `MFRGGZDFMZTWQ2LK`, RFC 6238 seed bytes). Layouts follow each upstream app's own documentation or source.

| File | Format | Upstream reference | How made |
|:---|:---|:---|:---|
| links.txt | otpauth links, one per line | https://github.com/google/google-authenticator/wiki/Key-Uri-Format | Hand-written lines plus a junk line and a link with bad percent-encoding. |
| google-migration.txt | Google Authenticator `otpauth-migration://` | Community layout: https://github.com/dim13/otpauth (MigrationPayload, OtpParameters, algorithm and digit enums) | The script encodes the protobuf with a tiny varint writer. One entry uses digit code 3 and one MD5, both must be rejected. |
| cxf.json | FIDO Credential Exchange Format | https://fidoalliance.org/specs/cx/cxf-v1.0-rd-20250313.html (Header, Account, Item, TOTP credential) | Hand-built per the spec layout: a password credential, an item without TOTP, SHA-256/8 digits, and an `md5` algorithm entry that must be ignored with a reason. |
