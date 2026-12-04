import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios'
import { httpClient } from '../src/api/http.ts'
import {
  cascadeProductionProcessWipFilterOptions,
  clearProductionProcessWipCatalog,
  encodeProductionProcessWipRouteId,
  fetchProductionProcessWipFilterOptions,
  isProductionProcessWipCatalogReady,
  loadProductionProcessWipCascadeOptions,
  primeProductionProcessWipCatalogForTest,
  resolveProductionProcessWipRouteId,
} from '../src/api/kbn05ProductionProcessWipPortal.ts'
import { resolveLoadedDashboardRouteId } from '../src/api/dashboardRouteResolve.ts'
import {
  buildProductionProcessWipStationWipForLine,
  resolveProductionProcessWipDisplayLineCode,
  resolveProductionProcessWipLineFilter,
} from '../src/api/kbn05ProductionProcessWipStationWip.ts'

const results: Array<{ name: string; ok: boolean; message?: string }> = []

function test(name: string, fn: () => void): void {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

primeProductionProcessWipCatalogForTest({
  bases: [
    { baseCode: 'HZ', displayName: '惠州' },
    { baseCode: 'NC', displayName: '南昌' },
  ],
  departmentsByBase: {
    HZ: [
      {
        factoryCode: 'LCT_MESSMT',
        displayName: '惠州SMT',
        baseCode: 'HZ',
        routeId: 'kbn05-LCT_MESSMT',
      },
    ],
    NC: [
      {
        factoryCode: 'LCT_MESNCSMT',
        displayName: '南昌SMT',
        baseCode: 'NC',
        routeId: 'kbn05-LCT_MESNCSMT',
      },
    ],
  },
  workshopsByFactory: {
    LCT_MESSMT: [{ workshopName: '三部SMT贴片车间' }],
    LCT_MESNCSMT: [{ workshopName: '制造二部SMT车间' }],
  },
  processSectionsByWorkshop: {
    'lct_messmt|三部smt贴片车间': [{ processSection: '贴片' }],
    'lct_mesncsmt|制造二部smt车间': [{ processSection: '贴片' }, { processSection: '板测' }],
  },
  linesByProcessSection: {
    'lct_messmt|三部smt贴片车间|贴片': [],
    'lct_mesncsmt|制造二部smt车间|贴片': [{ lineCode: '23T11' }],
    'lct_mesncsmt|制造二部smt车间|板测': [{ lineCode: '23T11' }],
  },
})

test('基地选项来自 Discovery bases', () => {
  const options = cascadeProductionProcessWipFilterOptions({})
  assert.deepEqual([...options.base ?? []].sort(), ['南昌', '惠州'])
})

/**
 * 2026-09-28 用户新要求：生产工序WIP看板的第二级筛选**就是「账套」**（字段名由「制造部」改为「账套」），
 * 展示名统一走 `manufacturerDisplayName` → `accountSetLabelFromFactoryCode(factoryCode)` → 客户表 12 统称。
 *
 * 本用例**反转** 2026-09-27 的旧断言（那时用户要求「按后端下发的制造部短名」），2026-09-28 重新裁定按统一口径。
 */
test('选择惠州后账套展示名走全仓统一口径（客户表 12 统称）', () => {
  // fixture 与真实后端一致：只有 factoryCode/displayName，没有 sourceSystemCode
  // （实测真实 KBN-05 `/departments?base=HZ` 0/7 条带该字段）。
  const options = cascadeProductionProcessWipFilterOptions({ base: '惠州' })
  assert.deepEqual(options.department, ['惠州-制造-制造三部【二期】'])
  assert.match(options.department?.[0] || '', /制造/)
})

test('选择制造部后级联车间、制程段和全线', () => {
  const workshopOptions = cascadeProductionProcessWipFilterOptions({
    base: '惠州',
    department: '惠州SMT',
  })
  assert.deepEqual(workshopOptions.workshop, ['三部SMT贴片车间'])

  const sectionOptions = cascadeProductionProcessWipFilterOptions({
    base: '惠州',
    department: '惠州SMT',
    workshop: '三部SMT贴片车间',
  })
  assert.deepEqual(sectionOptions.processSection, ['贴片'])

  const lineOptions = cascadeProductionProcessWipFilterOptions({
    base: '惠州',
    department: '惠州SMT',
    workshop: '三部SMT贴片车间',
    processSection: '贴片',
  })
  assert.deepEqual(lineOptions.line, ['全线'])
})

test('resolveProductionProcessWipRouteId 编码 workshop + processSection', () => {
  const routeId = resolveProductionProcessWipRouteId({
    base: '惠州',
    department: '惠州SMT',
    workshop: '三部SMT贴片车间',
    processSection: '贴片',
    line: '全线',
  })
  assert.equal(
    routeId,
    encodeProductionProcessWipRouteId('LCT_MESSMT', '三部SMT贴片车间', '贴片'),
  )
})

test('切换帐套后不能用其他帐套的车间拼出路由', () => {
  assert.equal(resolveProductionProcessWipRouteId({
    base: '惠州',
    department: '惠州SMT',
    workshop: '制造二部SMT车间',
    processSection: '贴片',
  }), null)
})

test('制程段不在当前车间候选中时不能拼出路由', () => {
  assert.equal(resolveProductionProcessWipRouteId({
    base: '惠州',
    department: '惠州SMT',
    workshop: '三部SMT贴片车间',
    processSection: '尚未取得的制程段',
  }), null)
})

test('恢复的失效车间值不能通过唯一制程段回退生成路由', () => {
  assert.equal(resolveProductionProcessWipRouteId({
    base: '惠州',
    department: '惠州SMT',
    workshop: '已移出目录的车间',
  }), null)
})

test('resolveProductionProcessWipLineFilter 识别全线与具体线体', () => {
  assert.equal(resolveProductionProcessWipLineFilter({ line: '全线' }), null)
  assert.equal(resolveProductionProcessWipLineFilter({ line: '' }), null)
  assert.equal(resolveProductionProcessWipLineFilter({ line: '23T04' }), '23T04')
  assert.equal(resolveProductionProcessWipLineFilter({ lineCode: '24T01' }), '24T01')
})

test('buildProductionProcessWipStationWipForLine 按线体汇总工站 WIP', () => {
  const rows = [
    {
      lineCode: '23T04',
      moCode: 'MO1',
      operationValues: { SVI: 100, MBT: 20 },
      wipSum: 120,
    },
    {
      lineCode: '23T04',
      moCode: 'MO2',
      operationValues: { SVI: 50, MBT: 10 },
      wipSum: 60,
    },
    {
      lineCode: '23T01',
      moCode: 'MO3',
      operationValues: { SVI: 999 },
      wipSum: 999,
    },
  ]
  const stationWip = buildProductionProcessWipStationWipForLine(rows, '23T04', ['SVI', 'MBT'])
  assert.deepEqual(stationWip.categories, ['SVI', 'MBT'])
  assert.deepEqual(stationWip.values, [150, 30])
})

test('resolveProductionProcessWipDisplayLineCode 在默认线体无数据时回退到有数据的线体', () => {
  const rows = [
    { lineCode: '23T04', wipSum: 120 },
    { lineCode: '23T05', wipSum: 80 },
  ]
  assert.equal(resolveProductionProcessWipDisplayLineCode(null, '23T01', rows), '23T04')
  assert.equal(resolveProductionProcessWipDisplayLineCode('23T05', '23T01', rows), '23T05')
})

test('resolveLoadedDashboardRouteId 支持 PRODUCTION_PROCESS_WIP', () => {
  const routeId = resolveLoadedDashboardRouteId('PRODUCTION_PROCESS_WIP', [], {
    base: '南昌',
    department: '南昌SMT',
    workshop: '制造二部SMT车间',
    processSection: '贴片',
    line: '23T11',
  })
  assert.equal(
    routeId,
    encodeProductionProcessWipRouteId('LCT_MESNCSMT', '制造二部SMT车间', '贴片'),
  )
})

test('历史值（账套统一期间的客户表统称）仍能解析回部门并继续级联', () => {
  const workshopOptions = cascadeProductionProcessWipFilterOptions({
    base: '惠州',
    department: '惠州-制造-制造三部【二期】',
  })
  assert.deepEqual(workshopOptions.workshop, ['三部SMT贴片车间'])
})

// ⚠️ 本用例会重新 prime 目录（故意的），因此放在**最后**，不影响前面用例的 fixture。
test('展示名按 factoryCode 换算（含 *_STANDBY），displayName 不再决定展示名', () => {
  primeProductionProcessWipCatalogForTest({
    bases: [{ baseCode: 'HZ', displayName: '惠州' }],
    departmentsByBase: {
      HZ: [
        {
          factoryCode: 'LCT_MESSMT',
          displayName: '惠州SMT',
          baseCode: 'HZ',
          routeId: 'kbn05-LCT_MESSMT',
          sourceSystemCode: 'MES_ORACLE_HZ_SMT',
        },
        {
          factoryCode: 'LCT_MES05',
          displayName: '惠州制造五部',
          baseCode: 'HZ',
          routeId: 'kbn05-LCT_MES05',
          sourceSystemCode: 'MES_ORACLE_HZ_MD5_STANDBY',
        },
        {
          factoryCode: 'LCT_MESAE',
          displayName: '汽车电子',
          baseCode: 'HZ',
          routeId: 'kbn05-LCT_MESAE',
          sourceSystemCode: 'MES_ORACLE_HZ_MESAE',
        },
      ],
    },
    workshopsByFactory: {},
    processSectionsByWorkshop: {},
    linesByProcessSection: {},
  })
  const options = cascadeProductionProcessWipFilterOptions({ base: '惠州' })
  // 三条全部按 factoryCode 换算 —— `*_STANDBY` 孪生代号也指向同一统称（本看板的 factoryCode 已是 LCT_*）
  assert.deepEqual(options.department, [
    '惠州-制造-制造三部【二期】',
    '惠州-制造-制造五部',
    '惠州-制造-汽车电子【三期】',
  ])
})

test('工厂代号不在客户表内时回落后端 displayName（LCT_MESNC 是表内代号 → 统称）', () => {
  primeProductionProcessWipCatalogForTest({
    bases: [{ baseCode: 'NC', displayName: '南昌' }],
    departmentsByBase: {
      NC: [
        { factoryCode: 'LCT_MESNCSMT', displayName: '南昌SMT', baseCode: 'NC', routeId: 'kbn05-LCT_MESNCSMT' },
        { factoryCode: 'LCT_MESNCSHR', displayName: '南昌荣耀', baseCode: 'NC', routeId: 'kbn05-LCT_MESNCSHR' },
        { factoryCode: 'LCT_MESNC', displayName: '南昌组包', baseCode: 'NC', routeId: 'kbn05-LCT_MESNC' },
      ],
    },
    workshopsByFactory: {},
    processSectionsByWorkshop: {},
    linesByProcessSection: {},
  })
  const options = cascadeProductionProcessWipFilterOptions({ base: '南昌' })
  assert.deepEqual(options.department, [
    '南昌-制造-制造一部',
    '南昌-制造-制造五部',
    '南昌-制造-制造三部',
  ])
  // 选中「南昌-制造-制造三部」后该选项仍在列表里，且级联继续按该账套推进
  const withSelection = cascadeProductionProcessWipFilterOptions({
    base: '南昌',
    department: '南昌-制造-制造三部',
  })
  assert.deepEqual(withSelection.department, [
    '南昌-制造-制造一部',
    '南昌-制造-制造五部',
    '南昌-制造-制造三部',
  ])
  assert.deepEqual(withSelection.workshop, [])
  // 历史值（2026-09-27 期间的现场短名）仍能解析回部门，不破坏旧链接
  assert.deepEqual(
    cascadeProductionProcessWipFilterOptions({ base: '南昌', department: '南昌组包' }).department,
    ['南昌-制造-制造一部', '南昌-制造-制造五部', '南昌-制造-制造三部'],
  )
})

// Development-only checks: an in-memory Axios adapter exercises the real data module.
// No browser, backend, business database, or network is used here.
const selection = { base: '惠州', department: '惠州SMT', workshop: '三部SMT贴片车间', processSection: '贴片' }
const seed = {
  bases: [{ baseCode: 'HZ', displayName: '惠州' }, { baseCode: 'NC', displayName: '南昌' }],
  departmentsByBase: {
    HZ: [{ factoryCode: 'LCT_MESSMT', displayName: '惠州SMT', baseCode: 'HZ', routeId: 'kbn05-LCT_MESSMT' }],
    NC: [{ factoryCode: 'LCT_MESNCSMT', displayName: '南昌SMT', baseCode: 'NC', routeId: 'kbn05-LCT_MESNCSMT' }],
  },
  workshopsByFactory: { LCT_MESSMT: [{ workshopName: '三部SMT贴片车间' }] },
  processSectionsByWorkshop: { 'lct_messmt|三部SMT贴片车间': [{ processSection: '贴片' }] },
  linesByProcessSection: { 'lct_messmt|三部SMT贴片车间|贴片': [] },
}

primeProductionProcessWipCatalogForTest(seed)
for (const base of ['', '失效基地', '南昌']) {
  test(`基地${base || '未选'}时不跨父级解析已缓存帐套`, () => {
    const query = { ...selection, base }
    const options = cascadeProductionProcessWipFilterOptions(query)
    assert.deepEqual(options.workshop, [])
    assert.deepEqual(options.processSection, [])
    assert.deepEqual(options.line, [])
    assert.equal(resolveProductionProcessWipRouteId(query), null)
  })
}
test('失效车间不使用其他车间制程段，失效制程段不产生全线', () => {
  assert.deepEqual(cascadeProductionProcessWipFilterOptions({ ...selection, workshop: '失效车间' }).processSection, [])
  assert.deepEqual(cascadeProductionProcessWipFilterOptions({ ...selection, processSection: '失效段' }).line, [])
})
test('合法父级的唯一候选路由兼容推导保持', () => {
  assert.equal(resolveProductionProcessWipRouteId({ base: '惠州', department: '惠州SMT' }),
    encodeProductionProcessWipRouteId('LCT_MESSMT', '三部SMT贴片车间', '贴片'))
  assert.equal(resolveProductionProcessWipRouteId({ ...selection, processSection: '' }),
    encodeProductionProcessWipRouteId('LCT_MESSMT', '三部SMT贴片车间', '贴片'))
})
test('尚未取得线体目录时不伪造全线', () => {
  primeProductionProcessWipCatalogForTest({ ...seed, linesByProcessSection: {} })
  assert.deepEqual(cascadeProductionProcessWipFilterOptions(selection).line, [])
})
test('同基地重名帐套不任取第一项', () => {
  primeProductionProcessWipCatalogForTest({ ...seed, departmentsByBase: {
    HZ: [...seed.departmentsByBase.HZ,
      { factoryCode: 'OTHER', displayName: '惠州SMT', baseCode: 'HZ', routeId: 'kbn05-OTHER' }],
  } })
  assert.deepEqual(cascadeProductionProcessWipFilterOptions(selection).workshop, [])
  assert.equal(resolveProductionProcessWipRouteId(selection), null)
})

async function asyncTest(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

type Reply = { status?: number; data: unknown }
const originalAdapter = httpClient.defaults.adapter
function adapter(handler: (url: string) => Reply | Promise<Reply>): string[] {
  const paths: string[] = []
  httpClient.defaults.adapter = async (config) => {
    const url = String(config.url).replace('/v1/dashboards/PRODUCTION_PROCESS_WIP', '')
    paths.push(url)
    const reply = await handler(url)
    const response: AxiosResponse = {
      data: reply.data, status: reply.status ?? 200, statusText: '',
      headers: new AxiosHeaders(), config,
    }
    if (response.status >= 400) throw new AxiosError('development check', undefined, config, undefined, response)
    return response
  }
  return paths
}

async function reached(paths: string[], count = 1): Promise<void> {
  for (let i = 0; i < 40 && paths.length < count; i += 1) await setImmediate()
  assert.equal(paths.length, count, 'unexpected HTTP request count')
}

const levels = [
  { key: 'base', bucket: 'departmentsByBase', data: seed.departmentsByBase.HZ,
    path: '/departments?base=HZ', result: 'department', expected: ['惠州-制造-制造三部【二期】'] },
  { key: 'department', bucket: 'workshopsByFactory', data: seed.workshopsByFactory.LCT_MESSMT,
    path: '/departments/LCT_MESSMT/workshops', result: 'workshop', expected: ['三部SMT贴片车间'] },
  { key: 'workshop', bucket: 'processSectionsByWorkshop', data: [{ processSection: '贴片' }],
    path: '/departments/LCT_MESSMT/workshops/三部SMT贴片车间/process-sections', result: 'processSection', expected: ['贴片'] },
  { key: 'processSection', bucket: 'linesByProcessSection', data: [],
    path: '/departments/LCT_MESSMT/workshops/三部SMT贴片车间/process-sections/贴片/lines', result: 'line', expected: ['全线'] },
] as const

try {
  await asyncTest('bases并发去重且成功缓存可复用', async () => {
    clearProductionProcessWipCatalog()
    const gate = deferred<Reply>()
    const paths = adapter(() => gate.promise)
    const pending = [fetchProductionProcessWipFilterOptions(), fetchProductionProcessWipFilterOptions()]
    await reached(paths)
    gate.resolve({ data: seed.bases })
    assert.deepEqual(await Promise.all(pending), [{ base: ['惠州', '南昌'] }, { base: ['惠州', '南昌'] }])
    await fetchProductionProcessWipFilterOptions()
    assert.equal(paths.length, 1)
    assert.equal(isProductionProcessWipCatalogReady(), true)
  })
  await asyncTest('clear后旧bases响应不能覆盖新目录', async () => {
    clearProductionProcessWipCatalog()
    const gate = deferred<Reply>()
    const paths = adapter(() => gate.promise)
    const old = fetchProductionProcessWipFilterOptions()
    const rejected = assert.rejects(old, /失效/)
    await reached(paths)
    clearProductionProcessWipCatalog()
    adapter(() => ({ data: [{ baseCode: 'NEW', displayName: '新基地' }] }))
    await fetchProductionProcessWipFilterOptions()
    gate.resolve({ data: seed.bases })
    await rejected
    assert.deepEqual(cascadeProductionProcessWipFilterOptions({}).base, ['新基地'])
  })
  for (const level of levels) {
    await asyncTest(`${level.key}同父级请求去重且成功结果复用`, async () => {
      primeProductionProcessWipCatalogForTest({ ...seed, [level.bucket]: {} })
      const gate = deferred<Reply>()
      const paths = adapter(() => gate.promise)
      const pending = Array.from({ length: 3 }, () => loadProductionProcessWipCascadeOptions(level.key, selection))
      await reached(paths)
      assert.equal(decodeURIComponent(paths[0]!), level.path)
      gate.resolve({ data: level.data })
      for (const options of await Promise.all(pending)) {
        assert.deepEqual(options[level.result], level.expected)
      }
      await loadProductionProcessWipCascadeOptions(level.key, selection)
      assert.equal(paths.length, 1)
    })
    await asyncTest(`${level.key}未完成时clear隔离旧响应`, async () => {
      primeProductionProcessWipCatalogForTest({ ...seed, [level.bucket]: {} })
      const gate = deferred<Reply>()
      const paths = adapter(() => gate.promise)
      const old = loadProductionProcessWipCascadeOptions(level.key, selection)
      const rejected = assert.rejects(old, /失效/)
      await reached(paths)
      clearProductionProcessWipCatalog()
      primeProductionProcessWipCatalogForTest(seed)
      gate.resolve({ data: [{ unexpected: 'old response' }] })
      await rejected
      assert.deepEqual(cascadeProductionProcessWipFilterOptions(selection).line, ['全线'])
    })
  }
  for (const [key, value] of Object.entries({
    token: 'development-check-session', activeScope: { factoryId: 'development-check-scope' },
    userProfile: { userId: 'development-check-user' }, cacheSessionId: 'development-check-namespace',
    scopeSelected: true,
  })) {
    await asyncTest(`${key}身份变更隔离已缓存与未完成响应`, async () => {
      localStorage.removeItem('mioc-auth-snapshot')
      primeProductionProcessWipCatalogForTest({ ...seed, workshopsByFactory: {} })
      const gate = deferred<Reply>()
      const paths = adapter(() => gate.promise)
      const old = loadProductionProcessWipCascadeOptions('department', selection)
      const rejected = assert.rejects(old, /失效/)
      await reached(paths)
      localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ [key]: value }))
      assert.equal(isProductionProcessWipCatalogReady(), false)
      assert.deepEqual(cascadeProductionProcessWipFilterOptions(selection).workshop, [])
      gate.resolve({ data: seed.workshopsByFactory.LCT_MESSMT })
      await rejected
      assert.deepEqual(cascadeProductionProcessWipFilterOptions(selection).workshop, [])
      localStorage.removeItem('mioc-auth-snapshot')
    })
  }
  await asyncTest('TTL后同步保留选项，异步重验全部祖先且被移除父级不继续查询', async () => {
    const now = Date.now
    let clock = now()
    Date.now = () => clock
    try {
      primeProductionProcessWipCatalogForTest(seed)
      clock += 120_001
      assert.equal(isProductionProcessWipCatalogReady(), false)
      assert.deepEqual(cascadeProductionProcessWipFilterOptions(selection).line, ['全线'])
      const paths = adapter((url) => {
        if (url === '/bases') return { data: seed.bases }
        if (url === '/departments?base=HZ') return { data: seed.departmentsByBase.HZ }
        if (url.endsWith('/workshops')) return { data: [] }
        throw new Error('removed workshop must not be queried')
      })
      assert.deepEqual(await loadProductionProcessWipCascadeOptions('processSection', selection), { line: [] })
      assert.equal(paths.length, 3)
      assert.deepEqual(cascadeProductionProcessWipFilterOptions(selection).line, [])
    } finally { Date.now = now }
  })
  for (const level of levels) {
    for (const status of [202, 503]) {
      await asyncTest(`${level.key}预热${status}按提示重试后恢复`, async () => {
        primeProductionProcessWipCatalogForTest({ ...seed, [level.bucket]: {} })
        let calls = 0
        const paths = adapter(() => ++calls === 1
          ? { status, data: { code: 'DATA_WARMING_UP', message: 'warming', retryAfterMillis: 500 } }
          : { data: level.data })
        const result = await loadProductionProcessWipCascadeOptions(level.key, selection)
        assert.deepEqual(result[level.result], level.expected)
        assert.equal(paths.length, 2)
      })
    }
  }
  await asyncTest('bases预热202后恢复，失败不会固化为空缓存', async () => {
    clearProductionProcessWipCatalog()
    let calls = 0
    const paths = adapter(() => ++calls === 1
      ? { status: 202, data: { code: 'DATA_WARMING_UP', retryAfterMillis: 500 } }
      : { data: seed.bases })
    assert.deepEqual(await fetchProductionProcessWipFilterOptions(), { base: ['惠州', '南昌'] })
    assert.equal(paths.length, 2)
  })
  await asyncTest('持续预热有限次退出，下一次调用可重新请求', async () => {
    primeProductionProcessWipCatalogForTest({ ...seed, workshopsByFactory: {} })
    const paths = adapter(() => ({ status: 503, data: { code: 'DATA_WARMING_UP', retryAfterMillis: 500 } }))
    await assert.rejects(loadProductionProcessWipCascadeOptions('department', selection), /数据准备中/)
    assert.equal(paths.length, 4)
    adapter(() => ({ data: seed.workshopsByFactory.LCT_MESSMT }))
    assert.deepEqual((await loadProductionProcessWipCascadeOptions('department', selection)).workshop,
      ['三部SMT贴片车间'])
  })
  await asyncTest('超出重试预算的提示直接显式退出，不缩短服务端等待提示', async () => {
    clearProductionProcessWipCatalog()
    const paths = adapter(() => ({ status: 202, data: { code: 'DATA_WARMING_UP', retryAfterMillis: 60_000 } }))
    await assert.rejects(fetchProductionProcessWipFilterOptions(), /数据准备中/)
    assert.equal(paths.length, 1)
    assert.equal(isProductionProcessWipCatalogReady(), false)
  })
  await asyncTest('clear取消预热等待且不再发重试请求', async () => {
    clearProductionProcessWipCatalog()
    const paths = adapter(() => ({ status: 202, data: { code: 'DATA_WARMING_UP', retryAfterMillis: 1000 } }))
    const old = fetchProductionProcessWipFilterOptions()
    const rejected = assert.rejects(old, /失效/)
    await reached(paths)
    await setImmediate()
    clearProductionProcessWipCatalog()
    await rejected
    assert.equal(paths.length, 1)
  })
  await asyncTest('预热等待期间切换scope取消旧代重试', async () => {
    localStorage.removeItem('mioc-auth-snapshot')
    clearProductionProcessWipCatalog()
    const paths = adapter(() => ({ status: 202, data: { code: 'DATA_WARMING_UP', retryAfterMillis: 1000 } }))
    const old = fetchProductionProcessWipFilterOptions()
    const rejected = assert.rejects(old, /失效/)
    await reached(paths)
    await setImmediate()
    localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ activeScope: { factoryId: 'new-check-scope' } }))
    assert.equal(isProductionProcessWipCatalogReady(), false)
    await rejected
    assert.equal(paths.length, 1)
    localStorage.removeItem('mioc-auth-snapshot')
  })
  for (const status of [401, 403, 404, 500, 503]) {
    await asyncTest(`真实错误${status}不重试且失败不缓存`, async () => {
      localStorage.removeItem('mioc-auth-snapshot')
      clearProductionProcessWipCatalog()
      const paths = adapter(() => ({ status, data: { code: 'REAL_FAILURE', message: 'development failure' } }))
      await assert.rejects(fetchProductionProcessWipFilterOptions())
      assert.equal(paths.length, 1)
      assert.equal(isProductionProcessWipCatalogReady(), false)
      adapter(() => ({ data: seed.bases }))
      assert.deepEqual(await fetchProductionProcessWipFilterOptions(), { base: ['惠州', '南昌'] })
    })
  }
  for (const data of [null, {}, [{ baseCode: 'HZ' }]]) {
    await asyncTest(`无效接口数据${JSON.stringify(data)}不缓存或吞错`, async () => {
      clearProductionProcessWipCatalog()
      adapter(() => ({ data }))
      await assert.rejects(fetchProductionProcessWipFilterOptions(), /无效数据/)
      assert.equal(isProductionProcessWipCatalogReady(), false)
    })
  }
  await asyncTest('非法父级不触发下级请求，合法空线体结果才产出全线', async () => {
    primeProductionProcessWipCatalogForTest(seed)
    const paths = adapter(() => { throw new Error('invalid parent must not send request') })
    assert.deepEqual(await loadProductionProcessWipCascadeOptions('department', { ...selection, base: '失效' }),
      { workshop: [], processSection: [], line: [] })
    assert.deepEqual(await loadProductionProcessWipCascadeOptions('workshop', { ...selection, workshop: '失效' }),
      { processSection: [], line: [] })
    assert.deepEqual(await loadProductionProcessWipCascadeOptions('processSection', { ...selection, processSection: '失效' }),
      { line: [] })
    assert.equal(paths.length, 0)
    assert.deepEqual((await loadProductionProcessWipCascadeOptions('processSection', selection)).line, ['全线'])
  })
  await asyncTest('不同父级并发结果分别缓存，查询对象在await期间变化不会串入请求', async () => {
    primeProductionProcessWipCatalogForTest({ ...seed, workshopsByFactory: {} })
    const hz = deferred<Reply>()
    const nc = deferred<Reply>()
    const paths = adapter((url) => url.includes('LCT_MESNCSMT') ? nc.promise : hz.promise)
    const mutable = { ...selection }
    const first = loadProductionProcessWipCascadeOptions('department', mutable)
    mutable.base = '南昌'
    mutable.department = '南昌SMT'
    const second = loadProductionProcessWipCascadeOptions('department', mutable)
    await reached(paths, 2)
    nc.resolve({ data: [{ workshopName: '南昌车间' }] })
    hz.resolve({ data: [{ workshopName: '惠州车间' }] })
    assert.deepEqual((await first).workshop, ['惠州车间'])
    assert.deepEqual((await second).workshop, ['南昌车间'])
    assert.deepEqual(cascadeProductionProcessWipFilterOptions(selection).workshop, ['惠州车间'])
  })
  await asyncTest('包含竖线且大小写不同的源名称不碰撞缓存', async () => {
    primeProductionProcessWipCatalogForTest({ ...seed,
      workshopsByFactory: { LCT_MESSMT: [{ workshopName: 'A|B' }, { workshopName: 'A' }, { workshopName: 'a' }] },
      processSectionsByWorkshop: {}, linesByProcessSection: {},
    })
    const paths = adapter((url) => url.endsWith('/process-sections')
      ? { data: [{ processSection: decodeURIComponent(url).includes('/A|B/') ? 'C' : 'B|C' }] }
      : { data: [{ lineCode: decodeURIComponent(url).includes('/A|B/') ? 'LINE-1' : 'LINE-2' }] })
    const query1 = { ...selection, workshop: 'A|B', processSection: 'C' }
    const query2 = { ...selection, workshop: 'A', processSection: 'B|C' }
    for (const query of [query1, query2, { ...query2, workshop: 'a' }]) {
      await loadProductionProcessWipCascadeOptions('workshop', query)
      await loadProductionProcessWipCascadeOptions('processSection', query)
    }
    assert.equal(paths.length, 6)
    assert.deepEqual(cascadeProductionProcessWipFilterOptions(query1).line, ['LINE-1'])
    assert.deepEqual(cascadeProductionProcessWipFilterOptions(query2).line, ['LINE-2'])
  })
} finally {
  httpClient.defaults.adapter = originalAdapter
  clearProductionProcessWipCatalog()
  localStorage.removeItem('mioc-auth-snapshot')
}

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  console.log(item.ok ? `✓ ${item.name}` : `✗ ${item.name}: ${item.message}`)
}
if (failed.length > 0) {
  process.exitCode = 1
}
