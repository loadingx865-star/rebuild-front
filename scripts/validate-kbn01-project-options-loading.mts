import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { ref } from 'vue'
import { AxiosError, CanceledError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { httpClient } from '../src/utils/request.ts'
import { fetchKbn01Snapshot, invalidateKbn01RoutesCache } from '../src/api/kbn01.ts'
import { readKbn01SnapshotProjectOptions } from '../src/api/kbn01SnapshotProjectOptions.ts'
import { buildSmtPortalLineDashboardQuery } from '../src/api/smtPortalFilters.ts'
import { getAuthCacheNamespace } from '../src/security/authCacheSession.ts'
import type { Kbn01RouteOption, Kbn01Snapshot } from '../src/types/kbn01.ts'

// Exercise the actual Portal candidate loader and real snapshot retry/cache client.
// Only transport, time and unrelated directory rendering are controlled here.
const portal = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
const script = portal.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]!
const source = ts.createSourceFile('Portal.ts', script, ts.ScriptTarget.Latest, true)
const functions = new Set([
  'resetSmtSnapshotProjectOptions', 'resolveSmtSnapshotProjectRouteId',
  'scheduleSmtSnapshotProjectOptions', 'loadSmtSnapshotProjectOptions', 'refreshSmtCascadeOptions',
  'pruneInvalidSmtCascadeSelections',
])
const declarations = source.statements.filter((node) =>
  (ts.isFunctionDeclaration(node) && node.name && functions.has(node.name.text))
  || (ts.isVariableStatement(node) && node.declarationList.declarations.some((item) =>
    ts.isIdentifier(item.name) && (item.name.text.startsWith('smtSnapshotProjectOptions')
      || item.name.text === 'SMT_PROJECT_OPTIONS_REFRESH_MS'))))
