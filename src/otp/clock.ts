const AGREE_MS = 3000
const MAX_OFFSET_MS = 12 * 3_600_000

export type ClockSample = { offsetMs: number; rttMs: number }

export function estimateOffset(samples: ClockSample[]): number | null {
  let best: ClockSample[] = []
  for (const anchor of samples) {
    const cluster = samples.filter((s) => Math.abs(s.offsetMs - anchor.offsetMs) <= AGREE_MS)
    if (cluster.length > best.length) best = cluster
  }
  if (best.length < 2) return null
  return best.reduce((a, b) => (b.rttMs < a.rttMs ? b : a)).offsetMs
}

export function applyOffset(offsetMs: number | null): number {
  if (offsetMs === null) return 0
  const abs = Math.abs(offsetMs)
  return abs >= AGREE_MS && abs <= MAX_OFFSET_MS ? offsetMs : 0
}
