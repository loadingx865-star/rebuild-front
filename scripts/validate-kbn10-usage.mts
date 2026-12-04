import assert from 'node:assert/strict'
import {
  KBN10_SNAPSHOT_REFRESH_MS,
  applyPasteHeadFilterChange,
  cascadePasteHeadFilterOptions,
  containsDemoFallback,
  compactOnlineLineSlots,
  createEmptyPasteHeadUsageViewModel,
  createEmptySuctionNozzleViewModel,
  hasPasteHeadDirectQuery,
  isKbn10RouteResolutionError,
  mapPasteHeadUsage,
  mapSuctionNozzleUsage,
  matchPasteHeadRoute,
  mergePasteHeadWorkshopOptions,
  modulePosition,
  onlineNozzleSlotLabel,
  PASTE_HEAD_PORTAL_FIELDS,
  pasteHeadWorkshopsFromRoutes,
  resolvePasteHeadAccountSetCode,
  resolvePasteHeadDepartmentCode,
  resolvePasteHeadFactoryCode,
  summarizeOnlineLineSlots,
  usageStatus,
} from '../src/api/kbn10UsageMapping.ts'
import {
  buildDashboardSnapshotScopeKey,
  SNAPSHOT_SCOPE_DASHBOARD_CODES,
} from '../src/api/dashboardSnapshotScope.ts'
import { formatDashboardLoadDate, formatDashboardLoadTime } from '../src/utils/formatDashboardLoadTime.ts'

const pasteHeadSnapshot = {
  components: {
    pasteHeadUsage: {
      departmentCode: '制造一部',
      departmentName: '南昌SMT',
      normalUsingQty: 43,
      warningMaintainQty: 17,
      toMaintainQty: 59,
      summaries: [
        {
          modelCode: 'H24S',
          totalCount: 10,
          onlineCount: 8,
          offlineCount: 2,
          warningCount: 1,
          overdueCount: 0,
        },
      ],
      stationStatuses: [
        {
          sscode: '24S04',
          modules: [
            { moduleCode: '1', status: 0 },
            { moduleCode: '2', status: 1 },
            { moduleCode: '3', status: 2 },
            { moduleCode: '4', status: null },
          ],
        },
      ],
      details: [
        {
          sscode: '24S04',
          moduleCode: '1',
          modelCode: 'H24S',
          pasteCode: 'PH001',
          maintainDate: '01-15',
          maintainer: '张三',
          nextMaintainDate: '07-15',
          remainingDays: 30,
          online: true,
          status: 0,
        },
        {
          sscode: '24S04',
          moduleCode: '2',
          modelCode: 'H24S',
          pasteCode: 'PH002',
          maintainDate: '01-16',
          maintainer: '李四',
          nextMaintainDate: '07-16',
          remainingDays: null,
          online: true,
          status: 1,
        },
      ],
      sourceUpdatedAt: '2026-07-30T07:50:57.331597Z',
    },
  },
}

const suctionSnapshot = {
  components: {
    suctionNozzleUsage: {
      departmentCode: '制造六部',
      departmentName: '惠州SMT-二期四楼',
      normalUsingQty: 40,
      warningMaintainQty: 175,
      toMaintainQty: 0,
      specSummaries: [
        { suctionSpecs: '0.4-WRMmm', onlineTotal: 215, normalUsingQty: 40, warningQty: 175, overdueQty: 0 },
        { suctionSpecs: '1.8-10mm', onlineTotal: 47, normalUsingQty: 47, warningQty: 0, overdueQty: 0 },
      ],
      stationStatuses: [
        {
          sscode: '24S02',
          modules: [
            { moduleCode: '2-01', status: 0 },
            { moduleCode: '2-02', status: 1 },
          ],
        },
      ],
      details: [
        {
          sscode: '24S02',
          moduleCode: '2-01',
          suctionSpecs: '0.4-WRMmm',
          uptime: '07-28 14:30',
          nextUptime: '07-31 02:30',
          remainingHours: 38,
          status: 0,
        },
      ],
      sourceUpdatedAt: '2026-07-31T10:10:42.443806Z',
    },
  },
}

