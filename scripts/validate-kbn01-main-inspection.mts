/** Development-only async data regressions; no browser or real-data acceptance. */
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { fetchSmtProductionData, createSmtQueryKey, normalizeSmtProductionQuery } from '../src/api/smtProduction.ts'
import { createSmtContextKey } from '../src/config/smtProduction.ts'
import { useSmtProductionStore } from '../src/store/smtProduction.ts'
import { getAuthCacheNamespace } from '../src/security/authCacheSession.ts'
import { httpClient } from '../src/utils/request.ts'
import type { SmtInspectionSummary, SmtProductionQuery } from '../src/types/smtProduction.ts'

const routes = [
  { routeId: 'development-main-A', factoryCode: 'HZ', sourceSystemCode: 'MES_ORACLE_HZ_MD3', bigsscode: 'LCT_MES3HZB', paramAlias: '33PL5', segcode: 'PK', sscode: '33PL5', kanbanType: 'BZ', esdApplicable: false, processSectionCode: '6' },
  { routeId: 'development-main-B', factoryCode: 'HZ', sourceSystemCode: 'MES_ORACLE_HZ_MD3', bigsscode: 'LCT_MES3HZB', paramAlias: '33PL6', segcode: 'PK', sscode: '33PL6', kanbanType: 'BZ', esdApplicable: false, processSectionCode: '6' },
  { routeId: 'development-main-C', factoryCode: 'HZ', sourceSystemCode: 'MES_ORACLE_HZ_MD5', bigsscode: 'LCT_MES5HZB', paramAlias: '33PL5', segcode: 'PK', sscode: '33PL5', kanbanType: 'BZ', esdApplicable: false, processSectionCode: '6' },
]
const days = [
  { routeId: 'development-inspection-A', factoryCode: 'HZ', sourceSystemCode: routes[0]!.sourceSystemCode, kanbanType: 'DayTV', bigsscode: '3' },
  { routeId: 'development-inspection-C', factoryCode: 'HZ', sourceSystemCode: routes[2]!.sourceSystemCode, kanbanType: 'DayTV', bigsscode: '5' },
]
const query = (index = 0, patch: Partial<SmtProductionQuery> = {}) => normalizeSmtProductionQuery({
  customer: '示例客户', processSection: '包装', line: routes[index]!.sscode, routeId: routes[index]!.routeId,
  date: '2000-01-01', mode: '正常', ...patch,
})
const mainSnapshot = (version: string) => ({
  snapshotVersion: version, generatedAt: '2026-10-29T00:00:05Z',
  components: {
    workOrderSnapshot: { bizDate: '2026-10-29', projectCode: 'development-model', moDetails: [] },
    processMetrics: { rows: [], yieldRows: [] }, hourlyTrend: { rows: [] },
    defectRanking: { rows: [] }, esdStatus: { machinePoints: [] },
  },
})
const inspectionSnapshot = (statuses = ['待点检', '点检OK', '点检NG', '审核OK', '审核NG']) => ({
  dashboardCode: 'EQUIPMENT_MAINTENANCE', snapshotVersion: 'development-inspection-version',
  generatedAt: '2026-10-29T00:00:06Z', sourceUpdatedAt: '2026-10-29T00:00:00Z',
  components: { dayWeekStatus: { lines: [
    { sscode: '33PL5', processes: statuses.map((status, processIndex) => ({ processIndex, status })) },
    { sscode: '33PL6', processes: [{ processIndex: 0, status: '审核NG' }] },
  ] } },
})
const expected = { equipmentCount: 5, inspectedCount: 4, reviewedCount: 2, completedCount: 1 }
type Pending = {
  kind: 'main' | 'inspection'
  config: InternalAxiosRequestConfig
  resolve: (response: AxiosResponse) => void
  reject: (error: unknown) => void
}
let requests: Pending[] = []
let store: ReturnType<typeof useSmtProductionStore> | undefined
const originalAdapter = httpClient.defaults.adapter
const flush = async () => { for (let i = 0; i < 80; i += 1) await Promise.resolve() }
async function until(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  assert.fail('development data request did not reach the expected checkpoint')
}
function owner(id: string): void {
  localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ cacheSessionId: id }))
  getAuthCacheNamespace()
}
function response(config: InternalAxiosRequestConfig, data: unknown, status = 200): AxiosResponse {
  return { config, data, status, statusText: String(status), headers: { etag: '"development-etag"' } }
}
function answer(item: Pending, data: unknown, status = 200): void {
  item.resolve(response(item.config, data, status))
}
function pending(kind: Pending['kind'], index = 0): Pending {
  return requests.filter((item) => item.kind === kind)[index]!
}
async function reached(kind: Pending['kind'], index = 0): Promise<Pending> {
  await until(() => Boolean(pending(kind, index)))
  return pending(kind, index)
}
function setup(id: string, immediateInspection = false) {
  store?.$dispose()
  owner(id)
  setActivePinia(createPinia())
  store = useSmtProductionStore()
  requests = []
  httpClient.defaults.adapter = async (config) => {
    const url = config.url ?? ''
    if (url === '/v1/kbn01/routes') return response(config, routes)
    if (url === '/v1/dashboards/EQUIPMENT_MAINTENANCE/routes') return response(config, days)
    const kind = url.startsWith('/v1/kbn01/snapshots/') ? 'main' : 'inspection'
    assert.ok(kind === 'main' || url.endsWith('/snapshot'), url)
    if (kind === 'inspection' && immediateInspection) return response(config, inspectionSnapshot())
    return new Promise((resolve, reject) => requests.push({ kind, config, resolve, reject }))
  }
  return store
}
async function mainFirst<T>(load: Promise<T>, index = 0, version = '1', status = 200): Promise<T> {
  let completed = false
  void load.then(() => { completed = true })
  answer(await reached('main', index), status === 304 ? null : mainSnapshot(version), status)
  await until(() => completed)
  return load
}
let passed = 0
async function test(name: string, run: () => Promise<void>) {
  await run()
  passed += 1
  console.log(`PASS ${name}`)
}

