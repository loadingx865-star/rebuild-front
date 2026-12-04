import { normalizeDashboardQueryValue } from './dashboardQuery.ts'
import type { ActiveScope } from '../types/auth.ts'

export type DashboardSnapshotScopeInput = {
  dashboardCode: string
  routeId: string
  query: Record<string, unknown>
  authScope: ActiveScope
}

export const SNAPSHOT_SCOPE_DASHBOARD_CODES = {
  smtMaterialDeduction: 'SMT_MATERIAL_DEDUCTION',
  smtPasteHeadUsage: 'SMT_PASTE_HEAD_USAGE',
  smtSuctionNozzleUsage: 'SMT_SUCTION_NOZZLE_USAGE',
  feederMaintenanceWarning: 'FEEDER_MAINTENANCE_WARNING',
  stencilStatus: 'STENCIL_STATUS',
  personnelQualification: 'ZERO_DEFECT_STAFF_QUALIFICATION',
} as const

const SENSITIVE_QUERY_KEYS = new Set([
  'token',
  'accesstoken',
  'authorization',
  'password',
  'refreshtoken',
  'authtoken',
])

function isSensitiveQueryKey(key: string): boolean {
  return SENSITIVE_QUERY_KEYS.has(key.trim().toLowerCase())
}

export function normalizeDashboardSnapshotQuery(query: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(query)
      .filter(([key]) => !isSensitiveQueryKey(key))
      .map(([key, value]) => [key, normalizeDashboardQueryValue(value)] as const)
      .sort(([left], [right]) => left.localeCompare(right)),
  )
}

export function dashboardSnapshotAuthScopeFrom(
  activeScope: ActiveScope | null | undefined,
  previewScope?: Record<string, string | undefined> | ActiveScope | null,
): ActiveScope {
  const merged = { ...(activeScope ?? {}), ...(previewScope ?? {}) }
  return {
    ...(merged.factoryId ? { factoryId: merged.factoryId } : {}),
    ...(merged.workshopId ? { workshopId: merged.workshopId } : {}),
    ...(merged.lineId ? { lineId: merged.lineId } : {}),
    ...(merged.shiftId ? { shiftId: merged.shiftId } : {}),
  }
}

export function buildDashboardSnapshotScopeKey(input: DashboardSnapshotScopeInput): string {
  return JSON.stringify({
    dashboardCode: String(input.dashboardCode ?? '').trim(),
    routeId: String(input.routeId ?? '').trim(),
    query: normalizeDashboardSnapshotQuery(input.query ?? {}),
    authScope: dashboardSnapshotAuthScopeFrom(input.authScope),
  })
}

export function normalizeRouteDepartmentSet(routes: Array<Record<string, unknown>>): string[] {
  const departments = new Set<string>()
  for (const route of routes) {
    const value = String(
      route.departmentCode
        ?? route.department
        ?? route.departmentName
        ?? route.deptCode
        ?? route.deptName
        ?? '',
    ).trim()
    if (value) departments.add(value)
  }
  return [...departments]
}
