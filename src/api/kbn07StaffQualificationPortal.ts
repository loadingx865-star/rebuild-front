/**
 * KBN-07 人员资质看板 Portal 路由解析（与 KBN-06 零缺陷看板相同：基地 + 线体 + 班次路由）。
 */

import {
  cascadeZeroDefectFilterOptions,
  defaultZeroDefectTaktMinutes,
  intersectZeroDefectLineOptions,
  resolveZeroDefectRouteId,
  sanitizeZeroDefectFilterValues,
  type ZeroDefectOracleCascadeOptions,
  type ZeroDefectRouteRecord,
} from './kbn06ZeroDefectPortalFilters.ts'
import type { DashboardFilterOptions } from '@/types/filterOptions'
import { copyRecord } from '@/utils/plainRecord'

export const PERSONNEL_QUALIFICATION_BACKEND_CODE = 'ZERO_DEFECT_STAFF_QUALIFICATION'

export function cascadePersonnelQualificationFilterOptions(
  routes: ZeroDefectRouteRecord[],
  query: Record<string, unknown> = {},
): DashboardFilterOptions {
  const alignedQuery = {
    ...copyRecord(query),
    process: query.processSection ?? query.process,
    workshop: query.workshop,
  }
  const options = cascadeZeroDefectFilterOptions(routes, alignedQuery)
  return {
    base: options.base,
    department: options.department,
    workshop: options.workshop,
    process: options.process || [],
    line: options.line,
  }
}

export function resolvePersonnelQualificationRouteId(
  routes: ZeroDefectRouteRecord[],
  query: Record<string, unknown> = {},
): string | null {
  return resolveZeroDefectRouteId(routes, {
    ...copyRecord(query),
    process: query.processSection ?? query.process,
  })
}

export function syncPersonnelQualificationFilterValues(
  routes: ZeroDefectRouteRecord[],
  values: Record<string, string>,
  oracle: ZeroDefectOracleCascadeOptions = {},
  /** 见 kbn06 `ZeroDefectFilterSyncOptions.preserveKeys` —— 「只允许清下游」。 */
  preserveKeys: readonly string[] = [],
): Record<string, string> {
  return sanitizeZeroDefectFilterValues(routes, {
    ...copyRecord(values),
    process: values.process?.trim() || values.processSection?.trim() || '',
  }, oracle, preserveKeys)
}

/** 与零缺陷看板相同的 Portal query 组装，但 routeId 走 KBN-07 路由目录。 */
export function buildPersonnelQualificationPortalQuery(
  routes: ZeroDefectRouteRecord[],
  values: Record<string, string>,
  oracle: ZeroDefectOracleCascadeOptions = {},
): Record<string, string> {
  const synced = syncPersonnelQualificationFilterValues(routes, values, oracle)
  const routeId = resolvePersonnelQualificationRouteId(routes, synced)
  const { processSectionDisplay: _display, processSection: _legacy, ...queryFields } = synced
  return {
    ...queryFields,
    ...(routeId ? { routeId } : {}),
    taktMinutes: defaultZeroDefectTaktMinutes(synced.taktMinutes),
  }
}

export { intersectZeroDefectLineOptions as intersectPersonnelQualificationLineOptions }
