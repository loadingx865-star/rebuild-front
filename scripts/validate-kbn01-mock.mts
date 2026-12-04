import assert from 'node:assert/strict'
import { KBN01_MOCK_ROUTES, KBN01_PACKAGING_INSPECTION_MOCK, buildKbn01MockSnapshot } from '../src/api/mock/data/kbn01.ts'
import { buildMockSmtProductionResponse } from '../src/api/mock/smtProduction.ts'
import { adaptKbn01SnapshotToSmtProduction } from '../src/api/smtProduction.ts'
import { isKbn01InspectionForQuery } from '../src/api/kbn01Inspection.ts'
import { resolveDashboardContext } from '../src/config/smtLayoutProfiles.ts'
import { getLineDashboardGeneralProcessSections, resolveLineDashboardGeneralProcessSection } from '../src/api/lineDashboardGeneralRoutes.ts'
import { buildSmtPortalLineDashboardQuery } from '../src/api/smtPortalFilters.ts'
import { loadKbn01PortalCascadeOptions, loadRestoredKbn01PortalCascadeOptions, clearKbn01PortalCatalog } from '../src/api/kbn01PortalFilters.ts'
import { httpClient } from '../src/api/http.ts'
import { mockAdapter } from '../src/api/mock/adapter.ts'
import type { SmtProductionQuery, SmtProductionRegions } from '../src/types/smtProduction.ts'

const sections: Record<string, string> = { SMT: 'SMT', BC: 'TEST', TH: '预组段', ZZ: '组装', EC: '二测', BZ: '包装' }
const customers: Record<string, '示例客户' | 'OV' | '汽车电子' | '三星'> = {
  LCT_MESSMT: '示例客户', LCT_MES01: 'OV', LCT_MESAE: '汽车电子', LCT_MESNCSMT: '三星',
}
const date = '2026-10-17'

function assertRegions(regions: SmtProductionRegions) {
  for (const code of ['a3', 'a4', 'a6', 'a8'] as const) assert.ok(regions[code].rows.length > 0, code)
  assert.equal(regions.a7.points.length, 24)
  assert.ok(regions.a7.points.every((point) => point.shift === 'DAY' || point.shift === 'NIGHT'))
  for (const row of regions.a8.rows) {
    for (const key of ['capacityTarget', 'capacityActual', 'fpyTarget', 'fpy', 'pyTarget', 'finalYield'] as const) {
      assert.ok(Number.isFinite(row[key]), `${row.station}.${key}`)
    }
  }
  assert.equal(regions.a9.variant, 'DUAL_TOP3')
  if (regions.a9.variant === 'DUAL_TOP3') {
    for (const rows of [regions.a9.firstTop3, regions.a9.finalTop3]) {
      assert.equal(rows.length, 3)
      assert.ok(rows.every((row) => row.name && row.count > 0 && Number.isFinite(row.ratio)))
    }
  }
}

for (const route of KBN01_MOCK_ROUTES) {
  assert.ok(String(route.processSectionCode ?? '').trim(), `${route.sscode} 工段编码`)
  assert.ok(String(route.processSectionName ?? '').trim(), `${route.sscode} 工段名称`)
  const processSection = sections[route.kanbanType]!
  const values = {
    base: route.factoryCode, department: route.bigsscode, majorLine: route.paramAlias,
    workshop: route.segDesc ?? '', line: route.sscode,
  }
  const catalog = KBN01_MOCK_ROUTES.map((item) => ({ ...item }))
  assert.deepEqual(getLineDashboardGeneralProcessSections(catalog, values), [
    { code: route.processSectionCode, name: route.processSectionName },
  ], `${route.sscode} 工段候选`)
  const selectedSection = resolveLineDashboardGeneralProcessSection(catalog, values)
  assert.equal(selectedSection, route.processSectionName, `${route.sscode} 自动回填工段`)
  const portalQuery = buildSmtPortalLineDashboardQuery({ ...values, processSection: selectedSection }, {
    routes: KBN01_MOCK_ROUTES, dashboardCode: 'smt_production_achievement',
  })
  assert.equal(portalQuery.processSection, processSection, `${route.sscode} 工段转布局参数`)
  assert.equal(portalQuery.routeId, route.routeId, `${route.sscode} 工段查询路由`)
  const customer = customers[route.bigsscode] ?? 'OV'
  const context = resolveDashboardContext({ customer, processSection, line: route.sscode })
  assert.ok(context, `${route.sscode}/${processSection}`)
  const query: SmtProductionQuery = {
    lineBoardVariant: 'GENERAL', customer, processSection, line: route.sscode,
    mode: '正常', date, routeId: route.routeId,
    base: route.factoryCode, department: route.bigsscode, majorLine: route.paramAlias, workshop: route.segDesc,
    a6Variant: 'WIP', showEsd: true, showEnvironment: true, showTop3: true,
  }
  const response = buildMockSmtProductionResponse(query)
  assertRegions(response.regions)
  assert.equal(response.regions.a3.rows.length, 7)
  assert.equal(response.regions.a10.variant, 'FULL')
  if (response.regions.a10.variant === 'FULL') {
    assert.ok(response.regions.a10.esdMatrix.machines.length > 0)
    assert.ok(response.regions.a10.esdMatrix.rows.length > 0)
    assert.ok(Number.isFinite(response.regions.a10.temperature))
    assert.ok(Number.isFinite(response.regions.a10.humidity))
  }
  assert.equal(isKbn01InspectionForQuery(response.inspection, query), true)
  assert.equal(response.inspection?.state, 'ready')
  const counts = response.inspection!.counts!
  assert.ok(counts.equipmentCount >= counts.inspectedCount && counts.inspectedCount >= counts.reviewedCount
    && counts.reviewedCount >= counts.completedCount && counts.completedCount > 0)
  assertRegions(adaptKbn01SnapshotToSmtProduction(query, route, buildKbn01MockSnapshot(processSection, route.sscode, date)).regions)
}
console.log(`PASS ${KBN01_MOCK_ROUTES.length} 条线体：直接 mock 与接口快照的工单、人员、WIP、产能、全天小时、双 TOP3、ESD/温湿度、点检计数完整`)
console.log(`PASS ${KBN01_MOCK_ROUTES.length} 条线体：工段候选、选线体自动回填及看板查询路由完整`)

