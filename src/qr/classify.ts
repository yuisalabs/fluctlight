export type QrKind = 'otpauth' | 'migration' | 'microsoft-app-only' | 'other'

export function classifyQr(text: string): QrKind {
  const t = text.trim().toLowerCase()
  if (t.startsWith('otpauth://')) return 'otpauth'
  if (t.startsWith('otpauth-migration://')) return 'migration'
  if (t.startsWith('msauth://') || t.startsWith('phonefactor://')) return 'microsoft-app-only'
  return 'other'
}
