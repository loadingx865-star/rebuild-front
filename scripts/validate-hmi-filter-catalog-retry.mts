import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { ref } from 'vue'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { httpClient } from '../src/utils/request.ts'
import { clearKbn01PortalCatalog, loadKbn01HmiScopedRoutes } from '../src/api/kbn01PortalFilters.ts'
import { clearKbn01CascadeDiscoveryCache, fetchKbn01HmiWorkshops } from '../src/api/kbn01CascadeDiscovery.ts'
import { getAuthCacheNamespace } from '../src/security/authCacheSession.ts'
import { copyRecord } from '../src/utils/plainRecord.ts'
import { buildSmtRouteCascadeIndex, entryMatchesKeys } from '../src/api/smtRouteCascadeIndex.ts'
import { normalizeKbn01Routes } from '../src/utils/smtRouteMetadata.ts'
import { isKbn01SmtPortalDashboardCode } from '../src/api/smtPortalFilters.ts'
import { snapshotRetryDelayMs } from '../src/utils/dashboardSnapshotRetry.ts'

// Run the real Portal load/refresh/ensure cycle against the real directory parser/cache.
// Only HTTP and unrelated route/selection derivation are replaced.
const portal = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
const source = ts.createSourceFile('Portal.ts', portal.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]!, ts.ScriptTarget.Latest, true)
const names = new Set([
  'loadSmtHmiWorkshops', 'ensureSmtHmiWorkshops', 'clearSmtHmiWorkshops',
  'refreshSmtCascadeOptions', 'invalidateSmtCascadeInitialization',
  'isHmiLineDashboard', 'isSmtStepwiseCascade', 'resolveSmtStepwiseBigsscode',
  'selectedHmiWorkshop', 'hmiWorkshopLines', 'hmiRoutableLineSet', 'resolveSmtOracleBackedOptions',
  'mergeSmtScopedRoutes',
  'scheduleSmtCascadeRefresh',
])
const functions = source.statements.filter((node) => ts.isFunctionDeclaration(node) && node.name && names.has(node.name.text))
assert.equal(functions.length, names.size)
let candidateSource = `
let smtHmiWorkshopScopeKey = '';
let smtHmiWorkshopRequestId = 0;
let smtHmiWorkshopRetryTimer;
let smtStepwiseScopedRouteKeys = new Set(authorizedSmtRoutes.value.map(route => route.routeId));
let lineDashboardGeneralRoutesScope = null;
let cachedAuthorizedProcessSections = null;
let smtCascadeRefreshTimer;
let smtCascadeRequestId = 0;
let smtCascadePanelEpoch = 0;
let smtOracleCascadeRequestId = 0;
let lineDashboardGeneralRoutesPromise = null;
let smtCascadeLoadingDashboardCode;
${functions.map((node) => node.getText(source)).join('\n')}
`
const mutation = process.env.KBN01_HMI_CATALOG_MUTATION
if (mutation === 'no-retry') {
  assert.ok(candidateSource.includes('retryOnce = true'))
  candidateSource = candidateSource.replace('retryOnce = true', 'retryOnce = false')
} else if (mutation === 'legacy-scope') {
  const before = candidateSource
  candidateSource = candidateSource
    .replace('smtHmiWorkshopScopeKey = JSON.stringify([bigsscode, base, department, dashboardCode])',
      'smtHmiWorkshopScopeKey = bigsscode')
    .replace(/const scopeKey = JSON\.stringify\(\[\s*bigsscode, values\.base \?\? '', values\.department \?\? '', selectedDashboard\.value\?\.code,\s*\]\)/,
      'const scopeKey = bigsscode')
  assert.notEqual(candidateSource, before)
} else if (mutation === 'closed-start') {
  assert.equal(candidateSource.match(/if \(!showFilterPanel\.value\) return/g)?.length, 2)
  candidateSource = candidateSource.replaceAll('if (!showFilterPanel.value) return', '')
} else if (mutation) {
  assert.fail(`unknown mutation: ${mutation}`)
}
const program = ts.transpileModule(candidateSource,
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText

type Pending = { config: InternalAxiosRequestConfig; resolve: (response: AxiosResponse) => void; reject: (error: unknown) => void }
let requests: Pending[] = []
const adapter = httpClient.defaults.adapter
httpClient.defaults.adapter = (config) => new Promise((resolve, reject) => requests.push({ config, resolve, reject }))
const values = { base: '惠州', department: 'dep3' }
const workshop = { segcode: 'SMT3', segdesc: '三部三号楼SMT车间' }
const lines = [{ sscode: '34S01', routeId: 'dep3~SMT3~34S01~SMT', kanbanType: 'SMT', processSectionCode: '0' }]
const complete = {
  bigLines: [{ paramCode: 'HZ-MD3', paramAlias: '制造三部' }],
  workshopsByAlias: [{ paramAlias: '制造三部', options: [workshop] }],
  linesBySegcode: [{ paramAlias: '制造三部', segcode: 'SMT3', options: lines }],
}
// Minimal development structure; real metadata is supplied only through stdin below.
const packagingNames = ['二期二楼包装车间', '二期三楼包装车间']
const withPackaging = {
  ...complete,
  workshopsByAlias: [{ paramAlias: '制造三部', options: [workshop,
    { segcode: 'PK2', segdesc: packagingNames[0] },
    { segcode: 'PK3', segdesc: packagingNames[1] },
    { segcode: 'PK6', segdesc: '三期二楼包装车间' },
  ] }],
  linesBySegcode: [...complete.linesBySegcode,
    { segcode: 'PK2', options: [{ sscode: 'PACK-2', routeId: 'development-pack-2', kanbanType: 'BZ' }] },
    { segcode: 'PK3', options: [{ sscode: 'PACK-3', routeId: 'development-pack-3', kanbanType: 'BZ' }] },
    { segcode: 'PK6', options: [{ sscode: 'PACK-NO-ROUTE' }] },
  ],
}
const tick = () => new Promise<void>((resolve) => setImmediate(resolve))
let clock = 0
let timerSequence = 0
const timers = new Map<number, { at: number; run: () => void }>()
const windowTimers = {
  setTimeout(run: () => void, delay: number) {
    const id = ++timerSequence
    timers.set(id, { at: clock + delay, run })
    return id
  },
  clearTimeout(id: number) { timers.delete(id) },
}
async function advance(ms: number) {
  clock += ms
  for (const [id, timer] of [...timers]) {
    if (timer.at > clock) continue
    timers.delete(id)
    timer.run()
    await tick()
  }
}
async function until(predicate: () => boolean) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return
    await tick()
  }
  assert.fail('expected directory request')
}
function respond(request: Pending, data: unknown, status = 200) {
  request.resolve({ config: request.config, data, status, statusText: String(status), headers: {} })
}
function harness() {
  const initialRoutes = normalizeKbn01Routes([
    { routeId: 'initial-route', factoryCode: '惠州', bigsscode: 'dep3', paramAlias: '制造三部',
      segcode: 'SMT3', sscode: '34S01', kanbanType: 'SMT' },
    { routeId: 'foreign-route', factoryCode: '惠州', bigsscode: 'other-account', paramAlias: 'other',
      segcode: 'OTHER', sscode: 'PACK-NO-ROUTE', kanbanType: 'BZ' },
  ])
  const context = vm.createContext({
    ref, copyRecord, getAuthCacheNamespace, fetchKbn01HmiWorkshops, loadKbn01HmiScopedRoutes,
    selectedDashboard: ref({ code: 'hmi_line_dashboard' }), filterValues: ref({ ...values }),
    showFilterPanel: ref(true), window: windowTimers, snapshotRetryDelayMs,
    setTimeout: windowTimers.setTimeout, clearTimeout: windowTimers.clearTimeout,
    HMI_LINE_DASHBOARD_CODES: new Set(['line_body', 'hmi_line_dashboard']),
    smtHmiWorkshops: ref([]), smtStepwiseBases: ref([{ label: '惠州' }]), smtStepwiseDepartments: ref([]),
    authorizedSmtRoutes: ref(initialRoutes),
    smtRouteCascadeIndex: ref(buildSmtRouteCascadeIndex(initialRoutes)),
    lineDashboardGeneralRoutes: ref([]), entryMatchesKeys, buildSmtRouteCascadeIndex, isKbn01SmtPortalDashboardCode,
    smtCascadeOptions: ref({}), smtOracleCascade: ref({ majorLines: [], workshops: [], lines: [] }),
    smtOracleCascadeLoading: ref(0), filterOptionsLoading: ref({}),
    smtSnapshotProjectOptions: ref({ routeId: '', options: [] }),
    resolveKbn01CascadeDepartmentBigsscode: (_base: string, department: string) => department,
    toUnifiedAccountSetLabel: () => '', getAuthorizedApiProcessSections: () => [],
    querySmtCascadeOptions: () => ({ bases: [], departments: [], majorLines: [], workshops: [], lines: [], processSections: [] }),
    resolveSmtSnapshotProjectRouteId: () => '', pruneInvalidSmtCascadeSelections: () => {},
    resetSmtSnapshotProjectOptions: () => {},
    normalizeKbn01RouteValue: (value: string) => value.trim(), console: { warn: () => {} },
  })
  vm.runInContext(program, context)
  return context
}

