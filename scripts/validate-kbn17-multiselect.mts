import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { parse } from '@vue/compiler-sfc'
import { computed, reactive, ref } from 'vue'
import { isSmtRepairWorkOrderWorkshopInvalid } from '../src/api/kbn17SmtRepairWorkOrderPortal.ts'
import { cascadeSmtRepairWorkOrderSnapshotFilterOptions } from '../src/api/kbn17SmtRepairWorkOrderPortalSnapshot.ts'
import {
  filterSmtRepairWorkOrderSummary,
  resolveSmtRepairWorkOrderSnRows,
  splitSmtRepairFilterSelection,
  mapSmtRepairWorkOrderSnapshot,
  type SmtRepairWorkOrderSummaryRow,
} from '../src/api/kbn17SmtRepairWorkOrderMapping.ts'

function source(path: string): string {
  const text = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  return path.endsWith('.vue') ? parse(text).descriptor.scriptSetup!.content : text
}

// Execute selected declarations from the real component/API with only external services replaced.
function declarations(code: string, names: string[]): string {
  const ast = ts.createSourceFile('source.ts', code, ts.ScriptTarget.Latest, true)
  return names.map((name) => {
    for (const statement of ast.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) {
        return statement.getText(ast).replace(/^export\s+/, '')
      }
      if (ts.isVariableStatement(statement)) {
        const declaration = statement.declarationList.declarations.find((item) => item.name.getText(ast) === name)
        if (declaration) return `const ${declaration.getText(ast)};`
      }
    }
    throw new Error(`Missing declaration ${name}`)
  }).join('\n')
}

