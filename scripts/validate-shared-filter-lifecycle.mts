import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { httpClient } from '../src/api/http.ts'
import { requestFilterOptionListReady } from '../src/api/filterOptionRequest.ts'
import {
  applyPasteHeadFilterChange, cascadePasteHeadFilterOptions,
  isSupportedPasteHeadAccountSet, pasteHeadWorkshopsFromRoutes, resolvePasteHeadAccountSetCode,
} from '../src/api/kbn10UsageMapping.ts'
import {
  clearKbn01PortalCatalog, loadKbn01TblsegWorkshops, resolveKbn01Workshop,
} from '../src/api/kbn01PortalFilters.ts'

const portal = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
const script = portal.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]!
const ast = ts.createSourceFile('Portal.ts', script, ts.ScriptTarget.Latest, true)
function install(ctx: vm.Context, names: string[]) {
  const functions = names.map(name => {
    const node = ast.statements.find(item => ts.isFunctionDeclaration(item) && item.name?.text === name)
    assert.ok(node, name)
    return node.getText(ast)
  }).join('\n')
  vm.runInContext(ts.transpileModule(functions, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, ctx)
}
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
let count = 0
async function test(name: string, run: () => Promise<void>) {
  await run(); count++; console.log(`PASS ${name}`)
}

function k10Context() {
  const rows = [{ factoryCode: 'LCT_MESSMT', departmentCode: '制造三部' }]
  const values = { base: '惠州', department: '惠州 SMT', workshop: '制造三部', dashboardType: '吸嘴看板', routeId: '' }
  const ctx = vm.createContext({
    console: { error() {} }, window, getAuthCacheNamespace: () => 'A',
    copyRecord: (value: object) => ({ ...value }), selectedDashboard: { value: { code: 'paste_head_usage' } },
    filterValues: { value: { ...values } }, filterOptionsMap: { value: {} },
    filterOptionsError: { value: {} }, filterOptionsLoading: { value: {} },
    pasteHeadDepartmentRequestId: 0, pasteHeadTypeCatalogRequestId: 0,
    pasteHeadWorkshopLoading: { value: false }, pasteHeadCatalogRevision: { value: 0 },
    getPasteHeadBackendCode: () => 'SMT_SUCTION_NOZZLE_USAGE',
    pasteHeadDashboardCodeForBackend: () => 'paste_head_usage',
    getCachedSmtSuctionNozzleDepartments: () => rows,
    getSmtSuctionNozzleDepartmentCatalogState: () => 'FRESH',
    getCachedDashboardRoutes: () => rows, getDashboardRouteCatalogState: () => 'FRESH',
    ensureDashboardRouteCatalog: async () => [], fetchSmtSuctionNozzleDepartments: async () => rows,
    fetchPasteHeadDepartments: async () => ['制造三部'],
    cascadePasteHeadFilterOptions, pasteHeadWorkshopsFromRoutes, resolvePasteHeadAccountSetCode,
    mergePasteHeadWorkshopOptions: (...lists: string[][]) => [...new Set(lists.flat())],
    clearFilterOptionsError() {}, toUserFacingFilterError: (error: Error) => error.message,
  })
  install(ctx, ['loadPasteHeadWorkshopsForAccountSet', 'loadPasteHeadTypeCatalog'])
  return ctx
}

await test('K10 target directory preserves a valid account and manufacturing department', async () => {
  const ctx = k10Context()
  await ctx.loadPasteHeadWorkshopsForAccountSet('paste_head_usage', '惠州 SMT', '吸嘴看板')
  assert.equal(ctx.filterValues.value.department, '惠州 SMT')
  assert.equal(ctx.filterValues.value.workshop, '制造三部')
  assert.equal(ctx.pasteHeadWorkshopLoading.value, false)
})
await test('K10 authoritative empty directory removes invalid descendants and ends loading', async () => {
  const ctx = k10Context()
  ctx.getCachedSmtSuctionNozzleDepartments = () => []
  await ctx.loadPasteHeadWorkshopsForAccountSet('paste_head_usage', '惠州 SMT', '吸嘴看板')
  assert.equal(ctx.filterValues.value.base, '惠州')
  assert.equal(ctx.filterValues.value.department, '')
  assert.equal(ctx.filterValues.value.workshop, '')
  assert.equal(ctx.pasteHeadWorkshopLoading.value, false)
})
await test('K10 late directory cannot clear another account or republish its candidates', async () => {
  const ctx = k10Context(), pending = deferred<unknown[]>()
  ctx.ensureDashboardRouteCatalog = () => pending.promise
  const task = ctx.loadPasteHeadWorkshopsForAccountSet('paste_head_usage', '惠州 SMT', '吸嘴看板')
  ctx.filterValues.value.department = '汽车电子'
  ctx.filterValues.value.workshop = '新制造部'
  pending.resolve([]); await task
  assert.equal(ctx.filterValues.value.department, '汽车电子')
  assert.equal(ctx.filterValues.value.workshop, '新制造部')
  assert.equal(ctx.filterOptionsMap.value.paste_head_usage.workshop.length, 0)
})
await test('K10 type switch waits for target catalog and then validates existing organization', async () => {
  const ctx = k10Context(), pending = deferred<boolean>()
  ctx.cancelPortalSnapshotRetry = ctx.cancelWorkOrderSegments = ctx.clearStaleRouteResolutionError = () => {}
  ctx.BOARD_TEST_STATUS_DASHBOARD_CODE = 'board_test_status'
  ctx.isPasteHeadFilterDashboard = () => true
  ctx.applyPasteHeadFilterChange = applyPasteHeadFilterChange
  ctx.loadPasteHeadTypeCatalog = () => pending.promise
  let reads = 0
  ctx.loadPasteHeadWorkshopsForAccountSet = async () => { reads++ }
  install(ctx, ['handlePanelUpdateFieldValue'])
  ctx.handlePanelUpdateFieldValue('dashboardType', '贴片头看板')
  assert.equal(reads, 0)
  assert.equal(ctx.filterValues.value.workshop, '制造三部')
  pending.resolve(true); await tick()
  assert.equal(reads, 1)
  assert.equal(ctx.filterOptionsLoading.value.paste_head_usage, false)
})
await test('K10 partial target catalog keeps the organization and invalidation stops its reread', async () => {
  const ctx = k10Context()
  ctx.getSmtSuctionNozzleDepartmentCatalogState = () => 'SYNCING'
  ctx.getCachedSmtSuctionNozzleDepartments = () => []
  await ctx.loadPasteHeadWorkshopsForAccountSet('paste_head_usage', '惠州 SMT', '吸嘴看板')
  assert.equal(ctx.filterValues.value.department, '惠州 SMT')
  let reads = 0
  ctx.ensureDashboardRouteCatalog = async () => { reads++ }
  ctx.window = { setTimeout: (resolve: () => void) => {
    ctx.pasteHeadTypeCatalogRequestId++; resolve(); return 1
  } }
  assert.equal(await ctx.loadPasteHeadTypeCatalog('paste_head_usage'), false)
  assert.equal(reads, 1)
})
await test('K10 reopening the same scope reloads Oracle-only departments after the old task is invalidated', async () => {
  for (const code of ['paste_head_usage', 'smt_paste_head_usage']) {
    const ctx = k10Context(), pending = deferred<string[]>()
    ctx.selectedDashboard.value.code = code
    ctx.filterValues.value.dashboardType = '贴片头看板'
    ctx.filterValues.value.workshop = '仅源目录制造部'
    ctx.getPasteHeadBackendCode = () => 'SMT_PASTE_HEAD_USAGE'
    ctx.isSmtLineDashboard = ctx.isHmiWorkOrderFilterDashboard = ctx.isAssemblyLineDashboard = () => false
    ctx.isPasteHeadFilterDashboard = () => true
    ctx.isSupportedPasteHeadAccountSet = isSupportedPasteHeadAccountSet
    ctx.WORK_ORDER_FILTER_DASHBOARD_CODES = new Set()
    ctx.BOARD_TEST_STATUS_DASHBOARD_CODE = 'board_test_status'
    ctx.PRODUCTION_PROCESS_WIP_DASHBOARD_CODE = 'production_process_wip'
    ctx.filterPanelInitInflight = new Map()
    ctx.loadFilterOptions = async () => {}
    let reads = 0
    ctx.fetchPasteHeadDepartments = () => { reads++; return pending.promise }
    install(ctx, ['restoreFilterPanelOptions', 'restoreFilterPanelOptionsInternal'])
    const values = { ...ctx.filterValues.value }
    const first = ctx.restoreFilterPanelOptions(code, values)
    await tick()
    assert.equal(reads, 1)
    ctx.pasteHeadTypeCatalogRequestId++
    ctx.pasteHeadDepartmentRequestId++
    ctx.pasteHeadWorkshopLoading.value = false
    const reopened = ctx.restoreFilterPanelOptions(code, { ...values })
    await tick()
    pending.resolve(['仅源目录制造部'])
    await Promise.all([first, reopened])
    assert.ok(ctx.filterOptionsMap.value[code].workshop.includes('仅源目录制造部'))
    assert.equal(ctx.filterValues.value.workshop, '仅源目录制造部')
  }
})

function k15Context() {
  const values = { base: '惠州', department: '帐套', majorLine: '制造部', workshop: '车间', line: 'L1' }
  const pending: ReturnType<typeof deferred<object>>[] = []
  const ctx = vm.createContext({
    console: { warn() {} }, window, getAuthCacheNamespace: () => 'A', copyRecord: (value: object) => ({ ...value }),
    BOARD_TEST_STATUS_DASHBOARD_CODE: 'board_test_status', selectedDashboard: { value: { code: 'board_test_status' } },
    filterValues: { value: values }, filterOptionsMap: { value: {} }, filterOptionsError: { value: {} },
    boardTestStatusCascadeRequestId: 0, boardTestStatusPanelEpoch: 0,
    boardTestStatusCascadeLoading: { value: false }, boardTestStatusStationHint: { value: '' },
    boardTestStatusWarmingScope: '', boardTestStatusWarmingRetryTimer: undefined,
    resolveBoardTestStatusPositionResourceOptions: () => [], resolveBoardTestStatusProcessOptions: () => [],
    getBoardTestStatusStationFilterState: () => 'FRESH', isBoardTestStatusLevelResolved: () => true,
    loadBoardTestStatusCascadeOptions: () => { const item = deferred<object>(); pending.push(item); return item.promise },
    toUserFacingFilterError: (error: Error) => error.message,
  })
  install(ctx, ['boardTestStatusCascadeScopeKey', 'cancelBoardTestStatusWarmingRetry',
    'resetBoardTestStatusHint', 'invalidateBoardTestStatusPanelRequests',
    'boardTestStatusStationHintFor', 'loadBoardTestStatusCascade', 'restoreBoardTestStatusFilters'])
  return { ctx, pending }
}
await test('K15 newer line wins and stable empty station data ends its hint promptly', async () => {
  const { ctx, pending } = k15Context()
  const first = ctx.loadBoardTestStatusCascade('line', { ...ctx.filterValues.value }, { manageLoading: false })
  ctx.filterValues.value.line = 'L2'
  const second = ctx.loadBoardTestStatusCascade('line', { ...ctx.filterValues.value }, { manageLoading: false })
  pending[1]!.resolve({ positionResource: [], process: [] }); await second
  pending[0]!.resolve({ positionResource: ['old'], process: ['old'] }); await first
  assert.equal(ctx.filterOptionsMap.value.board_test_status.positionResource.length, 0)
  assert.equal(ctx.boardTestStatusStationHint.value, '当前线体没有岗位资源/工序数据')
  assert.equal(ctx.boardTestStatusCascadeLoading.value, false)
})
await test('K15 clear/close invalidation rejects old results and stops saved-chain replay', async () => {
  const { ctx, pending } = k15Context()
  const restore = ctx.restoreBoardTestStatusFilters({ ...ctx.filterValues.value })
  ctx.invalidateBoardTestStatusPanelRequests()
  ctx.filterValues.value = {}
  pending[0]!.resolve({ department: ['old'] }); await restore
  assert.equal(pending.length, 1)
  assert.equal(Object.keys(ctx.filterOptionsMap.value).length, 0)
  assert.equal(ctx.boardTestStatusStationHint.value, '')
  assert.equal(ctx.boardTestStatusCascadeLoading.value, false)
})
await test('K15 closed initialization cannot begin replay after its initial catalog completes', async () => {
  const { ctx } = k15Context(), pending = deferred<void>()
  ctx.isSmtLineDashboard = () => false
  ctx.clearFilterOptionsError = () => {}
  ctx.loadFilterOptions = () => pending.promise
  let restores = 0
  ctx.restoreBoardTestStatusFilters = async () => { restores++ }
  install(ctx, ['restoreFilterPanelOptionsInternal'])
  const task = ctx.restoreFilterPanelOptionsInternal('board_test_status', { ...ctx.filterValues.value })
  ctx.invalidateBoardTestStatusPanelRequests()
  pending.resolve(); await task
  assert.equal(restores, 0)
})
await test('K15 reopening the same saved scope starts a new restoration while its old catalog is pending', async () => {
  const { ctx } = k15Context(), pending = deferred<void>()
  ctx.isSmtLineDashboard = () => false
  ctx.filterPanelInitInflight = new Map()
  ctx.clearFilterOptionsError = () => {}
  ctx.loadFilterOptions = () => pending.promise
  let restores = 0
  ctx.restoreBoardTestStatusFilters = async () => { restores++ }
  install(ctx, ['restoreFilterPanelOptions', 'restoreFilterPanelOptionsInternal'])
  const values = { ...ctx.filterValues.value }
  const first = ctx.restoreFilterPanelOptions('board_test_status', values)
  ctx.invalidateBoardTestStatusPanelRequests()
  const reopened = ctx.restoreFilterPanelOptions('board_test_status', { ...values })
  pending.resolve()
  await Promise.all([first, reopened])
  assert.equal(restores, 1)
})
await test('K15 scope mutation without a successor cannot publish stale error or options', async () => {
  const { ctx, pending } = k15Context()
  const task = ctx.loadBoardTestStatusCascade('line', { ...ctx.filterValues.value })
  ctx.filterValues.value.department = 'another account'
  pending[0]!.reject(new Error('old failure')); await task
  assert.equal(Object.keys(ctx.filterOptionsError.value).length, 0)
  assert.equal(Object.keys(ctx.filterOptionsMap.value).length, 0)
})

await test('HMI changes clear old workshop candidates and a closed panel cannot publish late scope', async () => {
  const pending = deferred<object>(), oldWorkshops = [{ paramCode: 'old account workshop' }]
  let refreshes = 0
  const ctx = vm.createContext({
    getAuthCacheNamespace: () => 'A', smtHmiWorkshopRequestId: 0, smtCascadePanelEpoch: 0,
    smtHmiWorkshopScopeKey: 'old', smtHmiWorkshopRetryTimer: undefined,
    smtHmiWorkshops: { value: oldWorkshops }, showFilterPanel: { value: true },
    selectedDashboard: { value: { code: 'hmi_line_dashboard' } },
    filterValues: { value: { base: '惠州', department: 'new account' } },
    fetchKbn01HmiWorkshops: () => pending.promise, isSmtStepwiseCascade: () => false,
    refreshSmtCascadeOptions: () => { refreshes++ },
  })
  install(ctx, ['loadSmtHmiWorkshops'])
  const task = ctx.loadSmtHmiWorkshops('new', { ...ctx.filterValues.value })
  assert.equal(ctx.smtHmiWorkshops.value.length, 0)
  ctx.smtCascadePanelEpoch++
  pending.resolve({ status: 200, data: [{ paramCode: 'late workshop' }] }); await task
  assert.equal(ctx.smtHmiWorkshops.value.length, 0)
  assert.equal(refreshes, 0)
})

await test('HMI explicit second-phase alias shares catalog I/O and keeps third-phase/unknown scopes separate', async () => {
  const adapter = httpClient.defaults.adapter, paths: string[] = []
  clearKbn01PortalCatalog()
  try {
    httpClient.defaults.adapter = async config => {
      paths.push(config.url!)
      return { config, status: 200, statusText: 'OK', headers: { 'x-kanban-filter-state': 'FRESH' }, data: {
        bigLines: [{ paramCode: 'MD3', paramAlias: '制造三部' }],
        workshopsByAlias: [{ paramAlias: '制造三部', options: [{ segcode: 'SMT2', segdesc: '贴片车间' }] }],
        linesBySegcode: [{ segcode: 'SMT2', options: [{ sscode: '23S03', routeId: 'route-SMT2', kanbanType: 'SMT' }] }],
      } }
    }
    const [alias, canonical] = await Promise.all([
      loadKbn01TblsegWorkshops('LCT_MESSMT'), loadKbn01TblsegWorkshops('dep6'),
    ])
    assert.deepEqual(alias, canonical)
    assert.deepEqual(paths, ['/v1/kbn01/factories/dep6/filter-catalog'])
    assert.equal(resolveKbn01Workshop('LCT_MESSMT', '制造三部', '贴片车间')?.segcode, 'SMT2')
    await loadKbn01TblsegWorkshops('LCT_MES3HSMT')
    await loadKbn01TblsegWorkshops('unknown-account')
    assert.equal(paths[1], '/v1/kbn01/factories/LCT_MES3HSMT/filter-catalog')
    assert.equal(paths[2], '/v1/kbn01/factories/unknown-account/filter-catalog')
  } finally { httpClient.defaults.adapter = adapter; clearKbn01PortalCatalog() }
})

await test('shared ready-list FRESH empty is terminal and abort cancels SYNCING wait', async () => {
  const adapter = httpClient.defaults.adapter
  let reads = 0
  try {
    httpClient.defaults.adapter = async config => ({ config, status: 200, statusText: 'OK',
      headers: { 'x-kanban-filter-state': ++reads === 1 ? 'FRESH' : 'SYNCING' }, data: [] })
    assert.deepEqual(await requestFilterOptionListReady({ url: '/v1/filter-lifecycle' }, 'failed'), [])
    const controller = new AbortController()
    const task = requestFilterOptionListReady({ url: '/v1/filter-lifecycle', signal: controller.signal }, 'failed')
    await tick(); controller.abort()
    await assert.rejects(task, (error: { code?: string }) => error.code === 'LOAD_CANCELLED')
    assert.equal(reads, 2)
  } finally { httpClient.defaults.adapter = adapter }
})
console.log(`${count} shared filter lifecycle checks passed`)
