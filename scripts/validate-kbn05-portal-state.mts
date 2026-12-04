import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { computed, nextTick, ref, watch } from 'vue'
import {
  cascadeProductionProcessWipFilterOptions,
  clearProductionProcessWipCatalog,
  isProductionProcessWipCatalogReady,
  loadProductionProcessWipCascadeOptions,
  primeProductionProcessWipCatalogForTest,
  resolveProductionProcessWipRouteId,
} from '../src/api/kbn05ProductionProcessWipPortal.ts'
import { accountSetLabelFromFactoryCode } from '../src/api/smtPortalFilters.ts'
import {
  buildClearedFilterPanelValues,
  hasClearableFilterPanelValues,
} from '../src/components/portal/filterPanelBehavior.ts'

// This is a Node development check, not business acceptance. Execute the actual
// Portal functions/computed/watch with Vue reactivity and deferred discovery I/O.
// KBN05_CATALOG_SEED optionally replays a privately captured real API directory;
// directory values are never printed or written by this script.
const source = readFileSync(process.env.KBN05_PORTAL_SOURCE || new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
const script = source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)?.[1]
assert.ok(script, 'Missing Portal script')
const ast = ts.createSourceFile('Portal.ts', script, ts.ScriptTarget.Latest, true)
const CODE = 'production_process_wip'
type Values = Record<string, string>
type Seed = Parameters<typeof primeProductionProcessWipCatalogForTest>[0]
type Options = ReturnType<typeof cascadeProductionProcessWipFilterOptions>

function variable(name: string): ts.VariableDeclaration {
  for (const node of ast.statements) {
    if (!ts.isVariableStatement(node)) continue
    const match = node.declarationList.declarations.find((item) => ts.isIdentifier(item.name) && item.name.text === name)
    if (match) return match
  }
  throw new Error(`Missing production variable: ${name}`)
}

function fn(name: string): string {
  const node = ast.statements.find((item) => ts.isFunctionDeclaration(item) && item.name?.text === name)
  assert.ok(node, `Missing production function: ${name}`)
  return node.getText(ast)
}

function compile(code: string): string {
  return ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    reportDiagnostics: true,
  }).outputText
}

const fieldMap = variable('dashboardCodeToFields').initializer
assert.ok(fieldMap && ts.isObjectLiteralExpression(fieldMap))
const fieldNode = fieldMap.properties.find((item) => ts.isPropertyAssignment(item) && item.name.getText(ast) === CODE)
assert.ok(fieldNode && ts.isPropertyAssignment(fieldNode))
const fields = vm.runInNewContext(compile(`(${fieldNode.initializer.getText(ast)})`))
const board = { code: CODE, name: '生产工序WIP看板', path: '/production-process-wip', fields }

const fallbackSeed: Seed = {
  bases: [{ baseCode: 'HZ', displayName: '惠州' }, { baseCode: 'NC', displayName: '南昌' }],
  departmentsByBase: { HZ: [
    { factoryCode: 'LCT_MESProd', displayName: 'A', baseCode: 'HZ', routeId: 'kbn05-LCT_MESProd' },
    { factoryCode: 'LCT_MES3HZB', displayName: 'B', baseCode: 'HZ', routeId: 'kbn05-LCT_MES3HZB' },
  ], NC: [{ factoryCode: 'LCT_MESNCSMT', displayName: 'NC', baseCode: 'NC', routeId: 'kbn05-LCT_MESNCSMT' }] },
  workshopsByFactory: { LCT_MESProd: [{ workshopName: 'A车间' }], LCT_MES3HZB: [{ workshopName: 'B车间' }], LCT_MESNCSMT: [] },
  processSectionsByWorkshop: { 'lct_mesprod|a车间': [{ processSection: '组装' }], 'lct_mes3hzb|b车间': [{ processSection: '包装' }] },
  linesByProcessSection: { 'lct_mesprod|a车间|组装': [{ lineCode: 'A线' }], 'lct_mes3hzb|b车间|包装': [{ lineCode: 'B线' }] },
}
const seed: Seed = process.env.KBN05_CATALOG_SEED
  ? JSON.parse(readFileSync(process.env.KBN05_CATALOG_SEED, 'utf8'))
  : fallbackSeed
