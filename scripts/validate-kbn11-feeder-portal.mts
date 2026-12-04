import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { parse } from '@vue/compiler-sfc'
import { computed, reactive, ref } from 'vue'
import { cascadeFeederFilterOptions } from '../src/api/kbn11FeederPortal.ts'
import { resolveLoadedDashboardRouteId } from '../src/api/dashboardRouteResolve.ts'

const results: Array<{ name: string; ok: boolean; message?: string }> = []

function test(name: string, fn: () => void): void {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

const feederRoutes = [
  {
    routeId: 'KBN11_HZ_AE~ae-1',
    factoryCode: 'LCT_MESAE',
    displayName: '汽车电子',
    segName: '汽车电子',
    sscodes: ['AE01'],
  },
  {
    routeId: 'KBN11_HZ_3H~3h-1',
    factoryCode: 'LCT_MES3HSMT',
    displayName: '惠州3号楼SMT',
    segName: '三号楼SMT',
    sscodes: ['34S11'],
  },
  {
    routeId: 'KBN11_HZ_SMT~hz-1',
    factoryCode: 'LCT_MESSMT',
    displayName: '惠州SMT',
    segName: '二期四楼',
    sscodes: ['24S04'],
  },
  {
    routeId: 'KBN11_NC_SMT~nc-1',
    factoryCode: 'LCT_MESNCSMT',
    displayName: '南昌SMT',
    segName: '制造一部',
    sscodes: ['N4SMT01', 'N4SMT02'],
  },
]

test('Feeder 基地只展示惠州和南昌，不把账套码当作基地', () => {
  const options = cascadeFeederFilterOptions(feederRoutes, {})
  assert.deepEqual([...options.base ?? []].sort(), ['南昌', '惠州'])
  assert.ok(!(options.base ?? []).includes('LCT_MESAE'))
  assert.ok(!(options.base ?? []).includes('LCT_MES3HSMT'))
})

test('LCT_MESAE / LCT_MES3HSMT 归入惠州，制造部展示账套名称', () => {
  const options = cascadeFeederFilterOptions(feederRoutes, { base: '惠州' })
  assert.deepEqual([...options.department ?? []].sort(), ['惠州-制造-制造三部【三期】', '惠州-制造-制造三部【二期】', '惠州-制造-汽车电子【三期】'])
  assert.ok(!(options.department ?? []).includes('LCT_MESAE'))
  assert.ok(!(options.department ?? []).includes('LCT_MES3HSMT'))
})

test('选择惠州-汽车电子后只级联该账套下的车间和线体', () => {
  const options = cascadeFeederFilterOptions(feederRoutes, {
    base: '惠州',
    department: '汽车电子',
  })
  assert.deepEqual(options.workshop, ['汽车电子'])
  const withWorkshop = cascadeFeederFilterOptions(feederRoutes, {
    base: '惠州',
    department: '汽车电子',
    workshop: '汽车电子',
  })
  assert.deepEqual(withWorkshop.line, ['AE01'])
})

test('南昌账套不会出现在惠州制造部里', () => {
  const options = cascadeFeederFilterOptions(feederRoutes, { base: '惠州' })
  assert.ok(!(options.department ?? []).some((value) => value.startsWith('南昌')))
  const nanchang = cascadeFeederFilterOptions(feederRoutes, { base: '南昌' })
  assert.deepEqual(nanchang.department, ['南昌-制造-制造一部'])
})

test('没有 displayName 时仍把 LCT_MESAE 映射到惠州，制造部回退为汽车电子', () => {
  const options = cascadeFeederFilterOptions(
    [{ routeId: 'KBN11_HZ_AE~ae-2', factoryCode: 'LCT_MESAE', segName: 'AE车间' }],
    { base: '惠州' },
  )
  assert.deepEqual(options.department, ['惠州-制造-汽车电子【三期】'])
})

test('按账套中文名可以解析到 Feeder 路由', () => {
  const routeId = resolveLoadedDashboardRouteId('FEEDER_MAINTENANCE_WARNING', feederRoutes, {
    department: '汽车电子',
    workshop: '汽车电子',
  })
  assert.equal(routeId, 'KBN11_HZ_AE~ae-1')
})

const duplicateWorkshopRoutes = [
  {
    routeId: 'KBN11_HZ_3H~uuid-a',
    factoryCode: 'LCT_MES3HSMT',
    displayName: '惠州3号楼SMT',
    segName: '3号楼四楼',
    sscodes: ['34S11', '34S12'],
  },
  {
    routeId: 'KBN11_HZ_3H~uuid-b',
    factoryCode: 'LCT_MES3HSMT',
    displayName: '惠州3号楼SMT',
    segName: '3号楼四楼',
    sscodes: ['34S15'],
  },
  {
    routeId: 'KBN11_HZ_3H~uuid-c',
    factoryCode: 'LCT_MES3HSMT',
    displayName: '惠州3号楼SMT',
    segName: '3号楼五楼',
    sscodes: ['34S20'],
  },
]

test('同一账套下 SEGNAME 重复时，车间选项追加线体后缀区分', () => {
  const options = cascadeFeederFilterOptions(duplicateWorkshopRoutes, {
    base: '惠州',
    department: '惠州3号楼SMT',
  })
  assert.deepEqual(options.workshop, [
    '3号楼四楼 (34S11,34S12)',
    '3号楼四楼 (34S15)',
    '3号楼五楼',
  ])
})

test('带后缀的车间名可以唯一解析到对应 routeId', () => {
  const routeId = resolveLoadedDashboardRouteId('FEEDER_MAINTENANCE_WARNING', duplicateWorkshopRoutes, {
    base: '惠州',
    department: '惠州3号楼SMT',
    workshop: '3号楼四楼 (34S15)',
  })
  assert.equal(routeId, 'KBN11_HZ_3H~uuid-b')
})

test('没有线体配置时，重复车间回退用 viewSetId 短码区分', () => {
  const routes = [
    {
      routeId: 'KBN11_HZ_3H~8c9396dd-7ce2-446e-b25a-d830b74655a2',
      factoryCode: 'LCT_MES3HSMT',
      displayName: '惠州3号楼SMT',
      segName: '3号楼四楼',
      sscodes: [],
    },
    {
      routeId: 'KBN11_HZ_3H~258904b6-934a-4910-89c9-ab5ff8d9c354',
      factoryCode: 'LCT_MES3HSMT',
      displayName: '惠州3号楼SMT',
      segName: '3号楼四楼',
      sscodes: [],
    },
  ]
  const options = cascadeFeederFilterOptions(routes, {
    base: '惠州',
    department: '惠州3号楼SMT',
  })
  assert.deepEqual(
    [...options.workshop].sort(),
    ['3号楼四楼 (258904b6…)', '3号楼四楼 (8c9396dd…)'].sort(),
  )
})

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
const fieldConfig = (fieldsAst.statements[0] as ts.VariableStatement).declarationList.declarations[0]!.initializer as ts.ObjectLiteralExpression
const feederEntry = fieldConfig.properties.find((item) => item.name?.getText(fieldsAst) === 'feeder_maintenance') as ts.PropertyAssignment
const feederFieldsSource = `const fields = ${feederEntry.initializer.getText(fieldsAst)}`

function assertLineConfig(code: string): void {
  const field = evaluate(code, ['fields']).fields.find((item: { key: string }) => item.key === 'line')
  assert.equal(field.fieldType, 'select')
  assert.equal(field.multiple, true)
  assert.equal(field.searchable, true)
  assert.equal(field.showSelectAll, true)
  assert.equal(field.compactDropdown, true)
  assert.equal(field.allowInput, false)
  assert.equal(field.dependsOn, 'workshop')
  assert.equal(field.placeholder, '请选择线体')
}

test('线体支持搜索多选、全选、清空，placeholder 与上级依赖保持原样', () => assertLineConfig(feederFieldsSource))

test('线体选择、全选及清空不改变车间路由或缩小线体候选', () => {
  for (const line of ['N4SMT01', 'N4SMT01,N4SMT02', '']) {
    const query = { base: '南昌', department: '南昌-制造-制造一部', workshop: '制造一部', line }
    assert.equal(resolveLoadedDashboardRouteId('FEEDER_MAINTENANCE_WARNING', feederRoutes, query), 'KBN11_NC_SMT~nc-1')
    assert.deepEqual(cascadeFeederFilterOptions(feederRoutes, query).line, ['N4SMT01', 'N4SMT02'])
  }
})

test('真实多选控件支持大小写无关的包含搜索，连续勾选及全选清空', () => {
  const props = reactive({ modelValue: '', options: ['N4SMT01', 'N4SMT02', 'N5SMT01'], filterable: true })
  const searches: string[] = []
  const control = evaluate(source('src/components/common/MultiCombobox.vue'), [
    'isOpen', 'filterText', 'selectedValues', 'visibleOptions', 'isAllSelected',
    'updateSelection', 'toggleOption', 'handleFilterInput', 'selectAllOrToggle', 'clearSelection',
  ], { props, emit: (event: string, value: string) => {
    if (event === 'update:modelValue') props.modelValue = value
    if (event === 'search') searches.push(value)
  } })
  control.handleFilterInput({ target: { value: ' 4smt0 ' } })
  assert.deepEqual(Array.from(control.visibleOptions.value), ['N4SMT01', 'N4SMT02'])
  control.toggleOption('N4SMT01')
  control.toggleOption('N4SMT02')
  assert.equal(props.modelValue, 'N4SMT01,N4SMT02')
  assert.equal(control.filterText.value, ' 4smt0 ')
  control.toggleOption('N4SMT01')
  assert.equal(props.modelValue, 'N4SMT02')
  control.selectAllOrToggle()
  assert.deepEqual(props.modelValue.split(',').sort(), ['N4SMT01', 'N4SMT02'])
  control.selectAllOrToggle()
  assert.equal(props.modelValue, '')
  assert.deepEqual(searches, ['4smt0'])
})

const dashboardSource = source('src/views/dashboard/FeederMaintenanceDashboard.vue')
function assertDashboardFiltering(code: string): void {
  const dashboardQuery = ref({ line: ' n4smt01, N4SMT02, N4SMT01, , ' })
  const statusOverview = ref({ normal: 54, warning: 7, overdue: 9, online: 70, offline: 0 })
  const component = evaluate(code, [
    'selectedLine', 'selectedLines', 'matchesSelectedLine', 'hasLineActivity',
    'visibleLineStatistics', 'lineDetailColumns', 'lineDetailSummary',
    'visibleWarningList', 'visibleOverdueList', 'visibleStatusOverview',
  ], {
    apiMode: true, dashboardQuery, statusOverview,
    lineStatistics: ref([
      { line: ' N4SMT01 ', total: 10, warning: 2, overdue: 1 },
      { line: 'N4SMT02', total: 20, warning: 3, overdue: 4 },
      { line: 'N5SMT01', total: 40, warning: 2, overdue: 4 },
    ]),
    warningList: ref(['N4SMT01', 'N4SMT02', 'N5SMT01'].map((area) => ({ area }))),
    overdueList: ref(['N4SMT02', 'N5SMT01'].map((area) => ({ area }))),
  })
  assert.equal(component.lineDetailColumns.value.length, 2)
  assert.deepEqual({ ...component.lineDetailSummary.value }, { line: '统计', total: 30, warning: 5, overdue: 5 })
  assert.deepEqual({ ...component.visibleStatusOverview.value }, { normal: 20, warning: 5, overdue: 5, online: 30, offline: 0 })
  assert.deepEqual(Array.from(component.visibleWarningList.value, (row: { area: string }) => row.area), ['N4SMT01', 'N4SMT02'])
  assert.deepEqual(Array.from(component.visibleOverdueList.value, (row: { area: string }) => row.area), ['N4SMT02'])
  dashboardQuery.value.line = 'N4SMT01'
  assert.equal(component.lineDetailSummary.value.total, 10)
  assert.equal(component.visibleWarningList.value.length, 1)
  assert.equal(component.visibleOverdueList.value.length, 0)
  dashboardQuery.value.line = 'missing'
  assert.equal(component.lineDetailColumns.value.length, 0)
  assert.equal(component.lineDetailSummary.value.total, 0)
  assert.equal(component.visibleStatusOverview.value.online, 0)
  assert.equal(component.visibleWarningList.value.length, 0)
  assert.equal(component.visibleOverdueList.value.length, 0)
  for (const empty of ['', ' , , ']) {
    dashboardQuery.value.line = empty
    assert.equal(component.lineDetailColumns.value.length, 3)
    assert.equal(component.visibleWarningList.value.length, 3)
    assert.equal(component.visibleOverdueList.value.length, 2)
    assert.equal(component.lineDetailSummary.value.total, 70)
    assert.equal(component.visibleStatusOverview.value, statusOverview.value)
  }
}

test('多线体取并集、去空格去重，汇总/状态卡/预警/超期同范围，清空恢复全部', () => assertDashboardFiltering(dashboardSource))

test('内存变异关闭多选、搜索或恢复单值匹配时，回归必须失败', () => {
  for (const [before, after] of [['multiple: true', 'multiple: false'], ['searchable: true', 'searchable: false'], ["placeholder: '请选择线体'", "placeholder: '新提示'"]]) {
    assert.ok(feederFieldsSource.includes(before))
    assert.throws(() => assertLineConfig(feederFieldsSource.replace(before, after)), { name: 'AssertionError' })
  }
  const before = 'selectedLines.value.has(line.trim().toLowerCase())'
  assert.ok(dashboardSource.includes(before))
  assert.throws(() => assertDashboardFiltering(dashboardSource.replace(before, 'line.trim().toLowerCase() === selectedLine.value.toLowerCase()')), { name: 'AssertionError' })
})

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  console.log(`${item.ok ? 'ok' : 'not ok'} - ${item.name}${item.message ? `: ${item.message}` : ''}`)
}
if (failed.length > 0) {
  process.exitCode = 1
}
