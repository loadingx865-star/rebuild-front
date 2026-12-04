import type { InjectionKey } from 'vue'
import { getCachedDashboardRoutes } from '@/api/dashboardFilters'
import {
  buildZeroDefectPortalQuery,
  defaultZeroDefectTaktMinutes,
  resolveZeroDefectProcessSectionDisplay,
  type ZeroDefectOracleCascadeOptions,
} from '@/api/kbn06ZeroDefectPortalFilters'
import { buildPersonnelQualificationPortalQuery } from '@/api/kbn07StaffQualificationPortal'
import { normalizeDashboardQueryValue } from '@/api/dashboardQuery'
import { copyRecord } from '@/utils/plainRecord'

export type ZeroDefectFamilyRouteName = 'zero-defect' | 'personnel-qualification'

export const ZERO_DEFECT_FAMILY_SWITCH_KEY: InjectionKey<
  (routeName: ZeroDefectFamilyRouteName) => void | Promise<void>
> = Symbol('zeroDefectFamilySwitch')

export function zeroDefectFamilyDashboardCode(
  routeName: ZeroDefectFamilyRouteName,
): 'zero_defect' | 'personnel_qualification' {
  return routeName === 'zero-defect' ? 'zero_defect' : 'personnel_qualification'
}

export function alignZeroDefectFamilyFilterValues(values: Record<string, string>): Record<string, string> {
  const aligned = copyRecord(values)
  if (!aligned.process?.trim() && aligned.processSection?.trim()) {
    aligned.process = aligned.processSection.trim()
  }
  delete aligned.processSection
  aligned.taktMinutes = defaultZeroDefectTaktMinutes(aligned.taktMinutes)
  aligned.processSectionDisplay = resolveZeroDefectProcessSectionDisplay(aligned)
  return aligned
}

export function mergeDashboardSwitchQuery(
  routeQuery: Record<string, unknown> | null | undefined,
  previewQuery: Record<string, string> | null | undefined,
): Record<string, string> {
  const merged: Record<string, string> = {}
  for (const [key, value] of Object.entries(routeQuery ?? {})) {
    const normalized = normalizeDashboardQueryValue(value).trim()
    if (normalized) merged[key] = normalized
  }
  for (const [key, value] of Object.entries(previewQuery ?? {})) {
    const normalized = String(value ?? '').trim()
    if (normalized) merged[key] = normalized
  }
  return merged
}

/** 在零缺陷家族看板之间切换时，保留筛选维度并为目标看板重新解析 routeId。 */
export function buildZeroDefectFamilySwitchQuery(
  targetRouteName: ZeroDefectFamilyRouteName,
  sourceQuery: Record<string, string>,
  oracle: ZeroDefectOracleCascadeOptions = {},
): Record<string, string> {
  const dashboardCode = zeroDefectFamilyDashboardCode(targetRouteName)
  const filterValues = alignZeroDefectFamilyFilterValues(sourceQuery)
  const routes = getCachedDashboardRoutes(dashboardCode)

  if (routes.length === 0) {
    const { routeId: _routeId, ...rest } = filterValues
    return {
      ...rest,
      taktMinutes: defaultZeroDefectTaktMinutes(filterValues.taktMinutes),
    }
  }

  return dashboardCode === 'zero_defect'
    ? buildZeroDefectPortalQuery(routes, filterValues, oracle)
    : buildPersonnelQualificationPortalQuery(routes, filterValues, oracle)
}