function sample(factoryCode: string): Values {
  for (const [baseCode, departments] of Object.entries(seed.departmentsByBase || {})) {
    const department = departments.find((item) => item.factoryCode === factoryCode)
    if (!department) continue
    const base = seed.bases?.find((item) => item.baseCode === baseCode)
    assert.ok(base)
    for (const workshop of seed.workshopsByFactory?.[factoryCode] || []) {
      const prefix = `${factoryCode.toLowerCase()}|${workshop.workshopName.toLowerCase()}`
      const section = seed.processSectionsByWorkshop?.[prefix]?.find((item) => seed.linesByProcessSection?.[`${prefix}|${item.processSection.toLowerCase()}`])
      if (section) return {
        base: base.displayName,
        department: accountSetLabelFromFactoryCode(factoryCode) || department.displayName,
        workshop: workshop.workshopName,
        processSection: section.processSection,
        line: seed.linesByProcessSection?.[`${prefix}|${section.processSection.toLowerCase()}`]?.[0]?.lineCode || '全线',
      }
    }
  }
  throw new Error(`Seed lacks a complete selected directory scope for ${factoryCode}`)
}
const a = sample('LCT_MESProd')
const b = sample('LCT_MES3HZB')

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const plain = (value: unknown) => JSON.parse(JSON.stringify(value))
const tick = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); await nextTick() }
const falseFn = () => false