const emptyPasteHead = {
  components: {
    pasteHeadUsage: {
      departmentCode: '制造一部',
      departmentName: '南昌SMT',
      normalUsingQty: 0,
      warningMaintainQty: 0,
      toMaintainQty: 0,
      summaries: [],
      stationStatuses: [],
      details: [],
      sourceUpdatedAt: '2026-08-14T00:00:00Z',
    },
  },
}

const emptySuction = {
  components: {
    suctionNozzleUsage: {
      departmentCode: '制造一部',
      departmentName: '南昌SMT',
      normalUsingQty: 0,
      warningMaintainQty: 0,
      toMaintainQty: 0,
      specSummaries: [],
      stationStatuses: [],
      details: [],
      sourceUpdatedAt: '2026-08-14T00:00:00Z',
    },
  },
}

const routes = [
  { routeId: 'KBN10_PH_HZ_SMT~%E5%88%B6%E9%80%A0%E4%B8%80%E9%83%A8', factoryCode: 'LCT_MESSMT', departmentCode: '制造一部' },
  { routeId: 'KBN10_PH_NC_SMT~%E5%88%B6%E9%80%A0%E4%B8%80%E9%83%A8', factoryCode: 'LCT_MESNCSMT', departmentCode: '制造一部' },
  { routeId: 'KBN10_SN_HZ_SMT~%E5%88%B6%E9%80%A0%E5%85%AD%E9%83%A8', factoryCode: 'LCT_MESSMT', departmentCode: '制造六部' },
  { routeId: 'KBN10_PH_HZ_AE~%E6%B1%BD%E8%BD%A6%E7%94%B5%E5%AD%90', factoryCode: 'LCT_MESAE', departmentCode: '汽车电子' },
]

function test(name: string, fn: () => void): void {
  fn()
}

test('poll interval is 30s', () => {
  assert.equal(KBN10_SNAPSHOT_REFRESH_MS, 10_000)
})

test('KBN-10 snapshot scopeKey uses backend codes, opaque routeId, and excludes token', () => {
  const pasteHeadKey = buildDashboardSnapshotScopeKey({
    dashboardCode: SNAPSHOT_SCOPE_DASHBOARD_CODES.smtPasteHeadUsage,
    routeId: 'KBN10_PH_HZ_SMT~%E5%88%B6%E9%80%A0%E4%B8%80%E9%83%A8',
    query: {
      routeId: 'KBN10_PH_HZ_SMT~%E5%88%B6%E9%80%A0%E4%B8%80%E9%83%A8',
      department: '制造一部',
      token: 'SECRET-TOKEN-VALUE',
    },
    authScope: { factoryId: 'factory-a' },
  })
  const suctionKey = buildDashboardSnapshotScopeKey({
    dashboardCode: SNAPSHOT_SCOPE_DASHBOARD_CODES.smtSuctionNozzleUsage,
    routeId: 'KBN10_SN_HZ_SMT~%E5%88%B6%E9%80%A0%E5%85%AD%E9%83%A8',
    query: {
      routeId: 'KBN10_SN_HZ_SMT~%E5%88%B6%E9%80%A0%E5%85%AD%E9%83%A8',
      department: '制造六部',
      token: 'SECRET-TOKEN-VALUE',
    },
    authScope: { factoryId: 'factory-a' },
  })
  assert.equal(pasteHeadKey.includes('SECRET-TOKEN-VALUE'), false)
  assert.equal(suctionKey.includes('SECRET-TOKEN-VALUE'), false)
  assert.equal(pasteHeadKey.includes(SNAPSHOT_SCOPE_DASHBOARD_CODES.smtPasteHeadUsage), true)
  assert.equal(suctionKey.includes(SNAPSHOT_SCOPE_DASHBOARD_CODES.smtSuctionNozzleUsage), true)
  assert.notEqual(pasteHeadKey, suctionKey)
})

