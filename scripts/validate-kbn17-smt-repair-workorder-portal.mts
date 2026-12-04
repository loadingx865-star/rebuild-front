import assert from 'node:assert/strict'

import {

  cascadeSmtRepairWorkOrderFilterOptions,

  encodeSmtRepairWorkOrderRouteId,

  expandSmtRepairWorkOrderRoutes,

  resolveSmtRepairWorkOrderFactoryCode,
  resolveSmtRepairWorkOrderSegcode,
  isSmtRepairWorkOrderWorkshopInvalid,
  resolveSmtRepairWorkOrderRouteId,
  formatSmtRepairWorkOrderRouteMismatch,
  preferredSmtRepairWorkOrderWorkshopDisplay,
  coerceSmtRepairWorkOrderWorkshopSelection,

  SMT_REPAIR_ACCOUNT_SETS_BY_BASE,

} from '../src/api/kbn17SmtRepairWorkOrderPortal.ts'

import {
  primeSmtRepairWorkOrderWorkshopsForTest,
} from '../src/api/kbn17SmtRepairWorkOrderWorkshopCache.ts'

import {

  cascadeSmtRepairWorkOrderSnapshotFilterOptions,

} from '../src/api/kbn17SmtRepairWorkOrderPortalSnapshot.ts'

import {

  filterSmtRepairWorkOrderSummary,

  mapSmtRepairWorkOrderSnapshot,

  resolveSmtRepairWorkOrderSnRows,

} from '../src/api/kbn17SmtRepairWorkOrderMapping.ts'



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

  { routeId: 'KBN17_LCT_MESSMT_TS', factoryCode: 'LCT_MESSMT', segcode: 'TS' },

  { routeId: 'KBN17_LCT_MES3HSMT_TS', factoryCode: 'LCT_MES3HSMT', segcode: 'TS' },

  { routeId: 'KBN17_LCT_MESNCSMT_TS', factoryCode: 'LCT_MESNCSMT', segcode: 'TS' },

]



test('仅一条后端路由时也展示 C# 全量账套', () => {

  const pilotRoutes = [{ routeId: 'KBN17_LCT_MESSMT_TS', factoryCode: 'LCT_MESSMT', segcode: 'TS' }]

  const options = cascadeSmtRepairWorkOrderFilterOptions(pilotRoutes, { base: '惠州' })

  assert.deepEqual([...options.department ?? []], [...SMT_REPAIR_ACCOUNT_SETS_BY_BASE.惠州])

  const ncOptions = cascadeSmtRepairWorkOrderFilterOptions(pilotRoutes, { base: '南昌' })

  assert.deepEqual([...ncOptions.department ?? []], [...SMT_REPAIR_ACCOUNT_SETS_BY_BASE.南昌])

})



test('基地只展示惠州和南昌', () => {

  const options = cascadeSmtRepairWorkOrderFilterOptions(routes, {})

  assert.deepEqual([...options.base ?? []].sort(), ['南昌', '惠州'])

})



test('选择惠州后制造部含三部二期/三期与汽车电子且不含南昌账套', () => {
  const options = cascadeSmtRepairWorkOrderFilterOptions(routes, { base: '惠州' })
  // 账套展示名统一为客户《筛选项统一.xlsx》统称（后端 sourceSystemCode 口径），不再是旧短名。
  // 顺序按客户表「顺序」列：三部【二期】4 → 三部【三期】5 → 汽车电子【三期】7。
  assert.deepEqual(
    [...options.department ?? []],
    [
      '惠州-制造-制造三部【二期】',
      '惠州-制造-制造三部【三期】',
      '惠州-制造-汽车电子【三期】',
    ],
  )
  assert.equal(options.department?.includes('南昌-制造-制造一部'), false)
})

