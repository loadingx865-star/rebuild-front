import assert from 'node:assert/strict'
import {
  cascadeMainboardRepairFilterOptions,
  resolveMainboardRepairRouteId,
  resolveMainboardRepairSegcode,
} from '../src/api/kbn16MainboardRepairPortal.ts'
import { primeMainboardRepairWorkshopsForTest, clearMainboardRepairWorkshopCache } from '../src/api/kbn16MainboardRepairWorkshopCache.ts'
import { mapMainboardRepairSnapshot } from '../src/api/kbn16MainboardRepairMapping.ts'
import { cascadeMainboardRepairSnapshotFilterOptions } from '../src/api/kbn16MainboardRepairPortalSnapshot.ts'
import { resolveLoadedDashboardRouteId } from '../src/api/dashboardRouteResolve.ts'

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
    routeId: 'KBN16_LCT_MESSMT_NORMAL',
    factoryCode: 'LCT_MESSMT',
    segcode: 'TS',
    customType: 'NORMAL',
  },
  {
    routeId: 'KBN16_LCT_MESSMT_HMI',
    factoryCode: 'LCT_MESSMT',
    segcode: 'TS',
    customType: 'HMI',
  },
  {
    routeId: 'KBN16_LCT_MESNCSMT_NORMAL',
    factoryCode: 'LCT_MESNCSMT',
    segcode: 'TS',
    customType: 'NORMAL',
  },
]

test('基地只展示惠州和南昌，不展示账套代号', () => {
  const options = cascadeMainboardRepairFilterOptions(routes, {})
  assert.deepEqual([...options.base].sort(), ['南昌', '惠州'])
  assert.ok(!options.base.includes('LCT_MESSMT'))
})

test('空路由也展示惠州和南昌基地', () => {
  const options = cascadeMainboardRepairFilterOptions([], {})
  assert.deepEqual([...options.base].sort(), ['南昌', '惠州'])
  assert.deepEqual(options.department, [])
})

test('选择惠州后账套按 C# 登录页补齐，不依赖 /routes', () => {
  const options = cascadeMainboardRepairFilterOptions(routes, { base: '惠州' })
  assert.deepEqual(options.department, [
    '惠州-制造-制造三部【二期】',
    '惠州-制造-制造一部【二期4楼】',
    '惠州-制造-制造一部【二期2&3楼】',
    '惠州-制造-制造五部',
    '惠州-制造-制造三部【三期】',
  ])
  assert.deepEqual(options.workshop, [])
  assert.deepEqual(options.customerType, [])
})

test('空路由选择南昌后账套仍按 C# 补齐', () => {
  const options = cascadeMainboardRepairFilterOptions([], { base: '南昌' })
  assert.deepEqual(options.department, ['南昌-制造-制造一部', '南昌-制造-制造五部', '南昌-制造-制造三部'])
})

test('选择账套后同时级联车间和客户类型（客户类型与车间同级）', () => {
  const options = cascadeMainboardRepairFilterOptions(routes, {
    base: '惠州',
    department: '惠州SMT',
  })
  assert.deepEqual(options.workshop, ['TS'])
  assert.deepEqual(options.customerType, ['所有客户', '示例客户客户', '示例客户WIP'])
})

test('改选车间不影响客户类型选项', () => {
  const options = cascadeMainboardRepairFilterOptions(routes, {
    base: '惠州',
    department: '惠州SMT',
    workshop: 'TS',
  })
  assert.deepEqual(options.customerType, ['所有客户', '示例客户客户', '示例客户WIP'])
})

test('GetSegData：不同账套车间来自各自 Oracle 发现结果，展示 SEGDESC', () => {
  primeMainboardRepairWorkshopsForTest({
    LCT_MESSMT: [
      { segcode: 'TS', segDesc: 'SMT维修车间' },
      { segcode: 'TE2', segDesc: 'TE2维修车间' },
    ],
    LCT_MES01: [{ segcode: 'FA1', segDesc: '组装一车间维修' }],
  })
  try {
    const smt = cascadeMainboardRepairFilterOptions(routes, {
      base: '惠州',
      department: '惠州SMT',
    })
    assert.deepEqual(smt.workshop, ['SMT维修车间', 'TE2维修车间'])
    assert.equal(
      resolveMainboardRepairSegcode({
        base: '惠州',
        department: '惠州SMT',
        workshop: 'TE2维修车间',
      }),
      'TE2',
    )
    const md1 = cascadeMainboardRepairFilterOptions(routes, {
      base: '惠州',
      department: '惠州制造一部',
    })
    assert.deepEqual(md1.workshop, ['组装一车间维修'])
    assert.equal(
      resolveMainboardRepairRouteId(routes, {
        base: '惠州',
        department: '惠州SMT',
        workshop: 'SMT维修车间',
        customerType: '所有客户',
      }),
      'KBN16_LCT_MESSMT_NORMAL',
    )
  } finally {
    clearMainboardRepairWorkshopCache()
  }
})