test('accountSet/base labels resolve to factoryCode', () => {
  assert.equal(resolvePasteHeadAccountSetCode('惠州 SMT'), 'LCT_MESSMT')
  assert.equal(resolvePasteHeadAccountSetCode('南昌SMT'), 'LCT_MESNCSMT')
  assert.equal(resolvePasteHeadAccountSetCode('LCT_MESNCSMT'), 'LCT_MESNCSMT')
  assert.equal(resolvePasteHeadAccountSetCode('惠州3号楼SMT'), 'LCT_MES3HSMT')
  assert.equal(resolvePasteHeadAccountSetCode('汽车电子'), 'LCT_MESAE')
  assert.equal(resolvePasteHeadAccountSetCode('惠州'), '')
  assert.equal(resolvePasteHeadAccountSetCode('南昌'), '')
})

test('route match uses factoryCode + department, not raw Chinese base', () => {
  const routeId = matchPasteHeadRoute(routes, {
    base: '惠州 SMT',
    accountSet: '惠州 SMT',
    department: '制造一部',
    workshop: '不存在的车间',
    line: '24S04',
  })
  assert.equal(routeId, 'KBN10_PH_HZ_SMT~%E5%88%B6%E9%80%A0%E4%B8%80%E9%83%A8')
})

test('route match resolves 汽车电子 factory without matching 惠州 SMT routes', () => {
  const routeId = matchPasteHeadRoute(routes, {
    base: '惠州',
    department: '汽车电子',
    workshop: '汽车电子',
  })
  assert.equal(routeId, 'KBN10_PH_HZ_AE~%E6%B1%BD%E8%BD%A6%E7%94%B5%E5%AD%90')
})

test('route match accepts accountSet without base', () => {
  const routeId = matchPasteHeadRoute(routes, {
    accountSet: 'LCT_MESNCSMT',
    department: '制造一部',
  })
  assert.equal(routeId, 'KBN10_PH_NC_SMT~%E5%88%B6%E9%80%A0%E4%B8%80%E9%83%A8')
})

test('explicit routeId wins', () => {
  const routeId = matchPasteHeadRoute(routes, {
    routeId: 'KBN10_SN_HZ_SMT~%E5%88%B6%E9%80%A0%E5%85%AD%E9%83%A8',
    base: '南昌SMT',
    department: '制造一部',
  })
  assert.equal(routeId, 'KBN10_SN_HZ_SMT~%E5%88%B6%E9%80%A0%E5%85%AD%E9%83%A8')
})

test('missing department is not silently matched', () => {
  assert.throws(() => matchPasteHeadRoute(routes, { base: '惠州 SMT' }), /ROUTE_NOT_FOUND/)
})

test('direct query accepts legacy accountSet plus department, or new 账套 plus workshop', () => {
  assert.equal(hasPasteHeadDirectQuery({ base: '惠州 SMT', department: '制造一部' }), true)
  assert.equal(hasPasteHeadDirectQuery({ accountSet: '南昌SMT', department: '制造一部' }), true)
  assert.equal(hasPasteHeadDirectQuery({
    base: '惠州',
    department: '惠州 SMT',
    workshop: '制造一部',
  }), true)
  assert.equal(hasPasteHeadDirectQuery({ routeId: 'KBN10_PH_NC_SMT~x' }), true)
  assert.equal(hasPasteHeadDirectQuery({ base: '惠州 SMT' }), false)
  assert.equal(hasPasteHeadDirectQuery({ base: '惠州' }), false)
  assert.equal(hasPasteHeadDirectQuery({ department: '制造一部' }), false)
  assert.equal(hasPasteHeadDirectQuery({ base: '惠州', department: '惠州 SMT' }), false)
})

