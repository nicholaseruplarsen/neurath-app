export function restartDue({ restartedAt, first, last, gapMs, quietMs, maxWaitMs }) {
  const spaced = restartedAt + gapMs
  if (!first) return spaced
  return Math.max(spaced, Math.min(last + quietMs, first + maxWaitMs))
}