function harness(values: Values = a, reactivityOnly = false) {
  const calls: Array<{ key: string; values: Values }> = []
  const pending = new Set<Promise<unknown>>()
  const warnings: unknown[] = []
  let gate: ((key: string, values: Values) => Promise<void> | undefined) | undefined
  let fetchGate: (() => Promise<void>) | undefined
  let fetches = 0
  let previews = 0
  const context = vm.createContext({
    console: { warn: (...args: unknown[]) => warnings.push(args) }, ref, computed, watch,
    selectedDashboard: ref<any>(board), showFilterPanel: ref(true), filterValues: ref({ ...values }),
    filterPanelOpenSnapshot: ref({ ...values }), filterOptionsMap: ref<Record<string, Options>>({}),
    routeCascadeOptionsCache: ref<Record<string, Options>>({}), filterOptionsError: ref<Record<string, string>>({}),
    filterOptionsLoading: ref<Record<string, boolean>>({}), filterOptionsInflight: new Map(), filterPanelInitInflight: new Map(),
    productionProcessWipCascadeRequestId: 0, productionProcessWipPanelRequestId: 0, productionProcessWipCatalogRequestId: 0,
    productionProcessWipCascadeLoading: ref(false), PRODUCTION_PROCESS_WIP_DASHBOARD_CODE: CODE,
    BOARD_TEST_STATUS_DASHBOARD_CODE: 'board_test_status', REAL_CASCADE_FIELDS: { [CODE]: fields.map((field: any) => field.key) },
    copyRecord: (value: object) => ({ ...value }), resolveRouteFilterDashboardCode: (code: string) => code,
    isDashboardApiMode: () => true, isMockDataSource: falseFn, isPasteHeadFilterDashboard: falseFn,
    isSmtLineDashboard: falseFn, isZeroDefectFamilyDashboard: falseFn, isHmiWorkOrderFilterDashboard: falseFn,
    isWorkOrderFilterDashboard: falseFn, isAssemblyLineDashboard: falseFn, isCentralControlFamilyDashboard: falseFn,
    WORK_ORDER_FILTER_DASHBOARD_CODES: new Set(), isRouteFilterDashboard: () => true,
    shouldUseRouteCascadeMerge: falseFn, cancelPortalSnapshotRetry: () => {}, cancelSmtSnapshotPrefetch: () => {},
    cancelKbn04SnapshotPrefetch: () => {}, hasClearableFilterPanelValues, buildClearedFilterPanelValues,
    toUserFacingFilterError: (error: Error) => error.message,
    getRealDashboardFilterOptions: (_code: string, query: Values) => cascadeProductionProcessWipFilterOptions(query),
    clearProductionProcessWipCatalog, isProductionProcessWipCatalogReady,
    loadProductionProcessWipCascadeOptions: (key: string, query: Values) => {
      calls.push({ key, values: { ...query } })
      const task = (async () => { await gate?.(key, query); return loadProductionProcessWipCascadeOptions(key, query) })()
      pending.add(task)
      task.then(() => pending.delete(task), () => pending.delete(task))
      return task
    },
    fetchFilterOptions: async () => { fetches += 1; await fetchGate?.(); return cascadeProductionProcessWipFilterOptions({}) },
    props: { modalOnly: false }, route: { path: '/portal', query: {} }, router: { push: async () => {}, replace: async () => {} },
    dashboards: ref([board]), dashboardCodeToFields: { [CODE]: fields },
    resolvePanelDashboardName: (item: any) => item.name,
    mergeFieldsWithOptions: (code: string, items: unknown[]) => context.mergeFieldsWithOptionsRaw(code, items),
    stencilLineOptionsLoading: ref(false), smtCascadeOptions: ref({}), smtRepairWorkOrderSnapshotLoading: ref(false),
    keyPersonnelAttendanceOracleRaw: ref({}), keyPersonnelAttendanceDepartmentLoading: ref(false),
    keyPersonnelAttendanceWorkshopLoading: ref(false), boardTestStatusCascadeLoading: ref(false),
    equipmentMaintenanceMesCascadeLoading: ref(false), workOrderSnapshotLoading: ref({}), pasteHeadWorkshopLoading: ref(false),
    selectedFields: ref(new Set(fields.map((field: any) => field.key))), alert: () => {},
    getRealDashboardRouteId: (_code: string, query: Values) => resolveProductionProcessWipRouteId(query),
    isPortalEntry: () => true, portalDashboardNeedsRouteId: () => true,
    previewSelectedDashboard: () => { previews += 1; return true },
    previewQuery: computed(() => ({ ...context.filterValues.value, routeId: resolveProductionProcessWipRouteId(context.filterValues.value) })),
    currentFullscreenPath: ref(null), currentDashboardComponent: ref(null), currentDashboardCode: ref(CODE),
    saveFilterLastPreset: () => {}, clearPortalPreviewSession: () => {}, dashboardQueryKey: () => 'query', requeryDashboard: null,
    isSidebarDashboardSelected: falseFn, isCurrentDashboard: falseFn, confirmedDashboard: ref(null),
    confirmedFilterValues: ref({}), confirmedSelectedFields: ref(new Set()),
    hasFilterLastPreset: () => true, applyFilterLastPreset: (_code: string, defaults: Values) => ({ ...defaults, ...values }),
    restoreSmtVisibilityFilterValues: () => {}, restoringFilters: false, nextTick,
    scopeDraft: ref({}), authStore: { activeScope: {} }, smtCascadeUserChangedKeys: new Set(),
  })
  const names = ['mergeFieldsWithOptionsRaw']
  if (!reactivityOnly) names.push(
    'clearFilterOptionsError', 'clearRealCascadeDescendants', 'captureFilterPanelSnapshot',
    'invalidateProductionProcessWipPanelRequests', 'productionProcessWipFilterScopeKey',
    'isProductionProcessWipPanelRequestCurrent', 'publishProductionProcessWipOptions',
    'loadProductionProcessWipFilterOptions', 'loadProductionProcessWipCascade', 'restoreProductionProcessWipFilters',
    'restoreFilterPanelOptions', 'restoreFilterPanelOptionsInternal', 'loadFilterOptions', 'loadFilterOptionsInternal',
    'handlePanelUpdateFieldValue', 'retryFilterOptions', 'clearFilterPanelValues', 'dismissFilterPanel',
    'selectDashboard', 'reopenFilterPanel', 'confirmPanel', 'validateSelectedDashboardFilters',
  )
  let code = names.map(fn).join('\n')
  code += `\nconst ${variable('activeSelectedDashboard').getText(ast)};\nglobalThis.activeSelectedDashboard = activeSelectedDashboard;`
  if (!reactivityOnly) {
    code += `\nconst ${variable('activeFilterPanelOptionsLoading').getText(ast)};\nglobalThis.activeFilterPanelOptionsLoading = activeFilterPanelOptionsLoading;`
    const watcher = ast.statements.find((node) => ts.isExpressionStatement(node)
      && ts.isCallExpression(node.expression) && node.expression.expression.getText(ast) === 'watch'
      && node.expression.arguments[0]?.getText(ast).includes('selectedDashboard.value?.code, showFilterPanel.value'))
    assert.ok(watcher, 'Missing production K05 lifecycle watcher')
    code += `\n${watcher.getText(ast)}`
  }
  vm.runInContext(compile(code), context)
  return {
    c: context, calls, warnings,
    setGate: (next: typeof gate) => { gate = next }, setFetchGate: (next: typeof fetchGate) => { fetchGate = next },
    fetches: () => fetches, previews: () => previews,
    choices: (key: string) => plain(context.activeSelectedDashboard.value.fields.find((field: any) => field.key === key)?.options || []),
    settle: async () => {
      await tick()
      while (pending.size || context.filterPanelInitInflight.size || context.filterOptionsInflight.size) {
        await Promise.all([...pending, ...context.filterPanelInitInflight.values(), ...context.filterOptionsInflight.values()])
        await tick()
      }
    },
  }
}