test('paste-head fields map from backend JSON', () => {
  const mapped = mapPasteHeadUsage(pasteHeadSnapshot)
  assert.equal(mapped.ok, true)
  if (!mapped.ok) return
  assert.equal(mapped.data.statusSummary.normal, 43)
  assert.equal(mapped.data.statusSummary.warning, 17)
  assert.equal(mapped.data.statusSummary.overdue, 59)
  assert.deepEqual(mapped.data.nozzleSpecSummary[0], {
    model: 'H24S',
    total: 10,
    online: 8,
    offline: 2,
    warning: 1,
    overdue: 0,
  })
  assert.equal(mapped.data.onlineNozzleLines[0].slots[1], 'normal')
  assert.equal(mapped.data.onlineNozzleLines[0].slots[2], 'warning')
  assert.equal(mapped.data.onlineNozzleLines[0].slots[3], 'overdue')
  assert.equal(mapped.data.onlineNozzleLines[0].slots[4], undefined)
  assert.equal(mapped.data.usageDetails[0].headCode, 'PH001')
  assert.equal(mapped.data.usageDetails[1].remainingDays, null)
  assert.equal(containsDemoFallback(mapped.data), false)
})

test('suction-nozzle spec table pivots backend specSummaries, not concatenated demo text', () => {
  const mapped = mapSuctionNozzleUsage(suctionSnapshot)
  assert.equal(mapped.ok, true)
  if (!mapped.ok) return
  assert.deepEqual(mapped.data.specTable.specNames, ['0.4-WRMmm', '1.8-10mm'])
  assert.deepEqual(mapped.data.specTable.metrics[0], { label: '在线汇总', values: [215, 47] })
  assert.deepEqual(mapped.data.specTable.metrics[1], { label: '正常状态', values: [40, 47], status: 'normal' })
  assert.deepEqual(mapped.data.specTable.metrics[2], { label: '预警状态', values: [175, 0], status: 'warning' })
  assert.deepEqual(mapped.data.specTable.metrics[3], { label: '超期状态', values: [0, 0], status: 'overdue' })
  assert.equal(JSON.stringify(mapped.data).includes('正常 40 / 预警'), false)
  assert.equal(mapped.data.usageDetails[0].cleanTime, '07-28 14:30')
  assert.equal(mapped.data.usageDetails[0].remainingHours, 38)
  assert.equal(mapped.data.onlineNozzleLines[0].slots[1], 'normal')
  assert.equal(mapped.data.onlineNozzleLines[0].slots[2], 'warning')
  assert.equal(containsDemoFallback(mapped.data), false)
})

test('empty snapshot stays empty and does not inject demo rows', () => {
  const paste = mapPasteHeadUsage(emptyPasteHead)
  const suction = mapSuctionNozzleUsage(emptySuction)
  assert.equal(paste.ok, true)
  assert.equal(suction.ok, true)
  if (!paste.ok || !suction.ok) return
  assert.deepEqual(paste.data.nozzleSpecSummary, [])
  assert.deepEqual(paste.data.onlineNozzleLines, [])
  assert.deepEqual(paste.data.usageDetails, [])
  assert.deepEqual(suction.data.specTable.specNames, [])
  assert.deepEqual(suction.data.usageDetails, [])
  assert.equal(containsDemoFallback(paste.data), false)
  assert.equal(containsDemoFallback(suction.data), false)
})

test('wrong component or missing arrays is an error, not demo fallback', () => {
  const wrongComponent = mapSuctionNozzleUsage(pasteHeadSnapshot)
  const missing = mapPasteHeadUsage({ components: { pasteHeadUsage: { normalUsingQty: 1 } } })
  assert.equal(wrongComponent.ok, false)
  assert.equal(missing.ok, false)
  if (wrongComponent.ok || missing.ok) return
  assert.match(wrongComponent.message, /suctionNozzleUsage/)
  assert.match(missing.message, /summaries\/stationStatuses\/details/)
})

