import assert from 'node:assert/strict'
import { hasPortalDashboardQuery } from '../src/config/portalEntries.ts'
import {
  cascadeCentralControlFilterOptions,
  normalizeCentralControlQuery,
  resolveCentralControlRouteId,
  setCentralControlDiscoveredFactories,
  setCentralControlDiscoveredWorkshops,
} from '../src/api/kbn03CentralControlPortalFilters.ts'

const results: Array<{ name: string; ok: boolean; message?: string }> = []

function test(name: string, fn: () => void): void {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

const routes = [
  {
    routeId: 'kbn03-hz-md1-zz',
    factoryCode: 'HZ',
    bigsscode: 'LCT_MES01',
    segcode: 'SEG-3F2-ZZ',
    paramAlias: '组装',
    processName: '组装',
    paramCode: '3号楼2楼组装',
    paramGroupCode: 'zkkbsscode_longcheer',
  },
  {
    routeId: 'kbn03-hz-md1-bz',
    factoryCode: 'HZ',
    bigsscode: 'LCT_MES01',
    segcode: 'SEG-BZ',
    paramAlias: '包装',
    processName: '包装',
    paramCode: '3号楼2楼包装',
    paramGroupCode: 'zkkbsscode_longcheer',
  },
  {
    routeId: 'kbn03-nc-md1-zz',
    factoryCode: 'NC',
    bigsscode: 'LCT_MESNCSMT',
    segcode: 'SEG-NC-ZZ',
    paramAlias: '组装',
    processName: '组装',
    paramCode: '南昌组装车间',
    paramGroupCode: 'zkkbsscode_longcheer',
  },
]

test('通用中控基地固定为惠州/南昌，未选基地时不展示账套', () => {
  setCentralControlDiscoveredFactories([
    { bigsscode: 'LCT_MES01', displayName: '惠州-制造-制造一部' },
    { bigsscode: 'LCT_MESProd', displayName: '惠州-制造-制造三部' },
    { bigsscode: 'LCT_MESNCSMT', displayName: '南昌-制造-制造一部' },
  ])
  const options = cascadeCentralControlFilterOptions(routes, {}, [], 'central_control')
  assert.deepEqual(options.base, ['惠州', '南昌'])
  assert.equal(options.department, undefined)
  assert.deepEqual(options.accountSet, [])
})

test('基地级联账套：惠州与南昌互不混显', () => {
  setCentralControlDiscoveredFactories([
    { bigsscode: 'LCT_MES01', displayName: '惠州-制造-制造一部' },
    { bigsscode: 'LCT_MESProd', displayName: '惠州-制造-制造三部' },
    { bigsscode: 'LCT_MESNCSMT', displayName: '南昌-制造-制造一部' },
  ])
  const hzOptions = cascadeCentralControlFilterOptions(routes, { base: '惠州' }, [], 'central_control')
  // 展示名一律过统一口径 `accountSetLabelFromFactoryCode()` → 客户表 12 统称，
  // 不再使用后端短名（`惠州-制造-制造一部`）—— 短名会被账套可见性收口整条挡下。
  assert.deepEqual(hzOptions.accountSet, [
    '惠州-制造-制造一部【二期4楼】',
    '惠州-制造-制造一部【二期2&3楼】',
  ])
  assert.ok(!hzOptions.accountSet?.some((value) => value.includes('南昌')))

  const ncOptions = cascadeCentralControlFilterOptions(routes, { base: '南昌' }, [], 'central_control')
  assert.deepEqual(ncOptions.accountSet, ['南昌-制造-制造一部'])
  assert.ok(!ncOptions.accountSet?.some((value) => value.includes('惠州-制造')))
})

test('账套级联车间使用 Oracle ParamCode，不是 processName', () => {
  setCentralControlDiscoveredWorkshops('LCT_MES01', 'zkkbsscode_longcheer', [
    { segcode: 'SEG-3F2-ZZ', paramCode: '3号楼2楼组装' },
    { segcode: 'SEG-BZ', paramCode: '3号楼2楼包装' },
  ])
  const options = cascadeCentralControlFilterOptions(routes, {
    accountSet: '惠州-制造-制造一部',
  }, [], 'central_control')
  assert.deepEqual(options.workshop, ['3号楼2楼组装', '3号楼2楼包装'])
})

test('账套 + C# ParamCode 车间精确解析 route', () => {
  const routeId = resolveCentralControlRouteId(routes, {
    accountSet: '惠州-制造-制造一部',
    workshop: '3号楼2楼组装',
    customer: '通用',
  }, 'central_control')
  assert.equal(routeId, 'kbn03-hz-md1-zz')
})

test('旧制造部链接兼容迁移为账套，并推断基地', () => {
  const normalized = normalizeCentralControlQuery({
    base: '惠州',
    department: '惠州-制造-制造一部',
  })
  assert.equal(normalized.accountSet, '惠州-制造-制造一部【二期4楼】')
  assert.equal(normalized.base, '惠州')
  assert.equal(normalized.department, undefined)
})

test('仅有账套时可推断基地', () => {
  const normalized = normalizeCentralControlQuery({
    accountSet: '南昌-制造-制造一部',
  })
  assert.equal(normalized.base, '南昌')
  assert.equal(normalized.accountSet, '南昌-制造-制造一部')
})

test('通用中控：后端真实 12 个 bigsscode → 惠州 7 / 南昌 5 全部统称（一个不丢）', () => {
  // 取自 `GET /CONTROL_CENTER_GENERAL/factories` 的 12 条 bigsscode + 后端短名 displayName。
  setCentralControlDiscoveredFactories([
    { bigsscode: 'LCT_MES01', displayName: '惠州-制造-制造一部' },
    { bigsscode: 'LCT_MESProd', displayName: '惠州-制造-制造三部' },
    { bigsscode: 'LCT_MES05', displayName: '惠州-制造-制造五部' },
    { bigsscode: 'LCT_MESSMT', displayName: '惠州-制造-SMT库' },
    { bigsscode: 'LCT_MES3HSMT', displayName: '惠州3号楼SMT' },
    { bigsscode: 'LCT_MES3HZB', displayName: '惠州3号楼组包' },
    { bigsscode: 'LCT_MESAE', displayName: '惠州-汽车电子' },
    { bigsscode: 'LCT_MESNCSMT', displayName: '南昌-制造-制造一部' },
    { bigsscode: 'LCT_MESNCHW', displayName: '南昌-制造-制造二部' },
    { bigsscode: 'LCT_MESNC', displayName: '南昌-制造-制造三部' },
    { bigsscode: 'LCT_MESNCSHR', displayName: '南昌-制造-制造五部' },
    { bigsscode: 'LCT_MESNCKSG', displayName: '南昌-制造-制造六部' },
  ])
  const hz = cascadeCentralControlFilterOptions(routes, { base: '惠州' }, [], 'central_control').accountSet
  const nc = cascadeCentralControlFilterOptions(routes, { base: '南昌' }, [], 'central_control').accountSet
  assert.deepEqual(hz, [
    '惠州-制造-制造一部【二期4楼】',
    '惠州-制造-制造一部【二期2&3楼】',
    '惠州-制造-制造五部',
    '惠州-制造-制造三部【二期】',
    '惠州-制造-制造三部【三期】',
    '惠州-制造-制造一部【三期】',
    '惠州-制造-汽车电子【三期】',
  ])
  assert.deepEqual(nc, [
    '南昌-制造-制造一部',
    '南昌-制造-制造二部',
    '南昌-制造-制造三部',
    '南昌-制造-制造五部',
    '南昌-制造-制造六部',
  ])
  assert.equal((hz?.length ?? 0) + (nc?.length ?? 0), 12)
})

test('通用中控：表内代号命中时后端短名兜底不生效，表外代号不产生值', () => {
  setCentralControlDiscoveredFactories([
    { bigsscode: 'LCT_MESNCSMT', displayName: '南昌-制造-制造一部' },
    { bigsscode: 'LCT_MESNC', displayName: '南昌-制造-制造三部' },
    { bigsscode: 'LCT_UNKNOWN', displayName: '未收录代号' },
  ])
  const accountSets = cascadeCentralControlFilterOptions(routes, { base: '南昌' }, [], 'central_control').accountSet
  assert.deepEqual(accountSets, ['南昌-制造-制造一部', '南昌-制造-制造三部'])
  assert.ok(!accountSets?.includes('未收录代号'))
})

test('中控看板-HMI：惠州路由的 legacy `_STANDBY` 源库名不再当展示名（回归）', () => {
  // 示例客户（`zkkbsscode`）路由：bigsscode=LCT_MES01，历史上会经 `MES_ORACLE_HZ_MD1_STANDBY`
  // 出「惠州制造一部库」→ 被可见性收口挡下 → 惠州账套 0 项。现改为 bigsscode → 统称。
  const demoCustomerRoutes = [
    {
      routeId: 'kbn03-hz-md1-demoCustomer',
      factoryCode: 'HZ',
      bigsscode: 'LCT_MES01',
      segcode: 'SEG-1',
      paramCode: '2号楼二楼生产达成看板（二检）',
      paramGroupCode: 'zkkbsscode',
    },
    {
      routeId: 'kbn03-hz-ae-demoCustomer',
      factoryCode: 'HZ',
      bigsscode: 'LCT_MESAE',
      segcode: 'SEG-2',
      paramCode: '3号楼二楼生产达成看板（二检）',
      paramGroupCode: 'zkkbsscode',
    },
    {
      routeId: 'kbn03-nc-zb-demoCustomer',
      factoryCode: 'NC',
      bigsscode: 'LCT_MESNC',
      segcode: 'SEG-3',
      paramCode: '南昌组包车间',
      paramGroupCode: 'zkkbsscode',
    },
  ]
  const hz = cascadeCentralControlFilterOptions(demoCustomerRoutes, { base: '惠州' }, [], 'packaging_production').accountSet
  assert.deepEqual(hz, ['惠州-制造-制造一部【二期4楼】', '惠州-制造-汽车电子【三期】'])

  const nc = cascadeCentralControlFilterOptions(demoCustomerRoutes, { base: '南昌' }, [], 'packaging_production').accountSet
  assert.deepEqual(nc, ['南昌-制造-制造三部'])
})

test('中控看板-HMI：路由带表外 sourceSystemCode 时整条隐藏，带表内 code 时以 code 为准', () => {
  const routesWithCodes = [
    {
      routeId: 'kbn03-hz-md1-code',
      factoryCode: 'HZ',
      bigsscode: 'LCT_MES01',
      sourceSystemCode: 'MES_ORACLE_HZ_MD3',
      segcode: 'SEG-A',
      paramCode: '车间A',
      paramGroupCode: 'zkkbsscode',
    },
    {
      routeId: 'kbn03-hz-md5-excluded',
      factoryCode: 'HZ',
      bigsscode: 'LCT_MES05',
      sourceSystemCode: 'MES_ORACLE_NC_ZB',
      segcode: 'SEG-B',
      paramCode: '车间B',
      paramGroupCode: 'zkkbsscode',
    },
  ]
  const accountSets = cascadeCentralControlFilterOptions(routesWithCodes, { base: '惠州' }, [], 'packaging_production').accountSet
  assert.deepEqual(accountSets, ['惠州-制造-制造一部【二期2&3楼】'])
})

test('中控看板-HMI：暂停制造部后按基地、账套、车间级联和打开，旧制造部值不再限制路由', () => {
  const hmiRoutes = [
    { routeId: 'hmi-a', factoryCode: 'HZ', bigsscode: 'LCT_MES01', paramCode: '车间A', paramGroupCode: 'zkkbsscode' },
    { routeId: 'hmi-b', factoryCode: 'HZ', bigsscode: 'LCT_MES01', paramCode: '车间B', paramGroupCode: 'zkkbsscode' },
    { routeId: 'hmi-other', factoryCode: 'HZ', bigsscode: 'LCT_MESProd', paramCode: '其他账套车间', paramGroupCode: 'zkkbsscode' },
    { routeId: 'general-a', factoryCode: 'HZ', bigsscode: 'LCT_MES01', paramCode: '通用车间', paramGroupCode: 'zkkbsscode_longcheer' },
  ]
  const query = { base: '惠州', accountSet: '惠州-制造-制造一部【二期4楼】' }
  assert.deepEqual(cascadeCentralControlFilterOptions(hmiRoutes, query, [], 'packaging_production').workshop, ['车间A', '车间B'])
  assert.equal(resolveCentralControlRouteId(hmiRoutes, query, 'packaging_production'), null, '多个车间时仍须选择车间消歧')
  assert.equal(resolveCentralControlRouteId(hmiRoutes, { ...query, workshop: '车间A' }, 'packaging_production'), 'hmi-a')
  const oldSelection = { ...query, department: '旧制造部', workshop: '车间B' }
  assert.equal(resolveCentralControlRouteId(hmiRoutes, oldSelection, 'packaging_production'), 'hmi-b')
  assert.deepEqual(cascadeCentralControlFilterOptions(hmiRoutes, oldSelection, [], 'packaging_production').workshop, ['车间A', '车间B'])
  assert.equal(resolveCentralControlRouteId(hmiRoutes, { ...query, workshop: '其他账套车间' }, 'packaging_production'), null)
  assert.equal(resolveCentralControlRouteId(hmiRoutes, { ...query, workshop: '通用车间' }, 'packaging_production'), null)
  assert.equal(hasPortalDashboardQuery('/packaging-production', { ...query, workshop: '车间A', routeId: 'hmi-a' }), true)
  assert.equal(hasPortalDashboardQuery('/packaging-production', { ...query, routeId: 'hmi-a' }), false)
})

const failed = results.filter((item) => !item.ok)
for (const item of results) console.log(item.ok ? `✓ ${item.name}` : `✗ ${item.name}: ${item.message}`)
if (failed.length > 0) {
  process.exitCode = 1
  throw new Error(`${failed.length} KBN-03 central control portal test(s) failed`)
}
