import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { httpClient } from '../src/api/http.ts'
import {
  clearEquipmentMaintenanceTblssLineCache,
  fetchEquipmentMaintenanceAllTblssLines,
} from '../src/api/kbn09EquipmentMaintenanceMesApi.ts'
import { pruneEquipmentMaintenanceBoardLineValue } from '../src/api/kbn09BoardLineScope.ts'

// Run the production functions with deferred I/O to expose the period before
// a response cache exists. This catches both concurrent and sequential replay.
const portal = readFileSync(process.env.FILTER_PORTAL_SOURCE || new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
function extract(source: string, names: string[]): string {
  const script = source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)?.[1] || source
  const ast = ts.createSourceFile('test.ts', script, ts.ScriptTarget.Latest, true)
  const nodes = names.map(name => {
    const node = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)
    assert.ok(node, `Missing production function: ${name}`)
    return node.getText(ast)
  })
  return ts.transpileModule(nodes.join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText
}
function deferred() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
let passed = 0
async function test(name: string, run: () => Promise<void>) {
  await run(); passed++; console.log(`PASS ${name}`)
}

await test('catalog: concurrent first-open and forced retry share I/O; completion and failure allow retry', async () => {
  const pending: ReturnType<typeof deferred>[] = []
  const ctx = vm.createContext({ getAuthCacheNamespace: () => 'panel-test', filterOptionsInflight: new Map(), loadFilterOptionsInternal: () => {
    const item = deferred(); pending.push(item); return item.promise
  } })
  vm.runInContext(extract(portal, ['loadFilterOptions']), ctx)
  const first = ctx.loadFilterOptions('board', false)
  const second = ctx.loadFilterOptions('board', true)
  const other = ctx.loadFilterOptions('other', false)
  assert.equal(pending.length, 2)
  pending[0]!.resolve(); pending[1]!.resolve(); await Promise.all([first, second, other])
  const failing = ctx.loadFilterOptions('board', true)
  pending[2]!.reject(new Error('offline'))
  await assert.rejects(failing, /offline/)
  const retry = ctx.loadFilterOptions('board', true)
  assert.equal(pending.length, 4)
  pending[3]!.resolve(); await retry
  assert.equal(ctx.filterOptionsInflight.size, 0)
})

await test('restoration: equivalent saved scopes share I/O; changed scope and later reopening reload', async () => {
  const pending: ReturnType<typeof deferred>[] = []
  const ctx = vm.createContext({ getAuthCacheNamespace: () => 'panel-test', isSmtLineDashboard: () => false,
    filterPanelInitInflight: new Map(), restoreFilterPanelOptionsInternal: () => {
    const item = deferred(); pending.push(item); return item.promise
  } })
  vm.runInContext(extract(portal, ['restoreFilterPanelOptions']), ctx)
  const a = ctx.restoreFilterPanelOptions('board', { base: 'HZ', department: 'A' })
  const b = ctx.restoreFilterPanelOptions('board', { department: 'A', base: 'HZ' })
  const c = ctx.restoreFilterPanelOptions('board', { base: 'HZ', department: 'B' })
  assert.equal(pending.length, 2)
  pending[0]!.resolve(); pending[1]!.resolve(); await Promise.all([a, b, c])
  const reopen = ctx.restoreFilterPanelOptions('board', { base: 'HZ', department: 'A' })
  assert.equal(pending.length, 3)
  pending[2]!.reject(new Error('offline')); await assert.rejects(reopen, /offline/)
  const retry = ctx.restoreFilterPanelOptions('board', { base: 'HZ', department: 'A' })
  assert.equal(pending.length, 4)
  pending[3]!.resolve(); await retry
  assert.equal(ctx.filterPanelInitInflight.size, 0)
})

await test('saved HMI, attendance and equipment scopes load each discovery once, keeping child values', async () => {
  const values = { base: 'HZ', accountSet: 'account', department: 'dept', workshop: 'shop', processSection: 'SMT', line: 'L1' }
  for (const [fn, loader, code, trigger] of [
    ['restoreKeyPersonnelAttendanceSnapshotFilters', 'loadKeyPersonnelAttendanceSnapshotCascade', 'key_personnel_attendance', 'accountSet'],
    ['restoreHmiWorkOrderSnapshotFilters', 'loadHmiWorkOrderSnapshotCascade', 'assembly_work_order', 'department'],
    ['restoreEquipmentMaintenanceSnapshotFilters', 'loadEquipmentMaintenanceMesCascade', 'equipment_maintenance', 'department'],
  ]) {
    const calls: unknown[][] = []
    const ctx = vm.createContext({ selectedDashboard: { value: { code } }, isHmiWorkOrderFilterDashboard: () => true,
      filterValues: { value: { ...values } }, pruneEquipmentMaintenanceBoardLineValue,
      [loader!]: async (...args: unknown[]) => { calls.push(args) } })
    vm.runInContext(extract(portal, [fn!]), ctx)
    await ctx[fn!](values, { fetchIfMissing: true })
    assert.equal(calls.length, 1, fn)
    assert.equal(calls[0]![0], trigger)
    assert.deepEqual(calls[0]![1], values)
  }
})

