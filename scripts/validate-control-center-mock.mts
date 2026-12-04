import assert from 'node:assert/strict'
import { MOCK_FILTER_OPTIONS } from '../src/api/mock/filterOptions.ts'
import { registerControlCenterMockHandlers } from '../src/api/mock/handlers/controlCenter.ts'
import { getMockHandlers } from '../src/api/mock/registry.ts'
import { mapCentralControlRealtimePayload } from '../src/api/legacyDashboardSnapshots.ts'
import type { MockRequestContext } from '../src/api/mock/types.ts'
import { CONTROL_CENTER_LINE_BOARD_ENTRIES } from '../src/api/mock/data/controlCenter.ts'
import { KBN01_MOCK_ROUTES, buildKbn01MockSnapshot } from '../src/api/mock/data/kbn01.ts'
import { lookupLineBoardQuery } from '../src/utils/centralLineBoardJump.ts'

registerControlCenterMockHandlers()

async function request(path: string) {
  const context = {
    method: 'GET', path, query: new URLSearchParams(), body: undefined, config: {},
  } as MockRequestContext
  for (const handler of getMockHandlers()) {
    const response = await handler(context)
    if (response) return response
  }
  throw new Error(`Missing mock handler for ${path}`)
}

const prefix = '/v1/dashboards/CONTROL_CENTER_GENERAL'
const routes = await request(`${prefix}/routes`)
assert.equal(routes.status, 200)
assert.equal((routes.data as unknown[]).length, 2)

for (const [portalCode, expectedGroup] of [
  ['central_control', 'zkkbsscode_longcheer'],
  ['packaging_production', 'zkkbsscode'],
] as const) {
  const selectedRoute = (routes.data as Array<{ routeId: string; paramGroupCode: string }>).find(
    (route) => route.paramGroupCode === expectedGroup,
  )
  assert.ok(selectedRoute)
  const actual = await request(`${prefix}/routes/${selectedRoute.routeId}/snapshot`)
  const portal = await request(`${prefix}/routes/mock-${portalCode}/snapshot`)
  assert.equal(actual.status, 200)
  assert.equal(portal.status, 200)
  assert.deepEqual(portal.data, actual.data)

  const mapped = mapCentralControlRealtimePayload(portal.data)
  assert.ok(mapped.productionRows.length > 0, `${portalCode}: missing production rows`)
  assert.ok(mapped.projectParams.length > 0, `${portalCode}: missing projects`)
  assert.ok((mapped.kpis?.planTarget ?? 0) > 0, `${portalCode}: missing KPI`)

  const choices = MOCK_FILTER_OPTIONS[portalCode]
  assert.ok(choices)
  assert.ok(choices.base?.length && choices.accountSet?.length && choices.workshop?.length)
  if (portalCode === 'packaging_production') assert.ok(choices.department?.length)
}

assert.equal((await request(`${prefix}/routes/mock-unknown/snapshot`)).status, 404)

// 2026-11-05：中控看板-HMI 用**自己的** dashboardCode（`CONTROL_CENTER_HMI`，见
// `src/api/dashboardFilters.ts` 的 DASHBOARD_ROUTE_CODES）。这里原来只注册了
// `CONTROL_CENTER_GENERAL`，HMI 的筛选弹窗请求 `/routes` 与 `/factories/{}/workshops`
// 都落进 501 兜底，界面只显示「筛选加载失败，请重试」。四个端点都不能再 501。
const hmiPrefix = '/v1/dashboards/CONTROL_CENTER_HMI'
const hmiRoutes = await request(`${hmiPrefix}/routes`)
assert.equal(hmiRoutes.status, 200, 'CONTROL_CENTER_HMI 的 /routes 不能 501')
const hmiRouteList = hmiRoutes.data as Array<{ routeId: string; paramGroupCode: string }>
assert.equal(hmiRouteList.length, 1, 'HMI 目录只返回示例客户参数组那条路由')
assert.equal(hmiRouteList[0].paramGroupCode, 'zkkbsscode')

const hmiSnapshot = await request(`${hmiPrefix}/routes/mock-packaging_production/snapshot`)
assert.equal(hmiSnapshot.status, 200, 'CONTROL_CENTER_HMI 的快照不能 501')
const hmiMapped = mapCentralControlRealtimePayload(hmiSnapshot.data)
assert.ok(hmiMapped.productionRows.length > 0, 'HMI 快照缺生产线体')
assert.ok(hmiMapped.projectParams.length > 0, 'HMI 快照缺项目参数')
assert.ok((hmiMapped.kpis?.planTarget ?? 0) > 0, 'HMI 快照缺 KPI')

const hmiWorkshops = await request(`${hmiPrefix}/factories/LCT_MESSMT/workshops`)
assert.equal(hmiWorkshops.status, 200, 'CONTROL_CENTER_HMI 的车间发现不能 501')
const hmiWorkshopList = hmiWorkshops.data as Array<{ segcode: string; ssCodes: string }>
assert.equal(hmiWorkshopList.length, 1)
assert.equal(hmiWorkshopList[0].segcode, 'SMT2')
assert.ok(hmiWorkshopList[0].ssCodes.split(',').length >= 8, 'HMI 车间缺全量线体清单')

assert.equal((await request(`${hmiPrefix}/factories`)).status, 200)
for (const entry of CONTROL_CENTER_LINE_BOARD_ENTRIES) {
  const hit = lookupLineBoardQuery(KBN01_MOCK_ROUTES, entry)
  assert.ok(hit.route, `${entry.line}: missing unique line-board route`)
  const snapshot = buildKbn01MockSnapshot(entry.processSection, entry.line, '2026-10-12')
  assert.equal(snapshot.components.workOrderSnapshot?.sscode, entry.line)
}
console.log('✓ 中控通用/HMI mock 路由、入口占位 ID、快照映射及筛选项已验证')
