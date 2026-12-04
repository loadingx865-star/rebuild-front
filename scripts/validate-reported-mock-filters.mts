import assert from 'node:assert/strict'
import { httpClient } from '../src/utils/request.ts'
import { mockAdapter } from '../src/api/mock/adapter.ts'
import { fetchDashboardRoutes, fetchDashboardSnapshot } from '../src/api/dashboardSnapshots.ts'
import {
  fetchRealDashboardFilterOptions,
  getRealDashboardFilterOptions,
  getRealDashboardRouteId,
} from '../src/api/dashboardFilters.ts'
import { loadProductionProcessWipCascadeOptions } from '../src/api/kbn05ProductionProcessWipPortal.ts'
import { loadBoardTestStatusCascadeOptions } from '../src/api/kbn15BoardTestPortal.ts'
import { fetchHmiWorkOrderDiscovery, setHmiWorkOrderDiscovery } from '../src/api/kbn13HmiWorkOrderPortal.ts'
import { ASSEMBLY_WORK_ORDER_MOCK_ROUTES } from '../src/api/mock/data/assemblyWorkOrder.ts'
import { PRODUCTION_PROCESS_WIP_MOCK_ROUTES } from '../src/api/mock/data/productionProcessWip.ts'
import { BOARD_TEST_MOCK_ROUTES } from '../src/api/mock/data/boardTest.ts'
import { EQUIPMENT_MAINTENANCE_MOCK_ROUTES } from '../src/api/mock/data/equipmentMaintenance.ts'
import { PERSONNEL_QUALIFICATION_MOCK_ROUTES } from '../src/api/mock/data/personnelQualification.ts'
import { MAINBOARD_REPAIR_MOCK_ROUTES } from '../src/api/mock/data/mainboardRepair.ts'
import { resolveMainboardRepairRouteId } from '../src/api/kbn16MainboardRepairPortal.ts'
import { fetchMainboardRepairWorkshops } from '../src/api/kbn16MainboardRepairDiscovery.ts'

httpClient.defaults.adapter = mockAdapter

function first(options: Record<string, string[]>, key: string): string {
  const value = options[key]?.[0]
  assert.ok(value, `missing required mock option: ${key}`)
  return value
}

async function snapshot(code: string, routeId: string): Promise<void> {
  const response = await fetchDashboardSnapshot(code, routeId)
  assert.equal(response.status, 200, `${code} snapshot for ${routeId}`)
  assert.ok(response.data && Object.keys(response.data).length > 0)
}

const wipCode = 'production_process_wip'
const wip: Record<string, string> = {}
wip.base = first(await fetchRealDashboardFilterOptions(wipCode), 'base')
wip.department = first(await loadProductionProcessWipCascadeOptions('base', wip), 'department')
wip.workshop = first(await loadProductionProcessWipCascadeOptions('department', wip), 'workshop')
wip.processSection = first(await loadProductionProcessWipCascadeOptions('workshop', wip), 'processSection')
wip.line = first(await loadProductionProcessWipCascadeOptions('processSection', wip), 'line')
assert.equal(getRealDashboardRouteId(wipCode, wip), PRODUCTION_PROCESS_WIP_MOCK_ROUTES[0].routeId)
await snapshot('PRODUCTION_PROCESS_WIP', PRODUCTION_PROCESS_WIP_MOCK_ROUTES[0].routeId)

const hmiCode = 'assembly_work_order'
await fetchRealDashboardFilterOptions(hmiCode)
const hmi: Record<string, string> = {}
hmi.base = first(getRealDashboardFilterOptions(hmiCode, hmi), 'base')
hmi.department = first(getRealDashboardFilterOptions(hmiCode, hmi), 'department')
const discovery = await fetchHmiWorkOrderDiscovery(ASSEMBLY_WORK_ORDER_MOCK_ROUTES[0].routeId)
setHmiWorkOrderDiscovery(ASSEMBLY_WORK_ORDER_MOCK_ROUTES[0].factoryCode, discovery)
hmi.workshop = first(getRealDashboardFilterOptions(hmiCode, hmi), 'workshop')
hmi.processSection = first(getRealDashboardFilterOptions(hmiCode, hmi), 'processSection')
assert.equal(getRealDashboardRouteId(hmiCode, hmi), ASSEMBLY_WORK_ORDER_MOCK_ROUTES[0].routeId)
await snapshot('HMI_WORK_ORDER_WIP', ASSEMBLY_WORK_ORDER_MOCK_ROUTES[0].routeId)

