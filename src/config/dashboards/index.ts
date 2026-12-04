/**
 * 标准看板配置中心
 * 
 * 遵循《实时看板标准化开发执行手册》规范
 * 所有看板配置必须在此统一管理
 * 
 * @module config/dashboards/index
 */

import type { DashboardMeta, DashboardConfigMap } from '@/types/dashboard'
import { smtProductionAchievementDashboard } from './smt_production_achievement'
import { smtMaterialDeductionDashboard } from './smt_material_deduction'
import { stencilStatusDashboard } from './stencil_status'
import { boardTestStatusDashboard } from './board_test_status'
import { keyPersonnelAttendanceDashboard } from './key_personnel_attendance'
import { assemblyWorkOrderDashboard } from './assembly_work_order'
import { pasteHeadUsageDashboard } from './paste_head_usage'
import { smtPasteHeadUsageDashboard } from './smt_paste_head_usage'
import { lineBodyDashboard } from './line_body'
import { lineBodyWipDashboard } from './line_body_wip'
import { equipmentMaintenanceDashboard } from './equipment_maintenance'
import { personnelQualificationDashboard } from './personnel_qualification'
import { zeroDefectDashboard } from './zero_defect'
import { centralControlDashboard } from './central_control'
import { feederMaintenanceDashboard } from './feeder_maintenance'
import { motherboardRepairDashboard } from './motherboard_repair'
import { packagingProductionDashboard } from './packaging_production'
import { productionProcessWIPDashboard } from './production_process_wip'
import { smtRepairWorkOrderDashboard } from './smt_repair_workorder'
import { workOrderQueryDashboard } from './work_order_query'
import { hmiLineDashboard } from './hmi_line_dashboard'

const kbn01IntegrationDashboard: DashboardMeta = {
  dashboardCode: 'kbn01-integration',
  name: 'KBN-01D 接入状态',
  description: '显示已授权路由及 KBN-01 原始快照状态，不使用浏览器侧数据源参数或模拟生产数据',
  dataEndpoint: '/v1/kbn01/routes',
  refreshLevel: 'A',
  refreshInterval: 10_000,
  enabled: true,
  portalVisible: false,
  components: [],
}

/**
 * 看板配置映射表
 * 
 * 新增看板步骤：
 * 1. 在 config/dashboards/ 目录下创建看板配置文件（如 smt_production_achievement.ts）
 * 2. 在此映射表中导入并注册
 * 3. 访问 /dashboard/:dashboardCode 即可查看
 */
export const dashboardMap: DashboardConfigMap = {
  [kbn01IntegrationDashboard.dashboardCode]: kbn01IntegrationDashboard,
  [smtProductionAchievementDashboard.dashboardCode]: smtProductionAchievementDashboard,
  [smtMaterialDeductionDashboard.dashboardCode]: smtMaterialDeductionDashboard,
  [stencilStatusDashboard.dashboardCode]: stencilStatusDashboard,
  [boardTestStatusDashboard.dashboardCode]: boardTestStatusDashboard,
  [keyPersonnelAttendanceDashboard.dashboardCode]: keyPersonnelAttendanceDashboard,
  [assemblyWorkOrderDashboard.dashboardCode]: assemblyWorkOrderDashboard,
  [pasteHeadUsageDashboard.dashboardCode]: pasteHeadUsageDashboard,
  [smtPasteHeadUsageDashboard.dashboardCode]: smtPasteHeadUsageDashboard,
  [lineBodyDashboard.dashboardCode]: lineBodyDashboard,
  [lineBodyWipDashboard.dashboardCode]: lineBodyWipDashboard,
  [equipmentMaintenanceDashboard.dashboardCode]: equipmentMaintenanceDashboard,
  [personnelQualificationDashboard.dashboardCode]: personnelQualificationDashboard,
  [zeroDefectDashboard.dashboardCode]: zeroDefectDashboard,
  [centralControlDashboard.dashboardCode]: centralControlDashboard,
  [feederMaintenanceDashboard.dashboardCode]: feederMaintenanceDashboard,
  [motherboardRepairDashboard.dashboardCode]: motherboardRepairDashboard,
  [packagingProductionDashboard.dashboardCode]: packagingProductionDashboard,
  [productionProcessWIPDashboard.dashboardCode]: productionProcessWIPDashboard,
  [smtRepairWorkOrderDashboard.dashboardCode]: smtRepairWorkOrderDashboard,
  [workOrderQueryDashboard.dashboardCode]: workOrderQueryDashboard,
  [hmiLineDashboard.dashboardCode]: hmiLineDashboard,
}

/**
 * 获取看板配置
 * 
 * @param dashboardCode - 看板编码
 * @returns 看板配置或 null
 */
export function getDashboardConfig(dashboardCode: string): DashboardMeta | null {
  return dashboardMap[dashboardCode] ?? null
}

/**
 * 获取所有看板编码列表
 * 
 * @returns 看板编码数组
 */
export function getAllDashboardCodes(): string[] {
  return Object.keys(dashboardMap)
}

/**
 * 检查看板是否存在
 * 
 * @param dashboardCode - 看板编码
 * @returns 是否存在
 */
export function hasDashboard(dashboardCode: string): boolean {
  return dashboardCode in dashboardMap
}

/**
 * 注册新看板配置
 * 
 * @param config - 看板配置
 */
export function registerDashboard(config: DashboardMeta): void {
  dashboardMap[config.dashboardCode] = config
}

/**
 * 批量注册看板配置
 * 
 * @param configs - 看板配置数组
 */
export function registerDashboards(configs: DashboardMeta[]): void {
  configs.forEach((config) => {
    dashboardMap[config.dashboardCode] = config
  })
}
