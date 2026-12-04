import { registerAuthMockHandlers } from './auth'
import { registerCatalogMockHandlers } from './catalog'
import { registerKbn01MockHandlers } from './kbn01'
import { registerControlCenterMockHandlers } from './controlCenter'
import { registerBoardTestMockHandlers } from './boardTest'
import { registerAssemblyWorkOrderMockHandlers } from './assemblyWorkOrder'
import { registerStencilStatusMockHandlers } from './stencilStatus'
import { registerKeyPersonnelMockHandlers } from './keyPersonnelAttendance'
import { registerProductionProcessWipMockHandlers } from './productionProcessWip'
import { registerMaterialDeductionMockHandlers } from './materialDeduction'
import { registerEquipmentMaintenanceMockHandlers } from './equipmentMaintenance'
import { registerMainboardRepairMockHandlers } from './mainboardRepair'
import { registerPersonnelQualificationMockHandlers } from './personnelQualification'
import { registerDashboardMockHandlers } from './dashboards'
import { registerFallbackDashboardMockHandlers } from './fallbackDashboards'
import { registerWorkOrderQueryMockHandlers } from './workOrderQuery'
import { registerZeroDefectMockHandlers } from './zeroDefect'
import { registerFeederMaintenanceMockHandlers } from './feederMaintenance'
import { registerSmtRepairWorkOrderMockHandlers } from './smtRepairWorkOrder'
import { registerPasteHeadUsageMockHandlers } from './pasteHeadUsage'
import { registerSmtPasteHeadUsageMockHandlers } from './smtPasteHeadUsage'
import { registerAdminMockHandlers } from './admin'
import { registerSystemMockHandlers } from './system'

let registered = false

/**
 * 注册所有 Mock handler（只执行一次）。
 *
 * 由 `src/api/mock/adapter.ts` 动态 import，因此这些演示数据不会进入
 * 真实模式的入口 chunk。
 */
export function registerAllMockHandlers(): void {
  if (registered) return
  registered = true
  registerAuthMockHandlers()
  registerSystemMockHandlers()
  registerCatalogMockHandlers()
  registerKbn01MockHandlers()
  registerControlCenterMockHandlers()
  registerBoardTestMockHandlers()
  registerAssemblyWorkOrderMockHandlers()
  registerStencilStatusMockHandlers()
  registerKeyPersonnelMockHandlers()
  registerProductionProcessWipMockHandlers()
  registerMaterialDeductionMockHandlers()
  registerEquipmentMaintenanceMockHandlers()
  registerMainboardRepairMockHandlers()
  registerPersonnelQualificationMockHandlers()
  registerWorkOrderQueryMockHandlers()
  registerZeroDefectMockHandlers()
  registerFeederMaintenanceMockHandlers()
  registerSmtRepairWorkOrderMockHandlers()
  registerPasteHeadUsageMockHandlers()
  registerSmtPasteHeadUsageMockHandlers()
  registerAdminMockHandlers()
  registerFallbackDashboardMockHandlers()
  registerDashboardMockHandlers()
}
