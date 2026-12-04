import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { parse } from '@vue/compiler-sfc'
import { computed, reactive, ref } from 'vue'
import { httpClient } from '../src/api/http.ts'
import { clearDashboardSnapshotCache } from '../src/api/dashboardSnapshots.ts'
import { fetchProductionProcessWipSnapshot } from '../src/api/kbn05ProductionProcessWipSnapshot.ts'
import { fetchProductionProcessWipSnapshot as fetchLegacySnapshot } from '../src/api/legacyDashboardSnapshots.ts'
import { resolveProductionProcessWipLineFilter } from '../src/api/kbn05ProductionProcessWipStationWip.ts'

// Execute the real Portal configuration and multi-select logic without a browser.
function source(path: string): string {
  return parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')).descriptor.scriptSetup!.content
}

function declarations(code: string, names: string[]): string {
  const ast = ts.createSourceFile('source.ts', code, ts.ScriptTarget.Latest, true)
  return names.map((name) => {
    for (const statement of ast.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) return statement.getText(ast)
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

const portalSource = source('src/views/Portal.vue')
const fieldsAst = ts.createSourceFile('fields.ts', declarations(portalSource, ['dashboardCodeToFields']), ts.ScriptTarget.Latest, true)
const config = (fieldsAst.statements[0] as ts.VariableStatement).declarationList.declarations[0]!.initializer as ts.ObjectLiteralExpression
const entry = config.properties.find((item) => item.name?.getText(fieldsAst) === 'production_process_wip') as ts.PropertyAssignment
const fieldsSource = `const fields = ${entry.initializer.getText(fieldsAst)}`

function assertLineControl(code: string, controlSource: string): void {
  const fields = evaluate(code, ['fields']).fields
  const line = fields.find((field: { key: string }) => field.key === 'line')
  assert.equal(line.fieldType, 'select')
  assert.equal(line.multiple, true)
  assert.equal(line.searchable, true)
  assert.equal(line.showSelectAll, true)
  assert.equal(line.compactDropdown, true)
  assert.equal(line.dependsOn, 'processSection')
  assert.equal(line.placeholder, '请选择线体')

  const props = reactive({ modelValue: '', options: ['23T01', '23T02', '12T09'], filterable: line.searchable })
  const searches: string[] = []
  const control = evaluate(controlSource, [
    'isOpen', 'filterText', 'selectedValues', 'visibleOptions', 'isAllSelected',
    'updateSelection', 'toggleOption', 'handleFilterInput', 'selectAllOrToggle', 'clearSelection',
  ], { props, emit: (name: string, value: string) => {
    if (name === 'update:modelValue') props.modelValue = value
    if (name === 'search') searches.push(value)
  } })
  control.handleFilterInput({ target: { value: ' 3t0 ' } })
  assert.deepEqual(Array.from(control.visibleOptions.value), ['23T01', '23T02'])
  control.toggleOption('23T01')
  control.toggleOption('23T02')
  assert.equal(props.modelValue, '23T01,23T02')
  assert.equal(control.filterText.value, ' 3t0 ')
  assert.deepEqual(searches, ['3t0'])

  const filterValues = ref({ base: '惠州', department: '账套', workshop: '车间', processSection: '板测', line: props.modelValue })
  const preview = evaluate(portalSource, ['previewQuery'], {
    selectedDashboard: ref({ code: 'production_process_wip', fields }),
    selectedFields: ref(new Set(fields.map((field: { key: string }) => field.key))),
    filterValues, copyRecord: (value: object) => ({ ...value }),
    isSmtLineDashboard: () => false, isHmiWorkOrderFilterDashboard: () => false,
    getRealDashboardRouteId: () => 'kbn05-test-multi',
  })
  assert.equal(preview.previewQuery.value.line, '23T01,23T02')
  assert.equal(preview.previewQuery.value.routeId, 'kbn05-test-multi')
  control.toggleOption('23T01')
  assert.equal(props.modelValue, '23T02')
  control.selectAllOrToggle()
  assert.deepEqual(props.modelValue.split(',').sort(), ['23T01', '23T02'])
  control.clearSelection()
  assert.equal(props.modelValue, '')
  filterValues.value.line = props.modelValue
  assert.equal(preview.previewQuery.value.line, undefined)
}

const controlSource = source('src/components/common/MultiCombobox.vue')
assertLineControl(fieldsSource, controlSource)
for (const [before, after] of [
  ['multiple: true', 'multiple: false'], ['searchable: true', 'searchable: false'],
  ["placeholder: '请选择线体'", "placeholder: '新提示'"],
]) {
  assert.ok(fieldsSource.includes(before))
  assert.throws(() => assertLineControl(fieldsSource.replace(before, after), controlSource), { name: 'AssertionError' })
}
assert.ok(controlSource.includes('option.toLowerCase().includes(search)'))
assert.throws(() => assertLineControl(fieldsSource, controlSource.replace('option.toLowerCase().includes(search)', 'option === search')), { name: 'AssertionError' })

const rows = [
  { lineCode: '34S01', moCode: 'MO-1', wipSum: 100, operationValues: { SVI: 70, MBT: 30 } },
  { lineCode: '34S02', moCode: 'MO-2', wipSum: 30, operationValues: { SVI: 20, MBT: 10 } },
  { lineCode: '34S02', moCode: 'MO-3', wipSum: 20, operationValues: { SVI: 10, MBT: 10 } },
  { lineCode: '34S03', moCode: 'MO-4', wipSum: 200, operationValues: { SVI: 150, MBT: 50 } },
]
const payload = {
  components: {
    productionProcessWip: {
      lineStationWip: {
        titleTemplate: '{lineCode}线（{moCode}）工站WIP',
        defaultSelection: { lineCode: '34S01', moCode: 'MO-1' },
        series: [{ opUnifiedName: 'SVI', wip: 999 }],
      },
      lineWipAnalysis: {
        series: [
          { sscode: '34S01', wip: 100, workOrderCount: 1 },
          { sscode: '34S02', wip: 50, workOrderCount: 2 },
          { sscode: '34S03', wip: 200, workOrderCount: 1 },
        ],
      },
      detailTable: { rows },
      operationColumns: ['SVI', 'MBT'].map((name, index) => ({
        columnKey: name, opUnifiedName: name, sortNo: index + 1,
      })),
    },
  },
}

assert.equal(resolveProductionProcessWipLineFilter({ line: ' 34S02,34s02,,34S03 ' }), '34S02,34S03')
for (const line of ['', ' , ', '全线', 'all_lines', '34S02,all lines']) {
  assert.equal(resolveProductionProcessWipLineFilter({ line }), null)
}
assert.equal(resolveProductionProcessWipLineFilter({ lineCode: '34S02' }), '34S02')
assert.equal(resolveProductionProcessWipLineFilter({ sscode: '34S03' }), '34S03')

const originalAdapter = httpClient.defaults.adapter
httpClient.defaults.adapter = async (config) => ({
  status: 200, statusText: 'OK', headers: {}, config, data: payload,
})

try {
  for (const fetchSnapshot of [fetchProductionProcessWipSnapshot, fetchLegacySnapshot]) {
    const query = { routeId: 'kbn05-test-multi' }
    const multi = (await fetchSnapshot({ ...query, line: ' 34s02,34S03,34S02 ' })).data!
    assert.deepEqual(multi.projectInfo.map((row) => row.workOrder), ['MO-2', 'MO-3', 'MO-4'])
    assert.deepEqual(multi.lineWIPAnalysis, {
      categories: ['34S02', '34S03'], wipValues: [50, 200], orderValues: [2, 1],
    })
    assert.equal(multi.lineWIP.title, '34S03线（MO-4）工站WIP')
    assert.deepEqual(multi.lineWIP.values, [150, 50])

    const includesDefault = (await fetchSnapshot({ ...query, line: '34S01,34S03' })).data!
    assert.equal(includesDefault.lineWIP.title, '34S01线（MO-1）工站WIP')
    assert.deepEqual(includesDefault.lineWIP.values, [70, 30])

    const single = (await fetchSnapshot({ ...query, line: '34S02' })).data!
    assert.equal(single.projectInfo.length, 2)
    assert.deepEqual(single.lineWIPAnalysis.categories, ['34S02'])
    assert.equal(single.lineWIP.title, '34S02线（MO-2）工站WIP')
    assert.deepEqual(single.lineWIP.values, [30, 20])

    for (const line of ['', '全线']) {
      const all = (await fetchSnapshot({ ...query, line })).data!
      assert.equal(all.projectInfo.length, 4)
      assert.deepEqual(all.lineWIPAnalysis.categories, ['34S01', '34S02', '34S03'])
      assert.deepEqual(all.lineWIP.values, [70, 30])
    }

    const missing = (await fetchSnapshot({ ...query, line: 'MISSING-1,MISSING-2' })).data!
    assert.deepEqual(missing.projectInfo, [])
    assert.deepEqual(missing.lineWIPAnalysis.categories, [])
    assert.deepEqual(missing.lineWIP.values, [null, null])
    assert.ok(!missing.lineWIP.title.includes('MO-1'))
  }
} finally {
  httpClient.defaults.adapter = originalAdapter
  clearDashboardSnapshotCache('PRODUCTION_PROCESS_WIP')
}

// eslint-disable-next-line no-console
console.log('✓ KBN-05 多选：两套快照映射 / 明细并集 / 图表范围 / 默认线体 / 单选兼容 / 全线 / 无匹配')
// eslint-disable-next-line no-console
console.log('✓ KBN-05 筛选入口：原 placeholder / 多选搜索 / 连续勾选 / 全选清空 / CSV 查询 / 4 项内存变异')
