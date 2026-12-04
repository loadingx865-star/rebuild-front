import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { httpClient } from '../src/api/http.ts'
import { getAuthCacheNamespace } from '../src/security/authCacheSession.ts'
import { fetchDashboardDirectory, clearDashboardDirectoryCache } from '../src/api/dashboardDirectory.ts'
import { fetchDashboardRoutes, fetchDashboardRoutesResult, fetchDashboardSnapshot, getHttpCachedDashboardRoutes, clearDashboardRouteCache } from '../src/api/dashboardSnapshots.ts'
import {
  clearDashboardRouteCatalog,
  ensureDashboardRouteCatalog,
  fetchRealDashboardFilterOptions,
  getCachedDashboardRoutes,
  getDashboardRouteCatalogState,
} from '../src/api/dashboardFilters.ts'
import { fetchMainboardRepairWorkshops } from '../src/api/kbn16MainboardRepairDiscovery.ts'
import { getCachedMainboardRepairWorkshops } from '../src/api/kbn16MainboardRepairWorkshopCache.ts'
import { fetchSmtRepairWorkOrderWorkshops } from '../src/api/kbn17SmtRepairWorkOrderDiscovery.ts'
import { fetchCentralControlWorkshops } from '../src/api/kbn03CentralControlDiscovery.ts'
import { fetchBoardTestStatusFilterOptions, loadBoardTestStatusCascadeOptions, clearKbn15BoardTestCatalog, cascadeBoardTestStatusFilterOptions } from '../src/api/kbn15BoardTestPortal.ts'