test('惠州汽车电子账套可解析 factoryCode / segcode / routeId 并输出车间', () => {
  // 用户 2026-10 明确要求补齐汽车电子：后端 `/routes` 已下发 LCT_MESAE 惠州车间路由。
  primeSmtRepairWorkOrderWorkshopsForTest({
    LCT_MESAE: [
      { segcode: 'TS', segDesc: '维修车间' },
      { segcode: 'FA1', segDesc: '三期三楼组装车间' },
    ],
  })
  const values = { base: '惠州', department: '惠州-制造-汽车电子【三期】' }
  assert.equal(resolveSmtRepairWorkOrderFactoryCode(values), 'LCT_MESAE')
  const aeRoutes = [
    ...routes,
    { routeId: 'KBN17_LCT_MESAE_TS', factoryCode: 'LCT_MESAE', segcode: 'TS' },
    { routeId: 'KBN17_LCT_MESAE_FA1', factoryCode: 'LCT_MESAE', segcode: 'FA1' },
  ]
  assert.equal(
    resolveSmtRepairWorkOrderRouteId(aeRoutes, { ...values, workshop: '维修车间' }),
    'KBN17_LCT_MESAE_TS',
  )
  assert.equal(
    resolveSmtRepairWorkOrderSegcode({ ...values, workshop: '三期三楼组装车间' }, aeRoutes),
    'FA1',
  )
  assert.deepEqual(
    cascadeSmtRepairWorkOrderFilterOptions(aeRoutes, values).workshop,
    ['维修车间', '三期三楼组装车间'],
  )
})

test('选择南昌后制造部只有南昌账套', () => {
  const options = cascadeSmtRepairWorkOrderFilterOptions(routes, { base: '南昌' })
  assert.deepEqual(options.department, ['南昌-制造-制造一部'])
})



test('选择制造部后展示车间中文名', () => {

  primeSmtRepairWorkOrderWorkshopsForTest({

    LCT_MESSMT: [

      { segcode: 'TS', segDesc: '维修车间' },

      { segcode: 'SMT-A', segDesc: 'SMT-A车间' },

    ],

  })

  const options = cascadeSmtRepairWorkOrderFilterOptions(routes, {

    base: '惠州',

    department: '惠州SMT',

  })

  assert.deepEqual(options.workshop, ['维修车间', 'SMT-A车间'])

})



test('车间中文名可解析为 segcode 并匹配路由', () => {

  primeSmtRepairWorkOrderWorkshopsForTest({

    LCT_MESSMT: [{ segcode: 'TS', segDesc: '维修车间' }],

  })

  assert.equal(resolveSmtRepairWorkOrderSegcode({

    department: '惠州SMT',

    workshop: '维修车间',

  }, routes), 'TS')

  const routeId = resolveSmtRepairWorkOrderRouteId(routes, {

    base: '惠州',

    department: '惠州SMT',

    workshop: '维修车间',

  })

  assert.equal(routeId, 'KBN17_LCT_MESSMT_TS')

})



test('制造部可解析 factoryCode', () => {

  assert.equal(resolveSmtRepairWorkOrderFactoryCode({ department: '惠州3号楼SMT' }), 'LCT_MES3HSMT')

  assert.equal(resolveSmtRepairWorkOrderFactoryCode({ department: '惠州-制造-汽车电子【三期】' }), 'LCT_MESAE')

  assert.equal(resolveSmtRepairWorkOrderFactoryCode({ department: '汽车电子' }), 'LCT_MESAE')

  assert.equal(resolveSmtRepairWorkOrderFactoryCode({ department: 'LCT_MESAE' }), 'LCT_MESAE')

  assert.equal(resolveSmtRepairWorkOrderFactoryCode({ department: '南昌SMT' }), 'LCT_MESNCSMT')

})



test('基地 + 制造部 + 车间可解析唯一 routeId', () => {

  const routeId = resolveSmtRepairWorkOrderRouteId(routes, {

    base: '惠州',

    department: '惠州SMT',

    workshop: 'TS',

  })

  assert.equal(routeId, 'KBN17_LCT_MESSMT_TS')

})



test('任意发现车间可解析账套路由（车间经 segcode 查询）', () => {

  primeSmtRepairWorkOrderWorkshopsForTest({

    LCT_MESSMT: [{ segcode: 'REPAIR-02', segDesc: '未注册维修车间' }],

  })

  const routeId = resolveSmtRepairWorkOrderRouteId(routes, {

    base: '惠州',

    department: '惠州SMT',

    workshop: '未注册维修车间',

  })

  assert.equal(routeId, 'KBN17_LCT_MESSMT_TS')

})