test('示例客户客户解析到 HMI 路由', () => {
  const routeId = resolveMainboardRepairRouteId(routes, {
    base: '惠州',
    department: '惠州SMT',
    workshop: 'TS',
    customerType: '示例客户客户',
  })
  assert.equal(routeId, 'KBN16_LCT_MESSMT_HMI')
})

test('基地+账套+车间+客户类型解析唯一 routeId', () => {
  const routeId = resolveMainboardRepairRouteId(routes, {
    base: '惠州',
    department: '惠州SMT',
    workshop: 'TS',
    customerType: '所有客户',
  })
  assert.equal(routeId, 'KBN16_LCT_MESSMT_NORMAL')
})

test('同一车间多种客户类型时不猜测 routeId', () => {
  const routeId = resolveMainboardRepairRouteId(routes, {
    base: '惠州',
    department: '惠州SMT',
    workshop: 'TS',
  })
  assert.equal(routeId, null)
})

test('resolveLoadedDashboardRouteId 支持 SMT_MAINBOARD_REPAIR', () => {
  const routeId = resolveLoadedDashboardRouteId('SMT_MAINBOARD_REPAIR', routes, {
    base: '南昌',
    department: '南昌SMT',
    workshop: 'TS',
    customerType: '所有客户',
  })
  assert.equal(routeId, 'KBN16_LCT_MESNCSMT_NORMAL')
})

const csharpFactories = [
  ['LCT_MESSMT', '惠州-制造-制造三部【二期】'],
  ['LCT_MESNCSMT', '南昌-制造-制造一部'],
  ['LCT_MES01', '惠州-制造-制造一部【二期4楼】'],
  ['LCT_MESProd', '惠州-制造-制造一部【二期2&3楼】'],
  ['LCT_MES05', '惠州-制造-制造五部'],
  ['LCT_MES3HSMT', '惠州-制造-制造三部【三期】'],
  ['LCT_MESNCSHR', '南昌-制造-制造五部'],
  ['LCT_MESNC', '南昌-制造-制造三部'],
] as const
const csharpTypes = ['NORMAL', 'HMI', 'HMIWIP'] as const
const csharpRoutes = csharpFactories.flatMap(([factoryCode]) =>
  csharpTypes.map((customType) => ({
    routeId: `KBN16_${factoryCode}_${customType}`,
    factoryCode,
    segcode: 'TS',
    customType,
  })),
)

test('C# 8 个账套按登录页顺序出现，惠州/南昌全量可查', () => {
  const huizhou = cascadeMainboardRepairFilterOptions(csharpRoutes, { base: '惠州' })
  assert.deepEqual(huizhou.department, ['惠州-制造-制造三部【二期】', '惠州-制造-制造一部【二期4楼】', '惠州-制造-制造一部【二期2&3楼】', '惠州-制造-制造五部', '惠州-制造-制造三部【三期】'])
  const nanchang = cascadeMainboardRepairFilterOptions(csharpRoutes, { base: '南昌' })
  assert.deepEqual(nanchang.department, ['南昌-制造-制造一部', '南昌-制造-制造五部', '南昌-制造-制造三部'])
  const customerTypes = cascadeMainboardRepairFilterOptions(csharpRoutes, {
    base: '惠州',
    department: '惠州制造一部',
  })
  assert.deepEqual(customerTypes.customerType, ['所有客户', '示例客户客户', '示例客户WIP'])
  assert.equal(
    resolveMainboardRepairRouteId(csharpRoutes, {
      base: '惠州',
      department: '惠州制造一部',
      workshop: 'TS',
      customerType: '示例客户WIP',
    }),
    'KBN16_LCT_MES01_HMIWIP',
  )
})

