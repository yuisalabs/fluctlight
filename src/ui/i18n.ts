import { strings } from './strings.en'

export type Key = keyof typeof strings

export const t = (key: Key, params: Record<string, string | number> = {}): string =>
  strings[key].replace(/\{(\w+)\}/g, (m, name: string) => (Object.hasOwn(params, name) ? String(params[name]) : m))