let passed = 0
async function test(name: string, run: () => Promise<void>) {
  primeProductionProcessWipCatalogForTest(seed)
  await run()
  passed += 1
  console.log(`PASS ${name}`)
}

await test('actual Vue computed refreshes after plain catalog publishes async choices', async () => {
  clearProductionProcessWipCatalog()
  const h = harness({}, true)
  assert.deepEqual(h.choices('base'), [])
  await tick()
  primeProductionProcessWipCatalogForTest(seed)
  h.c.filterOptionsMap.value[CODE] = cascadeProductionProcessWipFilterOptions({})
  assert.deepEqual(h.choices('base'), seed.bases!.map((item) => item.displayName))
})

if (process.argv.includes('--reactivity-only')) {
  console.log(`Node development checks: ${passed}; source=${process.env.KBN05_PORTAL_SOURCE ? 'override' : 'working tree'}`)
  process.exit(0)
}

await test('first open/preset restores one scoped chain and refreshes every async choice', async () => {
  clearProductionProcessWipCatalog()
  const h = harness({})
  const base = deferred<void>()
  h.setFetchGate(() => base.promise)
  const open = h.c.selectDashboard(board)
  await tick()
  assert.equal(h.c.showFilterPanel.value, true)
  assert.deepEqual(h.choices('base'), [])
  assert.equal(h.c.activeFilterPanelOptionsLoading.value, true)
  primeProductionProcessWipCatalogForTest(seed)
  base.resolve()
  await open
  assert.equal(h.fetches(), 1)
  // Supply the actual persisted scope, then exercise header reopen as well.
  h.c.confirmedDashboard.value = board
  h.c.confirmedFilterValues.value = { ...a }
  await h.c.reopenFilterPanel()
  await h.settle()
  assert.deepEqual(h.calls.map((item) => item.key), ['base', 'department', 'workshop', 'processSection'])
  assert.deepEqual(plain(h.c.filterValues.value), a)
  for (const key of ['department', 'workshop', 'processSection', 'line']) {
    assert.deepEqual(h.choices(key), cascadeProductionProcessWipFilterOptions(a)[key as keyof Options])
  }
  assert.equal(h.c.activeFilterPanelOptionsLoading.value, false)
})

await test('parent changes clear only descendants and ignore loaded/route cached old candidates', async () => {
  const h = harness(a)
  const old = cascadeProductionProcessWipFilterOptions(a)
  h.c.filterOptionsMap.value[CODE] = old
  h.c.routeCascadeOptionsCache.value[CODE] = old
  const response = deferred<void>()
  h.setGate(() => response.promise)
  h.c.handlePanelUpdateFieldValue('department', b.department)
  assert.equal(h.c.filterValues.value.base, a.base)
  assert.equal(h.c.filterValues.value.department, b.department)
  for (const key of ['workshop', 'processSection', 'line']) assert.equal(h.c.filterValues.value[key], '')
  assert.deepEqual(h.choices('workshop'), cascadeProductionProcessWipFilterOptions({ base: b.base, department: b.department }).workshop)
  assert.deepEqual(h.choices('processSection'), [])
  assert.deepEqual(h.choices('line'), [])
  assert.equal(h.c.activeFilterPanelOptionsLoading.value, true)
  response.resolve()
  await h.settle()
  assert.equal(h.c.activeFilterPanelOptionsLoading.value, false)
})

