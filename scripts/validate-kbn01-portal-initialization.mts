import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { effectScope, ref, watch } from 'vue'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { httpClient } from '../src/utils/request.ts'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '../src/security/authCacheSession.ts'
import { fetchKbn01Routes, invalidateKbn01RoutesCache } from '../src/api/kbn01.ts'
import { clearKbn01PortalCatalog, loadRestoredKbn01PortalCascadeOptions } from '../src/api/kbn01PortalFilters.ts'
import {
  clearKbn01CascadeDiscoveryCache, fetchKbn01Bases, fetchKbn01Departments,
  resolveKbn01BaseCode, resolveKbn01CascadeDepartmentBigsscode,
} from '../src/api/kbn01CascadeDiscovery.ts'
import {
  fetchLineDashboardGeneralRoutes, getLineDashboardGeneralProcessSections, getLineDashboardGeneralWorkshopSections,
  resolveLineDashboardGeneralProcessSection,
  usesLineDashboardGeneralProcessSections,
} from '../src/api/lineDashboardGeneralRoutes.ts'
import {
  buildSmtRouteCascadeIndex, collectProcessSectionsFromRoutes, querySmtCascadeOptions,
  entryMatchesKeys, hasScopedMesProcessSection, pickAutoProcessSection,
} from '../src/api/smtRouteCascadeIndex.ts'
import {
  findAuthorizedSmtKbn01Route, isKbn01SmtPortalDashboardCode, resolveSmtDepartmentBigsscode,
} from '../src/api/smtPortalFilters.ts'
import { copyRecord } from '../src/utils/plainRecord.ts'
import { normalizeKbn01RouteValue } from '../src/utils/smtRouteMetadata.ts'
import { toUnifiedAccountSetLabel } from '../src/api/accountSetCatalog.ts'
import { formatUserFacingFilterError, toUserFacingFilterError } from '../src/utils/userFacingError.ts'
import type { Kbn01RouteOption } from '../src/types/kbn01.ts'

// Execute the actual Portal functions and cancellation watch against the real
// API/cache modules. Only the transport and unrelated UI dependencies are replaced.
const portal = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
let script = portal.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]!
// Optional in-memory mutations give the coordinator a falsification check
// without editing shared source or creating a browser/test artifact.
const mutation = process.env.KBN01_PORTAL_MUTATION
if (mutation) {
  const mutations: Record<string, [string, string]> = {
    'duplicate-routes': [
      'let result = await fetchKbn01Routes(scopedBigsscode ? { bigsscode: scopedBigsscode } : {})',
      'void fetchLineDashboardGeneralRoutes().catch(() => undefined); let result = await fetchKbn01Routes(scopedBigsscode ? { bigsscode: scopedBigsscode } : {})',
    ],
    'stale-finally': [
      'if (requestId === smtCascadeRequestId && tracksFilterLoading)', 'if (tracksFilterLoading)',
    ],
    'section-fields': [
      'lineDashboardGeneralRoutes.value = routes.map((route) => ({ ...route }))',
      'lineDashboardGeneralRoutes.value = routes.map((route) => ({ routeId: route.routeId, sscode: route.sscode }))',
    ],
    'swallow-catalog': [
      'if (result.failures.length > 0) throw result.failures[0]', 'void result.failures',
    ],
  }
  const replacement = mutations[mutation]
  assert.ok(replacement, `unknown mutation: ${mutation}`)
  assert.ok(script.includes(replacement[0]), `mutation target missing: ${mutation}`)
  script = script.replace(replacement[0], replacement[1])
}
const source = ts.createSourceFile('Portal.ts', script, ts.ScriptTarget.Latest, true)
const functionNames = new Set([
  'initSmtCascade', 'ensureLineDashboardGeneralRoutes', 'autoSelectLineDashboardGeneralProcessSection',
  'invalidateSmtCascadeInitialization', 'clearSmtRouteMetadata', 'restoreSmtOracleCascadeFilters',
  'refreshSmtCascadeOptions', 'pruneInvalidSmtCascadeSelections', 'resolveSmtOracleBackedOptions',
  'getAuthorizedApiProcessSections', 'buildSmtRouteMetaErrorMessage', 'clearFilterOptionsError',
  'restoreFilterPanelOptions', 'restoreFilterPanelOptionsInternal', 'isSmtLineDashboard',
  'isHmiLineDashboard',
  'ensureSmtHmiWorkshops', 'loadSmtHmiWorkshops', 'clearSmtHmiWorkshops',
  'selectedHmiWorkshop', 'hmiWorkshopLines', 'hmiRoutableLineSet',
  'resolveHmiWorkshopProcessSection', 'resolveHmiBigsscodeFromRoutes',
  // 逐级（基地 → 账套）初始化与逐级累积。
  'initSmtStepwiseCascade', 'completeSmtCascadeInitialization', 'loadSmtStepwiseDepartments',
  'isSmtStepwiseCascade', 'resolveSmtStepwiseBigsscode', 'resolveSmtFallbackFetchBigsscode',
  'mergeSmtScopedRoutes',
])
const variableNames = new Set([
  'HMI_LINE_DASHBOARD_CODES',
  'HMI_WORKSHOP_PROCESS_SECTIONS', 'smtHmiWorkshops', 'smtHmiWorkshopScopeKey', 'smtHmiWorkshopRequestId',
  'smtHmiWorkshopRetryTimer',
  'SMT_LINE_DASHBOARD_CODES', 'smtCascadeRequestId', 'smtCascadePanelEpoch', 'smtCascadeLoadingDashboardCode',
  'smtOracleCascadeRequestId', 'lineDashboardGeneralRoutesPromise', 'lineDashboardGeneralRoutesScope',
  'cachedAuthorizedProcessSections',
  'pruningSmtCascadeSelections', 'smtCascadeUserChangedKeys', 'removeLineProcessSectionCacheListener',
  'smtStepwiseBases', 'smtStepwiseDepartments', 'smtStepwiseScopedRouteKeys',
])
const functions = source.statements.filter((node) => ts.isFunctionDeclaration(node)
  && node.name && functionNames.has(node.name.text))