function evaluate(code: string, names: string[], bindings: Record<string, unknown> = {}): any {
  const js = ts.transpileModule(`${declarations(code, names)}\n({${names.join(',')}})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  return vm.runInNewContext(js, { computed, ref, ...bindings })
}

const baseRow = {
  model: 'M381(XM-M381)', projectCodeRaw: 'M381', customProjectCode: 'C1', orderNo: 'MO-1',
  totalStock: 10, time0_12h: 1, time12_24h: 2, time1_3d: 3, time3_7d: 4, time7dPlus: 0,
}
const rows: SmtRepairWorkOrderSummaryRow[] = [
  { ...baseRow, model: 'ALL', orderNo: 'ALL', totalStock: 999 },
  baseRow,
  { ...baseRow, model: 'P62(C2)', projectCodeRaw: 'P62', customProjectCode: 'C2', orderNo: 'MO-2' },
  { ...baseRow, model: 'A971(C3)', projectCodeRaw: 'A971', customProjectCode: 'C3', orderNo: 'MO-3' },
]
const candidateSnapshot = {
  projectOptions: { options: ['M381', 'P62', 'A971', 'NO-ORDERS'] },
  moAge: { rows: rows.map((row) => ({ ...row, moCode: row.orderNo })) },
}
const snByMo = Object.fromEntries(['MO-1', 'MO-2', 'MO-3'].map((order) => [order, [
  { sn: `SN-${order}`, inboundDate: '', receiver: '', receiveTime: '' },
]]))
const passed: string[] = []
async function test(name: string, run: () => unknown) {
  await run()
  passed.push(name)
}

await test('项目、客户、工单均启用可搜索多选，保留空值表示全部', () => {
  const ast = ts.createSourceFile('fields.ts', declarations(source('src/views/Portal.vue'), ['dashboardCodeToFields']), ts.ScriptTarget.Latest, true)
  const statement = ast.statements[0] as ts.VariableStatement
  const config = statement.declarationList.declarations[0]!.initializer as ts.ObjectLiteralExpression
  const entry = config.properties.find((item) => item.name?.getText(ast) === 'smt_repair_workorder') as ts.PropertyAssignment
  const fields = evaluate(`const fields = ${entry.initializer.getText(ast)}`, ['fields']).fields
  for (const key of ['project', 'customer', 'workOrder']) {
    const field = fields.find((item: { key: string }) => item.key === key)
    assert.equal(field.fieldType, 'select')
    assert.equal(field.multiple, true)
    assert.equal(field.searchable, true)
    assert.equal(field.showSelectAll, true)
    assert.equal(field.defaultSelected, true)
    assert.equal(field.required, undefined)
  }
})

await test('候选支持不区分大小写的包含查询，搜索和勾选分别保存', () => {
  const props = reactive({ modelValue: '', options: ['A971', 'A972', 'M381'], filterable: true })
  const events: Array<[string, string]> = []
  const control = evaluate(source('src/components/common/MultiCombobox.vue'), [
    'isOpen', 'filterText', 'selectedValues', 'visibleOptions', 'updateSelection', 'toggleOption', 'handleFilterInput',
  ], { props, emit: (name: string, value: string) => {
    events.push([name, value])
    if (name === 'update:modelValue') props.modelValue = value
  } })
  control.handleFilterInput({ target: { value: 'a97' } })
  assert.deepEqual(Array.from(control.visibleOptions.value), ['A971', 'A972'])
  control.toggleOption('A971')
  control.toggleOption('M381')
  assert.equal(props.modelValue, 'A971,M381')
  assert.equal(control.filterText.value, 'a97')
  control.toggleOption('A971')
  assert.equal(props.modelValue, 'M381')
  assert.ok(events.some(([name, value]) => name === 'search' && value === 'a97'))
})

await test('多值去重、去空格、兼容全部标记', () => {
  assert.deepEqual(splitSmtRepairFilterSelection(' M381, P62,,M381,ALL,全部 '), ['M381', 'P62'])
  assert.deepEqual(splitSmtRepairFilterSelection(undefined), [])
})

await test('快照候选同字段多选取并集，项目与客户组合取交集', () => {
  const result = cascadeSmtRepairWorkOrderSnapshotFilterOptions(candidateSnapshot, {
    project: 'M381,P62', customer: 'C2,C3',
  })
  assert.deepEqual(result.project, ['A971', 'P62'])
  assert.deepEqual(result.customer, ['C1', 'C2'])
  assert.deepEqual(result.workOrder, ['MO-2'])
  assert.deepEqual(cascadeSmtRepairWorkOrderSnapshotFilterOptions(candidateSnapshot, {
    project: 'M381,P62',
  }).workOrder, ['MO-1', 'MO-2'])
  assert.deepEqual(cascadeSmtRepairWorkOrderSnapshotFilterOptions(candidateSnapshot, {
    project: 'ALL', customer: '全部',
  }).workOrder, ['MO-1', 'MO-2', 'MO-3'])
  assert.ok(cascadeSmtRepairWorkOrderSnapshotFilterOptions(candidateSnapshot).project?.includes('NO-ORDERS'))
})

await test('Portal 修改多选时逐项保留有效值，只清理不兼容项目客户工单', () => {
  const filterValues = ref({ project: '', customer: 'C1,C2,C3', workOrder: 'MO-1,MO-2,MO-3' })
  const handler = evaluate(source('src/views/Portal.vue'), ['handlePanelUpdateFieldValue'], {
    selectedDashboard: { value: { code: 'smt_repair_workorder' } }, filterValues,
    cancelPortalSnapshotRetry() {}, cancelWorkOrderSegments() {}, clearStaleRouteResolutionError() {},
    BOARD_TEST_STATUS_DASHBOARD_CODE: 'board_test_status',
    isPasteHeadFilterDashboard: () => false, isSmtLineDashboard: () => false,
    isZeroDefectFamilyDashboard: () => false, isHmiWorkOrderFilterDashboard: () => false,
    isWorkOrderFilterDashboard: () => false, isAssemblyLineDashboard: () => false,
    isCentralControlFamilyDashboard: () => false,
    copyRecord: (value: Record<string, string>) => ({ ...value }),
    getRealDashboardRouteId: () => 'route', getCachedDashboardRoutes: () => [],
    resolveSmtRepairWorkOrderSegcode: () => 'TS',
    smtRepairWorkOrderSnapshotCache: new Map([['route|TS', candidateSnapshot]]),
    cascadeSmtRepairWorkOrderSnapshotFilterOptions, splitSmtRepairFilterSelection,
    loadSmtRepairWorkOrderSnapshotCascade: async () => {},
  })
  handler.handlePanelUpdateFieldValue('project', 'M381,P62')
  assert.deepEqual({ ...filterValues.value }, {
    project: 'M381,P62', customer: 'C1,C2', workOrder: 'MO-1,MO-2',
  })
  handler.handlePanelUpdateFieldValue('customer', 'C2')
  assert.deepEqual({ ...filterValues.value }, { project: 'P62', customer: 'C2', workOrder: 'MO-2' })
})

await test('同字段多选取并集，不同字段组合取交集；ALL 按筛选结果重算', () => {
  for (const filter of [
    { project: 'M381,P62' }, { customer: 'C1,C2' }, { workOrder: 'MO-1,MO-2' },
  ]) {
    const result = filterSmtRepairWorkOrderSummary(rows, filter)
    assert.deepEqual(result.slice(1).map((row) => row.orderNo), ['MO-1', 'MO-2'])
    assert.deepEqual(
      Object.fromEntries(['totalStock', 'time0_12h', 'time12_24h', 'time1_3d', 'time3_7d', 'time7dPlus']
        .map((key) => [key, result[0]![key as keyof SmtRepairWorkOrderSummaryRow]])),
      { totalStock: 20, time0_12h: 2, time12_24h: 4, time1_3d: 6, time3_7d: 8, time7dPlus: 0 },
    )
  }
  const intersection = filterSmtRepairWorkOrderSummary(rows, { project: 'M381,P62', customer: 'C2,C3', workOrder: 'MO-2,MO-3' })
  assert.deepEqual(intersection.slice(1).map((row) => row.orderNo), ['MO-2'])
  assert.equal(filterSmtRepairWorkOrderSummary(rows, { project: 'M38' })[1]?.orderNo, 'MO-1')
})

await test('空筛选保留快照汇总，有筛选无匹配时返回零汇总', () => {
  assert.equal(filterSmtRepairWorkOrderSummary(rows, {}), rows)
  assert.equal(filterSmtRepairWorkOrderSummary(rows, { project: 'ALL' }), rows)
  for (const filter of [{ project: 'missing' }, { customer: 'missing' }, { workOrder: 'missing' }]) {
    const result = filterSmtRepairWorkOrderSummary(rows, filter)
    assert.equal(result.length, 1)
    assert.equal(result[0]?.model, 'ALL')
    assert.equal(result[0]?.totalStock, 0)
  }
})

await test('多工单合并 SN，重复工单不重复累加，缺失工单不回退全部', () => {
  assert.deepEqual(resolveSmtRepairWorkOrderSnRows(snByMo, ' MO-1,MO-2,MO-1 ').map((row) => row.sn), ['SN-MO-1', 'SN-MO-2'])
  assert.deepEqual(resolveSmtRepairWorkOrderSnRows(snByMo, 'missing'), [])
  assert.deepEqual(resolveSmtRepairWorkOrderSnRows(snByMo, '', 'MO-2'), snByMo['MO-2'])
})

await test('看板汇总和 SN 明细使用同一筛选范围，组合条件不匹配时清空明细', () => {
  const filters = ref({ project: 'M381,P62', customer: 'C2,C3', workOrder: 'MO-1,MO-2' })
  const summary = computed(() => filterSmtRepairWorkOrderSummary(rows, filters.value))
  const component = evaluate(source('src/views/dashboard/SMTRepairWorkOrderDashboard.vue'), ['filteredWorkOrderDetail'], {
    apiMode: true, activeFilters: filters, filteredWorkOrderSummary: summary, snByMo: ref(snByMo),
    selectedMoCode: ref('MO-1'), splitSmtRepairFilterSelection, resolveSmtRepairWorkOrderSnRows,
  })
  assert.deepEqual(component.filteredWorkOrderDetail.value.map((row: { sn: string }) => row.sn), ['SN-MO-2'])
  filters.value.customer = 'C3'
  assert.equal(component.filteredWorkOrderDetail.value.length, 0)
})

await test('演示模式同样按多项目、多客户和多工单筛选，不合成逗号工单号', () => {
  const filters = ref({ project: 'M381,P62', customer: 'C1,C2', workOrder: 'MO-1,MO-2' })
  const component = evaluate(source('src/views/dashboard/SMTRepairWorkOrderDashboard.vue'), ['filteredWorkOrderSummary'], {
    apiMode: false, activeFilters: filters, workOrderSummary: ref(rows), filterSeed: ref(0),
    filterSmtRepairWorkOrderSummary,
  })
  assert.deepEqual(Array.from(component.filteredWorkOrderSummary.value.slice(1), (row: SmtRepairWorkOrderSummaryRow) => row.orderNo), ['MO-1', 'MO-2'])
  filters.value.customer = 'missing'
  assert.equal(component.filteredWorkOrderSummary.value.length, 1)
  assert.equal(component.filteredWorkOrderSummary.value[0].totalStock, 0)
})

await test('快照查询和预取均保留单项目参数，多项目获取全量后本地过滤', async () => {
  const calls: Array<Record<string, unknown>> = []
  const bindings = {
    text: (value: unknown) => String(value ?? '').trim(),
    getCachedDashboardRoutes: () => [], resolveSmtRepairWorkOrderSegcode: () => 'TS',
    isSmtRepairWorkOrderWorkshopInvalid,
    splitSmtRepairFilterSelection, mapSmtRepairWorkOrderSnapshot,
    fetchDashboardSnapshot: async (_code: string, _route: string, options: Record<string, unknown>) => {
      calls.push(options)
      return { status: 200, data: { components: { smtRepairWorkOrder: {} } } }
    },
  }
  const fetcher = evaluate(source('src/api/legacyDashboardSnapshots.ts'), ['fetchSmtRepairWorkOrderSnapshot'], bindings)
  const prefetch = evaluate(source('src/api/kbn17SnapshotPrefetch.ts'), ['buildSnapshotQueryParams'], bindings)
  for (const [project, expected] of [['M381', 'M381'], ['M381,P62', undefined], ['', undefined], ['ALL', undefined]]) {
    const query = { routeId: 'kbn17-test-multi', project }
    await fetcher.fetchSmtRepairWorkOrderSnapshot(query)
    const params = calls.at(-1)!.queryParams as Record<string, string>
    assert.equal(params.segcode, 'TS')
    assert.equal(params.projectCode, expected)
    const prefetchParams = prefetch.buildSnapshotQueryParams(query)
    assert.equal(prefetchParams.segcode, 'TS')
    assert.equal(prefetchParams.projectCode, expected)
  }
})

// eslint-disable-next-line no-console
console.log(`All ${passed.length} KBN-17 multiselect tests passed`)