try {
  // 真实后端（dep3）的 filter-catalog 线体组按车间成组、组上不带 paramAlias；合入源目录后
  // 这种响应是**有效目录**（见 `isFactoryFilterCatalog` 的 optional 分支与 `aliasBySegcode` 兜底），
  // 不再属于失败场景。失败重试用例因此只覆盖 503 / 202 / incomplete 三种，缺 paramAlias 的
  // 形态在循环之后按「有效目录」断言。
  for (const failure of ['503', '202', 'incomplete']) {
    clearKbn01PortalCatalog()
    clearKbn01CascadeDiscoveryCache()
    requests = []
    const ctx = harness()
    const pending = ctx.loadSmtHmiWorkshops('dep3', values)
    await until(() => requests.length === 1)
    if (failure === '503') {
      const request = requests[0]!
      request.reject(new AxiosError('Unavailable', 'ERR_BAD_RESPONSE', request.config, undefined, {
        config: request.config, data: {}, status: 503, statusText: '503', headers: {},
      }))
    } else if (failure === '202') {
      respond(requests[0]!, { code: 'DATA_WARMING_UP', data: null }, 202)
    } else if (failure === 'incomplete') {
      respond(requests[0]!, { bigLines: [] })
    }
    await pending
    await tick()
    assert.equal(requests.length, 1, `${failure}: failure must not request itself again`)
    for (let i = 0; i < 5; i++) ctx.refreshSmtCascadeOptions()
    await tick()
    assert.equal(requests.length, 1, `${failure}: option refreshes must preserve failed scope`)

    // Explicit retry/reopen invalidation allows one new request; a valid reply populates workshops.
    ctx.invalidateSmtCascadeInitialization()
    ctx.refreshSmtCascadeOptions()
    await until(() => requests.length === 2)
    respond(requests[1]!, complete)
    await until(() => ctx.smtCascadeOptions.value.workshops?.length === 1)
    await tick()
    assert.equal(ctx.smtCascadeOptions.value.workshops[0], workshop.segdesc)
    assert.equal(requests.length, 2, 'projection and scoped routes share the same successful catalog')

    ctx.filterValues.value = { ...values, department: 'dep4' }
    ctx.refreshSmtCascadeOptions()
    await until(() => requests.length === 3)
    assert.ok(requests[2]!.config.url?.includes('/factories/dep4/'))
    respond(requests[2]!, { bigLines: [], workshopsByAlias: [], linesBySegcode: [] })
    await tick()
    await tick()
    assert.equal(requests.length, 3, 'a valid empty directory must also settle')
    console.log(`PASS ${failure}: one failed request, explicit retry recovery, account switch and empty directory`)
  }

  // 真实 dep3 响应形态：车间目录存在、线体组缺少 paramAlias。合入源目录后这是有效目录，
  // 一次请求即取到车间；目录 120s TTL 内刷新/显式失效都不重复打后端；切换帐套才重新取。
  clearKbn01PortalCatalog()
  clearKbn01CascadeDiscoveryCache()
  requests = []
  const validContext = harness()
  const validPending = validContext.loadSmtHmiWorkshops('dep3', values)
  await until(() => requests.length === 1)
  respond(requests[0]!, { ...complete, linesBySegcode: [{ segcode: 'SMT3', options: lines }] })
  await validPending
  await tick()
  assert.equal(requests.length, 1, '缺 paramAlias: 有效目录只取一次')
  assert.equal(validContext.smtHmiWorkshops.value.length, 1, '缺 paramAlias 的线体组仍是有效目录')
  assert.equal(validContext.smtCascadeOptions.value.workshops[0], workshop.segdesc)

  for (let i = 0; i < 5; i++) validContext.refreshSmtCascadeOptions()
  await tick()
  assert.equal(requests.length, 1, '缺 paramAlias: 选项刷新不重复请求')

  validContext.invalidateSmtCascadeInitialization()
  validContext.refreshSmtCascadeOptions()
  await tick()
  await tick()
  assert.equal(requests.length, 1, '缺 paramAlias: 目录 TTL 内显式失效复用缓存')

  validContext.filterValues.value = { ...values, department: 'dep4' }
  validContext.refreshSmtCascadeOptions()
  await until(() => requests.length === 2)
  assert.ok(requests[1]!.config.url?.includes('/factories/dep4/'), '缺 paramAlias: 切帐套重新取目录')
  respond(requests[1]!, { bigLines: [], workshopsByAlias: [], linesBySegcode: [] })
  await tick()
  await tick()
  assert.equal(requests.length, 2, '缺 paramAlias: 有效空目录同样收敛')

  // Keep workshop choices within the selected account's routable line scope.
  // A same-named line in another account must not make this account's empty workshop selectable.
  clearKbn01PortalCatalog()
  clearKbn01CascadeDiscoveryCache()
  requests = []
  const scoped = harness()
  const scopedPending = scoped.loadSmtHmiWorkshops('dep3', values)
  await until(() => requests.length === 1)
  respond(requests[0]!, {
    ...complete,
    workshopsByAlias: [{ paramAlias: '制造三部', options: [workshop,
      { segcode: 'PK6', segdesc: '三期二楼包装车间' }] }],
    linesBySegcode: [...complete.linesBySegcode,
      { segcode: 'PK6', options: [{ sscode: 'PACK-NO-ROUTE' }] }],
  })
  await scopedPending
  await tick()
  assert.equal(scoped.smtHmiWorkshops.value.length, 2, 'source metadata remains intact')
  assert.deepEqual([...scoped.smtCascadeOptions.value.workshops], [workshop.segdesc],
    'only workshops with a routable line in the selected account are offered')
  console.log('PASS unroutable packaging workshop excluded without borrowing another account line')

  // The source directory may arrive while the scoped index still contains only an earlier workshop.
  clearKbn01PortalCatalog(); clearKbn01CascadeDiscoveryCache(); requests = []
  const waiting = harness()
  let release!: () => void
  let prepared = false
  const ready = new Promise<void>((resolve) => { release = resolve })
  waiting.loadKbn01HmiScopedRoutes = async (...args: Parameters<typeof loadKbn01HmiScopedRoutes>) => {
    const routes = await loadKbn01HmiScopedRoutes(...args)
    prepared = true
    await ready
    return routes
  }
  const waitingLoad = waiting.loadSmtHmiWorkshops('dep3', values)
  await until(() => requests.length === 1)
  respond(requests[0]!, withPackaging)
  await until(() => prepared)
  waiting.refreshSmtCascadeOptions()
  assert.deepEqual([...waiting.smtCascadeOptions.value.workshops], [workshop.segdesc])
  release(); await waitingLoad
  for (const name of packagingNames) assert.ok(waiting.smtCascadeOptions.value.workshops.includes(name))
  assert.ok(!waiting.smtCascadeOptions.value.workshops.includes('三期二楼包装车间'))
  assert.equal(requests.length, 1)
  console.log('PASS pending route index recovers both routable packaging workshops; empty PK6 stays excluded')

  // A failed supplement gets one delayed attempt without requiring a panel reopen or bypassing scope.
  clearKbn01PortalCatalog(); clearKbn01CascadeDiscoveryCache(); requests = []
  const retry = harness()
  let supplementCalls = 0
  retry.loadKbn01HmiScopedRoutes = async (...args: Parameters<typeof loadKbn01HmiScopedRoutes>) => {
    const routes = await loadKbn01HmiScopedRoutes(...args)
    if (++supplementCalls === 1) throw new Error('development supplement failure')
    return routes
  }
  const failedLoad = retry.loadSmtHmiWorkshops('dep3', values)
  await until(() => requests.length === 1); respond(requests[0]!, withPackaging); await failedLoad
  for (let i = 0; i < 5; i++) retry.refreshSmtCascadeOptions()
  assert.equal(supplementCalls, 1)
  assert.equal(timers.size, 1)
  await advance(10_000)
  await until(() => packagingNames.every((name) => retry.smtCascadeOptions.value.workshops.includes(name)))
  assert.equal(supplementCalls, 2)
  assert.equal(requests.length, 1, 'retry reuses the same successful directory cache')
  assert.equal(timers.size, 0)
  assert.ok(!retry.smtCascadeOptions.value.workshops.includes('三期二楼包装车间'))
  console.log('PASS failed route supplement recovers in one delayed attempt without repeated directory I/O')

  // The directory failure path must also recover, rather than treating the failure marker as ready.
  clearKbn01PortalCatalog(); clearKbn01CascadeDiscoveryCache(); requests = []
  const warming = harness()
  const warmingLoad = warming.loadSmtHmiWorkshops('dep3', values)
  await until(() => requests.length === 1)
  respond(requests[0]!, { code: 'DATA_WARMING_UP', data: null }, 202)
  await warmingLoad
  assert.equal(timers.size, 1)
  await advance(10_000)
  await until(() => requests.length === 2); respond(requests[1]!, withPackaging)
  await until(() => packagingNames.every((name) => warming.smtCascadeOptions.value.workshops.includes(name)))
  assert.equal(timers.size, 0)
  console.log('PASS first warming response recovers without reopening the panel')

  for (const field of ['department', 'base']) {
    clearKbn01PortalCatalog(); clearKbn01CascadeDiscoveryCache(); requests = []
    const normalized = harness()
    normalized.resolveKbn01CascadeDepartmentBigsscode = () => 'dep3'
    const pending = normalized.loadSmtHmiWorkshops('dep3', values)
    await until(() => requests.length === 1)
    normalized.filterValues.value = { ...values, [field]: field === 'department'
      ? '惠州-制造-制造一部【二期2&3楼】' : 'HZ' }
    normalized.refreshSmtCascadeOptions()
    respond(requests[0]!, withPackaging)
    await pending
    await until(() => packagingNames.every((name) => normalized.smtCascadeOptions.value.workshops.includes(name)))
    assert.equal(requests.length, 1, 'the replacement owner shares catalog I/O in the same account')
    const scoped = normalized.hmiRoutableLineSet(normalized.filterValues.value)
    assert.ok(scoped.has('PACK-2') && scoped.has('PACK-3'))
    console.log(`PASS same account ${field} label change replaces the lost owner and keeps packaging routes`)
  }

  clearKbn01PortalCatalog(); clearKbn01CascadeDiscoveryCache(); requests = []
  const bounded = harness()
  let failures = 0
  bounded.fetchKbn01HmiWorkshops = async () => {
    failures++
    return { status: 503, data: null, error: { code: 'REQUEST_FAILED', message: 'development failure' } }
  }
  await bounded.loadSmtHmiWorkshops('dep3', values)
  await advance(10_000); await tick()
  assert.equal(failures, 2)
  assert.equal(timers.size, 0)
  for (let i = 0; i < 5; i++) bounded.refreshSmtCascadeOptions()
  await advance(30_000)
  assert.equal(failures, 2, 'a failing account cannot create an unbounded refresh loop')
  console.log('PASS repeated failures stop after one background retry')

  for (const boundary of ['panel-close', 'auth-session', 'account-change']) {
    const stopped = harness()
    let namespace = 'development-session-before'
    stopped.getAuthCacheNamespace = () => namespace
    let loads = 0
    stopped.fetchKbn01HmiWorkshops = async () => {
      loads++
      return { status: 503, data: null, error: { code: 'REQUEST_FAILED', message: 'development failure' } }
    }
    await stopped.loadSmtHmiWorkshops('dep3', values)
    assert.equal(timers.size, 1)
    if (boundary === 'account-change') {
      stopped.filterValues.value = { base: '南昌', department: 'another-account' }
    } else {
      if (boundary === 'panel-close') stopped.showFilterPanel.value = false
      if (boundary === 'auth-session') namespace = 'development-session-after'
      // The real panel/auth hooks both call this invalidation function.
      stopped.invalidateSmtCascadeInitialization()
      assert.equal(timers.size, 0)
    }
    await advance(10_000)
    assert.equal(loads, 1)
    assert.equal(timers.size, 0)
    console.log(`PASS ${boundary} prevents a retired scope retry`)
  }

  clearKbn01PortalCatalog(); clearKbn01CascadeDiscoveryCache(); requests = []
  const reopened = harness()
  reopened.scheduleSmtCascadeRefresh()
  reopened.showFilterPanel.value = false
  reopened.invalidateSmtCascadeInitialization()
  await advance(80)
  const closedLoad = reopened.loadSmtHmiWorkshops('dep3', values)
  for (let i = 0; i < 5; i++) reopened.refreshSmtCascadeOptions()
  await tick()
  assert.equal(requests.length, 0, 'closed queued refreshes and direct loads cannot acquire a scope')
  await closedLoad
  assert.equal(timers.size, 0)
  reopened.showFilterPanel.value = true
  reopened.refreshSmtCascadeOptions()
  await until(() => requests.length === 1)
  respond(requests[0]!, withPackaging)
  await until(() => packagingNames.every((name) => reopened.smtCascadeOptions.value.workshops.includes(name)))
  assert.ok(!reopened.smtCascadeOptions.value.workshops.includes('三期二楼包装车间'))
  assert.equal(requests.length, 1)
  console.log('PASS a queued refresh after close cannot poison same-scope reopening')

  if (process.env.KBN01_HMI_CATALOG_REAL_RESPONSE === '1') {
    const real = JSON.parse(readFileSync(0, 'utf8'))
    clearKbn01PortalCatalog()
    clearKbn01CascadeDiscoveryCache()
    requests = []
    const actual = harness()
    actual.smtRouteCascadeIndex.value = buildSmtRouteCascadeIndex(normalizeKbn01Routes(real.routes))
    const pending = actual.loadSmtHmiWorkshops('dep3', values)
    await until(() => requests.length === 1)
    respond(requests[0]!, real.catalog)
    await pending
    await tick()
    const packaging = actual.smtHmiWorkshops.value.find((item: { paramCode: string }) =>
      item.paramCode === '三期二楼包装车间')
    assert.ok(packaging, 'real metadata must include the reported packaging workshop')
    assert.equal(actual.hmiWorkshopLines(packaging).length, 14)
    assert.ok(!actual.smtCascadeOptions.value.workshops.includes(packaging.paramCode))
    assert.ok(actual.smtCascadeOptions.value.workshops.length > 0, 'routable workshops remain available')
    console.log(JSON.stringify({ account: 'dep3', packagingSourceLines: 14,
      packagingSelectable: false, routableWorkshops: actual.smtCascadeOptions.value.workshops.length,
      sourceMetadataPreserved: true, crossAccountFallback: false }))
  }
} finally {
  timers.clear()
  clearKbn01PortalCatalog()
  clearKbn01CascadeDiscoveryCache()
  httpClient.defaults.adapter = adapter
}