// 走真实筛选 API 模块与 mock HTTP adapter，覆盖截图中的已选值恢复路径。
const originalAdapter = httpClient.defaults.adapter
httpClient.defaults.adapter = mockAdapter
try {
  clearKbn01PortalCatalog()
  const selections = KBN01_MOCK_ROUTES.map((route) => ({
    base: route.factoryCode, department: route.bigsscode, majorLine: route.paramAlias,
    workshop: route.segDesc ?? '', line: route.sscode,
  }))
  selections.push({
    base: '惠州', department: '惠州-制造-制造一部【二期4楼】', majorLine: '制造一部',
    workshop: 'SMT一车间', line: '22F01',
  })
  for (const values of selections) {
    const restored = await loadRestoredKbn01PortalCascadeOptions(values, KBN01_MOCK_ROUTES)
    assert.deepEqual(restored.failures, [], `${values.line} 恢复筛选无接口错误`)
    assert.ok(restored.options.majorLines?.includes(values.majorLine))
    assert.ok(restored.options.workshops?.includes(values.workshop))
    assert.ok(restored.options.lines?.includes(values.line))
    for (const key of ['department', 'majorLine', 'workshop']) {
      await loadKbn01PortalCascadeOptions(key, values, KBN01_MOCK_ROUTES)
    }
  }
  console.log(`PASS ${KBN01_MOCK_ROUTES.length} 条线体及截图 22F01 组合：HTTP 筛选目录恢复和逐级选择无 404`)
} finally {
  httpClient.defaults.adapter = originalAdapter
  clearKbn01PortalCatalog()
}

for (const [processSection, line] of [['SMT', '24S04'], ['TEST', '24F03'], ['预组段', '22G19'], ['组装', '23F06']]) {
  for (let flags = 0; flags < 16; flags++) {
    const query: SmtProductionQuery = {
      customer: '示例客户', processSection: processSection!, line: line!, mode: '正常', date, a6Variant: 'WIP',
      showDeploymentPoint: Boolean(flags & 8), showEsd: Boolean(flags & 4),
      showEnvironment: Boolean(flags & 2), showTop3: Boolean(flags & 1),
    }
    const response = buildMockSmtProductionResponse(query)
    assertRegions(response.regions)
    assert.equal(Boolean(response.inspection), query.showDeploymentPoint)
    if (query.showEsd) assert.ok('esdMatrix' in response.regions.a10)
    if (query.showEnvironment) assert.ok('temperature' in response.regions.a10)
    const staff = buildMockSmtProductionResponse({ ...query, a6Variant: 'STAFF' })
    assert.equal(staff.regions.a6.variant, 'STAFF')
    assert.ok(staff.regions.a6.rows.length > 0)
  }
}
console.log('PASS 四个制程段 × 16 种开关组合，WIP/岗位人力两种展示均有数据；隐藏点检不附带计数')

const packagingInspectionQuery: SmtProductionQuery = {
  lineBoardVariant: 'GENERAL',
  customer: KBN01_PACKAGING_INSPECTION_MOCK.customer,
  processSection: KBN01_PACKAGING_INSPECTION_MOCK.processSection,
  line: KBN01_PACKAGING_INSPECTION_MOCK.line,
  mode: '正常',
  date,
  showDeploymentPoint: true,
  showEsd: true,
  showEnvironment: true,
  showTop3: true,
}
const packagingInspectionResponse = buildMockSmtProductionResponse(packagingInspectionQuery)
assert.deepEqual(packagingInspectionResponse.inspection?.counts, KBN01_PACKAGING_INSPECTION_MOCK.inspectionCounts)
assert.equal(packagingInspectionResponse.baseline.productModel, KBN01_PACKAGING_INSPECTION_MOCK.productModel)
assert.equal(packagingInspectionResponse.regions.a2.model, KBN01_PACKAGING_INSPECTION_MOCK.productModel, '项目留空带出 M149')
assert.ok(KBN01_MOCK_ROUTES.some((route) => route.sscode === KBN01_PACKAGING_INSPECTION_MOCK.line
  && route.processSectionName === KBN01_PACKAGING_INSPECTION_MOCK.processSection))
console.log('PASS 截图复现组合：三星 / 包装 / NB3P06 / M149 / 设备点检=显示 → 30/30/30/30')