const boardCode = 'board_test_status'
const board: Record<string, string> = {}
board.base = first(await fetchRealDashboardFilterOptions(boardCode), 'base')
board.department = first(await loadBoardTestStatusCascadeOptions('base', board), 'department')
board.majorLine = first(await loadBoardTestStatusCascadeOptions('department', board), 'majorLine')
board.workshop = first(await loadBoardTestStatusCascadeOptions('majorLine', board), 'workshop')
board.line = first(await loadBoardTestStatusCascadeOptions('workshop', board), 'line')
assert.equal(getRealDashboardRouteId(boardCode, board), BOARD_TEST_MOCK_ROUTES[0].routeId)
await snapshot('BOARD_TEST_STATUS_MONITOR', BOARD_TEST_MOCK_ROUTES[0].routeId)

const equipmentCode = 'equipment_maintenance'
await fetchRealDashboardFilterOptions(equipmentCode)
const equipment: Record<string, string> = {}
equipment.base = first(getRealDashboardFilterOptions(equipmentCode, equipment), 'base')
equipment.department = first(getRealDashboardFilterOptions(equipmentCode, equipment), 'department')
assert.equal(getRealDashboardRouteId(equipmentCode, equipment), EQUIPMENT_MAINTENANCE_MOCK_ROUTES[0].routeId)
await snapshot('EQUIPMENT_MAINTENANCE', EQUIPMENT_MAINTENANCE_MOCK_ROUTES[0].routeId)

const personnelCode = 'personnel_qualification'
await fetchRealDashboardFilterOptions(personnelCode)
const personnel: Record<string, string> = {}
for (const field of ['base', 'department', 'workshop', 'process', 'line']) {
  personnel[field] = first(getRealDashboardFilterOptions(personnelCode, personnel), field)
}
assert.equal(getRealDashboardRouteId(personnelCode, personnel), PERSONNEL_QUALIFICATION_MOCK_ROUTES[0].routeId)
await snapshot('ZERO_DEFECT_STAFF_QUALIFICATION', PERSONNEL_QUALIFICATION_MOCK_ROUTES[0].routeId)

const repairCode = 'motherboard_repair'
await fetchRealDashboardFilterOptions(repairCode)
await fetchMainboardRepairWorkshops('LCT_MESSMT')
const repair: Record<string, string> = { base: '惠州', department: '惠州-制造-制造三部【二期】', workshop: 'SMT维修车间' }
for (const customerType of ['所有客户', '示例客户客户', '示例客户WIP']) {
  const routeId = resolveMainboardRepairRouteId(MAINBOARD_REPAIR_MOCK_ROUTES, { ...repair, customerType })
  assert.ok(routeId, `${customerType} must resolve to a registered route`)
  await snapshot('SMT_MAINBOARD_REPAIR', routeId)
}
assert.equal(resolveMainboardRepairRouteId(MAINBOARD_REPAIR_MOCK_ROUTES, {
  ...repair, department: '惠州-制造-制造一部【二期2&3楼】', customerType: '示例客户客户',
}), null)

for (const [code, expected] of [
  ['HMI_WORK_ORDER_WIP', ASSEMBLY_WORK_ORDER_MOCK_ROUTES],
  ['PRODUCTION_PROCESS_WIP', PRODUCTION_PROCESS_WIP_MOCK_ROUTES],
  ['BOARD_TEST_STATUS_MONITOR', BOARD_TEST_MOCK_ROUTES],
  ['EQUIPMENT_MAINTENANCE', EQUIPMENT_MAINTENANCE_MOCK_ROUTES],
  ['ZERO_DEFECT_STAFF_QUALIFICATION', PERSONNEL_QUALIFICATION_MOCK_ROUTES],
  ['SMT_MAINBOARD_REPAIR', MAINBOARD_REPAIR_MOCK_ROUTES],
] as const) {
  assert.deepEqual((await fetchDashboardRoutes(code)).map((route) => route.routeId), expected.map((route) => route.routeId))
}

console.log('Six reported dashboards: mock required options, route selection and snapshots passed')