test('测试车间可解析账套路由', () => {

  primeSmtRepairWorkOrderWorkshopsForTest({

    LCT_MESSMT: [

      { segcode: 'TS', segDesc: '三部SMT维修车间' },

      { segcode: 'TE2', segDesc: '三部SMT测试车间' },

    ],

  })

  const routeId = resolveSmtRepairWorkOrderRouteId(routes, {

    base: '惠州',

    department: '惠州SMT',

    workshop: '三部SMT测试车间',

  })

  assert.equal(routeId, 'KBN17_LCT_MESSMT_TS')

  assert.equal(resolveSmtRepairWorkOrderSegcode({

    base: '惠州',

    department: '惠州SMT',

    workshop: '三部SMT测试车间',

  }, routes), 'TE2')

})



test('制造部变更后默认选中维修车间', () => {

  primeSmtRepairWorkOrderWorkshopsForTest({

    LCT_MES3HSMT: [{ segcode: 'TS', segDesc: '维修车间' }, { segcode: 'FA3', segDesc: 'FA3' }],

  })

  const preferred = preferredSmtRepairWorkOrderWorkshopDisplay(routes, {

    base: '惠州',

    department: '惠州3号楼SMT',

  })

  assert.equal(preferred, '维修车间')

})



test('未选择车间时 coerce 不再强制切换', () => {

  primeSmtRepairWorkOrderWorkshopsForTest({

    LCT_MESSMT: [

      { segcode: 'TS', segDesc: '三部SMT维修车间' },

      { segcode: 'TE2', segDesc: '三部SMT测试车间' },

    ],

  })

  const coerced = coerceSmtRepairWorkOrderWorkshopSelection(routes, {

    base: '惠州',

    department: '惠州SMT',

    workshop: '三部SMT测试车间',

  })

  assert.equal(coerced.changed, false)

  assert.equal(coerced.workshopLabel, '三部SMT测试车间')

  assert.equal(resolveSmtRepairWorkOrderRouteId(routes, coerced.query), 'KBN17_LCT_MESSMT_TS')

})



test('车间列表将已开通维修车间置顶', () => {

  primeSmtRepairWorkOrderWorkshopsForTest({

    LCT_MESSMT: [

      { segcode: 'TE2', segDesc: '三部SMT测试车间' },

      { segcode: 'TS', segDesc: '三部SMT维修车间' },

    ],

  })

  const options = cascadeSmtRepairWorkOrderFilterOptions(routes, {

    base: '惠州',

    department: '惠州SMT',

  })

  assert.equal(options.workshop?.[0], '三部SMT维修车间')

})



test('expand 会补齐账套清单（C# 三套 + 用户新增汽车电子）', () => {

  const expanded = expandSmtRepairWorkOrderRoutes([routes[0]])

  const departments = [...new Set(expanded.map((route) => route.factoryCode))].sort()

  assert.deepEqual(departments, ['LCT_MES3HSMT', 'LCT_MESAE', 'LCT_MESNCSMT', 'LCT_MESSMT'])

})



const fixtureSnapshot = {

  components: {

    smtRepairWorkOrder: {

      factoryCode: 'LCT_MESSMT',

      segcode: 'TS',

      headerContext: { segcode: 'TS' },

      moQty: { smtRepairMoQty: 10 },

      projectOptions: { options: ['M381', 'P62'], selectedProjectCode: '' },

      dailyTrend: {

        labels: ['08/07', '08/08'],

        moQty: [12, 15],

        overTimeMoQty: [2, 3],

        repairCloseMoQty: [9, 12],

        closeRatePct: [90, 88.5],

        axis: {
          countMin: 0,
          countMax: 20,
          countInterval: 4,
          pctMin: 80,
          pctMax: 100,
          pctInterval: 4,
        },

      },

      moAge: {

        rows: [

          {

            projectCode: 'ALL',

            projectCodeRaw: 'ALL',

            customProjectCode: 'ALL',

            moCode: 'ALL',

            totalWip: 18,

            wip0T12: 12,

            wip12T24: 3,

            wip24T72: 2,

            wip72T168: 1,

            wip168T: 0,

          },

          {

            projectCode: 'M381(XM-M381)',

            projectCodeRaw: 'M381',

            customProjectCode: 'XM-M381',

            moCode: 'MO-FIXTURE-001',

            totalWip: 12,

            wip0T12: 8,

            wip12T24: 2,

            wip24T72: 1,

            wip72T168: 1,

            wip168T: 0,

          },

        ],

      },

      snByMo: {

        'MO-FIXTURE-001': [

          {

            sn: 'SN-FIXTURE-001',

            inDate: '2026/08/13',

            userName: 'fixture-user',

            inTime: '2026/08/13 09:15:00',

          },

        ],

      },

      sourceUpdatedAt: '2026-08-13T11:57:31+08:00',

    },

  },

}