const fixtureSnapshot = {
  dashboardCode: 'SMT_MAINBOARD_REPAIR',
  components: {
    mainboardRepair: {
      variant: 'NORMAL',
      factoryCode: 'LCT_MESSMT',
      segcode: 'TS',
      customType: 'NORMAL',
      projectCode: '',
      headerContext: { segcode: 'TS' },
      attendance: { attendanceQty: 40 },
      perCapita: { repairQtyPerPerson: 126, repairQtyWill: 5040 },
      projectOptions: { options: ['M153'], selectedProjectCode: '' },
      dailyTrend: {
        labels: ['08/06', '08/07'],
        inQty: [2094, 2592],
        outQty: [1990, 2500],
        repairingQty: [100, 90],
        repairRatePct: [95, 96],
        axis: { countMin: 0, countMax: 3000, countInterval: 500, pctMin: 0, pctMax: 120, pctInterval: 20 },
        legendLabels: ['进板数', '出板数', '待修数', '修复率'],
      },
      trend24h: {
        labels: ['08/06', '08/07'],
        inQty: [2094, 2592],
        timelyRepairQty: [1800, 2400],
        timelyRatePct: [86, 93],
        axis: { countMin: 0, countMax: 3000, countInterval: 500, pctMin: 0, pctMax: 120, pctInterval: 20 },
        legendLabels: ['进板数', '维修数', '修复率'],
      },
      trend8h: {
        labels: ['08/06', '08/07'],
        inQty: [1200, 1500],
        timelyRepairQty: [1100, 1420],
        timelyRatePct: [91.7, 94.7],
        axis: { countMin: 0, countMax: 2000, countInterval: 500, pctMin: 0, pctMax: 120, pctInterval: 20 },
        legendLabels: ['进板数', '维修数', '修复率'],
      },
      kpi: {
        showInputQtyToday: false,
        rows: [
          { userName: 'ALL', inputQty: 100, inputQtyToday: null, outputQty: 95, wip: 4, rerepairQty: 3, rerepairRate: 3, kpi: 100 },
          { userName: 'U001-张三', inputQty: 50, inputQtyToday: null, outputQty: 48, wip: 2, rerepairQty: 1, rerepairRate: 2, kpi: 100 },
        ],
      },
      wip: {
        rows: [
          {
            projectCode: 'ALL',
            projectCodeRaw: 'ALL',
            customProjectCode: 'ALL',
            totalWip: 4,
            wip0T12: 2,
            wip12T24: 1,
            wip24T72: 1,
            wip72T168: 0,
            wip168T: 0,
          },
        ],
      },
      sourceUpdatedAt: '2026-08-13T11:34:17Z',
      sourceUpdatedAtEstimated: false,
    },
  },
}

test('快照映射到看板头部、趋势、KPI 和 WIP，不回填演示数据', () => {
  const mapped = mapMainboardRepairSnapshot(fixtureSnapshot)
  assert.equal(mapped.ok, true)
  if (!mapped.ok) return
  assert.equal(mapped.data.headerInfo.workshopCode, 'TS')
  assert.equal(mapped.data.headerInfo.attendance, 40)
  assert.equal(mapped.data.headerInfo.avgRepairCount, 126)
  assert.equal(mapped.data.headerInfo.totalRepairCount, 5040)
  assert.equal(mapped.data.headerInfo.projectCode, 'ALL')
  assert.deepEqual(mapped.data.dailyTrend.categories, ['08/06', '08/07'])
  assert.deepEqual(mapped.data.dailyTrend.inbound, [2094, 2592])
  assert.equal(mapped.data.dailyTrend.repairRate[0], 95.0)
  assert.equal(mapped.data.dailyTrend.repairRate[1], 96.5)
  assert.deepEqual(mapped.data.hourlyRepair8h?.categories, [
    '08/06', '08/07', '08/08', '08/09', '08/10', '08/11', '08/12', '08/13',
  ])
  assert.equal(mapped.data.hourlyRepair8h?.repairRate[0], 91.7)
  assert.equal(mapped.data.hourlyRepair8h?.inbound[0], 1200)
  assert.equal(mapped.data.hourlyRepair8h?.inbound[7], 0)
  assert.equal(mapped.data.kpiMonitor[1]?.employeeId, 'U001')
  assert.equal(mapped.data.kpiMonitor[1]?.repairer, '张三')
  assert.equal(mapped.data.kpiMonitor[1]?.kpi, 100)
  assert.equal(mapped.data.wipRows[0]?.totalCount, 4)
  assert.ok(!JSON.stringify(mapped.data).includes('主板维修车间'))
})

