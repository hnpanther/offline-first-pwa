/** Normalize server numeric IDs to strings for IndexedDB keys. */
export function toIdString(value: string | number | null | undefined): string {
  if (value == null) return ''
  return String(value)
}

/** The number in a round's id, also of one that stepped aside (`500~1f0c2a9b`, `otherRound.ts`). */
export function roundNumber(serverId: string | number | null | undefined): number {
  return Number.parseInt(toIdString(serverId), 10)
}