const variables = source.statements.filter((node) => ts.isVariableStatement(node)
  && node.declarationList.declarations.some((declaration) => ts.isIdentifier(declaration.name)
    && variableNames.has(declaration.name.text)))
assert.equal(functions.length, functionNames.size)
assert.equal(variables.length, variableNames.size)
const cancellationWatch = source.statements.find((node) => ts.isExpressionStatement(node)
  && node.getText(source).startsWith('watch(')
  && node.getText(source).includes('() => [selectedDashboard.value?.code, showFilterPanel.value] as const'))
assert.ok(cancellationWatch)
function assertUnmountCleanup(ast: ts.SourceFile): ts.Block {
  const hooks = ast.statements.flatMap((node) => {
    if (!ts.isExpressionStatement(node) || !ts.isCallExpression(node.expression)) return []
    const call = node.expression
    return ts.isIdentifier(call.expression) && call.expression.text === 'onUnmounted' ? [call] : []
  })
  assert.equal(hooks.length, 1, 'Portal must register one unmount cleanup callback')
  const callback = hooks[0]!.arguments[0]
  assert.ok(callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)))
  assert.ok(!callback.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword),
    'the unmount cleanup prefix must not be deferred')
  assert.ok(ts.isBlock(callback.body), 'unmount cleanup must execute a block synchronously')
  const statements = callback.body.statements
  const refWrite = (name: string, valueMatches: (value: ts.Expression) => boolean) =>
    statements.findIndex((statement) => {
      if (!ts.isExpressionStatement(statement) || !ts.isBinaryExpression(statement.expression)) return false
      const { left, operatorToken, right } = statement.expression
      return operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(left)
        && ts.isIdentifier(left.expression) && left.expression.text === name && left.name.text === 'value'
        && valueMatches(right)
    })
  const clearSnapshot = refWrite('filterPanelOpenSnapshot', (value) =>
    ts.isObjectLiteralExpression(value) && value.properties.length === 0)
  const closePanel = refWrite('showFilterPanel', (value) => value.kind === ts.SyntaxKind.FalseKeyword)
  const invalidate = statements.findIndex((statement) => ts.isExpressionStatement(statement)
    && ts.isCallExpression(statement.expression) && ts.isIdentifier(statement.expression.expression)
    && statement.expression.expression.text === 'invalidateSmtCascadeInitialization'
    && statement.expression.arguments.length === 0)
  assert.ok(clearSnapshot >= 0, 'unmount must clear the open-panel snapshot')
  assert.ok(closePanel > clearSnapshot, 'unmount must close the panel after clearing its snapshot')
  assert.ok(invalidate > closePanel, 'unmount must invalidate the SMT cascade after closing the panel')
  assert.ok(statements.slice(0, invalidate).every(ts.isExpressionStatement),
    'the unmount cleanup prefix must execute directly without an earlier return or branch')
  return callback.body
}
const unmountBody = assertUnmountCleanup(source).getText(source)
for (const body of [
  unmountBody.replace('showFilterPanel.value = false', 'showFilterPanel.value = true'),
  unmountBody.replace('invalidateSmtCascadeInitialization()', '// invalidateSmtCascadeInitialization()'),
  unmountBody.replace('showFilterPanel.value = false\n  invalidateSmtCascadeInitialization()',
    'invalidateSmtCascadeInitialization()\n  showFilterPanel.value = false'),
  unmountBody.replace('{', '{ return;'),
]) {
  assert.notEqual(body, unmountBody, 'the unmount mutation must alter the actual callback')
  const altered = ts.createSourceFile('Portal-unmount.ts', `onUnmounted(() => ${body})`, ts.ScriptTarget.Latest, true)
  assert.throws(() => assertUnmountCleanup(altered), 'invalid cleanup order must fail the AST guard')
}
console.log('PASS actual unmount closes the panel before SMT invalidation; four invalid callbacks rejected')
const program = ts.transpileModule([
  ...variables.map((node) => node.getText(source)),
  ...functions.map((node) => node.getText(source)),
  cancellationWatch.getText(source),
  'globalThis.disposeK01 = removeLineProcessSectionCacheListener;',
].join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText

const values = {
  base: '惠州', department: 'LCT_MESPROD', majorLine: '制造一部',
  workshop: '二期二楼组装车间', line: 'NEW-LINE', processSection: '',
}
const routes: Kbn01RouteOption[] = [
  {
    routeId: 'k01-parent-A', factoryCode: 'HZ', bigsscode: 'LCT_MESPROD',
    sourceSystemCode: 'MES_ORACLE_HZ_MD1', paramAlias: '制造一部', segcode: 'FA2',
    segDesc: values.workshop, sscode: values.line, kanbanType: 'ZZ', esdApplicable: false,
    processSectionCode: '3', processSectionName: '组装',
  },
  {
    routeId: 'k01-parent-B', factoryCode: 'NC', bigsscode: 'LCT_NC_A',
    paramAlias: '制造二部', segcode: 'OTHER', segDesc: '另一个车间',
    sscode: values.line, kanbanType: 'BZ', esdApplicable: false,
    processSectionCode: '6', processSectionName: '包装',
  },
]
const bigLines = [{ paramCode: 'A', paramAlias: values.majorLine }, { paramCode: 'B', paramAlias: '目录额外大线' }]
const workshops = [{ segcode: 'FA2', segdesc: values.workshop }, { segcode: 'EXTRA', segdesc: '目录额外车间' }]
const lines = [{ sscode: values.line }, { sscode: 'UNROUTED-LINE' }]
const catalog = {
  bigLines,
  workshopsByAlias: [
    { paramAlias: values.majorLine, options: workshops },
    { paramAlias: '目录额外大线', options: [] },
  ],
  linesBySegcode: [
    { segcode: 'FA2', options: lines },
    { segcode: 'EXTRA', options: [] },
  ],
}
/**
 * 逐级（补强后）的 filter-catalog：lines 层级带 routeId / kanbanType / processSectionCode。
 * 别名 / 车间 / 线体三级的完整性约束与 `catalog` 相同。
 */
const stepwiseCatalog = {
  bigLines,
  workshopsByAlias: [
    { paramAlias: values.majorLine, options: workshops },
    { paramAlias: '目录额外大线', options: [] },
  ],
  linesBySegcode: [
    {
      segcode: 'FA2',
      options: [
        {
          sscode: values.line, routeId: 'k01-stepwise-zz', kanbanType: 'ZZ',
          processSectionCode: '3', processSectionName: '组装',
        },
        { sscode: 'UNROUTED-LINE' },
      ],
    },
    { segcode: 'EXTRA', options: [] },
  ],
}
type Pending = {
  config: InternalAxiosRequestConfig
  resolve: (response: AxiosResponse) => void
  reject: (error: unknown) => void
}
const originalAdapter = httpClient.defaults.adapter
const originalNow = Date.now
let now = originalNow()
Date.now = () => now
let requests: Pending[] = []
/**
 * 逐级端点（`/bases`、`/bases/{base}/departments`）默认按「老后端未部署」处理：
 * 立即 404，让初始化回落到既有的全量清单路径。`stepwiseResponses` 打开时改为手动应答。
 */
let stepwiseEndpointsLive = false
/**
 * 预热态（202）会被有界轮询**反复重取同一个 URL**；测试里让匹配到的 URL 自动回 202，
 * 并把时钟推进 25s（预算用的是真实时钟，而本用例冻结了 Date.now）。
 */
let autoRespondWarming: ((url: string) => boolean) | null = null
function isStepwiseEndpoint(url: string): boolean {
  return url.endsWith('/v1/kbn01/bases') || /\/v1\/kbn01\/bases\/[^/]+\/departments$/.test(url)
}
httpClient.defaults.adapter = (config) => new Promise((resolve, reject) => {
  const url = config.url ?? ''
  if (!stepwiseEndpointsLive && isStepwiseEndpoint(url)) {
    reject(new AxiosError('Not Found', 'ERR_BAD_REQUEST', config, undefined, {
      data: { code: 'NOT_FOUND', message: 'not deployed' }, status: 404, statusText: '404',
      headers: {}, config,
    }))
    return
  }
  requests.push({ config, resolve, reject })
  if (autoRespondWarming?.(url)) {
    now += 25_000
    resolve({
      data: { code: 'DATA_WARMING_UP', data: null }, status: 202, statusText: '202',
      headers: {}, config,
    })
  }
})
function respond(request: Pending, data: unknown, status = 200): void {
  request.resolve({ data, status, statusText: String(status), headers: {}, config: request.config })
}
function fail(request: Pending, status: number): void {
  const response = {
    data: { code: 'DATA_TEMPORARILY_UNAVAILABLE' }, status, statusText: String(status),
    headers: { 'retry-after': '2' }, config: request.config,
  }
  request.reject(new AxiosError('Unavailable', 'ERR_BAD_RESPONSE', request.config, undefined, response))
}
async function until(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  assert.fail('expected transport/state transition did not occur')
}
function owner(name: string): void {
  localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ token: name, cacheSessionId: name }))
  getAuthCacheNamespace()
}
function harness(code = 'smt_production_achievement', initialValues = values) {
  const state = {
    selectedDashboard: ref({ code }), showFilterPanel: ref(true), filterValues: ref({ ...initialValues }),
    authorizedSmtRoutes: ref<Kbn01RouteOption[]>([]), smtRouteCascadeIndex: ref(null),
    lineDashboardGeneralRoutes: ref([]), smtCascadeOptions: ref({}),
    smtOracleCascade: ref({ majorLines: [], workshops: [], lines: [] }), smtOracleCascadeLoading: ref(0),
    filterOptionsLoading: ref<Record<string, boolean>>({}), filterOptionsError: ref<Record<string, string>>({}),
    filterPanelInitInflight: new Map(),
    getAuthCacheNamespace, onAuthCacheSessionChange, copyRecord, normalizeKbn01RouteValue, watch, ref,
    toUnifiedAccountSetLabel,
    fetchKbn01Routes, fetchLineDashboardGeneralRoutes, loadRestoredKbn01PortalCascadeOptions,
    fetchKbn01Bases, fetchKbn01Departments, resolveKbn01BaseCode, resolveKbn01CascadeDepartmentBigsscode,
    resolveSmtDepartmentBigsscode,
    usesLineDashboardGeneralProcessSections, getLineDashboardGeneralProcessSections, getLineDashboardGeneralWorkshopSections,
    resolveLineDashboardGeneralProcessSection, buildSmtRouteCascadeIndex, querySmtCascadeOptions,
    collectProcessSectionsFromRoutes, entryMatchesKeys, hasScopedMesProcessSection, pickAutoProcessSection,
    // HMI 目录只提供工段恢复所需的边界；完整目录/补强生命周期由专用脚本覆盖。
    fetchKbn01HmiWorkshops: async () => ({ status: 200, data: [{
      segcode: 'FA2', paramCode: initialValues.workshop, processName: '组装',
      ssCodes: initialValues.line, sourceSystemCode: '',
    }], error: null }),
    loadKbn01HmiScopedRoutes: async () => [],
    // Model candidate loading has its own tests and must not add snapshot I/O here.
    smtSnapshotProjectOptions: ref({ routeId: '', options: [] }),
    resolveSmtSnapshotProjectRouteId: () => '', scheduleSmtSnapshotProjectOptions: () => {},
    resetSmtSnapshotProjectOptions: () => {},
    isKbn01SmtPortalDashboardCode, formatUserFacingFilterError, toUserFacingFilterError,
    getSmtCustomersForDashboard: () => [], queueMicrotask,
    console: { warn: () => {} },
    PRODUCTION_PROCESS_WIP_DASHBOARD_CODE: 'production_process_wip',
    BOARD_TEST_STATUS_DASHBOARD_CODE: 'board_test_status',
  }
  const scope = effectScope()
  const context = vm.createContext(state)
  scope.run(() => vm.runInContext(program, context))
  return { context, dispose: () => { context.disposeK01(); scope.stop() } }
}
function routeRequests(): Pending[] {
  return requests.filter((request) => new URL(request.config.url!, 'http://development').pathname.endsWith('/routes'))
}
function catalogRequests(): Pending[] {
  return requests.filter((request) => request.config.url?.endsWith('/filter-catalog'))
}
function loading(ctx: vm.Context): boolean {
  return ctx.filterOptionsLoading.value[ctx.selectedDashboard.value.code] === true
}
/**
 * 预热（202）按 **Retry-After 睡眠 + 真实时钟**做有界轮询；本用例把 Date.now 冻结了，
 * 两者叠加会让 20s 预算永不到期（死循环）。测试里把 `window.setTimeout` 换成
 * 「推进时钟 → 立即回调」，让预算在下一轮判定时到期，返回预热错误。
 * 返回还原函数。
 */