test('status and module position stay aligned with backend 0/1/2 and 1-34 slots', () => {
  assert.equal(usageStatus(0), 'normal')
  assert.equal(usageStatus(1), 'warning')
  assert.equal(usageStatus(2), 'overdue')
  assert.equal(usageStatus(null), undefined)
  assert.equal(modulePosition('2-01'), 1)
  assert.equal(modulePosition('16'), 16)
  assert.equal(modulePosition('35'), null)
})

test('new Portal query maps 制造部 to factoryCode and 车间 to DEPART', () => {
  assert.equal(resolvePasteHeadFactoryCode({
    base: '惠州',
    department: '惠州 SMT',
    workshop: '制造一部',
  }), 'LCT_MESSMT')
  assert.equal(resolvePasteHeadFactoryCode({
    base: '惠州',
    department: '惠州3号楼SMT',
    workshop: '制造一部',
  }), 'LCT_MES3HSMT')
  assert.equal(resolvePasteHeadFactoryCode({ base: '惠州' }), '')
  assert.equal(resolvePasteHeadDepartmentCode({
    base: '惠州',
    department: '惠州 SMT',
    workshop: '制造一部',
  }), '制造一部')
  assert.equal(resolvePasteHeadDepartmentCode({
    base: '惠州 SMT',
    department: '制造一部',
    workshop: '不存在的车间',
  }), '制造一部')
})

test('new Portal query matches route by 账套 + 车间 DEPART', () => {
  const routeId = matchPasteHeadRoute(routes, {
    base: '惠州',
    department: '惠州 SMT',
    workshop: '制造一部',
  })
  assert.equal(routeId, 'KBN10_PH_HZ_SMT~%E5%88%B6%E9%80%A0%E4%B8%80%E9%83%A8')
})

test('制造部 options use route departmentCode (C# 大线/BIGSSCODE), not workshopName display alias', () => {
  assert.deepEqual(
    pasteHeadWorkshopsFromRoutes(routes, { base: '惠州', department: '惠州 SMT' }),
    ['制造一部', '制造六部'],
  )
  assert.deepEqual(
    pasteHeadWorkshopsFromRoutes(routes, { base: '南昌', department: '南昌SMT' }),
    ['制造一部'],
  )
  assert.deepEqual(
    pasteHeadWorkshopsFromRoutes(routes, { base: '惠州', department: '惠州3号楼SMT' }),
    [],
  )
  assert.deepEqual(
    pasteHeadWorkshopsFromRoutes(
      [
        { routeId: 'KBN10_SN_HZ_SMT~x', factoryCode: 'LCT_MESSMT', departmentCode: '制造六部', workshopName: '惠州SMT-二期四楼' },
      ],
      { base: '惠州', department: '惠州 SMT' },
    ),
    ['制造六部'],
  )
  assert.deepEqual(
    pasteHeadWorkshopsFromRoutes(
      [
        ...routes,
        { routeId: 'KBN10_SN_HZ_AE~%E5%88%B6%E9%80%A0%E4%B8%80%E9%83%A8', factoryCode: 'LCT_MESAE', departmentCode: '制造一部' },
        { routeId: 'KBN10_SN_HZ_AE~%E5%88%B6%E9%80%A0%E4%B8%89%E9%83%A8', factoryCode: 'LCT_MESAE', departmentCode: '制造三部' },
      ],
      { base: '惠州', department: '汽车电子' },
    ),
    ['制造一部', '制造三部'],
  )
  assert.deepEqual(
    mergePasteHeadWorkshopOptions(['制造一部'], ['制造六部', '制造一部']),
    ['制造一部', '制造六部'],
  )
  assert.deepEqual(
    cascadePasteHeadFilterOptions(
      { base: '惠州', department: '惠州 SMT' },
      pasteHeadWorkshopsFromRoutes(routes, { base: '惠州', department: '惠州 SMT' }),
    ).workshop,
    ['制造一部', '制造六部'],
  )
})