type Pending = { config: InternalAxiosRequestConfig; resolve: (r: AxiosResponse) => void; reject: (e: unknown) => void }
const pending: Pending[] = []
const originalAdapter = httpClient.defaults.adapter
const originalNow = Date.now
let now = originalNow()
Date.now = () => now
httpClient.defaults.adapter = (config) => new Promise((resolve, reject) => pending.push({ config, resolve, reject }))
let checks = 0
function check(name: string): void { checks += 1; console.log(`PASS ${name}`) }
async function tick(): Promise<void> { await new Promise((resolve) => setTimeout(resolve, 0)) }
async function take(count = 1): Promise<Pending[]> {
  for (let i = 0; i < 50 && pending.length < count; i++) await tick()
  assert.equal(pending.length, count, 'unexpected request fanout')
  return pending.splice(0)
}
function respond(p: Pending, data: unknown, status = 200, headers: Record<string, string> = {}): void {
  p.resolve({ data, status, statusText: String(status), config: p.config, headers })
}
function owner(id: string): void {
  localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ token: id, cacheSessionId: id }))
  getAuthCacheNamespace()
}
function rejectsCode(p: Promise<unknown>, code: string): Promise<void> { return assert.rejects(p, (e: { code?: string }) => e.code === code) }
try {
  owner('loading-owner-A')
  const routesA = fetchDashboardRoutes('SMT_MAINBOARD_REPAIR')
  const routesB = fetchRealDashboardFilterOptions('motherboard_repair')
  respond((await take())[0]!, [{ routeId: 'K16_TEST_NORMAL', factoryCode: 'LCT_MESSMT', customType: 'NORMAL' }])
  assert.equal((await routesA).length, 1); await routesB
  await fetchRealDashboardFilterOptions('motherboard_repair'); assert.equal(pending.length, 0)
  check('route fetch and filter bootstrap share one authenticated request/cache')

  // Route directories participate in HTTP revalidation: a 304 keeps the cached array
  // identity, extends the fresh window, and never reparses the body. `fields=` projections
  // are separate cache identities so a summary can never satisfy a full-directory reader.
  {
    const code = 'ROUTE_ETAG_TEST'
    const firstRead = fetchDashboardRoutesResult(code)
    const firstRequest = (await take())[0]!
    assert.equal(firstRequest.config.headers.get('If-None-Match'), undefined)
    respond(firstRequest, [{ routeId: 'R1', factoryCode: 'HZ', sscode: 'L1' }], 200, { etag: 'routes-v1' })
    const firstResult = await firstRead
    const firstRoutes = firstResult.routes
    assert.equal(firstRoutes.length, 1)

    const revalidated = fetchDashboardRoutesResult(code, true)
    const conditionalRequest = (await take())[0]!
    assert.equal(conditionalRequest.config.headers.get('If-None-Match'), 'routes-v1')
    respond(conditionalRequest, null, 304)
    const revalidatedResult = await revalidated
    assert.equal(revalidatedResult.routes, firstRoutes, '304 must reuse the cached route array')
    await fetchDashboardRoutesResult(code)
    assert.equal(pending.length, 0, '304 must extend the fresh window')
    check('route directory sends If-None-Match and reuses the cached array on 304')

    const projectedRead = fetchDashboardRoutesResult(code, false, { fields: ['sscode', 'routeId'] })
    const projectedRequest = (await take())[0]!
    assert.equal(projectedRequest.config.headers.get('If-None-Match'), undefined)
    assert.match(String(projectedRequest.config.url), /\?fields=routeId,sscode$/)
    respond(projectedRequest, [{ routeId: 'R1', sscode: 'L1' }], 200, { etag: 'routes-summary-v1' })
    const projectedResult = await projectedRead
    assert.deepEqual(projectedResult.routes, [{ routeId: 'R1', sscode: 'L1' }])

    // Same field set in a different order is the same cache identity; the full directory
    // must still advertise the full body's validator, not the projection's.
    await fetchDashboardRoutesResult(code, false, { fields: ['routeId', 'sscode'] })
    assert.equal(pending.length, 0, 'field order must not split the projection cache')
    const fullAgain = fetchDashboardRoutesResult(code, true)
    const fullConditional = (await take())[0]!
    assert.equal(fullConditional.config.headers.get('If-None-Match'), 'routes-v1')
    respond(fullConditional, null, 304)
    assert.equal((await fullAgain).routes, firstRoutes)

    const projectedAgain = fetchDashboardRoutesResult(code, true, { fields: ['routeId', 'sscode'] })
    const projectedConditional = (await take())[0]!
    assert.equal(projectedConditional.config.headers.get('If-None-Match'), 'routes-summary-v1')
    respond(projectedConditional, null, 304)
    assert.equal((await projectedAgain).routes, projectedResult.routes)

    clearDashboardRouteCache(code)
    const afterClearFull = fetchDashboardRoutesResult(code)
    const afterClearProjected = fetchDashboardRoutesResult(code, false, { fields: ['routeId', 'sscode'] })
    for (const request of await take(2)) respond(request, [], 200)
    await Promise.all([afterClearFull, afterClearProjected])
    check('fields projection has an isolated route cache and ETag; clear removes every variant')
    clearDashboardRouteCache(code)
  }

  // A deployment without the optional projection must not block KBN-15 confirm.
  {
    clearDashboardRouteCatalog('BOARD_TEST_STATUS_MONITOR')
    const fallback = ensureDashboardRouteCatalog('board_test_status', false, {
      fields: ['routeId', 'sscode'],
    })
    const projected = (await take())[0]!
    assert.match(String(projected.config.url), /\?fields=routeId,sscode$/)
    respond(projected, { code: 400, message: 'unknown parameter' }, 400)
    const full = (await take())[0]!
    assert.equal(full.config.url, '/v1/dashboards/BOARD_TEST_STATUS_MONITOR/routes')
    respond(full, [{ routeId: 'K15~L1', factoryCode: 'HZ', sscode: 'L1' }], 200, {
      etag: 'k15-full-v1',
    })
    assert.equal((await fallback).length, 1)
    check('unsupported fields projection degrades to the full route directory')
    clearDashboardRouteCatalog('BOARD_TEST_STATUS_MONITOR')
  }

  // R04: a partial SYNCING route catalog must not be frozen in the upper catalog cache.
  const partialCatalog = ensureDashboardRouteCatalog('smt_paste_head_usage')
  respond((await take())[0]!, [{ routeId: 'PH_A', factoryCode: 'LCT_MES01' }], 200, {
    'x-kanban-filter-state': 'SYNCING',
  })
  assert.equal((await partialCatalog).length, 1)
  assert.equal(getDashboardRouteCatalogState('SMT_PASTE_HEAD_USAGE'), 'SYNCING')
  // Portal passes the frontend dashboard code; the state lookup must normalize to backend code.
  assert.equal(getDashboardRouteCatalogState('smt_paste_head_usage'), 'SYNCING')
  const completeCatalog = ensureDashboardRouteCatalog('smt_paste_head_usage')
  respond((await take())[0]!, [
    { routeId: 'PH_A', factoryCode: 'LCT_MES01' },
    { routeId: 'PH_B', factoryCode: 'LCT_MES02' },
  ], 200, { 'x-kanban-filter-state': 'FRESH' })
  assert.equal((await completeCatalog).length, 2)
  assert.equal(getDashboardRouteCatalogState('SMT_PASTE_HEAD_USAGE'), 'FRESH')
  assert.equal(getCachedDashboardRoutes('smt_paste_head_usage').length, 2)
  check('partial SYNCING route catalog is re-read and replaced by the complete directory')

  const first = fetchMainboardRepairWorkshops('LCT_MESSMT')
  const second = fetchMainboardRepairWorkshops('LCT_MESSMT')
  respond((await take())[0]!, [{ segcode: 'TS', segDesc: '三部SMT维修车间' }])
  assert.deepEqual(await first, await second); await fetchMainboardRepairWorkshops('LCT_MESSMT')
  assert.equal(pending.length, 0); check('K16 selected workshop lookup coalesces and reuses successful directory')
  now += 30_001
  const expired = fetchMainboardRepairWorkshops('LCT_MESSMT')
  respond((await take())[0]!, [{ segcode: 'TS', segDesc: '三部SMT维修车间' }]); await expired
  check('directory TTL expires without changing selected workshop mapping')

  const emptyA = fetchDashboardDirectory('/directory/empty')
  respond((await take())[0]!, []); assert.deepEqual(await emptyA, [])
  assert.deepEqual(await fetchDashboardDirectory('/directory/empty'), []); assert.equal(pending.length, 0)
  check('valid empty list is cached without invented options')

  const warm = fetchDashboardDirectory('/directory/warm')
  const warmCheck = rejectsCode(warm, 'DATA_WARMING_UP')
  respond((await take())[0]!, { code: 'DATA_WARMING_UP', retryAfterMillis: 2000 }, 202, { 'retry-after': '3' })
  await warmCheck
  const ready = fetchDashboardDirectory('/directory/warm'); respond((await take())[0]!, ['ready']); assert.deepEqual(await ready, ['ready'])
  check('directory 202 is typed warming and is never cached as an empty success')

  const failure = fetchDashboardDirectory('/directory/failure'); const failureCheck = rejectsCode(failure, 'ACCESS_DENIED')
  const failedRequest = (await take())[0]!
  failedRequest.reject(new AxiosError('denied', 'ERR_BAD_REQUEST', failedRequest.config, undefined, {
    data: { code: 'ACCESS_DENIED', message: 'denied' }, status: 403, statusText: '403', headers: {}, config: failedRequest.config,
  }))
  await failureCheck
  const recovered = fetchDashboardDirectory('/directory/failure'); respond((await take())[0]!, ['allowed']); await recovered
  check('permission failure is preserved and does not poison directory cache')

  const inOldScope = fetchDashboardDirectory('/directory/scope'); const oldCheck = rejectsCode(inOldScope, 'LOAD_CANCELLED')
  const oldRequest = (await take())[0]!
  owner('loading-owner-B'); respond(oldRequest, ['old-private-value']); await oldCheck
  assert.deepEqual(getCachedMainboardRepairWorkshops('LCT_MESSMT'), []); assert.deepEqual(getCachedDashboardRoutes('motherboard_repair'), [])
  const inNewScope = fetchDashboardDirectory('/directory/scope'); respond((await take())[0]!, ['new']); assert.deepEqual(await inNewScope, ['new'])
  check('changed auth owner fences inflight completion and clears decoded route/workshop caches')

  const hmiRoutes = fetchRealDashboardFilterOptions('assembly_work_order')
  respond((await take())[0]!, [{ routeId: 'HMI_ALLOWED', factoryCode: 'LCT_MESSMT', processVariant: 'SMT' }]); await hmiRoutes
  await fetchRealDashboardFilterOptions('assembly_work_order'); assert.equal(pending.length, 0)
  check('small authorized HMI route catalog is reused without forced global-count retries')

  const oldRoutes = fetchDashboardRoutes('ZERO_DEFECT'); const oldRoutesCheck = assert.rejects(oldRoutes)
  const oldRoutesRequest = (await take())[0]!; owner('loading-owner-C'); respond(oldRoutesRequest, [{ routeId: 'old' }]); await oldRoutesCheck
  assert.deepEqual(getHttpCachedDashboardRoutes('ZERO_DEFECT'), [])
  check('old route catalog cannot publish after session replacement')

  const invalidated = fetchDashboardDirectory('/directory/invalidate'); const invalidatedCheck = rejectsCode(invalidated, 'LOAD_CANCELLED')
  const invalidatedRequest = (await take())[0]!; clearDashboardDirectoryCache('/directory/invalidate')
  respond(invalidatedRequest, ['obsolete']); await invalidatedCheck
  check('manual directory invalidation fences an already running response')

  const smtRepair = fetchSmtRepairWorkOrderWorkshops('LCT_MESSMT')
  respond((await take())[0]!, [{ SEGCODE: 'TS', SEGDESC: '三部SMT维修车间' }], 200, {
    'x-kanban-filter-state': 'FRESH',
  })
  const smtRepairResult = await smtRepair
  assert.deepEqual(smtRepairResult.workshops, [{ segcode: 'TS', segDesc: '三部SMT维修车间' }])
  assert.equal(smtRepairResult.state, 'FRESH')
  check('K17 directory keeps source SEGCODE/description and its publication state')

  const general = fetchCentralControlWorkshops('LCT_MESSMT', 'zkkbsscode_longcheer')
  const hmi = fetchCentralControlWorkshops('LCT_MESSMT', 'zkkbsscode', 'CONTROL_CENTER_HMI')
  for (const r of await take(2)) respond(r, [{ paramCode: r.config.url!.includes('longcheer') ? '通用' : 'HMI' }])
  assert.equal((await general)[0]!.paramCode, '通用'); assert.equal((await hmi)[0]!.paramCode, 'HMI')
  check('K03/K14 parameter groups have independent directory cache identities')

  const initial = fetchDashboardSnapshot('WORK_ORDER_WIP_GENERAL', 'wip-route')
  respond((await take())[0]!, { rows: [1] }, 200, { etag: 'version-1' }); assert.equal((await initial).etag, 'version-1')
  const warmingSnapshot = fetchDashboardSnapshot('WORK_ORDER_WIP_GENERAL', 'wip-route')
  const warmingRequest = (await take())[0]!; assert.equal(warmingRequest.config.headers.get('If-None-Match'), 'version-1')
  respond(warmingRequest, { code: 'DATA_WARMING_UP', retryAfterMillis: 2000 }, 202, { 'retry-after': '3' })
  const warmingResult = await warmingSnapshot
  assert.equal(warmingResult.status, 202); assert.equal(warmingResult.data, null); assert.equal(warmingResult.error?.code, 'DATA_WARMING_UP'); assert.equal(warmingResult.error?.retryAfterMs, 3000)
  const unchanged = fetchDashboardSnapshot('WORK_ORDER_WIP_GENERAL', 'wip-route')
  const conditionalRequest = (await take())[0]!; assert.equal(conditionalRequest.config.headers.get('If-None-Match'), 'version-1')
  respond(conditionalRequest, null, 304)
  assert.deepEqual((await unchanged).data, { rows: [1] })
  check('K02 202 preserves warming metadata and the previous successful ETag/body for 304')

  const noCode = fetchDashboardSnapshot('SMT_MAINBOARD_REPAIR', 'new-route')
  respond((await take())[0]!, { message: 'preparing' }, 202)
  assert.equal((await noCode).error?.code, 'DATA_WARMING_UP')
  check('HTTP202 without a code still enters the warming state')

  const controller = new AbortController()
  const cancelled = fetchDashboardSnapshot('WORK_ORDER_WIP_GENERAL', 'cancelled-route', { signal: controller.signal })
  const cancelledRequest = (await take())[0]!; assert.equal(cancelledRequest.config.signal?.aborted, false)
  controller.abort(); respond(cancelledRequest, { rows: ['late'] })
  assert.equal(cancelledRequest.config.signal?.aborted, true, 'last subscriber abort reaches transport')
  assert.equal((await cancelled).error?.code, 'LOAD_CANCELLED')
  const afterCancel = fetchDashboardSnapshot('WORK_ORDER_WIP_GENERAL', 'cancelled-route')
  const afterCancelRequest = (await take())[0]!; assert.equal(afterCancelRequest.config.headers.get('If-None-Match'), undefined)
  respond(afterCancelRequest, { rows: ['current'] }); await afterCancel
  check('cancellation reaches transport and a late response cannot seed the snapshot cache')

  const subscriberA = new AbortController(); const subscriberB = new AbortController()
  const requestA = fetchDashboardSnapshot('SMT_MAINBOARD_REPAIR', 'subscribers', { signal: subscriberA.signal })
  const requestB = fetchDashboardSnapshot('SMT_MAINBOARD_REPAIR', 'subscribers', { signal: subscriberB.signal })
  // Two signal-bearing subscribers of the same route/query share one transport request.
  const subscriberRequests = await take(1)
  assert.equal(subscriberRequests[0]!.config.signal?.aborted, false)
  subscriberA.abort()
  respond(subscriberRequests[0], { rows: ['live'] })
  assert.equal((await requestA).error?.code, 'LOAD_CANCELLED'); assert.deepEqual((await requestB).data, { rows: ['live'] })
  check('aborting one snapshot subscriber leaves another subscriber active')

  clearKbn15BoardTestCatalog()
  const modesA = fetchBoardTestStatusFilterOptions(); const modesB = fetchBoardTestStatusFilterOptions()
  respond((await take())[0]!, [{ factoryCode: 'HZ', displayName: '惠州' }]); assert.deepEqual(await modesA, await modesB)
  const factoriesA = loadBoardTestStatusCascadeOptions('base', { base: '惠州' })
  const factoriesB = loadBoardTestStatusCascadeOptions('base', { base: '惠州' })
  respond((await take())[0]!, [{ factoryCode: 'HZ', bigsscode: 'LCT_MESSMT', routeId: 'K15', displayName: '惠州SMT' }]); assert.deepEqual(await factoriesA, await factoriesB)
  check('K15 mode and same-parent cascades each issue a single request')

  const savedK15 = { base: '惠州', department: 'LCT_MESSMT', majorLine: '制造三部', workshop: '三部SMT维修车间', line: 'SMT01' }
  for (const [key, rows, expectedPath] of [
    ['department', [{ paramCode: 'MD3', paramAlias: '制造三部' }], '/big-lines'],
    ['majorLine', [{ segcode: 'TS', segdesc: '三部SMT维修车间' }], '/big-lines/%E5%88%B6%E9%80%A0%E4%B8%89%E9%83%A8/workshops'],
    ['workshop', [{ sscode: 'SMT01', routeId: 'K15~SMT01' }], '/workshops/TS/lines'],
    ['line', [{ resCode: 'RES', opCode: 'OP' }], '/lines/SMT01/station-filters'],
  ] as const) {
    const cascade = loadBoardTestStatusCascadeOptions(key, savedK15)
    const selectedRequest = (await take())[0]!
    assert.ok(selectedRequest.config.url!.endsWith(expectedPath), selectedRequest.config.url)
    respond(selectedRequest, rows); await cascade
  }
  const restoredK15 = cascadeBoardTestStatusFilterOptions(savedK15)
  assert.deepEqual(restoredK15.process, ['OP']); assert.deepEqual(restoredK15.positionResource, ['RES'])
  check('K15 dependent cascade preserves PARAMALIAS, SEGCODE, SSCODE and station opcode/resource scope')

  clearDashboardDirectoryCache('/v1/dashboards/BOARD_TEST_STATUS_MONITOR/')
  clearKbn15BoardTestCatalog()
  const resetModes = fetchBoardTestStatusFilterOptions(); respond((await take())[0]!, [{ factoryCode: 'HZ', displayName: '惠州' }]); await resetModes
  const staleK15 = loadBoardTestStatusCascadeOptions('base', { base: '惠州' })
  const staleK15Check = rejectsCode(staleK15, 'LOAD_CANCELLED'); const staleK15Request = (await take())[0]!
  clearKbn15BoardTestCatalog(); respond(staleK15Request, [{ paramCode: 'old', paramAlias: 'old' }]); await staleK15Check
  assert.deepEqual(cascadeBoardTestStatusFilterOptions().base, [])
  check('K15 explicit retry/reset rejects previous catalog writes')

  // Execute production Portal functions with deferred IO, without mounting a component.
  const portal = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
  let script = portal.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]!
  if (process.env.FILTER_LOADING_MUTATION === 'serial-zero') {
    const begin = script.indexOf('    const [workshops, segments, lines] = await Promise.all([')
    const end = script.indexOf('\n    ])', begin) + '\n    ])'.length
    assert.ok(begin >= 0)
    script = script.slice(0, begin) + '    const workshops = await fetchZeroDefectDepartments(factoryCode); const segments = await fetchZeroDefectSegments(factoryCode, workshop); const lines = await fetchZeroDefectLines(factoryCode, workshop, process)' + script.slice(end)
  }
  const source = ts.createSourceFile('Portal.ts', script, ts.ScriptTarget.Latest, true)
  function portalFunctions(names: string[], context: Record<string, unknown>): vm.Context {
    const selected = source.statements.filter((n) => ts.isFunctionDeclaration(n) && n.name && names.includes(n.name.text))
    assert.equal(selected.length, names.length)
    const code = ts.transpileModule(selected.map((n) => n.getText(source)).join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText
    const sandbox = vm.createContext({ console, ...context }); vm.runInContext(code, sandbox); return sandbox
  }
  const values = { department: 'LCT_MESSMT', workshop: '三部SMT维修车间', process: 'SMT' }
  const deferred: ((rows: string[]) => void)[] = []
  const zeroRaw = { value: {} }
  const zero = portalFunctions(['loadZeroDefectOracleCascade'], {
    getAuthCacheNamespace, selectedDashboard: { value: { code: 'zero_defect' } }, isZeroDefectFamilyDashboard: () => true,
    zeroDefectOracleRequestId: 0, getCachedDashboardRoutes: () => [], zeroDefectFactories: { value: [] },
    resolveZeroDefectFactoryCode: () => 'LCT_MESSMT', filterValues: { value: values }, zeroDefectOracleRaw: zeroRaw,
    filterOptionsMap: { value: {} }, mergeZeroDefectOracleCascade: (_r: unknown, _v: unknown, raw: unknown) => raw,
    fetchZeroDefectDepartments: () => new Promise<string[]>((resolve) => deferred.push(resolve)),
    fetchZeroDefectSegments: () => new Promise<string[]>((resolve) => deferred.push(resolve)),
    fetchZeroDefectLines: () => new Promise<string[]>((resolve) => deferred.push(resolve)),
    refreshZeroDefectFamilyRouteFilterOptions: () => undefined,
  })
  const zeroRestore = zero.loadZeroDefectOracleCascade('department', values)
  assert.equal(deferred.length, 3, 'saved zero-defect directories should start together')
  deferred.splice(0).forEach((resolve) => resolve(['real-source-option'])); await zeroRestore
  assert.deepEqual(JSON.parse(JSON.stringify(zeroRaw.value)), { workshop: ['real-source-option'], process: ['real-source-option'], line: ['real-source-option'] })
  check('actual K06 restoration starts all selected-scope directories before waiting')
  const staleZero = zero.loadZeroDefectOracleCascade('workshop', { ...values })
  ;(zero.filterValues as { value: typeof values }).value = { ...values, workshop: 'changed' }
  deferred.splice(0).forEach((resolve) => resolve(['stale'])); await staleZero
  assert.ok(!JSON.stringify(zeroRaw.value).includes('stale'))
  check('K06 rejects stale results after a workshop change within the same account')

  const centralCalls: string[] = []
  const centralResolvers: ((result?: unknown) => void)[] = []
  const centralOptions = { value: {} as Record<string, unknown> }
  const central = portalFunctions(['loadFilterOptionsInternal'], {
    getAuthCacheNamespace, isDashboardApiMode: () => true, isMockDataSource: () => false,
    PRODUCTION_PROCESS_WIP_DASHBOARD_CODE: 'production_process_wip', BOARD_TEST_STATUS_DASHBOARD_CODE: 'board_test_status',
    filterOptionsMap: centralOptions, filterOptionsLoading: { value: {} }, filterOptionsError: { value: {} },
    filterValues: { value: { accountSet: 'LCT_MESSMT' } }, clearFilterOptionsError: () => undefined,
    isPasteHeadFilterDashboard: () => false, getPasteHeadBackendCode: () => null,
    loadPasteHeadTypeCatalog: async () => true, pasteHeadDashboardCodeForBackend: () => '',
    isRouteFilterDashboard: () => false, isDashboardRouteCatalogExpired: () => false,
    isSmtSuctionNozzleDepartmentCacheExpired: () => false,
    isCentralControlFamilyDashboard: () => true, isZeroDefectFamilyDashboard: () => false,
    fetchFilterOptions: () => { centralCalls.push('routes'); return new Promise((resolve) => centralResolvers.push(resolve)) },
    loadCentralControlFactoryList: () => { centralCalls.push('factories'); return new Promise((resolve) => centralResolvers.push(resolve)) },
    loadCentralControlWorkshopCascade: () => { centralCalls.push('workshops'); return new Promise((resolve) => centralResolvers.push(resolve)) },
    resolveRouteFilterDashboardCode: (code: string) => code, isHmiWorkOrderPortalCode: () => false,
    getRealDashboardFilterOptions: () => ({ workshop: ['published'] }), copyRecord: (x: unknown) => x,
    shouldUseRouteCascadeMerge: () => false, toUserFacingFilterError: String,
  })
  const centralInit = central.loadFilterOptionsInternal('central_control')
  assert.deepEqual(centralCalls, ['routes', 'factories', 'workshops'])
  centralResolvers.forEach((resolve) => resolve({ base: ['惠州'] })); await centralInit
  assert.deepEqual(JSON.parse(JSON.stringify(centralOptions.value)), { central_control: { base: ['惠州'], workshop: ['published'] } })
  check('actual K03 initialization starts routes/factories/selected workshop together')

  let activeController: AbortController | undefined
  const portalRetry = portalFunctions(['fetchPortalSnapshotWithRetry'], {
    replacePortalSnapshotRetrySignal: () => { activeController = new AbortController(); return activeController.signal },
    portalSnapshotRetryController: undefined,
    fetchDashboardSnapshot, isSnapshotRetryable: () => true,
    snapshotRetryBudgetExpired: () => false, snapshotRetryDelayMs: () => 2000,
    DEFAULT_SNAPSHOT_RETRY_BUDGET_MS: 300_000,
    waitForPortalSnapshotRetry: async () => false,
  })
  const portalLoad = portalRetry.fetchPortalSnapshotWithRetry('WORK_ORDER_WIP_GENERAL', 'portal-cancel', () => true)
  const portalRequest = (await take())[0]!
  assert.equal(portalRequest.config.signal?.aborted, false)
  activeController!.abort()
  // 共享 in-flight 请求使用内部 signal，最后一个消费者的取消会中止传输。
  assert.equal(portalRequest.config.signal?.aborted, true)
  respond(portalRequest, { code: 'DATA_WARMING_UP' }, 202)
  assert.equal(await portalLoad, null)
  check('actual Portal retry forwards its abort signal and discards a cancelled 202')

  // N01: an expired complete catalog stays usable for synchronous resolution, while the next
  // waitable ensure refreshes it instead of being skipped by the TTL.
  const initialCatalog = ensureDashboardRouteCatalog('motherboard_repair')
  respond((await take())[0]!, [
    { routeId: 'K16_TEST_NORMAL', factoryCode: 'LCT_MESSMT', customType: 'NORMAL' },
  ])
  assert.equal((await initialCatalog).length, 1)
  const staleCatalog = getCachedDashboardRoutes('motherboard_repair')
  assert.ok(staleCatalog.length > 0)
  now += 60_001
  assert.equal(getCachedDashboardRoutes('motherboard_repair').length, staleCatalog.length)
  const refreshedCatalog = ensureDashboardRouteCatalog('motherboard_repair')
  respond((await take())[0]!, [
    { routeId: 'K16_TEST_NORMAL', factoryCode: 'LCT_MESSMT', customType: 'NORMAL' },
    { routeId: 'K16_TEST_HMI', factoryCode: 'LCT_MESSMT', customType: 'HMI' },
  ])
  assert.equal((await refreshedCatalog).length, 2)
  assert.equal(getCachedDashboardRoutes('motherboard_repair').length, 2)
  check('expired complete route catalog stays usable and the waitable refresh replaces it')

  // T04: a newer SYNCING response must replace the observed state even when the previous
  // complete rows are retained as last-known data.
  const t04First = ensureDashboardRouteCatalog('stencil_status')
  respond((await take())[0]!, [{ routeId: 'ST_A', factoryCode: 'LCT_MES01' }], 200, {
    'x-kanban-filter-state': 'FRESH',
  })
  await t04First
  now += 60_001
  const t04Sync = ensureDashboardRouteCatalog('stencil_status')
  respond((await take())[0]!, [{ routeId: 'ST_A', factoryCode: 'LCT_MES01' }], 200, {
    'x-kanban-filter-state': 'SYNCING',
  })
  await t04Sync
  assert.equal(getDashboardRouteCatalogState('stencil_status'), 'SYNCING')
  assert.equal(getCachedDashboardRoutes('stencil_status').length, 1)
  const t04Complete = ensureDashboardRouteCatalog('stencil_status', true)
  respond((await take())[0]!, [
    { routeId: 'ST_A', factoryCode: 'LCT_MES01' },
    { routeId: 'ST_B', factoryCode: 'LCT_MES02' },
  ], 200, { 'x-kanban-filter-state': 'FRESH' })
  assert.equal((await t04Complete).length, 2)
  assert.equal(getDashboardRouteCatalogState('stencil_status'), 'FRESH')
  check('new SYNCING is observed while the last complete route rows are retained')

  // T10: a permission failure during refresh must reject instead of confirming from old routes.
  now += 60_001
  const deniedRefresh = ensureDashboardRouteCatalog('stencil_status').then(
    (value) => ({ value }),
    (error: { status?: number }) => ({ error }),
  )
  const deniedRequest = (await take())[0]!
  deniedRequest.reject(new AxiosError('denied', 'ERR_BAD_RESPONSE', deniedRequest.config, undefined, {
    data: { code: 'FORBIDDEN', message: 'denied' },
    status: 403,
    statusText: '403',
    headers: {},
    config: deniedRequest.config,
  }))
  const deniedResult = await deniedRefresh
  assert.equal('error' in deniedResult ? deniedResult.error?.status : undefined, 403)
  check('403 refresh rejects instead of returning stale authorized candidates')

  for (const board of ['motherboard_repair', 'smt_repair_workorder']) {
    const calls: string[] = []
    const restore = portalFunctions(['restoreFilterPanelOptionsInternal'], {
      isSmtLineDashboard: () => false, BOARD_TEST_STATUS_DASHBOARD_CODE: 'board_test_status', PRODUCTION_PROCESS_WIP_DASHBOARD_CODE: 'production_process_wip',
      WORK_ORDER_FILTER_DASHBOARD_CODES: new Set(), isHmiWorkOrderFilterDashboard: () => false, isAssemblyLineDashboard: () => false,
      loadFilterOptions: async () => { calls.push('routes') },
      loadMainboardRepairWorkshopCascade: async () => { calls.push('selected-workshop') },
      loadSmtRepairWorkOrderWorkshopCascade: async () => { calls.push('selected-workshop') },
      restoreMainboardRepairSnapshotFilters: async () => { calls.push('snapshot') },
      restoreSmtRepairWorkOrderSnapshotFilters: async () => { calls.push('snapshot') },
    })
    await restore.restoreFilterPanelOptionsInternal(board, { base: '惠州', ...values, customerType: '所有客户' })
    assert.deepEqual(calls, ['routes', 'selected-workshop', 'snapshot'])
    check(`${board} actual restore waits only for selected workshop before snapshot`)
  }
} finally {
  httpClient.defaults.adapter = originalAdapter
  Date.now = originalNow
  clearDashboardDirectoryCache(); clearDashboardRouteCache(); localStorage.clear(); getAuthCacheNamespace()
}
console.log(`${checks} behavioral checks passed; transport substitutes are development evidence, not real-data acceptance.`)