await test('changing base clears the selected account and all lower scopes immediately', async () => {
  const h = harness(a)
  h.c.filterOptionsMap.value[CODE] = cascadeProductionProcessWipFilterOptions(a)
  h.c.routeCascadeOptionsCache.value[CODE] = cascadeProductionProcessWipFilterOptions(a)
  const target = seed.bases!.find((item) => item.displayName !== a.base)
  assert.ok(target)
  h.c.handlePanelUpdateFieldValue('base', target.displayName)
  assert.equal(h.c.filterValues.value.base, target.displayName)
  for (const key of ['department', 'workshop', 'processSection', 'line']) assert.equal(h.c.filterValues.value[key], '')
  assert.deepEqual(h.choices('department'), cascadeProductionProcessWipFilterOptions({ base: target.displayName }).department)
  for (const key of ['workshop', 'processSection', 'line']) assert.deepEqual(h.choices(key), [])
  await h.settle()
})

await test('every captured account renders its own workshop candidates and each selected section renders its own lines', async () => {
  const h = harness(a)
  let count = 0
  for (const [baseCode, departments] of Object.entries(seed.departmentsByBase!)) {
    const base = seed.bases!.find((item) => item.baseCode === baseCode)!
    for (const department of departments) {
      h.c.filterValues.value = { base: base.displayName }
      h.c.handlePanelUpdateFieldValue('department', accountSetLabelFromFactoryCode(department.factoryCode) || department.displayName)
      await h.settle()
      assert.deepEqual(h.choices('workshop'), seed.workshopsByFactory?.[department.factoryCode]?.map((item) => item.workshopName) || [])
      assert.deepEqual(h.choices('processSection'), [])
      assert.deepEqual(h.choices('line'), [])
      count += 1
    }
  }
  assert.ok(count >= 2)
  for (const selection of [a, b]) {
    h.c.filterValues.value = { ...selection, workshop: '', processSection: '', line: '' }
    h.c.handlePanelUpdateFieldValue('workshop', selection.workshop)
    await h.settle()
    assert.equal(h.c.filterValues.value.department, selection.department)
    assert.equal(h.c.filterValues.value.processSection, '')
    assert.equal(h.c.filterValues.value.line, '')
    assert.deepEqual(h.choices('processSection'), cascadeProductionProcessWipFilterOptions(selection).processSection)
    h.c.handlePanelUpdateFieldValue('processSection', selection.processSection)
    await h.settle()
    assert.equal(h.c.filterValues.value.workshop, selection.workshop)
    assert.equal(h.c.filterValues.value.line, '')
    assert.deepEqual(h.choices('line'), cascadeProductionProcessWipFilterOptions(selection).line)
  }
})

await test('ordinary cascade failure clears on the next successful current response', async () => {
  const h = harness(a)
  h.setGate(async () => { throw new Error('offline') })
  assert.equal(await h.c.loadProductionProcessWipCascade('department', a), false)
  assert.equal(h.c.filterOptionsError.value[CODE], 'offline')
  h.setGate(undefined)
  assert.equal(await h.c.loadProductionProcessWipCascade('department', a), true)
  assert.equal(h.c.filterOptionsError.value[CODE], undefined)
  assert.equal(h.c.activeFilterPanelOptionsLoading.value, false)
})