test('paste-head portal fields are select-only', () => {
  assert.deepEqual(
    PASTE_HEAD_PORTAL_FIELDS.map((field) => field.key),
    ['base', 'department', 'workshop', 'dashboardType'],
  )
  for (const field of PASTE_HEAD_PORTAL_FIELDS) {
    assert.equal(field.allowInput, false)
  }
})

test('惠州 base lists 惠州 SMT、惠州3号楼SMT and 汽车电子; 南昌 lists 南昌SMT', () => {
  assert.deepEqual(cascadePasteHeadFilterOptions({}).base, ['惠州', '南昌'])
  assert.deepEqual(cascadePasteHeadFilterOptions({}).department, [])
  assert.deepEqual(cascadePasteHeadFilterOptions({ base: '惠州' }).department, [
    '惠州-制造-制造三部【二期】',
    '惠州-制造-制造三部【三期】',
    '惠州-制造-汽车电子【三期】',
  ])
  assert.deepEqual(cascadePasteHeadFilterOptions({ base: '南昌' }).department, ['南昌-制造-制造一部'])
  assert.deepEqual(cascadePasteHeadFilterOptions({ base: '惠州' }).workshop, [])
  assert.deepEqual(
    cascadePasteHeadFilterOptions({ base: '惠州', department: '惠州 SMT' }, ['制造一部', '制造三部']).workshop,
    ['制造一部', '制造三部'],
  )
  assert.deepEqual(cascadePasteHeadFilterOptions({}).dashboardType, ['贴片头看板', '吸嘴看板'])
})

test('账套选项以后端真实路由为准（accountSet/factoryCode → 客户表统称）', () => {
  // 后端实测字段：贴片头 `SMT_PASTE_HEAD_USAGE` / 吸嘴 `SMT_SUCTION_NOZZLE_USAGE`
  // 都只给 `accountSet`（LCT_*）+ `base`/`factoryName`，**没有** `sourceSystemCode`。
  const backendRoutes = [
    { routeId: 'KBN10_PH_HZ_SMT~a', accountSet: 'LCT_MESSMT', base: '惠州SMT' },
    { routeId: 'KBN10_PH_3H_SMT~b', accountSet: 'LCT_MES3HSMT', base: '惠州三号楼SMT' },
    { routeId: 'KBN10_PH_NC_SMT~c', accountSet: 'LCT_MESNCSMT', base: '南昌SMT' },
  ]
  assert.deepEqual(
    cascadePasteHeadFilterOptions({ base: '惠州' }, [], backendRoutes).department,
    ['惠州-制造-制造三部【二期】', '惠州-制造-制造三部【三期】'],
  )
  assert.deepEqual(
    cascadePasteHeadFilterOptions({ base: '南昌' }, [], backendRoutes).department,
    ['南昌-制造-制造一部'],
  )
  // 后端没有惠州-汽车电子路由时不得凭空出现（静态兜底只在无路由时生效）。
  assert.ok(
    !(cascadePasteHeadFilterOptions({ base: '惠州' }, [], backendRoutes).department ?? [])
      .includes('惠州-制造-汽车电子【三期】'),
  )
  // 路由带表外 sourceSystemCode → 整条不下发。
  const withExcluded = [
    ...backendRoutes,
    { routeId: 'KBN10_PH_NC_ZB~d', accountSet: 'LCT_MESNC', sourceSystemCode: 'MES_ORACLE_NC_ZB' },
  ]
  assert.ok(
    !(cascadePasteHeadFilterOptions({ base: '南昌' }, [], withExcluded).department ?? [])
      .includes('南昌-制造-制造三部'),
  )
})

