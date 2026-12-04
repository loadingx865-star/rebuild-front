/**
 * KBN-08 Oracle TBLSS 制造部发现（BIGSSCODE，对齐 C# GetDept）。
 * 车间（TBLSEG）也走 KBN-08 自己的导航接口，按 factory + 制造部取数；
 * 不再借用 KBN-06/KBN-02 的目录，避免仅有本板权限的账号无法展开级联。
 */

import {
  clearDashboardDirectoryCache,
  fetchReadyDashboardDirectoryResult,
} from './dashboardDirectory'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'
import {
  resolveKeyPersonnelAttendanceFactoryCodeFromLabel,
} from './kbn08KeyPersonnelAttendancePortal'

export const KEY_PERSONNEL_ATTENDANCE_BACKEND = 'KEY_POSITION_ATTENDANCE'

type NavigationOption = {
  code?: unknown
  departmentCode?: unknown
}

const CACHE_TTL_MS = 30_000
const departmentCache = new Map<string, { values: string[]; expiresAt: number }>()
const workshopCache = new Map<string, { values: string[]; expiresAt: number }>()

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function normalizeOptionList(data: unknown): string[] {
  if (!Array.isArray(data)) return []
  return [...new Set(data.map((item) => {
    if (typeof item === 'string' || typeof item === 'number') return String(item).trim()
    const row = item as NavigationOption
    return text(row.code ?? row.departmentCode)
  }).filter(Boolean))]
}

function cacheKey(...parts: string[]): string {
  return `${getAuthCacheNamespace()}|${parts.map((part) => part.toLowerCase()).join('|')}`
}

function readCache<T extends { values: string[]; expiresAt: number }>(
  cache: Map<string, T>,
  key: string,
  forceRefresh: boolean,
): string[] | null {
  if (forceRefresh) {
    cache.delete(key)
    return null
  }
  const hit = cache.get(key)
  if (!hit) return null
  if (hit.expiresAt <= Date.now()) {
    cache.delete(key)
    return null
  }
  return hit.values
}

onAuthCacheSessionChange(() => {
  departmentCache.clear()
  workshopCache.clear()
})

function encodePath(value: string): string {
  return encodeURIComponent(value)
}

/** 按账套 factoryCode 从 KBN-08 自己的导航接口拉取大线（DISTINCT BIGSSCODE）。 */
export async function fetchKeyPersonnelAttendanceDepartments(
  accountSetOrFactoryCode: string,
  forceRefresh = false,
): Promise<string[]> {
  const factoryCode = resolveKeyPersonnelAttendanceFactoryCodeFromLabel(accountSetOrFactoryCode)
    || accountSetOrFactoryCode.trim()
  if (!factoryCode) return []

  const key = cacheKey('departments', factoryCode)
  const cached = readCache(departmentCache, key, forceRefresh)
  if (cached) return cached

  const result = await fetchReadyDashboardDirectoryResult<NavigationOption>(
    `/v1/dashboards/${encodeURIComponent(KEY_PERSONNEL_ATTENDANCE_BACKEND)}/factories/${encodePath(factoryCode)}/departments`,
    forceRefresh,
  )
  const departments = normalizeOptionList(result.options)
  // A SYNCING empty scope is not a stable empty result; leave it uncached so the bounded
  // retry/next panel open can see the background publication.
  if (departments.length > 0 || result.state !== 'SYNCING') {
    departmentCache.set(key, { values: departments, expiresAt: Date.now() + CACHE_TTL_MS })
  }
  return departments
}

export function clearKeyPersonnelAttendanceDepartmentCache(): void {
  departmentCache.clear()
  workshopCache.clear()
  // The outer Map is only a 30s convenience layer. Manual retry must also invalidate the
  // shared directory cache AND its in-flight map, otherwise a force read joins the old call.
  clearDashboardDirectoryCache(
    `/v1/dashboards/${encodeURIComponent(KEY_PERSONNEL_ATTENDANCE_BACKEND)}/`,
  )
}

function workshopCacheKey(factoryCode: string, mfgDeptName: string): string {
  return cacheKey('workshops', factoryCode, mfgDeptName)
}

/** 按账套 + 制造部（BIGSSCODE）从 KBN-08 自己的 TBLSEG 导航取车间。 */
export async function fetchKeyPersonnelAttendanceWorkshops(
  accountSet: string,
  mfgDeptName: string,
  forceRefresh = false,
): Promise<string[]> {
  const factoryCode = resolveKeyPersonnelAttendanceFactoryCodeFromLabel(accountSet)
  const department = mfgDeptName.trim()
  if (!factoryCode || !department) return []

  const key = workshopCacheKey(factoryCode, department)
  const cached = readCache(workshopCache, key, forceRefresh)
  if (cached) return cached

  const result = await fetchReadyDashboardDirectoryResult<NavigationOption>(
    `/v1/dashboards/${encodeURIComponent(KEY_PERSONNEL_ATTENDANCE_BACKEND)}/factories/${encodePath(factoryCode)}/departments/${encodePath(department)}/workshops`,
    forceRefresh,
  )
  const workshops = normalizeOptionList(result.options)
  if (workshops.length > 0 || result.state !== 'SYNCING') {
    workshopCache.set(key, { values: workshops, expiresAt: Date.now() + CACHE_TTL_MS })
  }
  return workshops
}