await test('out of order A/B/A response and error cannot overwrite current options or loading', async () => {
  const h = harness(a)
  const first = deferred<void>(); const second = deferred<void>(); const third = deferred<void>()
  const queue = [first, second, third]
  h.setGate(() => queue.shift()!.promise)
  h.c.handlePanelUpdateFieldValue('department', a.department)
  h.c.handlePanelUpdateFieldValue('department', b.department)
  h.c.handlePanelUpdateFieldValue('department', a.department)
  second.resolve(); first.reject(new Error('stale offline'))
  await tick()
  assert.equal(h.c.activeFilterPanelOptionsLoading.value, true)
  assert.equal(h.c.filterOptionsError.value[CODE], undefined)
  third.resolve(); await h.settle()
  assert.deepEqual(h.choices('workshop'), cascadeProductionProcessWipFilterOptions({ base: a.base, department: a.department }).workshop)
  assert.equal(h.c.activeFilterPanelOptionsLoading.value, false)
  assert.equal(h.c.filterOptionsError.value[CODE], undefined)
})

await test('one restoration generation holds loading through every layer and blocks confirm', async () => {
  const h = harness(a)
  const gates = Array.from({ length: 4 }, () => deferred<void>())
  let index = 0
  h.setGate(() => gates[index++]!.promise)
  const restore = h.c.restoreFilterPanelOptions(CODE, a)
  for (const item of gates) {
    await tick()
    assert.equal(h.c.activeFilterPanelOptionsLoading.value, true)
    await h.c.confirmPanel()
    assert.equal(h.previews(), 0)
    item.resolve()
  }
  await restore
  assert.equal(h.c.activeFilterPanelOptionsLoading.value, false)
  await h.c.confirmPanel()
  assert.equal(h.previews(), 1)
})

await test('user change during restored base response stops all subsequent old-scope requests', async () => {
  const h = harness(a)
  const oldBase = deferred<void>()
  h.setGate((key) => key === 'base' ? oldBase.promise : undefined)
  const restore = h.c.restoreFilterPanelOptions(CODE, a)
  h.c.handlePanelUpdateFieldValue('department', b.department)
  oldBase.resolve()
  await restore; await h.settle()
  assert.deepEqual(h.calls.map((item) => [item.key, item.values.department]), [['base', a.department], ['department', b.department]])
  assert.equal(h.c.filterValues.value.department, b.department)
  assert.equal(h.c.filterOptionsError.value[CODE], undefined)
})

await test('failed restore stops before descendants and retry replays the complete saved scope', async () => {
  const h = harness(a)
  h.setGate(async () => { throw new Error('restore offline') })
  await h.c.restoreFilterPanelOptions(CODE, a)
  assert.deepEqual(h.calls.map((item) => item.key), ['base'])
  assert.equal(h.c.filterOptionsError.value[CODE], 'restore offline')
  h.setGate(undefined)
  h.setFetchGate(async () => { primeProductionProcessWipCatalogForTest(seed) })
  h.c.retryFilterOptions()
  await h.settle()
  assert.equal(h.fetches(), 1)
  assert.deepEqual(h.calls.slice(1).map((item) => item.key), ['base', 'department', 'workshop', 'processSection'])
  assert.equal(h.c.filterOptionsError.value[CODE], undefined)
})

await test('close then reopen same saved scope starts a fresh chain and fences old errors', async () => {
  const h = harness(a)
  const old = deferred<void>()
  let first = true
  h.setGate(() => { if (first) { first = false; return old.promise }; return undefined })
  const restore = h.c.restoreFilterPanelOptions(CODE, a)
  h.c.dismissFilterPanel()
  assert.equal(h.c.productionProcessWipCascadeLoading.value, false)
  h.c.showFilterPanel.value = true
  const reopened = h.c.restoreFilterPanelOptions(CODE, a)
  await reopened
  const map = plain(h.c.filterOptionsMap.value[CODE])
  old.reject(new Error('closed request'))
  await restore
  assert.equal(h.c.filterOptionsError.value[CODE], undefined)
  assert.deepEqual(plain(h.c.filterOptionsMap.value[CODE]), map)
  assert.equal(h.c.activeFilterPanelOptionsLoading.value, false)
})