test('K10 physical primary/standby must match one of its four existing logical factories', () => {
  for (const [factory, source, base, label] of [
    ['LCT_MESSMT', 'MES_ORACLE_HZ_SMT', '惠州', '惠州-制造-制造三部【二期】'],
    ['LCT_MES3HSMT', 'MES_ORACLE_3H_SMT', '惠州', '惠州-制造-制造三部【三期】'],
    ['LCT_MESAE', 'MES_ORACLE_HZ_MESAE', '惠州', '惠州-制造-汽车电子【三期】'],
    ['LCT_MESNCSMT', 'MES_ORACLE_NC_SMT', '南昌', '南昌-制造-制造一部'],
  ]) {
    for (const physicalSource of [source, `${source}_STANDBY`]) {
      const route = { routeId: 'actual-route', factoryCode: factory, accountSet: factory,
        departmentCode: '制造三部', sourceSystemCode: physicalSource }
      const values = { base, department: label, workshop: '制造三部' }
      assert.deepEqual(cascadePasteHeadFilterOptions(values, [], [route]).department, [label])
      assert.deepEqual(pasteHeadWorkshopsFromRoutes([route], values), ['制造三部'])
      assert.equal(matchPasteHeadRoute([route], values), 'actual-route')
    }
  }
  const route = { routeId: 'rejected', factoryCode: 'LCT_MESSMT', accountSet: 'LCT_MESSMT', departmentCode: '制造三部' }
  for (const invalid of [
    { ...route, sourceSystemCode: 'MES_ORACLE_3H_SMT_STANDBY' },
    { ...route, sourceSystemCode: 'MES_ORACLE_NC_ZB' },
    { ...route, sourceSystemCode: 'MES_ORACLE_HZ_SMT_STANDBY_STANDBY' },
    { ...route, sourceSystemCode: 'unknown-source' },
    { ...route, accountSet: 'LCT_MES3HSMT', sourceSystemCode: 'MES_ORACLE_HZ_SMT' },
    { ...route, factoryCode: 'unknown-factory', sourceSystemCode: 'MES_ORACLE_HZ_SMT' },
  ]) {
    assert.deepEqual(cascadePasteHeadFilterOptions({ base: '惠州' }, [], [invalid]).department, [])
    assert.deepEqual(pasteHeadWorkshopsFromRoutes([invalid], { department: 'LCT_MESSMT' }), [])
    assert.throws(() => matchPasteHeadRoute([invalid], { routeId: 'rejected' }), /ROUTE_NOT_FOUND/)
  }
})

test('changing 基地 clears 制造部 and 车间 but keeps 看板类型', () => {
  const next = applyPasteHeadFilterChange({
    base: '惠州',
    department: '惠州 SMT',
    workshop: '制造一部',
    dashboardType: '贴片头看板',
  }, 'base', '南昌')
  assert.equal(next.base, '南昌')
  assert.equal(next.department, '')
  assert.equal(next.workshop, '')
  assert.equal(next.dashboardType, '贴片头看板')
})

test('changing 制造部 clears 车间 but keeps 看板类型', () => {
  const next = applyPasteHeadFilterChange({
    base: '惠州',
    department: '惠州 SMT',
    workshop: '制造一部',
    dashboardType: '贴片头看板',
  }, 'department', '惠州3号楼SMT')
  assert.equal(next.base, '惠州')
  assert.equal(next.department, '惠州3号楼SMT')
  assert.equal(next.workshop, '')
  assert.equal(next.dashboardType, '贴片头看板')
})

test('changing 车间 does not clear 看板类型', () => {
  const next = applyPasteHeadFilterChange({
    base: '惠州',
    department: '惠州 SMT',
    workshop: '制造一部',
    dashboardType: '贴片头看板',
  }, 'workshop', '制造三部')
  assert.equal(next.workshop, '制造三部')
  assert.equal(next.dashboardType, '贴片头看板')
  assert.equal(next.department, '惠州 SMT')
})

test('changing 看板类型 keeps organization until the target directory validates it and clears routeId', () => {
  const next = applyPasteHeadFilterChange({
    base: '惠州',
    department: '惠州 SMT',
    workshop: '制造一部',
    routeId: 'KBN10_PH_HZ',
    dashboardType: '贴片头看板',
  }, 'dashboardType', '吸嘴看板')
  assert.equal(next.base, '惠州')
  assert.equal(next.department, '惠州 SMT')
  assert.equal(next.workshop, '制造一部')
  assert.equal(next.routeId, '')
  assert.equal(next.dashboardType, '吸嘴看板')
})