await test('first open and preset open use one initialization for every dashboard family', async () => {
  for (const code of ['assembly_work_order', 'central_control', 'key_personnel_attendance', 'smt_repair_workorder', 'equipment_maintenance']) {
    for (const preset of [false, true]) {
      const values = { base: 'HZ', department: 'dept' }
      const board = { code, path: `/${code}`, fields: Object.keys(values).map(key => ({ key, defaultValue: values[key as keyof typeof values], defaultSelected: true })) }
      let calls = 0
      const ctx = vm.createContext({
        cancelWorkOrderSegments: () => {}, restoreWorkOrderExecutionHoursDefaults: () => {},
        invalidateBoardTestStatusPanelRequests: () => {}, pasteHeadTypeCatalogRequestId: 0,
        pasteHeadDepartmentRequestId: 0, pasteHeadWorkshopLoading: { value: false },
        restoreSmtVisibilityFilterValues: () => {},
        isSidebarDashboardSelected: () => false, isCurrentDashboard: () => false,
        dashboards: { value: [board] }, selectedDashboard: { value: null }, selectedFields: { value: new Set() },
        filterValues: { value: {} }, confirmedDashboard: { value: null }, confirmedFilterValues: { value: {} },
        hasFilterLastPreset: () => preset, applyFilterLastPreset: (_: string, value: unknown) => value,
        isCentralControlFamilyDashboard: () => false, isZeroDefectFamilyDashboard: () => false,
        restoringFilters: false, nextTick: async () => {}, smtCascadeOptions: { value: {} },
        scopeDraft: { value: {} }, authStore: { activeScope: {} }, captureFilterPanelSnapshot: () => {},
        smtCascadeUserChangedKeys: new Set(), showFilterPanel: { value: false }, copyRecord: (value: object) => ({ ...value }),
        isDashboardApiMode: () => true, restoreFilterPanelOptions: async () => { calls++ },
        loadFilterOptions: async () => { calls++ },
        BOARD_TEST_STATUS_DASHBOARD_CODE: 'board_test_status', PRODUCTION_PROCESS_WIP_DASHBOARD_CODE: 'production_process_wip',
        WORK_ORDER_FILTER_DASHBOARD_CODES: new Set(), isHmiWorkOrderFilterDashboard: (item: string) => item === 'assembly_work_order',
        hasLoadedHmiWorkOrderFilterOptions: () => false, hasLoadedKeyPersonnelAttendanceFilterOptions: () => false,
        loadHmiWorkOrderDiscoveryCascade: async () => { calls++ }, refreshKeyPersonnelAttendanceRouteFilterOptions: () => {},
        isAssemblyLineDashboard: () => false, isPasteHeadFilterDashboard: () => false, isRouteFilterDashboard: () => true,
        isSmtLineDashboard: () => false,
        pruneEquipmentMaintenanceBoardLineValue,
      })
      vm.runInContext(extract(portal, ['selectDashboard']), ctx)
      await ctx.selectDashboard(board)
      assert.equal(calls, 1, `${code}, preset=${preset}`)
      assert.equal(ctx.showFilterPanel.value, true)
      assert.deepEqual({ ...ctx.filterValues.value }, values)
    }
  }
})

await test('equipment parallel dropdowns share all TBLSS fan-out, separate account sets and retry', async () => {
  const urls: string[] = []
  const originalAdapter = httpClient.defaults.adapter
  clearEquipmentMaintenanceTblssLineCache()
  httpClient.defaults.adapter = async (config) => {
    const url = config.url!
    urls.push(url)
    await Promise.resolve()
    return { config, status: 200, statusText: 'OK', headers: { 'x-kanban-filter-state': 'FRESH' },
      data: url.endsWith('/workshops') ? [{ workshop: 'SMT2' }] : [{ sscode: 'L1', processSection: 'SMT' }] }
  }
  try {
    const scope = { factoryCode: 'HZ', departmentId: '6' }
    const [a, b] = await Promise.all([
      fetchEquipmentMaintenanceAllTblssLines(scope, { force: true }),
      fetchEquipmentMaintenanceAllTblssLines(scope, { force: true }),
    ])
    assert.equal(urls.length, 3)
    assert.equal(new Set(urls).size, 3)
    assert.deepEqual(a, b)
    await fetchEquipmentMaintenanceAllTblssLines({ ...scope, departmentId: '7' }, { force: true })
    assert.equal(urls.length, 6)
    await fetchEquipmentMaintenanceAllTblssLines(scope, { force: true })
    assert.equal(urls.length, 9)
  } finally {
    httpClient.defaults.adapter = originalAdapter
    clearEquipmentMaintenanceTblssLineCache()
  }
})
console.log(`${passed} filter request regressions passed`)