try {
  await test('default API still waits for inspection and returns all four counts', async () => {
    setup('development-default')
    let completed = false
    const load = fetchSmtProductionData(query()).then((value) => { completed = true; return value })
    answer(await reached('main'), mainSnapshot('1'))
    const auxiliary = await reached('inspection')
    await flush()
    assert.equal(completed, false)
    answer(auxiliary, inspectionSnapshot())
    assert.deepEqual((await load).inspection?.counts, expected)
  })
  await test('opt-in API resolves main while auxiliary promise is suspended', async () => {
    setup('development-opt-in')
    let auxiliary: Promise<SmtInspectionSummary | undefined> | undefined
    const load = fetchSmtProductionData(query(), { onInspectionPending: (value) => { auxiliary = value } })
    const main = await mainFirst(load)
    assert.equal(main.snapshotVersion, '1')
    assert.equal(main.inspection, undefined, 'pending inspection cannot fabricate zero counts')
    answer(await reached('inspection'), inspectionSnapshot())
    assert.deepEqual((await auxiliary)?.counts, expected)
  })
  await test('store resolves/commits main first, then patches only inspection over newer increments', async () => {
    const active = setup('development-store')
    const q = query()
    const key = createSmtQueryKey(q)
    const main = await mainFirst(active.load(q))
    assert.ok(main)
    assert.equal(active.loadingByKey[key], false)
    assert.equal(active.getSnapshot(q)?.regions.a2.model, 'development-model')
    assert.equal(active.getSnapshot(q)?.inspection, undefined)
    assert.equal(active.errorsByKey[key], null)
    assert.equal(active.applyIncrement({
      type: 'smt-production.increment', queryKey: key,
      contextKey: createSmtContextKey(main.context.customer, main.context.processSection, main.context.line),
      eventSequence: 1, snapshotVersion: 2, serverTime: '2026-10-29T00:00:07Z',
      regions: { a2: { ...main.regions.a2, model: 'development-increment' } },
    }), true)
    answer(await reached('inspection'), inspectionSnapshot())
    await until(() => Boolean(active.getSnapshot(q)?.inspection))
    const final = active.getSnapshot(q)!
    assert.deepEqual(final.inspection?.counts, expected)
    assert.equal(final.inspection?.line, q.line)
    assert.equal(final.inspection?.kbn01RouteId, q.routeId)
    assert.equal(final.snapshotVersion, 2)
    assert.equal(final.regions.a2.model, 'development-increment')
    assert.equal(final.meta.degraded, false)
  })
  await test('immediately available inspection still follows the main commit', async () => {
    const active = setup('development-immediate', true)
    const q = query()
    await mainFirst(active.load(q))
    await until(() => Boolean(active.getSnapshot(q)?.inspection))
    assert.deepEqual(active.getSnapshot(q)?.inspection?.counts, expected)
  })
  await test('a second same-key load supersedes old auxiliary work without blocking or cleaning its successor', async () => {
    const active = setup('development-successor')
    const q = query()
    await mainFirst(active.load(q))
    const old = await reached('inspection')
    const next = active.load(q, { force: true })
    await reached('main', 1)
    assert.equal(old.config.signal?.aborted, true)
    answer(old, inspectionSnapshot(['审核OK']))
    await flush()
    assert.equal(active.loadingByKey[createSmtQueryKey(q)], true)
    await mainFirst(next, 1, '2')
    answer(await reached('inspection', 1), inspectionSnapshot())
    await until(() => Boolean(active.getSnapshot(q)?.inspection))
    assert.equal(active.getSnapshot(q)?.snapshotVersion, '2')
    assert.deepEqual(active.getSnapshot(q)?.inspection?.counts, expected)
  })
  await test('rapid line switches cancel old auxiliary ownership after main completion', async () => {
    const active = setup('development-lines')
    const consumer = Symbol('line-consumer')
    const a = query()
    const b = query(1)
    await mainFirst(active.load(a, { consumerId: consumer }))
    const old = await reached('inspection')
    active.cancelLoad(a, consumer)
    assert.equal(old.config.signal?.aborted, true)
    await mainFirst(active.load(b, { consumerId: consumer }), 1, '2')
    answer(await reached('inspection', 1), inspectionSnapshot())
    await until(() => Boolean(active.getSnapshot(b)?.inspection))
    answer(old, inspectionSnapshot(['审核OK']))
    await flush()
    assert.equal(active.getSnapshot(a)?.inspection, undefined)
    assert.equal(active.getSnapshot(b)?.inspection?.line, b.line)
    assert.deepEqual(active.getSnapshot(b)?.inspection?.counts, { equipmentCount: 1, inspectedCount: 1, reviewedCount: 1, completedCount: 0 })
  })
  await test('same line in another account keeps independent auxiliary scope', async () => {
    const active = setup('development-accounts')
    const a = query()
    const c = query(2)
    await mainFirst(active.load(a))
    const old = await reached('inspection')
    await mainFirst(active.load(c), 1, '2')
    const current = await reached('inspection', 1)
    assert.ok(current.config.url?.includes(days[1]!.routeId))
    answer(current, inspectionSnapshot(['审核OK']))
    await until(() => Boolean(active.getSnapshot(c)?.inspection))
    answer(old, inspectionSnapshot())
    await until(() => Boolean(active.getSnapshot(a)?.inspection))
    assert.equal(active.getSnapshot(c)?.inspection?.kbn01RouteId, c.routeId)
    assert.equal(active.getSnapshot(c)?.inspection?.sourceSystemCode, routes[2]!.sourceSystemCode)
    assert.deepEqual(active.getSnapshot(c)?.inspection?.counts, { equipmentCount: 1, inspectedCount: 1, reviewedCount: 1, completedCount: 1 })
    assert.deepEqual(active.getSnapshot(a)?.inspection?.counts, expected)
  })
  await test('session change clears snapshots and rejects late old auxiliary writes', async () => {
    const active = setup('development-session-A')
    const q = query()
    await mainFirst(active.load(q))
    const old = await reached('inspection')
    owner('development-session-B')
    assert.equal(active.getSnapshot(q), null)
    assert.equal(old.config.signal?.aborted, true)
    const next = active.load(q)
    answer(old, inspectionSnapshot(['审核OK']))
    await mainFirst(next, 1, '2')
    const current = await reached('inspection', 1)
    assert.equal(current.config.headers.get('If-None-Match'), undefined)
    answer(current, inspectionSnapshot())
    await until(() => Boolean(active.getSnapshot(q)?.inspection))
    assert.equal(active.getSnapshot(q)?.snapshotVersion, '2')
    assert.deepEqual(active.getSnapshot(q)?.inspection?.counts, expected)
  })
  await test('last-consumer cancellation after main completion aborts only auxiliary and retains main', async () => {
    const active = setup('development-cancel')
    const q = query()
    const consumer = Symbol('cancel')
    await mainFirst(active.load(q, { consumerId: consumer }))
    const auxiliary = await reached('inspection')
    active.cancelLoad(q, consumer)
    assert.equal(auxiliary.config.signal?.aborted, true)
    answer(auxiliary, inspectionSnapshot())
    await flush()
    assert.equal(active.getSnapshot(q)?.snapshotVersion, '1')
    assert.equal(active.getSnapshot(q)?.inspection, undefined)
    assert.equal(active.errorsByKey[createSmtQueryKey(q)], null)
  })
  await test('force joins a live main load and one cancelling consumer preserves another auxiliary reader', async () => {
    const active = setup('development-consumers')
    const q = query()
    const a = Symbol('A')
    const b = Symbol('B')
    const first = active.load(q, { consumerId: a })
    const joined = active.load(q, { force: true, consumerId: b })
    await mainFirst(first)
    assert.ok(await joined)
    assert.equal(requests.filter((item) => item.kind === 'main').length, 1)
    const auxiliary = await reached('inspection')
    active.cancelLoad(q, a)
    assert.equal(auxiliary.config.signal?.aborted, false)
    answer(auxiliary, inspectionSnapshot())
    await until(() => Boolean(active.getSnapshot(q)?.inspection))
    assert.deepEqual(active.getSnapshot(q)?.inspection?.counts, expected)
  })
  await test('main 304 still independently refreshes inspection and auxiliary 304 retains all counts', async () => {
    const active = setup('development-304')
    const q = query()
    await mainFirst(active.load(q))
    answer(await reached('inspection'), inspectionSnapshot(['待点检']))
    await until(() => Boolean(active.getSnapshot(q)?.inspection))
    const second = await mainFirst(active.load(q), 1, 'ignored', 304)
    assert.equal(second?.notModified, true)
    assert.equal(second?.inspection, undefined)
    assert.equal(pending('main', 1).config.headers.get('If-None-Match'), '"development-etag"')
    const auxiliary = await reached('inspection', 1)
    assert.equal(auxiliary.config.headers.get('If-None-Match'), '"development-etag"')
    answer(auxiliary, inspectionSnapshot())
    await until(() => active.getSnapshot(q)?.inspection?.counts?.equipmentCount === 5)
    await flush()
    await mainFirst(active.load(q), 2, 'ignored', 304)
    answer(await reached('inspection', 2), null, 304)
    await until(() => active.getSnapshot(q)?.inspection?.notModified === true)
    assert.deepEqual(active.getSnapshot(q)?.inspection?.counts, expected)
  })
  await test('auxiliary denial preserves main success and explicit unavailable counts', async () => {
    const active = setup('development-denied')
    const q = query()
    await mainFirst(active.load(q))
    const auxiliary = await reached('inspection')
    auxiliary.reject(new AxiosError('development denied', 'ERR_BAD_REQUEST', auxiliary.config, undefined,
      response(auxiliary.config, { code: 'ACCESS_DENIED' }, 403)))
    await until(() => Boolean(active.getSnapshot(q)?.inspection))
    assert.equal(active.getSnapshot(q)?.inspection?.state, 'unavailable')
    assert.equal(active.getSnapshot(q)?.inspection?.counts, null)
    assert.equal(active.getSnapshot(q)?.meta.degraded, false)
    assert.equal(active.errorsByKey[createSmtQueryKey(q)], null)
  })
  await test('HMI and explicitly disabled inspection do not request auxiliary data or block subsequent loads', async () => {
    for (const patch of [{ lineBoardVariant: 'HMI' as const }, { showDeploymentPoint: false }]) {
      const active = setup(`development-skip-${JSON.stringify(patch)}`)
      const q = query(0, patch)
      await mainFirst(active.load(q))
      await flush()
      await mainFirst(active.load(q), 1, '2')
      assert.equal(requests.filter((item) => item.kind === 'inspection').length, 0)
      assert.equal(active.getSnapshot(q)?.snapshotVersion, '2')
      assert.equal(active.getSnapshot(q)?.inspection, undefined)
    }
  })
} finally {
  store?.$dispose()
  httpClient.defaults.adapter = originalAdapter
}
console.log(`${passed} KBN-01 main/inspection async development checks passed; real-data acceptance is separate.`)