test('8H 及时维修率横轴固定为最新时间往前的 8 天', () => {
  const snapshot = structuredClone(fixtureSnapshot)
  snapshot.components.mainboardRepair.sourceUpdatedAt = '2026-09-07T04:00:00Z'
  snapshot.components.mainboardRepair.trend8h = {
    labels: ['08/28', '08/29', '08/30', '08/31', '09/01', '09/02', '09/03', '09/04', '09/05', '09/06'],
    inQty: [10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
    timelyRepairQty: [9, 18, 27, 36, 45, 54, 63, 72, 81, 90],
    timelyRatePct: [90, 90, 90, 90, 90, 90, 90, 90, 90, 90],
    axis: { countMin: 0, countMax: 200, countInterval: 50, pctMin: 0, pctMax: 120, pctInterval: 20 },
    legendLabels: ['进板数', '维修数', '修复率'],
  }

  const mapped = mapMainboardRepairSnapshot(snapshot)
  assert.equal(mapped.ok, true)
  if (!mapped.ok) return
  assert.deepEqual(mapped.data.hourlyRepair8h?.categories, [
    '08/31', '09/01', '09/02', '09/03', '09/04', '09/05', '09/06', '09/07',
  ])
  assert.deepEqual(mapped.data.hourlyRepair8h?.inbound, [40, 50, 60, 70, 80, 90, 100, 0])
  assert.deepEqual(mapped.data.hourlyRepair8h?.repairing, [36, 45, 54, 63, 72, 81, 90, 0])
  assert.equal(mapped.data.hourlyRepair8h?.repairRate[0], 90)
  assert.equal(mapped.data.hourlyRepair8h?.repairRate[7], 0)
  assert.deepEqual(mapped.data.hourlyRepair.categories, ['08/06', '08/07'])
})

test('8H 横轴在后端给出小时标签时仍按最新时间往前 8 天对齐', () => {
  const snapshot = structuredClone(fixtureSnapshot)
  snapshot.components.mainboardRepair.sourceUpdatedAt = '2026-09-07T04:00:00Z'
  snapshot.components.mainboardRepair.trend8h = {
    labels: ['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00'],
    inQty: [11, 12, 13, 14, 15, 16, 17, 18],
    timelyRepairQty: [10, 11, 12, 13, 14, 15, 16, 17],
    timelyRatePct: [90, 91, 92, 93, 93, 94, 94, 94],
    axis: { countMin: 0, countMax: 200, countInterval: 50, pctMin: 0, pctMax: 120, pctInterval: 20 },
    legendLabels: ['进板数', '维修数', '修复率'],
  }

  const mapped = mapMainboardRepairSnapshot(snapshot)
  assert.equal(mapped.ok, true)
  if (!mapped.ok) return
  assert.deepEqual(mapped.data.hourlyRepair8h?.categories, [
    '08/31', '09/01', '09/02', '09/03', '09/04', '09/05', '09/06', '09/07',
  ])
  assert.deepEqual(mapped.data.hourlyRepair8h?.inbound, [11, 12, 13, 14, 15, 16, 17, 18])
})

test('缺少 mainboardRepair 组件时映射失败', () => {
  const mapped = mapMainboardRepairSnapshot({ dashboardCode: 'SMT_MAINBOARD_REPAIR', components: {} })
  assert.equal(mapped.ok, false)
})

test('快照级联项目选项包含全部和 projectOptions', () => {
  const options = cascadeMainboardRepairSnapshotFilterOptions(fixtureSnapshot)
  assert.deepEqual(options.project, ['全部', 'M153'])
})

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  console.log(item.ok ? `✓ ${item.name}` : `✗ ${item.name}: ${item.message}`)
}
if (failed.length > 0) {
  process.exitCode = 1
  throw new Error(`${failed.length} KBN-16 portal validation test(s) failed`)
}

console.log(`\n${results.length} passed`)