assert.equal(declarations.filter(ts.isFunctionDeclaration).length, functions.size)
let candidateSource = declarations.map((node) => node.getText(source)).join('\n')
// In-memory mutations retain regressions for the candidate loading lifecycle.
if (process.env.KBN01_PROJECT_OPTIONS_MUTATION === 'short-warmup') {
  candidateSource = candidateSource.replace('signal: controller.signal,',
    'signal: controller.signal, maxWarmupAttempts: 3, warmupRetryMs: 1_500, maxRetryElapsedMs: 8_000,')
}
if (process.env.KBN01_PROJECT_OPTIONS_MUTATION === 'restart-pending') {
  candidateSource = candidateSource.replace('if (smtSnapshotProjectOptionsPendingRouteId === routeId) return', '')
}
if (process.env.KBN01_PROJECT_OPTIONS_MUTATION === 'old-finally') {
  const guard = /if \(requestId === smtSnapshotProjectOptionsRequestId\) \{\s*smtSnapshotProjectOptionsPendingRouteId = ''\s*\}/
  assert.match(candidateSource, guard, 'the pending cleanup must have a request owner guard')
  candidateSource = candidateSource.replace(guard, "smtSnapshotProjectOptionsPendingRouteId = ''")
}
const program = ts.transpileModule(candidateSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText

const routeId = 'kbn01-hz-mes3hzb~FA~32F13~KanBanDetail'
const values = {
  base: '惠州', department: '惠州-制造-制造一部【三期】', workshop: '三期二楼组装车间',
  line: '32F13', processSection: '组装', customer: '示例客户', date: '2026-11-03',
}
const route: Kbn01RouteOption = {
  routeId, factoryCode: 'HZ', bigsscode: 'LCT_MES3HZB', sourceSystemCode: 'MES_ORACLE_HZ_PU3L_MESZB',
  segcode: 'FA', segDesc: values.workshop, sscode: values.line, kanbanType: 'ZZ',
  paramAlias: '制造一部', processSectionCode: '3', processSectionName: '组装', esdApplicable: false,
}
const snapshot = (model: string): Kbn01Snapshot => ({
  components: { workOrderSnapshot: { generalModelName: model, customerProjectName: model } },
}) as Kbn01Snapshot

type Pending = {
  config: InternalAxiosRequestConfig
  resolve: (response: AxiosResponse) => void
  reject: (error: unknown) => void
}
const adapter = httpClient.defaults.adapter
const now = Date.now
const timer = window.setTimeout
const clearTimer = window.clearTimeout
let clock = 1_000_000
let nextTimer = 0
let timers = new Map<number, { at: number; run: () => void }>()
let requests: Pending[] = []
let onRequest: ((request: Pending) => void) | undefined
const schedule = (run: () => void, ms = 0) => {
  const id = ++nextTimer
  timers.set(id, { at: clock + ms, run })
  return id
}
const cancel = (id: number) => { timers.delete(id) }
Date.now = () => clock
window.setTimeout = schedule as typeof window.setTimeout
window.clearTimeout = cancel as typeof window.clearTimeout
httpClient.defaults.adapter = (config) => new Promise((resolve, reject) => {
  const cleanup = () => config.signal?.removeEventListener?.('abort', abort)
  const request: Pending = {
    config,
    resolve: (response) => { cleanup(); resolve(response) },
    reject: (error) => { cleanup(); reject(error) },
  }
  const abort = () => {
    const error = new CanceledError('Request canceled')
    error.config = config
    request.reject(error)
  }
  config.signal?.addEventListener?.('abort', abort, { once: true })
  if (config.signal?.aborted) { abort(); return }
  requests.push(request)
  onRequest?.(request)
})

async function flush() {
  for (let i = 0; i < 20; i++) await Promise.resolve()
  await new Promise<void>((resolve) => setImmediate(resolve))
}
async function advance(ms: number) {
  const end = clock + ms
  await flush()
  for (let i = 0; i < 2_000; i++) {
    const next = [...timers].filter(([, value]) => value.at <= end)
      .sort((left, right) => left[1].at - right[1].at)[0]
    if (!next) { clock = end; await flush(); return }
    timers.delete(next[0])
    clock = next[1].at
    next[1].run()
    await flush()
  }
  assert.fail('candidate timers failed to settle')
}
function respond(request: Pending, data: unknown, status = 200) {
  const response = { config: request.config, data, status, statusText: String(status),
    headers: { etag: '"model-options"', ...(status === 202 ? { 'retry-after': '1' } : {}) } }
  if (request.config.validateStatus && !request.config.validateStatus(status)) {
    request.reject(new AxiosError(String(status), 'ERR_BAD_RESPONSE', request.config, undefined, response))
  } else request.resolve(response)
}
function harness() {
  const state = {
    ref, getAuthCacheNamespace, fetchKbn01Snapshot, readKbn01SnapshotProjectOptions,
    pruningSmtCascadeSelections: false, queueMicrotask,
    smtCascadeUserChangedKeys: new Set(['line']), copyRecord: (value: object) => ({ ...value }),
    normalizeKbn01RouteValue: (value: string) => value.trim().toUpperCase(),
    resolveHmiWorkshopProcessSection: (name: string) => name,
    pickAutoProcessSection: (sections: string[]) => sections[0] || '',
    hasScopedMesProcessSection: () => true,
    buildSmtPortalLineDashboardQuery, Date, AbortController, setTimeout: schedule, clearTimeout: cancel,
    selectedDashboard: ref({ code: 'hmi_line_dashboard' }), showFilterPanel: ref(true),
    filterValues: ref({ ...values }), authorizedSmtRoutes: ref([route]), smtCascadePanelEpoch: 0,
    smtCascadeOptions: ref({ models: [] }), smtRouteCascadeIndex: ref(null),
    smtStepwiseBases: ref([]), smtStepwiseDepartments: ref([]), smtHmiWorkshops: ref([]),
    smtOracleCascade: ref({ majorLines: [], workshops: [], lines: [] }),
    lineDashboardGeneralRoutes: ref([]), console: { warn: () => {} },
    isSmtLineDashboard: () => true, isHmiLineDashboard: (code: string) => code === 'hmi_line_dashboard',
    usesLineDashboardGeneralProcessSections: () => false,
    getAuthorizedApiProcessSections: () => ['组装'], isSmtStepwiseCascade: () => false,
    ensureSmtHmiWorkshops: () => {}, selectedHmiWorkshop: () => undefined,
    hmiRoutableLineSet: () => new Set(['32F13']), hmiWorkshopLines: () => [],
    querySmtCascadeOptions: () => ({ bases: ['惠州'], departments: [values.department],
      majorLines: [], workshops: [values.workshop], lines: ['32F13'], processSections: ['组装'] }),
    resolveSmtOracleBackedOptions: (_oracle: string[], routes: string[]) => routes,
  }
  const context = vm.createContext(state)
  vm.runInContext(program, context)
  assert.equal(context.resolveSmtSnapshotProjectRouteId(), routeId, 'resolve original filter scope')
  return context
}
function options(context: vm.Context): string[] { return [...context.smtCascadeOptions.value.models] }
let passed = 0
async function test(name: string, run: (context: vm.Context) => Promise<void>) {
  invalidateKbn01RoutesCache()
  clock += 1_000_000
  timers = new Map()
  requests = []
  onRequest = undefined
  const context = harness()
  try {
    await run(context)
    passed++
    process.stdout.write(`PASS ${name}\n`)
  } finally {
    context.resetSmtSnapshotProjectOptions()
    await flush()
  }
}

try {
  if (process.env.KBN01_PROJECT_OPTIONS_REAL_RESPONSE === '1') {
    const realSnapshot = JSON.parse(readFileSync(0, 'utf8')) as Kbn01Snapshot
    const workOrder = realSnapshot.components?.workOrderSnapshot
    assert.equal(workOrder?.sscode, values.line, 'real response must belong to the selected line')
    assert.ok(workOrder?.customerProjectName?.trim(), 'current line must have a customer model')
    await test('first filter open fills candidates from the real response after controlled warmup', async (ctx) => {
      onRequest = (request) => respond(request, requests.length <= 5
        ? { code: 'DATA_WARMING_UP' } : realSnapshot, requests.length <= 5 ? 202 : 200)
      ctx.refreshSmtCascadeOptions()
      await advance(90_000)
      assert.ok(options(ctx).includes(workOrder!.customerProjectName!))
      assert.equal(requests.length, 6)
      process.stdout.write(`${JSON.stringify({ routeId, snapshotVersion: realSnapshot.snapshotVersion,
        generatedAt: realSnapshot.generatedAt, modelOptionsCount: options(ctx).length,
        currentCustomerModelIncluded: true, boardEntered: false,
        warmupSequence: 'controlled five 202 responses followed by real published snapshot' })}\n`)
    })
  }
  await test('the first directory response starts model loading after routes arrive', async (ctx) => {
    ctx.authorizedSmtRoutes.value = []
    ctx.refreshSmtCascadeOptions()
    await advance(200)
    assert.deepEqual(options(ctx), [])
    assert.equal(requests.length, 0, 'no guessed route before the authorized directory is ready')
    onRequest = (request) => respond(request, snapshot('P15R'))
    ctx.authorizedSmtRoutes.value = [route]
    ctx.refreshSmtCascadeOptions()
    await advance(200)
    assert.deepEqual(options(ctx), ['P15R'])
    assert.equal(requests.length, 1)
  })
  await test('first filter open warms past eight seconds and fills model choices without entering board', async (ctx) => {
    onRequest = (request) => respond(request, requests.length <= 5
      ? { code: 'DATA_WARMING_UP' } : snapshot('P15R'), requests.length <= 5 ? 202 : 200)
    ctx.refreshSmtCascadeOptions()
    await advance(90_000)
    assert.deepEqual(options(ctx), ['P15R'], `candidate requests: ${requests.length}; timers: ${timers.size}`)
    assert.equal(requests.length, 6, 'one cold read plus only the shared client warmup retries')
    assert.equal(ctx.filterValues.value.model, 'P15R', 'current production model is selected after warmup')
  })
  await test('first HMI line selection fills its process and model without a repair toggle', async (ctx) => {
    ctx.filterValues.value = { ...values, processSection: '', model: '' }
    ctx.smtRouteCascadeIndex.value = { entries: [route] }
    ctx.smtHmiWorkshops.value = [{ processName: '组装' }]
    ctx.selectedHmiWorkshop = () => ({ processName: '组装' })
    ctx.hmiWorkshopLines = () => ['32F13']
    onRequest = (request) => respond(request, snapshot('CURRENT'))
    ctx.refreshSmtCascadeOptions()
    assert.equal(ctx.filterValues.value.processSection, '组装')
    await advance(200)
    assert.equal(requests.length, 1, 'auto-filled process starts model loading in the same cascade')
    assert.equal(ctx.filterValues.value.model, 'CURRENT')
    assert.deepEqual(options(ctx), ['CURRENT'])
  })
  await test('explicit model selection survives current production auto-fill', async (ctx) => {
    ctx.filterValues.value.model = 'chosen,model'
    onRequest = (request) => respond(request, snapshot('CURRENT'))
    ctx.refreshSmtCascadeOptions()
    await advance(200)
    assert.equal(ctx.filterValues.value.model, 'chosen,model')
  })
  await test('general line selection uses the resolved project when both maintained models are empty', async (ctx) => {
    ctx.selectedDashboard.value = { code: 'smt_production_achievement' }
    onRequest = (request) => respond(request, { components: { workOrderSnapshot: {
      customerProjectName: '', generalModelName: '', projectCode: 'M498',
      productConfig: 'OLD_ALIAS,', longcheerModel: 'DHI_M498_D01_主板',
    } } })
    ctx.refreshSmtCascadeOptions()
    await advance(200)
    assert.deepEqual(options(ctx), ['M498'])
    assert.equal(ctx.filterValues.value.model, 'M498')
  })
  await test('reselecting the same line restores its cached current project without another request', async (ctx) => {
    onRequest = (request) => respond(request, snapshot('CURRENT'))
    ctx.refreshSmtCascadeOptions()
    await advance(200)
    ctx.filterValues.value = { ...values, line: '', model: '' }
    ctx.refreshSmtCascadeOptions()
    assert.deepEqual(options(ctx), [])
    ctx.filterValues.value = { ...values, model: '' }
    ctx.refreshSmtCascadeOptions()
    await advance(200)
    assert.equal(ctx.filterValues.value.model, 'CURRENT')
    assert.deepEqual(options(ctx), ['CURRENT'])
    assert.equal(requests.length, 1, 'the fresh cached route must not need another transport read')
  })
  await test('directory refreshes share the same in-flight candidate read', async (ctx) => {
    ctx.refreshSmtCascadeOptions()
    await advance(200)
    assert.equal(requests.length, 1)
    for (let i = 0; i < 10; i++) ctx.refreshSmtCascadeOptions()
    await advance(500)
    assert.equal(requests.length, 1, 'initialization must not cancel and restart its own request')
    respond(requests[0]!, snapshot('P15R'))
    await flush()
    assert.deepEqual(options(ctx), ['P15R'])
  })
  await test('a canceled previous line cannot release its successor pending read during debounce', async (ctx) => {
    ctx.refreshSmtCascadeOptions()
    await advance(200)
    const previous = requests[0]!
    const secondRoute = { ...route, sscode: '32F14', routeId: routeId.replace('32F13', '32F14') }
    ctx.authorizedSmtRoutes.value = [route, secondRoute]
    ctx.filterValues.value = { ...values, line: '32F14' }
    ctx.refreshSmtCascadeOptions()
    await flush()
    assert.equal(previous.config.signal?.aborted, true, 'transport cancels the old line before the new debounce fires')
    assert.equal(requests.length, 1, 'the next line is still waiting for its debounce')
    await advance(200)
    assert.equal(requests.length, 2)
    const current = requests[1]!
    for (let i = 0; i < 10; i++) ctx.refreshSmtCascadeOptions()
    await advance(500)
    assert.equal(requests.length, 2, 'directory refresh must not restart the new line after the old request cancels')
    assert.equal(current.config.signal?.aborted, false, 'the successor transport stays active')
    respond(current, snapshot('NEW-MODEL'))
    await flush()
    assert.deepEqual(options(ctx), ['NEW-MODEL'])
  })
  await test('a successful empty work order settles without a retry loop', async (ctx) => {
    onRequest = (request) => respond(request, snapshot(''))
    ctx.refreshSmtCascadeOptions()
    await advance(200)
    for (let i = 0; i < 10; i++) ctx.refreshSmtCascadeOptions()
    await advance(1_000)
    assert.deepEqual(options(ctx), [])
    assert.equal(requests.length, 1)
  })
  await test('conditional 304 preserves the current route model choices', async (ctx) => {
    onRequest = (request) => respond(request, requests.length === 1 ? snapshot('P15R') : null,
      requests.length === 1 ? 200 : 304)
    ctx.refreshSmtCascadeOptions()
    await advance(200)
    await advance(30_000)
    ctx.refreshSmtCascadeOptions()
    await advance(200)
    assert.equal(requests.length, 2)
    assert.equal(requests[1]!.config.headers.get('If-None-Match'), '"model-options"')
    assert.deepEqual(options(ctx), ['P15R'])
  })
  await test('an unavailable result is not cached as a successful empty model list', async (ctx) => {
    onRequest = (request) => request.reject(new AxiosError('Forbidden', 'ERR_BAD_REQUEST', request.config,
      undefined, { config: request.config, data: { code: 'FORBIDDEN' }, status: 403,
        statusText: '403', headers: {} }))
    ctx.refreshSmtCascadeOptions()
    await advance(200)
    const loaded = vm.runInContext('smtSnapshotProjectOptions.value', ctx)
    assert.equal(loaded.loadedAt, 0)
    assert.equal(loaded.routeId, '')
    assert.deepEqual(options(ctx), [])
    assert.equal(requests.length, 1, 'access denial must not trigger automatic retries')
  })
  await test('closing the panel cancels warmup and publishes no stale choices', async (ctx) => {
    onRequest = (request) => respond(request, { code: 'DATA_WARMING_UP' }, 202)
    ctx.refreshSmtCascadeOptions()
    await advance(200)
    ctx.showFilterPanel.value = false
    ctx.smtCascadePanelEpoch++
    ctx.resetSmtSnapshotProjectOptions()
    await advance(300_000)
    assert.equal(requests.length, 1)
    assert.deepEqual(options(ctx), [])
  })
  await test('switching lines rejects the old response and loads the new line', async (ctx) => {
    ctx.refreshSmtCascadeOptions()
    await advance(200)
    const secondRoute = { ...route, sscode: '32F14', routeId: routeId.replace('32F13', '32F14') }
    ctx.authorizedSmtRoutes.value = [route, secondRoute]
    ctx.filterValues.value = { ...values, line: '32F14' }
    ctx.refreshSmtCascadeOptions()
    await advance(200)
    assert.equal(requests.length, 2)
    respond(requests[0]!, snapshot('OLD-MODEL'))
    await flush()
    assert.deepEqual(options(ctx), [])
    respond(requests[1]!, snapshot('NEW-MODEL'))
    await flush()
    assert.deepEqual(options(ctx), ['NEW-MODEL'])
  })
  await test('clearing the line while loading rejects the previous model response', async (ctx) => {
    ctx.refreshSmtCascadeOptions()
    await advance(200)
    ctx.filterValues.value = { ...values, line: '' }
    ctx.refreshSmtCascadeOptions()
    respond(requests[0]!, snapshot('OLD-MODEL'))
    await flush()
    assert.deepEqual(options(ctx), [])
    assert.equal(vm.runInContext('smtSnapshotProjectOptions.value.loadedAt', ctx), 0)
  })
  process.stdout.write(`\n${passed} model candidate loading checks passed\n`)
} finally {
  httpClient.defaults.adapter = adapter
  Date.now = now
  window.setTimeout = timer
  window.clearTimeout = clearTimer
  invalidateKbn01RoutesCache()
}
