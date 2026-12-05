import { describe, expect, it } from 'vitest'
import { applyOffset, estimateOffset } from '../../src/otp/clock'

const HOUR = 3_600_000

describe('estimateOffset', () => {
  it('uses min-rtt sample of largest cluster', () => {
    const samples = [
      { offsetMs: 60_000, rttMs: 10 },
      { offsetMs: 5_000, rttMs: 300 },
      { offsetMs: 6_500, rttMs: 80 },
      { offsetMs: 7_000, rttMs: 120 },
    ]
    expect(estimateOffset(samples)).toBe(6_500)
  })

  it('single sample → null', () => {
    expect(estimateOffset([{ offsetMs: 1, rttMs: 1 }])).toBeNull()
  })

  it('returns null when no two samples agree', () => {
    expect(estimateOffset([{ offsetMs: 0, rttMs: 1 }, { offsetMs: 4_000, rttMs: 1 }])).toBeNull()
  })
})

describe('applyOffset', () => {
  it('ignores offset below 3 s', () => {
    expect(applyOffset(2_999)).toBe(0)
    expect(applyOffset(null)).toBe(0)
  })

  it('ignores offset above 12 h', () => {
    expect(applyOffset(12 * HOUR + 1)).toBe(0)
  })

  it('applies offsets in range, either sign', () => {
    expect(applyOffset(3_000)).toBe(3_000)
    expect(applyOffset(-12 * HOUR)).toBe(-12 * HOUR)
  })
})
