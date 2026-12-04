/**
 * KBN-06 Oracle TBLSS navigation (C# ZEROKANBAN GetDept / GetFacData / GetLine).
 */

import { clearDashboardDirectoryCache, fetchReadyDashboardDirectory as fetchDashboardDirectory } from './dashboardDirectory'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'
import {
  resolveWorkOrderFactoryCodeFromLabel,
  type WorkOrderRouteRecord,
} from './kbn02WorkOrderPortalFilters.ts'

const ZERO_DEFECT_BACKEND = 'ZERO_DEFECT'

type NavigationOption = {
  code?: unknown
  departmentCode?: unknown
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function normalizeNavigationList(data: unknown): string[] {
  if (!Array.isArray(data)) return []
  return [...new Set(data.map((item) => {
    if (typeof item === 'string' || typeof item === 'number') return String(item).trim()
    const row = item as NavigationOption
    return text(row.code ?? row.departmentCode)
  }).filter(Boolean))]
}

function encodePath(value: string): string {
  return encodeURIComponent(value)
}


/**
 * KBN-06 自己的部套列表（C# 零缺陷「账套」下拉）。
 *
 * `GET /v1/dashboards/ZERO_DEFECT/factories` → `[{factoryCode, displayName, routeId}]`
 * （后端 `ZeroDefectFactoryController.listFactories`，已按当前用户的 ZERO_DEFECT 读权限过滤）。
 * 基地由 `factoryCode` 派生（`displayZeroDefectBase`），账套直接取 `displayName`。
 */
export type ZeroDefectFactoryOption = {
  factoryCode: string
  displayName: string
  routeId: string
}

let factoryCache: ZeroDefectFactoryOption[] | null = null
onAuthCacheSessionChange(() => { factoryCache = null })

export async function fetchZeroDefectFactories(forceRefresh = false): Promise<ZeroDefectFactoryOption[]> {
  const data = await fetchDashboardDirectory<Record<string, unknown>>(
    `/v1/dashboards/${encodeURIComponent(ZERO_DEFECT_BACKEND)}/factories`, forceRefresh,
  )
  const rows = data
  const factories = rows.map((row) => ({
    factoryCode: text(row.factoryCode),
    displayName: text(row.displayName),
    routeId: text(row.routeId),
  })).filter((item) => item.factoryCode && item.displayName)
  factoryCache = factories
  return factories
}

export function getCachedZeroDefectFactories(): ZeroDefectFactoryOption[] {
  getAuthCacheNamespace()
  return factoryCache ? [...factoryCache] : []
}

export function resolveZeroDefectFactoryCode(
  departmentLabel: string,
  routes: WorkOrderRouteRecord[] = [],
): string {
  return resolveWorkOrderFactoryCodeFromLabel(departmentLabel, routes)
}

export async function fetchZeroDefectDepartments(
  factoryCode: string,
  forceRefresh = false,
): Promise<string[]> {
  const normalizedFactoryCode = resolveZeroDefectFactoryCode(factoryCode)

  const data = await fetchDashboardDirectory<Record<string, unknown>>(
    `/v1/dashboards/${encodeURIComponent(ZERO_DEFECT_BACKEND)}/factories/${encodePath(normalizedFactoryCode)}/departments`, forceRefresh,
  )

  const departments = normalizeNavigationList(data)
  return departments
}

export async function fetchZeroDefectSegments(
  factoryCode: string,
  departmentCode: string,
  forceRefresh = false,
): Promise<string[]> {
  const normalizedFactoryCode = resolveZeroDefectFactoryCode(factoryCode)
  const dept = text(departmentCode)

  const data = await fetchDashboardDirectory<Record<string, unknown>>(
    `/v1/dashboards/${encodeURIComponent(ZERO_DEFECT_BACKEND)}/factories/${encodePath(normalizedFactoryCode)}/departments/${encodePath(dept)}/segments`, forceRefresh,
  )

  const segments = normalizeNavigationList(data)
  return segments
}

export async function fetchZeroDefectLines(
  factoryCode: string,
  departmentCode: string,
  segmentCode: string,
  forceRefresh = false,
): Promise<string[]> {
  const normalizedFactoryCode = resolveZeroDefectFactoryCode(factoryCode)
  const dept = text(departmentCode)
  const segment = text(segmentCode)

  const data = await fetchDashboardDirectory<Record<string, unknown>>(
    `/v1/dashboards/${encodeURIComponent(ZERO_DEFECT_BACKEND)}/factories/${encodePath(normalizedFactoryCode)}/departments/${encodePath(dept)}/segments/${encodePath(segment)}/lines`, forceRefresh,
  )

  const lines = normalizeNavigationList(data)
  return lines
}

export function clearZeroDefectNavigationCache(): void {
  clearDashboardDirectoryCache(`/v1/dashboards/${ZERO_DEFECT_BACKEND}/`)
  factoryCache = null
}
