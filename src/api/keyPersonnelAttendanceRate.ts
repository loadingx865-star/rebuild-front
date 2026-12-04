function number(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return null
}

export function normalizeKeyPersonnelAttendanceRate(
  value: unknown,
  actualHeadcount: number | null,
  requiredHeadcount: number | null,
): number {
  if (actualHeadcount !== null && requiredHeadcount !== null && requiredHeadcount > 0) {
    return Number(((actualHeadcount / requiredHeadcount) * 100).toFixed(1))
  }

  const numeric = number(value)
  if (numeric === null) return 0
  const percentage = numeric <= 1 ? numeric * 100 : numeric
  return Number(percentage.toFixed(1))
}