test('快照映射到看板视图模型', () => {

  const mapped = mapSmtRepairWorkOrderSnapshot(fixtureSnapshot)

  assert.equal(mapped.workshopInfo.smtOrderCount, 10)

  assert.equal(mapped.dailyTrend.categories.length, 2)

  assert.equal(mapped.dailyTrend.axis?.pctMin, 80)

  assert.equal(mapped.dailyTrend.axis?.pctMax, 100)

  assert.equal(mapped.workOrderSummary.length, 2)

  assert.deepEqual(mapped.projectOptions, ['M381', 'P62'])

})



test('快照级联提供机型/客户/工单选项', () => {

  const options = cascadeSmtRepairWorkOrderSnapshotFilterOptions(fixtureSnapshot)

  assert.deepEqual(options.project, ['M381', 'P62'])

  assert.deepEqual(options.customer, ['XM-M381'])

  assert.deepEqual(options.workOrder, ['MO-FIXTURE-001'])

})



test('按机型筛选工单表并保留 ALL 汇总行', () => {

  const mapped = mapSmtRepairWorkOrderSnapshot(fixtureSnapshot)

  const filtered = filterSmtRepairWorkOrderSummary(mapped.workOrderSummary, { project: 'M381' })

  assert.equal(filtered[0]?.model, 'ALL')

  assert.equal(filtered.length, 2)

})



test('按工单号返回 SN 明细', () => {

  const mapped = mapSmtRepairWorkOrderSnapshot(fixtureSnapshot)

  const rows = resolveSmtRepairWorkOrderSnRows(mapped.snByMo, 'MO-FIXTURE-001')

  assert.equal(rows.length, 1)

  assert.equal(rows[0]?.sn, 'SN-FIXTURE-001')

})

test('没有合法工单时不返回全量 SN', () => {

  const mapped = mapSmtRepairWorkOrderSnapshot(fixtureSnapshot)

  assert.deepEqual(resolveSmtRepairWorkOrderSnRows(mapped.snByMo, ''), [])

  assert.deepEqual(resolveSmtRepairWorkOrderSnRows(mapped.snByMo, 'ALL'), [])

})

test('显式失效车间与未指定车间可区分', () => {

  primeSmtRepairWorkOrderWorkshopsForTest({
    LCT_MESSMT: [{ segcode: 'NEW', segDesc: '新车间' }],
  })

  const base = { base: '惠州', department: '惠州-制造-制造三部【二期】' }

  assert.equal(isSmtRepairWorkOrderWorkshopInvalid({ ...base, workshop: 'TS' }), true)

  assert.equal(isSmtRepairWorkOrderWorkshopInvalid({ ...base, workshop: '新车间' }), false)

  assert.equal(isSmtRepairWorkOrderWorkshopInvalid({ ...base, workshop: '' }), false)

})



const failed = results.filter((item) => !item.ok)

for (const item of results) {

  console.log(item.ok ? `PASS ${item.name}` : `FAIL ${item.name}: ${item.message}`)

}

if (failed.length > 0) {

  console.error(`\n${failed.length} test(s) failed`)

  process.exit(1)

}

console.log(`\nAll ${results.length} KBN-17 portal tests passed`)