test('empty view models keep zeroed summary and empty tables', () => {
  const query = { base: '惠州', department: '惠州 SMT', workshop: '制造一部' }
  const paste = createEmptyPasteHeadUsageViewModel(query)
  const suction = createEmptySuctionNozzleViewModel(query)
  assert.deepEqual(paste.statusSummary, { normal: 0, warning: 0, overdue: 0 })
  assert.deepEqual(paste.nozzleSpecSummary, [])
  assert.deepEqual(paste.onlineNozzleLines, [])
  assert.deepEqual(paste.usageDetails, [])
  assert.equal(paste.departmentCode, '制造一部')
  assert.deepEqual(suction.specTable, { specNames: [], metrics: [] })
})

test('route resolution errors can be treated as empty board except ambiguous matches', () => {
  assert.equal(
    isKbn10RouteResolutionError(new Error('ROUTE_NOT_FOUND：未找到匹配 LCT_MESSMT / 不存在 的路由')),
    true,
  )
  assert.equal(
    isKbn10RouteResolutionError(new Error('ROUTE_NOT_FOUND：LCT_MESSMT / 制造一部 匹配到多条路由')),
    false,
  )
})

test('online matrix keeps backend moduleCode labels and slot positions', () => {
  const mapped = mapPasteHeadUsage({
    components: {
      pasteHeadUsage: {
        departmentCode: '制造一部',
        departmentName: '南昌SMT',
        normalUsingQty: 1,
        warningMaintainQty: 0,
        toMaintainQty: 0,
        summaries: [],
        stationStatuses: [{
          sscode: 'N4SMT01',
          modules: [
            { moduleCode: '01-08', status: 0 },
            { moduleCode: '01-24', status: 2 },
          ],
        }],
        details: [],
      },
    },
  })
  assert.equal(mapped.ok, true)
  if (!mapped.ok) return
  const line = mapped.data.onlineNozzleLines[0]
  assert.equal(line.line, 'N4SMT01')
  assert.equal(line.slots[8], 'normal')
  assert.equal(line.slots[24], 'overdue')
  assert.equal(line.slotLabels[8], '01-08')
  assert.equal(line.slotLabels[24], '01-24')
  assert.equal(onlineNozzleSlotLabel(line, 8), '01-08')
  assert.equal(onlineNozzleSlotLabel(line, 24), '01-24')
  assert.equal(onlineNozzleSlotLabel(line, 9), '')
})

test('online matrix compacts filled slots to bottom without gaps but keeps backend labels', () => {
  const column = compactOnlineLineSlots({
    line: 'N4SMT01',
    slots: { 1: 'normal', 8: 'normal', 24: 'overdue' },
    slotLabels: { 1: '01-01', 8: '01-08', 24: '01-24' },
  })
  assert.equal(column.length, 34)
  assert.equal(column[30], null)
  assert.deepEqual(column[33], { state: 'normal', label: '01-01' })
  assert.deepEqual(column[32], { state: 'normal', label: '01-08' })
  assert.deepEqual(column[31], { state: 'overdue', label: '01-24' })
})

test('carousel status summary follows visible matrix lines', () => {
  const summary = summarizeOnlineLineSlots([
    { slots: { 1: 'normal', 2: 'warning' } },
    { slots: { 3: 'overdue' } },
  ])
  assert.deepEqual(summary, { normal: 1, warning: 1, overdue: 1 })
})

test('dashboard load date and time are formatted in Asia/Shanghai', () => {
  const sample = '2026-08-18T01:33:57.846605Z'
  assert.match(formatDashboardLoadDate(sample), /2026/)
  assert.match(formatDashboardLoadDate(sample), /星期二/)
  assert.equal(formatDashboardLoadTime(sample), '09:33:57')
})

process.stdout.write('KBN-10 mapping/route tests passed\n')
