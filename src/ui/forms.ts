import { RequestError } from '../background/client'
import { cleanRecoveryInput } from '../crypto/recovery-code'
import type { LockTiming } from '../vault/autolock'
import { MIN_PASSWORD_LENGTH } from '../vault/store'
import { t } from './i18n'

export function passwordError(password: string, confirm: string): 'short' | 'mismatch' | null {
  if ([...password].length < MIN_PASSWORD_LENGTH) return 'short'
  return password === confirm ? null : 'mismatch'
}

export const lastFourMatches = (code: string, input: string): boolean => {
  const typed = cleanRecoveryInput(input)
  return typed.length === 4 && cleanRecoveryInput(code).endsWith(typed)
}

export const lockRule = (timing: LockTiming): string =>
  timing === 'on-close'
    ? t('unlock.ruleOnClose')
    : timing === 'never'
      ? t('unlock.ruleNever')
      : timing.minutes === 1
        ? t('unlock.ruleMinute')
        : t('unlock.ruleMinutes', { n: timing.minutes })

export const reason = (e: unknown): string => (e instanceof RequestError ? e.reason : '')
