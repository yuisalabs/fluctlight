import { expect, it } from 'vitest'
import { lockChoice, parseMinutes } from '../../src/ui/settings-logic'

it('custom minutes are whole numbers from 1 to 1440', () => {
  expect(parseMinutes('30')).toBe(30)
  expect(parseMinutes(' 1440 ')).toBe(1440)
  expect(parseMinutes('1')).toBe(1)
  for (const bad of ['', '0', '1441', '2.5', '-3', 'abc', '1e2', '12 3']) expect(parseMinutes(bad)).toBeNull()
})

it('the radio shows presets and falls back to custom', () => {
  expect(lockChoice('on-close')).toBe('on-close')
  expect(lockChoice('never')).toBe('never')
  expect(lockChoice({ minutes: 5 })).toBe('5')
  expect(lockChoice({ minutes: 15 })).toBe('15')
  expect(lockChoice({ minutes: 60 })).toBe('60')
  expect(lockChoice({ minutes: 30 })).toBe('custom')
})
