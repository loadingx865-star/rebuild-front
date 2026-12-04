/** Development-only data checks. No browser or real-data acceptance is performed. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { fetchKbn01InspectionSummary, isKbn01InspectionForQuery, type Kbn01InspectionDependencies } from '../src/api/kbn01Inspection.ts'
import { fetchSmtProductionData } from '../src/api/smtProduction.ts'
import { clearDashboardRouteCache, type DashboardRouteRecord, type DashboardSnapshotResult } from '../src/api/dashboardSnapshots.ts'
import { primeKbn01RoutesCache } from '../src/api/kbn01.ts'
import { getAuthCacheNamespace } from '../src/security/authCacheSession.ts'
import { httpClient } from '../src/utils/request.ts'
import type { Kbn01RouteOption } from '../src/types/kbn01.ts'
import type { SmtInspectionSummary, SmtProductionQuery } from '../src/types/smtProduction.ts'

const k01: Kbn01RouteOption = {
  routeId: 'development-k01-A', factoryCode: 'HZ', sourceSystemCode: 'MES_ORACLE_HZ_MD3',
  bigsscode: 'LCT_MES3HZB', paramAlias: '33PL5', segcode: 'PK', sscode: '33PL5',
  kanbanType: 'BZ', esdApplicable: false, processSectionCode: '6',
}
const query: SmtProductionQuery = {
  lineBoardVariant: 'GENERAL', customer: '示例客户', processSection: '包装', line: k01.sscode,
  date: '2000-01-01', mode: '正常', routeId: k01.routeId,
}
const day: DashboardRouteRecord = {
  routeId: 'development-k09-A-day', factoryCode: 'HZ', sourceSystemCode: k01.sourceSystemCode,
  bigsscode: '3', kanbanType: 'DayTV', departmentName: '制造三部',
}
const processRows = (statuses: unknown[]) => statuses.map((status, processIndex) => ({ processIndex, processName: `process-${processIndex}`, status }))
const lines = [
  { sscode: k01.sscode, processes: processRows(['待点检', '点检OK', '点检NG', '审核OK', '审核NG']) },
  { sscode: '33PL6', processes: processRows(['点检NG', '审核NG']) },
  { sscode: `${k01.sscode}-extra`, processes: processRows(['审核OK']) },
]
function payload(rows: unknown = lines) {
  return {
    dashboardCode: 'EQUIPMENT_MAINTENANCE', snapshotVersion: 'development-version-A',
    generatedAt: '2026-10-15T00:00:05Z', sourceUpdatedAt: '2026-10-15T00:00:00Z', sourceUpdatedAtEstimated: false,
    components: { dayWeekStatus: { lines: rows } },
  }
}
function ok(data: unknown = payload(), status = 200): DashboardSnapshotResult<unknown> {
  return { status, data, error: null, etag: '"development-etag"', notModified: status === 304 }
}
const expected = { equipmentCount: 5, inspectedCount: 4, reviewedCount: 2, completedCount: 1 }
const zero = { equipmentCount: 0, inspectedCount: 0, reviewedCount: 0, completedCount: 0 }
function fixture(overrides: Partial<Kbn01InspectionDependencies> = {}) {
  const calls: Array<{ kind: string; routeId?: string; signal?: AbortSignal; options?: unknown }> = []
  const dependencies: Kbn01InspectionDependencies = {
    fetchKbn01Routes: async (signal) => { calls.push({ kind: 'k01-routes', signal }); return [k01] },
    fetchRoutes: async (signal) => { calls.push({ kind: 'k09-routes', signal }); return [day] },
    fetchSnapshot: async (routeId, options) => { calls.push({ kind: 'snapshot', routeId, signal: options.signal, options }); return ok() },
    getCacheNamespace: () => 'development-session',
    ...overrides,
  }
  return { calls, dependencies }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}
async function until(predicate: () => boolean) {
  for (let i = 0; i < 100; i += 1) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  assert.fail('development request did not reach expected checkpoint')
}
let passed = 0
async function test(name: string, run: () => void | Promise<void>) {
  await run()
  passed += 1
  console.log(`PASS ${name}`)
}
const originalAdapter = httpClient.defaults.adapter
function respond(config: InternalAxiosRequestConfig, data: unknown, status = 200, headers: Record<string, string> = {}): AxiosResponse {
  return { config, data, status, statusText: String(status), headers }
}
function owner(id: string) {
  localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ cacheSessionId: id }))
  getAuthCacheNamespace()
}
function assertUnavailable(value: SmtInspectionSummary | undefined, code?: string) {
  assert.equal(value?.state, 'unavailable')
  assert.equal(value?.counts, null)
  if (code && value?.state === 'unavailable') assert.equal(value.error.code, code)
}

try {
  await test('all five Java states count NG as inspected/reviewed and only review OK as completed', async () => {
    const { dependencies } = fixture()
    const value = await fetchKbn01InspectionSummary(query, k01, { dependencies })
    assert.equal(value?.state, 'ready')
    assert.deepEqual(value?.counts, expected)
    assert.equal(value?.routeId, day.routeId)
    assert.equal(value?.kbn01RouteId, k01.routeId)
    assert.equal(value?.snapshotVersion, 'development-version-A')
    assert.equal(value?.sourceUpdatedAt, '2026-10-15T00:00:00Z')
    assert.equal(value?.sourceUpdatedAtEstimated, false)
  })
  await test('same department switching lines derives new counts from the same snapshot', async () => {
    const other = { ...k01, routeId: 'development-k01-next', sscode: '33PL6' }
    const { dependencies } = fixture({ fetchKbn01Routes: async () => [k01, other] })
    assert.deepEqual((await fetchKbn01InspectionSummary(query, k01, { dependencies }))?.counts, expected)
    assert.deepEqual((await fetchKbn01InspectionSummary({ ...query, routeId: other.routeId, line: other.sscode }, other, { dependencies }))?.counts,
      { equipmentCount: 2, inspectedCount: 2, reviewedCount: 1, completedCount: 0 })
  })
  await test('same line in another account and duplicate Chinese labels do not cross source/factory scope', async () => {
    const other = { ...k01, routeId: 'development-k01-B', sourceSystemCode: 'MES_ORACLE_HZ_MD5' }
    const otherDay = { ...day, routeId: 'development-k09-B-day', sourceSystemCode: other.sourceSystemCode }
    const seen: string[] = []
    const { dependencies } = fixture({
      fetchKbn01Routes: async () => [k01, other],
      fetchRoutes: async () => [otherDay, { ...day, routeId: 'NC-same-source', factoryCode: 'NC' },
        { ...day, routeId: 'week', kanbanType: 'WeekTV' }, day],
      fetchSnapshot: async (id) => {
        seen.push(id)
        return ok(id === day.routeId ? payload() : payload([{ sscode: k01.sscode, processes: processRows(['审核NG']) }]))
      },
    })
    assert.deepEqual((await fetchKbn01InspectionSummary(query, k01, { dependencies }))?.counts, expected)
    assert.deepEqual((await fetchKbn01InspectionSummary({ ...query, routeId: other.routeId }, other, { dependencies }))?.counts,
      { equipmentCount: 1, inspectedCount: 1, reviewedCount: 1, completedCount: 0 })
    assert.deepEqual(seen, [day.routeId, otherDay.routeId])
  })
  await test('routeId shortcut recovers authoritative metadata instead of using URL labels', async () => {
    const displayOnly = { ...k01, factoryCode: '惠州', sourceSystemCode: undefined, bigsscode: 'a URL label' }
    const { dependencies } = fixture()
    const value = await fetchKbn01InspectionSummary(query, displayOnly, { dependencies })
    assert.equal(value?.factoryCode, 'HZ')
    assert.equal(value?.sourceSystemCode, k01.sourceSystemCode)
    assert.deepEqual(value?.counts, expected)
  })
  await test('K09 AMS route uses only its explicit auxiliary MES mapping and preserves legacy API compatibility', async () => {
    for (const candidate of [day, { ...day, sourceSystemCode: 'AMS_ORACLE_HZ', mesSourceSystemCode: k01.sourceSystemCode }]) {
      const { dependencies } = fixture({ fetchRoutes: async () => [candidate] })
      assert.deepEqual((await fetchKbn01InspectionSummary(query, k01, { dependencies }))?.counts, expected)
    }
  })
  for (const candidate of [
    { ...day, sourceSystemCode: 'AMS_ORACLE_HZ' },
    { ...day, mesSourceSystemCode: null },
    { ...day, mesSourceSystemCode: '' },
    { ...day, mesSourceSystemCode: undefined },
    { ...day, sourceSystemCode: 'AMS_ORACLE_HZ', mesSourceSystemCode: 'MES_ORACLE_HZ_MD5' },
  ]) {
    await test('an unmapped auxiliary MES source still resolves the department by line (2026-10-16 rule)', async () => {
      const { dependencies, calls } = fixture({ fetchRoutes: async () => [candidate] })
      const value = await fetchKbn01InspectionSummary(query, k01, { dependencies })
      assert.deepEqual(value?.counts, expected)
      // 记录的是 K01 帐套源，不是被选中的 K09 部门源。
      assert.equal(value?.sourceSystemCode, k01.sourceSystemCode)
      assert.equal(value?.routeId, candidate.routeId)
      assert.ok(calls.some((call) => call.kind === 'snapshot' && call.routeId === candidate.routeId))
    })
  }
  await test('line matching never crosses factories and never widens an unmatched line', async () => {
    for (const routes of [
      [{ ...day, factoryCode: 'NC', mesSourceSystemCode: null }],
      [{ ...day, mesSourceSystemCode: null, kanbanType: 'WeekTV' }],
    ] as const) {
      const { dependencies } = fixture({
        fetchRoutes: async () => routes,
        fetchSnapshot: async () => ok(payload([{ sscode: k01.sscode, processes: [] }])),
      })
      assertUnavailable(await fetchKbn01InspectionSummary(query, k01, { dependencies }), 'INSPECTION_ROUTE_NOT_FOUND')
    }
    const { dependencies } = fixture({
      fetchRoutes: async () => [{ ...day, mesSourceSystemCode: null }],
      fetchSnapshot: async () => ok(payload([{ sscode: '33PL6', processes: [] }])),
    })
    assertUnavailable(await fetchKbn01InspectionSummary(query, k01, { dependencies }), 'INSPECTION_ROUTE_NOT_FOUND')
  })
  await test('two departments containing the same line stay ambiguous', async () => {
    const second = { ...day, routeId: 'development-k09-B-day', bigsscode: '5', mesSourceSystemCode: null }
    const { dependencies } = fixture({ fetchRoutes: async () => [{ ...day, mesSourceSystemCode: null }, second] })
    assertUnavailable(await fetchKbn01InspectionSummary(query, k01, { dependencies }), 'INSPECTION_ROUTE_AMBIGUOUS')
  })
  await test('an unreadable or warming department never looks like an unmatched line', async () => {
    const warming = { status: 202, data: null, error: { code: 'DATA_WARMING_UP', message: '准备中' }, etag: undefined, notModified: false }
    const { dependencies } = fixture({
      fetchRoutes: async () => [{ ...day, mesSourceSystemCode: null }],
      fetchSnapshot: async () => warming as DashboardSnapshotResult<unknown>,
    })
    const value = await fetchKbn01InspectionSummary(query, k01, { dependencies })
    assert.equal(value?.state, 'warming')
    assert.equal(value?.counts, null)
  })
  await test('ambiguous explicitly mapped AMS DayTV routes remain unavailable', async () => {
    const mapped = { ...day, sourceSystemCode: 'AMS_ORACLE_HZ', mesSourceSystemCode: k01.sourceSystemCode }
    const { dependencies, calls } = fixture({ fetchRoutes: async () => [mapped, { ...mapped, routeId: 'ambiguous-new-route' }] })
    assertUnavailable(await fetchKbn01InspectionSummary(query, k01, { dependencies }), 'INSPECTION_ROUTE_AMBIGUOUS')
    assert.ok(!calls.some((call) => call.kind === 'snapshot'))
  })
  for (const [name, routes] of [
    ['missing', []], ['ambiguous', [day, { ...day, routeId: 'another-day' }]],
    ['week only', [{ ...day, kanbanType: 'WeekTV' }]],
  ] as const) {
    await test(`K09 ${name} route never widens scope or requests snapshot`, async () => {
      const { dependencies, calls } = fixture({ fetchRoutes: async () => routes })
      assertUnavailable(await fetchKbn01InspectionSummary(query, k01, { dependencies }))
      assert.ok(!calls.some((call) => call.kind === 'snapshot'))
    })
  }
  await test('an empty auxiliary MES source is resolved by line instead of widening scope', async () => {
    const { dependencies } = fixture({ fetchRoutes: async () => [{ ...day, sourceSystemCode: '' }] })
    assert.deepEqual((await fetchKbn01InspectionSummary(query, k01, { dependencies }))?.counts, expected)
  })
  for (const patch of [
    { line: '' }, { line: '33PL' }, { line: '33pl5' }, { routeId: 'wrong' },
    { base: 'NC' }, { department: 'wrong-account' }, { majorLine: 'wrong-major-line' },
    { workshop: 'wrong-workshop' }, { processSection: 'SMT' },
  ]) {
    await test(`query mismatch ${JSON.stringify(patch)} rejects before K09`, async () => {
      const { dependencies, calls } = fixture()
      assertUnavailable(await fetchKbn01InspectionSummary({ ...query, ...patch }, k01, { dependencies }), 'INSPECTION_SCOPE_MISMATCH')
      assert.ok(!calls.some((call) => call.kind === 'k09-routes' || call.kind === 'snapshot'))
    })
  }
  await test('an older catalog with no MES process field cannot infer inspection scope', async () => {
    const legacy = { ...k01 }
    delete legacy.processSectionCode
    const { dependencies, calls } = fixture({ fetchKbn01Routes: async () => [legacy] })
    assertUnavailable(await fetchKbn01InspectionSummary(query, k01, { dependencies }), 'INSPECTION_SCOPE_MISMATCH')
    assert.ok(!calls.some((call) => call.kind === 'k09-routes' || call.kind === 'snapshot'))
  })
  for (const routes of [[], [k01, k01], [{ ...k01, sourceSystemCode: undefined }], [{ ...k01, factoryCode: '' }]]) {
    await test('missing/ambiguous/incomplete trusted K01 record cannot use synthesized metadata', async () => {
      const { dependencies, calls } = fixture({ fetchKbn01Routes: async () => routes })
      assertUnavailable(await fetchKbn01InspectionSummary(query, k01, { dependencies }))
      assert.ok(!calls.some((call) => call.kind === 'k09-routes'))
    })
  }
  for (const patch of [
    { processSectionCode: undefined }, { processSectionCode: null }, { processSectionCode: '' },
    { processSectionCode: 'UNKNOWN' }, { segcode: '' }, { bigsscode: '' },
  ]) {
    await test('incomplete MES process/workshop identity cannot infer scope from the board type', async () => {
      const { dependencies, calls } = fixture({ fetchKbn01Routes: async () => [{ ...k01, ...patch }] })
      assertUnavailable(await fetchKbn01InspectionSummary(query, k01, { dependencies }), 'INSPECTION_SCOPE_MISMATCH')
      assert.ok(!calls.some((call) => call.kind === 'k09-routes' || call.kind === 'snapshot'))
    })
  }
  await test('another account with the same workshop code cannot supply a selected workshop label', async () => {
    const selected = { ...k01, segDesc: 'selected-workshop' }
    const foreign = { ...selected, routeId: 'foreign-account', sourceSystemCode: 'MES_ORACLE_HZ_MD5', segDesc: 'foreign-workshop' }
    const { dependencies, calls } = fixture({ fetchKbn01Routes: async () => [foreign, selected] })
    assertUnavailable(await fetchKbn01InspectionSummary({ ...query, workshop: 'foreign-workshop' }, selected, { dependencies }), 'INSPECTION_SCOPE_MISMATCH')
    assert.ok(!calls.some((call) => call.kind === 'k09-routes' || call.kind === 'snapshot'))
    assert.deepEqual((await fetchKbn01InspectionSummary({ ...query, workshop: 'selected-workshop' }, selected, { dependencies }))?.counts, expected)
  })
  await test('a selection changed during a directory read cannot relabel the old result', async () => {
    const pending = deferred<readonly Kbn01RouteOption[]>()
    let reached = false
    const { dependencies } = fixture({ fetchKbn01Routes: () => { reached = true; return pending.promise } })
    const mutableQuery = { ...query }
    const result = fetchKbn01InspectionSummary(mutableQuery, k01, { dependencies })
    await until(() => reached)
    mutableQuery.workshop = 'different-workshop'
    mutableQuery.processSection = '组装'
    pending.resolve([k01])
    const inspection = await result
    assert.deepEqual(inspection?.counts, expected)
    assert.equal(isKbn01InspectionForQuery(inspection, query), true)
    assert.equal(isKbn01InspectionForQuery(inspection, mutableQuery), false)
  })
  for (const patch of [{ segcode: 'another-workshop' }, { processSectionCode: '3' }]) {
    await test('K09 line-only facts cannot prove conflicting MES workshop/process identities', async () => {
      const conflict = { ...k01, routeId: 'same-account-line-other-scope', ...patch }
      const { dependencies, calls } = fixture({ fetchKbn01Routes: async () => [k01, conflict] })
      assertUnavailable(await fetchKbn01InspectionSummary(query, k01, { dependencies }), 'INSPECTION_SCOPE_MISMATCH')
      assert.ok(!calls.some((call) => call.kind === 'k09-routes' || call.kind === 'snapshot'))
    })
  }
  for (const rows of [[], [{ sscode: '33PL6', processes: lines[0]!.processes }], [{ sscode: k01.sscode, processes: [] }]]) {
    await test('valid empty selected range returns four zeros and explicit empty state', async () => {
      const { dependencies } = fixture({ fetchSnapshot: async () => ok(payload(rows)) })
      const value = await fetchKbn01InspectionSummary(query, k01, { dependencies })
      assert.equal(value?.state, 'empty')
      assert.deepEqual(value?.counts, zero)
    })
  }
  for (const data of [
    {}, payload(null), payload([{}]), payload([lines[0], lines[0]]),
    payload([{ sscode: k01.sscode, processes: null }]),
    ...['', null, 'UNKNOWN', 'ok', 1].map((status) => payload([{ sscode: k01.sscode, processes: processRows([status]) }])),
    payload([{ sscode: k01.sscode, processes: [lines[0]!.processes[0], lines[0]!.processes[0]] }]),
    { ...payload(), branch: 'WeekTV' }, { ...payload(), dashboardCode: 'ANOTHER_BOARD' },
  ]) {
    await test('invalid selected status or snapshot shape is unavailable, never a fabricated zero', async () => {
      const { dependencies } = fixture({ fetchSnapshot: async () => ok(data) })
      assertUnavailable(await fetchKbn01InspectionSummary(query, k01, { dependencies }), 'INSPECTION_INVALID_RESPONSE')
    })
  }
  for (const status of [401, 403, 503]) {
    await test(`HTTP ${status} retains separate unavailable state`, async () => {
      const { dependencies } = fixture({ fetchSnapshot: async () => ({ status, data: null, error: { code: 'ACCESS_UNAVAILABLE', message: 'development failure' } }) })
      const value = await fetchKbn01InspectionSummary(query, k01, { dependencies })
      assertUnavailable(value)
      if (value?.state === 'unavailable') assert.equal(value.error.status, status)
    })
  }
  await test('202 warming preserves retry metadata and has no numeric counts', async () => {
    const { dependencies } = fixture({ fetchSnapshot: async () => ({
      status: 202, data: null, error: { code: 'DATA_WARMING_UP', message: 'warming', retryAfterMs: 1250 },
    }) })
    const value = await fetchKbn01InspectionSummary(query, k01, { dependencies })
    assert.equal(value?.state, 'warming')
    assert.equal(value?.counts, null)
    if (value?.state === 'warming') assert.equal(value.error.retryAfterMs, 1250)
  })
  await test('304 needs the shared client cached payload and retains provenance', async () => {
    const { dependencies } = fixture({ fetchSnapshot: async () => ok(payload(), 304) })
    const value = await fetchKbn01InspectionSummary(query, k01, { dependencies })
    assert.deepEqual(value?.counts, expected)
    assert.equal(value?.notModified, true)
    dependencies.fetchSnapshot = async () => ok(null, 304)
    assertUnavailable(await fetchKbn01InspectionSummary(query, k01, { dependencies }))
  })
  for (const patch of [{ lineBoardVariant: 'HMI' as const }, { showDeploymentPoint: false }, { lineBoardVariant: 'HMI' as const, showDeploymentPoint: true }]) {
    await test('HMI or explicit false never requests either inspection directory or snapshot', async () => {
      const { dependencies, calls } = fixture()
      assert.equal(await fetchKbn01InspectionSummary({ ...query, ...patch }, k01, { dependencies }), undefined)
      assert.equal(calls.length, 0)
    })
  }
  await test('General default-on isolates its AbortSignal and does not send old URL date to DayTV', async () => {
    const controller = new AbortController()
    const { dependencies, calls } = fixture()
    await fetchKbn01InspectionSummary(query, k01, { dependencies, signal: controller.signal })
    assert.equal(calls.length, 3)
    assert.notEqual(calls[0]?.signal, controller.signal)
    assert.ok(calls.every((call) => call.signal === calls[0]?.signal))
    assert.deepEqual(calls[2]?.options, { signal: calls[0]?.signal })
    assert.equal(controller.signal.aborted, false)
  })
  for (const stage of ['k01', 'k09', 'snapshot']) {
    await test(`inspection ${stage} cannot block production indefinitely and a later call recovers`, async () => {
      const controller = new AbortController()
      const pending = deferred<any>()
      let childSignal: AbortSignal | undefined
      const { dependencies } = fixture({
        ...(stage === 'k01' ? { fetchKbn01Routes: (signal: AbortSignal | undefined) => { childSignal = signal; return pending.promise } } : {}),
        ...(stage === 'k09' ? { fetchRoutes: (signal: AbortSignal | undefined) => { childSignal = signal; return pending.promise } } : {}),
        ...(stage === 'snapshot' ? { fetchSnapshot: (_id: string, options: { signal?: AbortSignal }) => { childSignal = options.signal; return pending.promise } } : {}),
      })
      const result = await fetchKbn01InspectionSummary(query, k01,
        { dependencies, signal: controller.signal, waitBudgetMs: 5 })
      assertUnavailable(result, 'INSPECTION_TIMEOUT')
      assert.equal(controller.signal.aborted, false, 'production signal remains live')
      assert.equal(childSignal?.aborted, true, 'only the auxiliary consumer is cancelled')
      pending.resolve(stage === 'k01' ? [k01] : stage === 'k09' ? [day] : ok())
      await Promise.resolve()
      assertUnavailable(result, 'INSPECTION_TIMEOUT')
      const recovered = await fetchKbn01InspectionSummary(query, k01, { dependencies: fixture().dependencies })
      assert.deepEqual(recovered?.counts, expected)
    })
  }
  await test('inspection finishing inside the budget retains real counts without aborting production', async () => {
    const controller = new AbortController()
    const { dependencies } = fixture({ fetchSnapshot: async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      return ok()
    } })
    const result = await fetchKbn01InspectionSummary(query, k01,
      { dependencies, signal: controller.signal, waitBudgetMs: 100 })
    assert.deepEqual(result?.counts, expected)
    assert.equal(controller.signal.aborted, false)
  })
  await test('already cancelled request never starts any read', async () => {
    const controller = new AbortController()
    controller.abort()
    const { dependencies, calls } = fixture()
    await assert.rejects(fetchKbn01InspectionSummary(query, k01, { dependencies, signal: controller.signal }), { name: 'AbortError' })
    assert.equal(calls.length, 0)
  })
  for (const stage of ['k01', 'k09', 'snapshot']) {
    await test(`cancellation during ${stage} rejects immediately and late completion cannot return old line`, async () => {
      const controller = new AbortController()
      const pending = deferred<any>()
      let reached = false
      const { dependencies } = fixture({
        ...(stage === 'k01' ? { fetchKbn01Routes: () => { reached = true; return pending.promise } } : {}),
        ...(stage === 'k09' ? { fetchRoutes: () => { reached = true; return pending.promise } } : {}),
        ...(stage === 'snapshot' ? { fetchSnapshot: () => { reached = true; return pending.promise } } : {}),
      })
      const checked = assert.rejects(fetchKbn01InspectionSummary(query, k01, { dependencies, signal: controller.signal }), { name: 'AbortError' })
      await until(() => reached)
      controller.abort()
      await checked
      pending.resolve(stage === 'k01' ? [k01] : stage === 'k09' ? [day] : ok())
      await Promise.resolve()
    })
    await test(`auth namespace switch during ${stage} rejects the prior session`, async () => {
      let session = 'A'
      const { dependencies } = fixture({
        getCacheNamespace: () => session,
        ...(stage === 'k01' ? { fetchKbn01Routes: async () => { session = 'B'; return [k01] } } : {}),
        ...(stage === 'k09' ? { fetchRoutes: async () => { session = 'B'; return [day] } } : {}),
        ...(stage === 'snapshot' ? { fetchSnapshot: async () => { session = 'B'; return ok() } } : {}),
      })
      await assert.rejects(fetchKbn01InspectionSummary(query, k01, { dependencies }), { name: 'AbortError' })
    })
  }
  await test('shared client cancellation result is not converted to unavailable success', async () => {
    const { dependencies } = fixture({ fetchSnapshot: async () => ({ status: 0, data: null, error: { code: 'LOAD_CANCELLED', message: 'cancelled' } }) })
    await assert.rejects(fetchKbn01InspectionSummary(query, k01, { dependencies }), { name: 'AbortError' })
  })
  await test('production shared ETag cache reuses payload per department and clears across auth sessions', async () => {
    owner('inspection-development-A')
    clearDashboardRouteCache()
    const other = { ...k01, routeId: 'development-k01-next', sscode: '33PL6' }
    primeKbn01RoutesCache([k01, other])
    const seen: Array<{ url: string; etag: unknown }> = []
    httpClient.defaults.adapter = async (config) => {
      const url = config.url ?? ''
      const etag = config.headers.get('If-None-Match')
      seen.push({ url, etag })
      if (url.endsWith('/routes')) return respond(config, [day])
      assert.ok(url.endsWith('/snapshot'))
      assert.ok(!url.includes('?'))
      return respond(config, etag ? null : payload(), etag ? 304 : 200, { ETag: '"shared-development"' })
    }
    assert.deepEqual((await fetchKbn01InspectionSummary(query, k01))?.counts, expected)
    const next = await fetchKbn01InspectionSummary({ ...query, routeId: other.routeId, line: other.sscode }, other)
    assert.equal(next?.notModified, true)
    assert.deepEqual(next?.counts, { equipmentCount: 2, inspectedCount: 2, reviewedCount: 1, completedCount: 0 })
    assert.equal(seen.filter((call) => call.url.endsWith('/routes')).length, 1)
    assert.equal(seen.at(-1)?.etag, '"shared-development"')
    owner('inspection-development-B')
    primeKbn01RoutesCache([k01])
    await fetchKbn01InspectionSummary(query, k01)
    assert.equal(seen.filter((call) => call.url.endsWith('/routes')).length, 2)
    assert.equal(seen.at(-1)?.etag, undefined)
  })
  await test('production transport 403 and 202 cannot reuse old counts', async () => {
    primeKbn01RoutesCache([k01])
    for (const status of [403, 202]) {
      httpClient.defaults.adapter = async (config) => {
        const response = respond(config, { code: status === 202 ? 'DATA_WARMING_UP' : 'ACCESS_DENIED', message: 'development unavailable' }, status,
          { 'Retry-After': '2' })
        throw new AxiosError('development error', 'ERR_BAD_RESPONSE', config, undefined, response)
      }
      const value = await fetchKbn01InspectionSummary(query, k01)
      assert.equal(value?.state, status === 202 ? 'warming' : 'unavailable')
      assert.equal(value?.counts, null)
    }
  })
  await test('K01 main data remains successful when inspection is denied; HMI/false skip K09', async () => {
    owner('inspection-main-development')
    const mainSnapshot = {
      snapshotVersion: 'development-k01-version', generatedAt: '2026-10-15T00:00:05Z',
      components: {
        workOrderSnapshot: { bizDate: '2026-10-15', projectCode: 'development-model', moDetails: [] },
        processMetrics: { rows: [], yieldRows: [] }, hourlyTrend: { rows: [] },
        defectRanking: { rows: [] }, esdStatus: { machinePoints: [] },
      },
    }
    httpClient.defaults.adapter = async (config) => {
      assert.ok(config.url?.includes('/v1/kbn01/snapshots/'))
      return respond(config, mainSnapshot)
    }
    for (const patch of [{}, { lineBoardVariant: 'HMI' as const }, { showDeploymentPoint: false }]) {
      let snapshotCalls = 0
      const { dependencies } = fixture({ fetchSnapshot: async () => {
        snapshotCalls += 1
        return { status: 403, data: null, error: { code: 'ACCESS_DENIED', message: 'development denied' } }
      } })
      const value = await fetchSmtProductionData({ ...query, ...patch }, { inspectionDependencies: dependencies })
      assert.equal(value.snapshotVersion, mainSnapshot.snapshotVersion)
      assert.equal(value.meta.source, 'api')
      assert.equal(value.meta.degraded, false)
      assert.equal(value.regions.a2.model, 'development-model')
      if (Object.keys(patch).length === 0) {
        assertUnavailable(value.inspection)
        assert.equal(snapshotCalls, 1)
      } else {
        assert.equal(value.inspection, undefined)
        assert.equal(snapshotCalls, 0)
      }
    }
  })
  await test('real renderer computed keeps mock rows, zero values, unavailable dashes, and guards a switched route', async () => {
    const source = readFileSync(new URL('../src/features/smt-production/ProductionDashboardRenderer.vue', import.meta.url), 'utf8')
    const start = source.indexOf('const deploymentPointSummary =')
    const end = source.indexOf('\nfunction toFiniteNumber', start)
    assert.ok(start >= 0 && end > start)
    const evaluate = new Function('props', 'computed', 'isKbn01InspectionForQuery', `${source.slice(start, end).replace(/\bas const\b/, '')}\nreturn deploymentPointSummary.value`)
    const { dependencies } = fixture()
    const inspection = await fetchKbn01InspectionSummary(query, k01, { dependencies })
    const rows = (summary: unknown, context = query, sourceKind = 'api') => evaluate(
      { response: { inspection: summary, meta: { source: sourceKind } }, routeContext: context },
      (fn: () => unknown) => ({ value: fn() }),
      isKbn01InspectionForQuery,
    )
    assert.deepEqual(rows(inspection), [{ deployment: 5, required: 4, configured: 2, unconfigured: 1 }])
    assert.deepEqual(rows({ ...inspection, state: 'empty', counts: zero }), [{ deployment: 0, required: 0, configured: 0, unconfigured: 0 }])
    const dashes = [{ deployment: '—', required: '—', configured: '—', unconfigured: '—' }]
    assert.deepEqual(rows(undefined), dashes)
    assert.deepEqual(rows({ ...inspection, state: 'warming', counts: null }), dashes)
    assert.deepEqual(rows(inspection, { ...query, line: '33PL6' }), dashes)
    assert.deepEqual(rows(inspection, { ...query, routeId: 'different-account-same-line' }), dashes)
    for (const patch of [
      { processSection: '组装' }, { workshop: 'another-workshop' }, { base: '南昌' },
      { department: 'another-department' }, { majorLine: 'another-major-line' },
      { lineBoardVariant: 'HMI' as const }, { showDeploymentPoint: false },
    ]) assert.deepEqual(rows(inspection, { ...query, ...patch }), dashes)
    assert.deepEqual(rows({ ...inspection, selection: undefined }), dashes)
    assert.deepEqual(rows(inspection, { ...query, date: '2026-10-14' }), rows(inspection), 'current-day inspection ignores URL history date')
    const mockRows = rows({
      state: 'ready',
      counts: { equipmentCount: 30, inspectedCount: 28, reviewedCount: 26, completedCount: 25 },
      kbn01RouteId: query.routeId,
      factoryCode: query.base,
      sourceSystemCode: query.department,
      line: query.line,
      selection: query,
      window: 'SOURCE_CURRENT_DAY',
    }, query, 'mock')
    assert.equal(mockRows.length, 1)
    assert.deepEqual(mockRows[0], { deployment: 30, required: 28, configured: 26, unconfigured: 25 })
  })
} finally {
  httpClient.defaults.adapter = originalAdapter
}

console.log(`\n${passed} KBN-01 inspection development checks passed; real-data acceptance remains a separate coordinator task.`)
