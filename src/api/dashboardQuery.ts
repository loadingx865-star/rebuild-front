import type { LocationQuery } from 'vue-router'
import { copyRecord } from '@/utils/plainRecord'

export function normalizeDashboardQueryValue(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => String(item ?? '')).filter(Boolean).join(',')
  return value === undefined || value === null ? '' : String(value)
}

export function buildDashboardQuery(
  routeQuery: LocationQuery | Record<string, unknown> | null | undefined,
  previewQuery: Record<string, string> | null | undefined = {},
): Record<string, unknown> {
  const normalized = Object.fromEntries(
    Object.entries(routeQuery ?? {})
      .filter(([key]) => key !== 'editDashboard')
      .map(([key, value]) => [key, normalizeDashboardQueryValue(value)]),
  )
  return { ...normalized, ...copyRecord(previewQuery) }
}
