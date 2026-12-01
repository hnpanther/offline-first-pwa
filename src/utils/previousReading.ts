/** The server's display string for this parameter, matched without regard to case. */
export function previousReadingText(
  readings: Record<string, string> | null | undefined,
  key: string | null | undefined
): string | undefined {
  if (!readings || !key) return undefined
  const direct = readings[key]
  if (direct) return direct
  const folded = key.toLowerCase()
  const found = Object.keys(readings).find(name => name.toLowerCase() === folded)
  return found ? readings[found] : undefined
}

export function showsPreviousReading(dataType: string | null | undefined): boolean {
  return dataType === 'number' || dataType === 'select' || dataType === 'multiselect'
}
