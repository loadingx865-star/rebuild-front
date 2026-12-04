/**
 * 零缺陷 / 人员资质等线体级看板的 Portal 筛选。
 *
 * 这些看板与在制工单查询共用 WORK_ORDER_WIP_GENERAL 路由目录；
 * 基地/制造部来自 /routes，车间/制程段/线体来自快照级联。
 */

import { toKeyPersonnelAttendanceWorkOrderQuery } from './kbn08KeyPersonnelAttendancePortal'
import type { DashboardFilterOptions } from '@/types/filterOptions'

/** 曾共用 KBN-02 级联的线体级看板；人员资质已改由 KBN-07 路由目录驱动。 */
export const ASSEMBLY_LINE_DASHBOARD_CODES = new Set<string>()

export const ASSEMBLY_LINE_ROUTE_BACKEND_CODE = 'WORK_ORDER_WIP_GENERAL'

export function isAssemblyLineDashboard(dashboardCode?: string | null): boolean {
  return Boolean(dashboardCode && ASSEMBLY_LINE_DASHBOARD_CODES.has(dashboardCode))
}

/** 人员资质看板字段名为 process，快照级联使用 processSection。 */
export function toWorkOrderSnapshotQuery(
  dashboardCode: string,
  values: Record<string, string>,
): Record<string, string> {
  if (dashboardCode === 'key_personnel_attendance') {
    return toKeyPersonnelAttendanceWorkOrderQuery(values)
  }
  if (dashboardCode === 'personnel_qualification') {
    const processSection = values.processSection?.trim() || values.process?.trim()
    if (processSection) {
      return { ...values, processSection, process: processSection }
    }
  }
  return values
}

export function mapAssemblyLineSnapshotOptions(
  dashboardCode: string,
  options: DashboardFilterOptions,
): DashboardFilterOptions {
  if (dashboardCode === 'zero_defect') {
    const mapped: DashboardFilterOptions = { ...options }
    if (options.processSection?.length) {
      mapped.process = options.processSection
    }
    delete mapped.processSection
    return mapped
  }
  if (dashboardCode === 'personnel_qualification') {
    return { ...options }
  }
  if (dashboardCode === 'key_personnel_attendance') {
    return { ...options }
  }
  return options
}
