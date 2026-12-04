import type { EquipmentMaintenanceFilterOptions } from './kbn09EquipmentMaintenancePortal'

import {
  distinctEquipmentMaintenanceLineCodes,
  distinctEquipmentMaintenanceProcessSections,
  resolveEquipmentMaintenanceMesScope,
} from './kbn09EquipmentMaintenanceMesDiscovery'

import {
  fetchEquipmentMaintenanceAllTblssLines,
  fetchEquipmentMaintenanceProcessSections,
  fetchEquipmentMaintenanceWorkshops,
  peekEquipmentMaintenanceTblssLines,
} from './kbn09EquipmentMaintenanceMesApi'

import { getCachedDashboardRoutes } from './dashboardFilters'

export function emptyEquipmentMaintenanceMesFilterOptions(): Pick<
  EquipmentMaintenanceFilterOptions,
  'processSection' | 'line'
> {
  return {
    processSection: [],
    line: [],
  }
}

export async function loadEquipmentMaintenanceWorkshopOptions(
  query: Record<string, string>,
): Promise<Pick<EquipmentMaintenanceFilterOptions, 'workshop'>> {
  const routes = getCachedDashboardRoutes('equipment_maintenance') as Array<Record<string, unknown>>
  const scope = resolveEquipmentMaintenanceMesScope(query, routes)
  if (!scope) {
    return { workshop: [] }
  }

  try {
    const workshop = await fetchEquipmentMaintenanceWorkshops(scope)
    return { workshop }
  } catch (error) {
    console.warn('[KBN-09] MES 车间发现失败', error)
    return { workshop: [] }
  }
}

/**
 * 制程段选项 = 制造部下面的一层，走**本层专用端点**
 * `GET /v1/dashboards/EQUIPMENT_MAINTENANCE/departments/{factoryCode}/{departmentId}/process-sections`：
 * 一次账套范围请求即可，不再为了列制程段去拉整棵 TBLSS（1+N 次全量）。
 * 该端点为空/不可用时，退回历史口径（TBLSS 线体结果派生），行为与改前一致。
 */
export async function loadEquipmentMaintenanceProcessSectionOptions(
  query: Record<string, string>,
): Promise<Pick<EquipmentMaintenanceFilterOptions, 'processSection'>> {
  const routes = getCachedDashboardRoutes('equipment_maintenance') as Array<Record<string, unknown>>
  const scope = resolveEquipmentMaintenanceMesScope(query, routes)
  if (!scope) {
    return { processSection: [] }
  }

  try {
    const processSection = await fetchEquipmentMaintenanceProcessSections(scope)
    if (processSection.length > 0) return { processSection }

    const tblssLines = await fetchEquipmentMaintenanceAllTblssLines(scope, { force: true })
    return { processSection: distinctEquipmentMaintenanceProcessSections(tblssLines) }
  } catch (error) {
    console.warn('[KBN-09] MES 制程段发现失败', error)
    return { processSection: [] }
  }
}

/**
 * AMS/MES 线体 SSCODE 选项（选账套后加载；制程段可选收窄）。
 *
 * 制程段与线体是同一棵 TBLSS 树的两个视图：本账套已加载过时用 `force: false`
 * 复用（账套级与各制造部的线体都在 `tblssLineCache` 里），改选制程段不再重跑
 * 一次 1+N 的全量发现；冷启动仍按原口径强制拉取。
 */
export async function loadEquipmentMaintenanceLineOptions(
  query: Record<string, string>,
  options: { force?: boolean } = {},
): Promise<Pick<EquipmentMaintenanceFilterOptions, 'line'>> {
  const routes = getCachedDashboardRoutes('equipment_maintenance') as Array<Record<string, unknown>>
  const scope = resolveEquipmentMaintenanceMesScope(query, routes)
  if (!scope) {
    return { line: [] }
  }

  const processSection = query.processSection?.trim()
  const alreadyLoaded = peekEquipmentMaintenanceTblssLines(scope).length > 0

  const tblssLines = await fetchEquipmentMaintenanceAllTblssLines(scope, { force: options.force ?? !alreadyLoaded })
  const line = distinctEquipmentMaintenanceLineCodes(tblssLines, {
    ...(processSection ? { processSection } : {}),
  })
  return { line }
}

/** @deprecated use emptyEquipmentMaintenanceMesFilterOptions */
export function emptyEquipmentMaintenanceSnapshotFilterOptions(): Pick<
  EquipmentMaintenanceFilterOptions,
  'processSection'
> {
  return { processSection: [] }
}