function settleWarmingRetries(): () => void {
  const host = globalThis as unknown as { window: { setTimeout: (handler: () => void, ms?: number) => unknown } }
  const realSetTimeout = host.window.setTimeout
  host.window.setTimeout = (handler: () => void) => {
    now += 25_000
    handler()
    return 0
  }
  return () => {
    host.window.setTimeout = realSetTimeout
  }
}

let passed = 0
async function test(name: string, run: (ctx: vm.Context) => Promise<void>, code?: string): Promise<void> {
  owner(`portal-initialization-${passed}`)
  invalidateKbn01RoutesCache()
  clearKbn01PortalCatalog()
  clearKbn01CascadeDiscoveryCache()
  stepwiseEndpointsLive = false
  requests = []
  const { context, dispose } = harness(code)
  try {
    await run(context)
    passed++
    console.log(`PASS ${name}`)
  } finally {
    dispose()
  }
}
try {
  for (const code of ['smt_production_achievement', 'line_body', 'hmi_line_dashboard']) {
    await test(`${code}: shared K01 initialization preserves metadata and account lookup boundaries`, async (ctx) => {
      const first = ctx.restoreFilterPanelOptions(code, { ...values })
      const second = ctx.restoreFilterPanelOptions(code, { ...values })
      assert.equal(loading(ctx), true)
      await until(() => routeRequests().length === 1)
      assert.equal(routeRequests()[0]!.config.url, '/v1/kbn01/routes')
      respond(routeRequests()[0]!, routes)
      await until(() => catalogRequests().length === 1)
      respond(catalogRequests()[0]!, catalog)
      await Promise.all([first, second])
      assert.equal(routeRequests().length, 1)
      assert.equal(requests.length, 2)
      assert.equal(loading(ctx), false)
      assert.equal(ctx.filterValues.value.processSection, '组装')
      assert.deepEqual([...ctx.smtCascadeOptions.value.processSections], ['组装'])
      assert.equal(ctx.authorizedSmtRoutes.value.length, routes.length)
      assert.equal(ctx.lineDashboardGeneralRoutes.value.length, routes.length)
      assert.equal(ctx.lineDashboardGeneralRoutes.value[0].processSectionCode, '3')
      assert.equal(ctx.lineDashboardGeneralRoutes.value[1].processSectionName, '包装')
      assert.ok(ctx.smtOracleCascade.value.lines.includes('UNROUTED-LINE'))
      assert.ok(ctx.smtOracleCascade.value.workshops.includes('目录额外车间'))
      assert.equal(resolveLineDashboardGeneralProcessSection(ctx.lineDashboardGeneralRoutes.value,
        { base: 'NC', line: values.line }), '包装')
      const processLookup = ctx.autoSelectLineDashboardGeneralProcessSection(code, { ...ctx.filterValues.value })
      if (code === 'smt_production_achievement') {
        await until(() => routeRequests().length === 2)
        const scoped = new URL(routeRequests()[1]!.config.url!, 'http://development')
        assert.equal(scoped.pathname, '/v1/kbn01/routes')
        assert.equal(scoped.searchParams.get('bigsscode'), values.department)
        respond(routeRequests()[1]!, [routes[0]!])
      }
      await processLookup
      const expectedReads = code === 'smt_production_achievement' ? 2 : 1
      assert.equal(routeRequests().length, expectedReads)
      if (code === 'smt_production_achievement') {
        assert.deepEqual(ctx.lineDashboardGeneralRoutes.value.map((route: Kbn01RouteOption) => route.routeId),
          ['k01-parent-A'], 'process lookup keeps only the requested account')
      }
      await ctx.autoSelectLineDashboardGeneralProcessSection(code, { ...ctx.filterValues.value })
      assert.equal(routeRequests().length, expectedReads, 'the settled account lookup is shared')
      assert.equal(ctx.filterOptionsError.value[code], undefined)
    }, code)
  }
  await test('stepwise bases/departments replace the full catalog and accumulate scoped routes', async (ctx) => {
    stepwiseEndpointsLive = true
    const pending = ctx.initSmtCascade()
    assert.equal(loading(ctx), true)
    // 第 1 级：基地清单。
    await until(() => requests.length === 1)
    assert.equal(requests[0]!.config.url, '/v1/kbn01/bases')
    respond(requests[0]!, [
      { base: 'HZ', label: '惠州' },
      { base: 'NC', label: '南昌' },
    ])
    // 第 2 级：按**基地代号**取账套（筛选值里存的是展示名）。
    await until(() => requests.length === 2)
    assert.equal(requests[1]!.config.url, '/v1/kbn01/bases/HZ/departments')
    respond(requests[1]!, [
      { departmentLabel: '惠州-制造-制造一部【二期2&3楼】', bigsscode: 'LCT_MESPROD' },
    ])
    // 账套选定后只走 filter-catalog：全量清单一次都不拉。
    await until(() => catalogRequests().length === 1)
    respond(catalogRequests()[0]!, stepwiseCatalog)
    await pending
    assert.equal(loading(ctx), false)
    assert.equal(routeRequests().length, 0)
    assert.equal(requests.length, 3)
    // 基地 / 账套两级取自逐级端点（授权路由此时是空的，证明不是从路由汇总出来的）。
    assert.deepEqual([...ctx.smtCascadeOptions.value.bases], ['惠州', '南昌'])
    assert.deepEqual([...ctx.smtCascadeOptions.value.departments], ['惠州-制造-制造一部【二期2&3楼】'])
    // lines 层级的 routeId 补强 → 累积授权路由子集 + 级联索引 + 工段回填目录。
    assert.deepEqual(
      [...ctx.authorizedSmtRoutes.value.map((route: Kbn01RouteOption) => route.routeId)],
      ['k01-stepwise-zz'],
    )
    assert.equal(ctx.smtRouteCascadeIndex.value.entries.length, 1)
    assert.equal(ctx.smtRouteCascadeIndex.value.entries[0].line, values.line)
    assert.equal(ctx.lineDashboardGeneralRoutes.value.length, 1)
    assert.equal(ctx.lineDashboardGeneralRoutes.value[0].processSectionCode, '3')
    // routeId 反查直接落在累积子集上（此前要拉全量清单）。
    assert.equal(
      findAuthorizedSmtKbn01Route(ctx.authorizedSmtRoutes.value, {
        base: values.base, department: values.department, majorLine: values.majorLine,
        workshop: values.workshop, processSection: '组装', line: values.line,
      }, true).route?.routeId,
      'k01-stepwise-zz',
    )
    assert.ok(ctx.smtOracleCascade.value.lines.includes('UNROUTED-LINE'))
    // 工段回填：线体选定后按累积的补强记录（processSectionCode/Name）自动带出。
    assert.equal(ctx.filterValues.value.processSection, '组装')
    // 再次打开面板：基地 / 账套 / filter-catalog 都在 TTL 内，不发新请求。
    await ctx.initSmtCascade()
    assert.equal(requests.length, 3)
    assert.equal(routeRequests().length, 0)
  })

  for (const status of [202, 503]) {
    await test(`routes ${status} exposes retryable failure and finishes loading without a second URL`, async (ctx) => {
      const pending = ctx.initSmtCascade()
      await until(() => requests.length === 1)
      autoRespondWarming = status === 202 ? (url) => url.endsWith('/routes') : null
      const restoreClock = status === 202 ? settleWarmingRetries() : null
      try {
        if (status === 202) respond(requests[0]!, { code: 'DATA_WARMING_UP', data: null }, status)
        else fail(requests[0]!, status)
        await assert.rejects(pending)
      } finally {
        autoRespondWarming = null
        restoreClock?.()
      }
      assert.equal(loading(ctx), false)
      assert.ok(ctx.filterOptionsError.value.smt_production_achievement)
      // 预热只会反复重取同一个 URL，不会换端点。
      assert.equal(routeRequests().length, requests.length)
      assert.equal(ctx.authorizedSmtRoutes.value.length, 0)
      const retryStart = requests.length
      const retry = ctx.initSmtCascade()
      await until(() => requests.length === retryStart + 1)
      respond(requests[retryStart]!, routes)
      await until(() => catalogRequests().length === 1)
      respond(catalogRequests()[0]!, catalog)
      await retry
      assert.equal(loading(ctx), false)
      assert.equal(ctx.filterOptionsError.value.smt_production_achievement, undefined)
    })
    await test(`filter-catalog ${status} is not swallowed as an empty complete catalog or legacy fallback`, async (ctx) => {
      const pending = ctx.initSmtCascade()
      const rejected = assert.rejects(pending)
      await until(() => requests.length === 1)
      respond(requests[0]!, routes)
      await until(() => requests.length === 2)
      autoRespondWarming = status === 202 ? (url) => url.endsWith('/filter-catalog') : null
      const restoreClock = status === 202 ? settleWarmingRetries() : null
      try {
        if (status === 202) respond(requests[1]!, { code: 'DATA_WARMING_UP', data: null }, status)
        else fail(requests[1]!, status)
        await rejected
      } finally {
        autoRespondWarming = null
        restoreClock?.()
      }
      assert.equal(loading(ctx), false)
      assert.ok(ctx.filterOptionsError.value.smt_production_achievement)
      // 预热只会反复重取 filter-catalog，不会回落到旧的分级端点。
      assert.equal(routeRequests().length, 1)
      assert.equal(catalogRequests().length, requests.length - 1)
      assert.equal(ctx.authorizedSmtRoutes.value.length, routes.length)
      assert.equal(ctx.smtOracleCascade.value.lines.length, 0)
    })
  }
  await test('404 alone uses the existing ordered legacy parent/child reads', async (ctx) => {
    const pending = ctx.initSmtCascade()
    await until(() => requests.length === 1)
    respond(requests[0]!, routes)
    await until(() => requests.length === 2)
    fail(requests[1]!, 404)
    await until(() => requests.length === 4)
    respond(requests.find((request) => request.config.url?.endsWith('/big-lines'))!, bigLines)
    respond(requests.find((request) => request.config.url?.endsWith('/workshops'))!, workshops)
    await until(() => requests.length === 5)
    respond(requests.find((request) => request.config.url?.endsWith('/lines'))!, lines)
    await pending
    assert.equal(routeRequests().length, 1)
    assert.equal(loading(ctx), false)
    assert.ok(ctx.smtOracleCascade.value.lines.includes('UNROUTED-LINE'))
  })
  await test('incomplete catalogs remain errors without legacy fallback', async (ctx) => {
    const pending = ctx.initSmtCascade()
    const rejected = assert.rejects(pending)
    await until(() => requests.length === 1)
    respond(requests[0]!, routes)
    await until(() => requests.length === 2)
    respond(requests[1]!, { bigLines })
    await rejected
    assert.equal(requests.length, 2)
    assert.equal(loading(ctx), false)
    assert.ok(ctx.filterOptionsError.value.smt_production_achievement)
  })
  await test('old initialization cannot clear loading while the new initialization restores parents', async (ctx) => {
    const first = ctx.initSmtCascade()
    const second = ctx.initSmtCascade()
    await until(() => requests.length === 1)
    respond(requests[0]!, routes)
    await until(() => catalogRequests().length === 1)
    await first
    assert.equal(loading(ctx), true)
    respond(catalogRequests()[0]!, catalog)
    await second
    assert.equal(loading(ctx), false)
    assert.equal(routeRequests().length, 1)
  })
  await test('namespace switch rejects late old routes without clearing a new owner loading state', async (ctx) => {
    const old = ctx.restoreFilterPanelOptions('smt_production_achievement', { ...values })
    await until(() => requests.length === 1)
    owner('portal-new-owner')
    assert.equal(loading(ctx), false)
    const current = ctx.restoreFilterPanelOptions('smt_production_achievement', { ...values })
    await until(() => routeRequests().length === 2)
    respond(requests[0]!, routes)
    await old
    assert.equal(loading(ctx), true)
    assert.equal(ctx.authorizedSmtRoutes.value.length, 0)
    respond(routeRequests()[1]!, [routes[0]!])
    await until(() => catalogRequests().length === 1)
    respond(catalogRequests()[0]!, catalog)
    await current
    assert.equal(loading(ctx), false)
    assert.deepEqual(ctx.authorizedSmtRoutes.value.map((route: Kbn01RouteOption) => route.routeId), ['k01-parent-A'])
  })
  await test('close/reopen starts a new panel task and old finally does not clear its loading', async (ctx) => {
    const old = ctx.restoreFilterPanelOptions('smt_production_achievement', { ...values })
    await until(() => requests.length === 1)
    ctx.showFilterPanel.value = false
    assert.equal(loading(ctx), false)
    ctx.showFilterPanel.value = true
    const current = ctx.restoreFilterPanelOptions('smt_production_achievement', { ...values })
    assert.equal(loading(ctx), true)
    respond(requests[0]!, routes)
    await until(() => catalogRequests().length === 1)
    await old
    assert.equal(loading(ctx), true)
    respond(catalogRequests()[0]!, catalog)
    await current
    assert.equal(loading(ctx), false)
    assert.equal(routeRequests().length, 1)
  })
  await test('closing during parent restore prevents late catalog publication and ends loading', async (ctx) => {
    const pending = ctx.initSmtCascade()
    await until(() => requests.length === 1)
    respond(requests[0]!, routes)
    await until(() => catalogRequests().length === 1)
    ctx.showFilterPanel.value = false
    assert.equal(loading(ctx), false)
    respond(catalogRequests()[0]!, catalog)
    await pending
    assert.equal(ctx.smtOracleCascade.value.lines.length, 0)
    assert.equal(ctx.smtOracleCascadeLoading.value, 0)
    assert.equal(ctx.filterOptionsError.value.smt_production_achievement, undefined)
  })
  await test('changing dashboard cancels K01 only and late failure leaves the other dashboard state intact', async (ctx) => {
    const pending = ctx.initSmtCascade()
    await until(() => requests.length === 1)
    ctx.filterOptionsLoading.value.zero_defect = true
    ctx.selectedDashboard.value = { code: 'zero_defect' }
    assert.equal(ctx.filterOptionsLoading.value.smt_production_achievement, false)
    fail(requests[0]!, 503)
    await pending
    assert.equal(ctx.filterOptionsLoading.value.zero_defect, true)
    assert.equal(ctx.filterOptionsError.value.smt_production_achievement, undefined)
  })
  await test('repeated panel reads preserve original 120-second cache age', async (ctx) => {
    ctx.filterValues.value.department = ''
    const first = ctx.initSmtCascade()
    await until(() => requests.length === 1)
    respond(requests[0]!, routes)
    await first
    now += 119_000
    await ctx.initSmtCascade()
    assert.equal(routeRequests().length, 1)
    now += 1_000
    await ctx.initSmtCascade()
    await until(() => routeRequests().length === 2)
    respond(routeRequests()[1]!, routes)
    await fetchKbn01Routes({ force: true })
    assert.equal(routeRequests().length, 2)
  })
  await test('session changes during process-section lookup cannot publish old metadata or clear a new promise', async (ctx) => {
    const old = ctx.ensureLineDashboardGeneralRoutes()
    const rejected = assert.rejects(old)
    await until(() => requests.length === 1)
    owner('portal-section-new-owner')
    const current = ctx.ensureLineDashboardGeneralRoutes()
    await until(() => requests.length === 2)
    respond(requests[0]!, routes)
    await rejected
    assert.equal(ctx.lineDashboardGeneralRoutes.value.length, 0)
    const shared = ctx.ensureLineDashboardGeneralRoutes()
    respond(requests[1]!, [routes[0]!])
    await Promise.all([current, shared])
    assert.equal(routeRequests().length, 2)
    assert.equal(ctx.lineDashboardGeneralRoutes.value.length, 1)
  })
  console.log(`\n${passed} Portal initialization checks passed`)
} finally {
  httpClient.defaults.adapter = originalAdapter
  Date.now = originalNow
  clearKbn01PortalCatalog()
  invalidateKbn01RoutesCache()
}