await test('switching boards and back before an old response does not revive its chain', async () => {
  const h = harness(a)
  const old = deferred<void>()
  h.setGate(() => old.promise)
  const restore = h.c.restoreFilterPanelOptions(CODE, a)
  h.c.selectedDashboard.value = { code: 'other' }
  h.c.selectedDashboard.value = board
  old.resolve(); await restore
  assert.deepEqual(h.calls.map((item) => item.key), ['base'])
  assert.equal(h.c.filterOptionsMap.value[CODE]?.department?.length, cascadeProductionProcessWipFilterOptions(a).department?.length)
  assert.equal(h.c.productionProcessWipCascadeLoading.value, false)
})

await test('clear while restoring cancels the chain and keeps all selected values empty', async () => {
  const h = harness(a)
  const old = deferred<void>()
  h.setGate(() => old.promise)
  const restore = h.c.restoreFilterPanelOptions(CODE, a)
  await h.c.clearFilterPanelValues()
  const map = plain(h.c.filterOptionsMap.value[CODE])
  old.resolve(); await restore
  assert.ok(Object.values(h.c.filterValues.value).every((value) => value === ''))
  assert.deepEqual(plain(h.c.filterOptionsMap.value[CODE]), map)
  assert.equal(h.c.filterOptionsError.value[CODE], undefined)
  assert.equal(h.c.productionProcessWipCascadeLoading.value, false)
})

await test('retained options map cannot skip bases after the API catalog was cleared', async () => {
  const h = harness(a)
  h.c.filterOptionsMap.value[CODE] = cascadeProductionProcessWipFilterOptions(a)
  clearProductionProcessWipCatalog()
  h.setFetchGate(async () => { primeProductionProcessWipCatalogForTest(seed) })
  await h.c.restoreFilterPanelOptions(CODE, a)
  assert.equal(h.fetches(), 1)
  assert.deepEqual(h.calls.map((item) => item.key), ['base', 'department', 'workshop', 'processSection'])
  assert.deepEqual(h.choices('workshop'), cascadeProductionProcessWipFilterOptions(a).workshop)
})

await test('stale bases completion cannot change a newer forced retry loading or publication', async () => {
  clearProductionProcessWipCatalog()
  const h = harness(a)
  const old = deferred<void>(); const current = deferred<void>()
  const queue = [old, current]
  h.setFetchGate(() => queue.shift()!.promise)
  const initial = h.c.loadFilterOptions(CODE)
  h.c.retryFilterOptions()
  assert.equal(h.fetches(), 2)
  old.resolve(); await initial
  assert.equal(h.c.filterOptionsLoading.value[CODE], true)
  assert.equal(h.c.filterOptionsMap.value[CODE], undefined)
  primeProductionProcessWipCatalogForTest(seed)
  current.resolve(); await h.settle()
  assert.equal(h.c.filterOptionsLoading.value[CODE], false)
  assert.equal(h.c.filterOptionsError.value[CODE], undefined)
})

await test('bases failure keeps recovery blocked until a successful current retry', async () => {
  clearProductionProcessWipCatalog()
  const h = harness(a)
  h.setFetchGate(async () => { throw new Error('bases offline') })
  await h.c.restoreFilterPanelOptions(CODE, a)
  assert.equal(h.c.filterOptionsError.value[CODE], 'bases offline')
  assert.equal(h.calls.length, 0)
  assert.equal(h.c.productionProcessWipCascadeLoading.value, false)
  h.setFetchGate(async () => { primeProductionProcessWipCatalogForTest(seed) })
  h.c.retryFilterOptions(); await h.settle()
  assert.equal(h.c.filterOptionsError.value[CODE], undefined)
  assert.deepEqual(h.calls.map((item) => item.key), ['base', 'department', 'workshop', 'processSection'])
})

await test('opening saved K05 filters interrupted at nextTick cannot reopen another board', async () => {
  const h = harness(a)
  const pause = deferred<void>()
  h.c.nextTick = () => pause.promise
  h.c.showFilterPanel.value = false
  const open = h.c.selectDashboard(board)
  h.c.selectedDashboard.value = { code: 'other' }
  pause.resolve(); await open
  assert.equal(h.c.showFilterPanel.value, false)
  assert.equal(h.calls.length, 0)
})

console.log(`Node development checks: ${passed}; directory=${process.env.KBN05_CATALOG_SEED ? 'real API replay' : 'development fixture'}; no browser or business acceptance`)
