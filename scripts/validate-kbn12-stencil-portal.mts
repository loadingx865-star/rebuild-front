import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import * as kbn12 from '../src/api/kbn12StencilPortal.ts'
import { buildStencilModelScopeKey, collectStencilModels } from '../src/api/kbn12StencilModelOptions.ts'
import { copyRecord } from '../src/utils/plainRecord.ts'
import { httpClient } from '../src/utils/request.ts'
import {
  buildStencilStatusDetailsQuery,
  mapStencilStatusRows,
  sortStencilStatusRowsByDateTimeDescending,
  stencilDetailWorkOrderCode,
  stencilStatusLabel,
} from '../src/api/legacyDashboardSnapshots.ts'
import * as routeResolve from '../src/api/dashboardRouteResolve.ts'
import {
  isCascadeParentBlocking,
} from '../src/components/portal/filterPanelBehavior.ts'
import {
  buildDashboardSnapshotScopeKey,
  SNAPSHOT_SCOPE_DASHBOARD_CODES,
} from '../src/api/dashboardSnapshotScope.ts'

const portalSource = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
const routerSource = readFileSync(new URL('../src/router/index.ts', import.meta.url), 'utf8')
const filterSource = readFileSync(new URL('../src/api/dashboardFilters.ts', import.meta.url), 'utf8')
const stencilDashboardSource = readFileSync(new URL('../src/views/dashboard/StencilStatusDashboard.vue', import.meta.url), 'utf8')
const stencilPaginationSource = readFileSync(new URL('../src/composables/useStencilDetailsPagination.ts', import.meta.url), 'utf8')
const multiComboboxSource = readFileSync(new URL('../src/components/common/MultiCombobox.vue', import.meta.url), 'utf8')
const legacySnapshotsSource = readFileSync(new URL('../src/api/legacyDashboardSnapshots.ts', import.meta.url), 'utf8')
const { resolveLoadedDashboardRouteId, matchDashboardRouteId } = routeResolve

const results: Array<{ name: string; ok: boolean; message?: string }> = []
const pending: Array<Promise<void>> = []

function test(name: string, fn: () => void | Promise<void>): void {
  pending.push((async () => {
    try {
      await fn()
      results.push({ name, ok: true })
    } catch (error) {
      results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
    }
  })())
}

function productionFn<T extends (...args: never[]) => unknown>(mod: object, name: string): T {
  const value = (mod as Record<string, unknown>)[name]
  assert.equal(typeof value, 'function', `${name} must be a callable production export`)
  return value as T
}

function buildStencilStatusSnapshotQuery(
  routeQuery?: Record<string, unknown>,
  previewQuery?: Record<string, string>,
): Record<string, unknown> {
  return productionFn<(
    routeQuery?: Record<string, unknown>,
    previewQuery?: Record<string, string>,
  ) => Record<string, unknown>>(kbn12, 'buildStencilStatusSnapshotQuery')(routeQuery, previewQuery)
}

function stencilFieldBlock(): string {
  const match = portalSource.match(/stencil_status: \[([\s\S]*?)\n  \],\n  board_test_status:/)
  assert.ok(match, 'Portal must define stencil_status fields')
  return match[1]
}

function portalFunctions(source: string, names: string[]): string {
  const ast = ts.createSourceFile('Portal.ts', source, ts.ScriptTarget.Latest, true)
  return names.map((name) => {
    const node = ast.statements.find((statement) => ts.isFunctionDeclaration(statement) && statement.name?.text === name)
    assert.ok(node, `${name} must exist`)
    return node.getText(ast)
  }).join('\n')
}

function assertModelCandidatesSurvive(source: string): void {
  const models = ['M149 MB', 'M150 MB', 'M151 MB']
  const filterValues = { value: { base: '惠州', accountSet: '惠州-制造-SMT库', workshop: 'SMT二车间', line: '24S04', model: '' } }
  const filterOptionsMap = { value: { stencil_status: { model: models } } }
  const code = portalFunctions(source, ['handlePanelUpdateFieldValue', 'primeStencilStatusFilterOptions'])
  const change = vm.runInNewContext(ts.transpileModule(`${code}\nhandlePanelUpdateFieldValue`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    selectedDashboard: { value: { code: 'stencil_status' } }, filterValues, filterOptionsMap, copyRecord,
    cancelPortalSnapshotRetry() {}, cancelWorkOrderSegments() {}, clearRealCascadeDescendants() {},
    clearStaleRouteResolutionError() {},
    getRealDashboardFilterOptions: () => ({}),
    buildStencilAccountScopeKey: kbn12.buildStencilAccountScopeKey,
    stencilAccountScopeMatches: kbn12.stencilAccountScopeMatches,
    buildStencilFilterScopeKey: kbn12.buildStencilFilterScopeKey,
    buildStencilModelScopeKey,
    displayStencilStatusFilterOptions: kbn12.displayStencilStatusFilterOptions,
  })
  for (const selection of ['M149 MB', 'M149 MB,M150 MB', 'M150 MB', '']) {
    change('model', selection)
    assert.equal(filterValues.value.model, selection)
    assert.equal(filterValues.value.line, '24S04')
    assert.equal(filterOptionsMap.value.stencil_status.model, models, '勾选/取消/清空机型不得重置候选列表')
  }
}

const FEEDER_MONITOR_ACCOUNT_SETS = [
  '惠州-制造-制造一部',
  '惠州-制造-制造三部',
  '惠州-制造-制造五部',
  '惠州-制造-SMT库',
  '惠州3号楼SMT',
  '汽车电子',
  '南昌-制造-组包库',
  '南昌-制造-荣耀库',
  '南昌-制造-华为库',
  '南昌-制造-SMT库',
]

test('StencilStatusDashboard renders the active backend page in the table body', () => {
  assert.match(stencilDashboardSource, /v-for="item in displayedStencilRows"/)
  assert.match(stencilDashboardSource, /tableRowRangeLabel/)
  assert.match(stencilDashboardSource, /tableViewportWidthPx/)
  assert.match(stencilDashboardSource, /STENCIL_VISIBLE_ROW_COUNT = 10/)
  assert.match(stencilDashboardSource, /const bodyViewport = wrapper\.clientHeight - headerHeight/)
  assert.match(stencilDashboardSource, /STENCIL_TABLE_EDGE_GUARD_PX = 2/)
  assert.match(
    stencilDashboardSource,
    /\(bodyViewport - STENCIL_TABLE_EDGE_GUARD_PX\) \/ STENCIL_VISIBLE_ROW_COUNT/,
    'row height must distribute the usable body viewport across all ten rows',
  )
  assert.match(stencilDashboardSource, /--tech-table-row-height/, 'row height must derive from the available body viewport')
  assert.match(stencilDashboardSource, /tableColumnWidths/)
  assert.match(stencilDashboardSource, /STENCIL_CORE_VISIBLE_EDGE_GUARD_PX = 2/)
  assert.match(
    stencilDashboardSource,
    /tableViewportWidthPx\.value - STENCIL_CORE_VISIBLE_EDGE_GUARD_PX/,
    '张力差F must stop before the right scrollport edge',
  )
  assert.match(
    stencilDashboardSource,
    /const coreWidthScale = coreMinimumWidth > coreViewportWidth/,
    'real-data column width must contract only enough to keep 张力差F visible',
  )
  assert.match(stencilDashboardSource, /--tech-table-width/)
  assert.match(stencilDashboardSource, /STENCIL_CORE_COLUMN_KEYS/)
  assert.match(stencilDashboardSource, /layoutStencilTableMetrics/)
  assert.match(stencilDashboardSource, /data-fixed-body-rows="10"/)
  assert.doesNotMatch(stencilDashboardSource, /table-scroll-sentinel/)
  assert.match(stencilDashboardSource, /const displayedStencilRows = computed/)
  assert.doesNotMatch(stencilDashboardSource, /useTechTableRowSnap\(/)
})

test('StencilStatusDashboard keeps an independent fixed header while the body scrolls continuously', () => {
  assert.match(stencilDashboardSource, /STENCIL_TABLE_HEADER_HEIGHT_PX = 48/)
  assert.match(stencilDashboardSource, /STENCIL_TABLE_BODY_FONT_PX = 24/)
  assert.match(stencilDashboardSource, /STENCIL_TABLE_HEADER_FONT_PX = 22/)
  assert.match(stencilDashboardSource, /class="tech-table tech-table--header"/)
  assert.match(stencilDashboardSource, /class="tech-table tech-table--body"/)
  assert.match(stencilDashboardSource, /\.tech-table--header \{\s*position: sticky;\s*top: 0;\s*z-index: 7;/)
  assert.match(stencilDashboardSource, /\.table-wrapper \{[\s\S]*?overflow-y: auto;/)
  assert.match(stencilDashboardSource, /scroll-snap-type: y mandatory/)
  assert.match(stencilDashboardSource, /\.tech-table--body tbody tr \{\s*scroll-snap-align: start;/)
})

test('StencilStatusDashboard preserves native vertical mouse-wheel scrolling', () => {
  assert.match(stencilDashboardSource, /Math\.abs\(event\.deltaX\) > Math\.abs\(event\.deltaY\)/)
  assert.match(stencilDashboardSource, /if \(!horizontalGesture \|\| wrapper\.scrollWidth <= wrapper\.clientWidth\) return/)
  assert.match(stencilDashboardSource, /const horizontalDelta = event\.shiftKey \? event\.deltaY : event\.deltaX/)
  assert.doesNotMatch(stencilDashboardSource, /const horizontalDelta = event\.deltaX !== 0 \? event\.deltaX : \(event\.shiftKey \? event\.deltaY : 0\)/)
})

test('钢网状态明细接入后端分页与重复 sort 参数，保留原有筛选口径', () => {
  assert.match(stencilDashboardSource, /import FeederDetailTablePagination from '@\/components\/dashboard\/FeederDetailTablePagination\.vue'/)
  assert.match(stencilDashboardSource, /class="stencil-status-pagination"[\s\S]*:current-page="displayedPage"[\s\S]*:total-pages="displayedTotalPages"/)
  assert.match(stencilDashboardSource, /@next="setStencilPage\(displayedPage \+ 1\)"/)
  assert.match(stencilPaginationSource, /fetchStencilStatusDetailsPage/)
  assert.match(stencilDashboardSource, /const detailsServerEligible = computed/)
  const eligibility = stencilDashboardSource.match(/const detailsServerEligible = computed\(\(\) => \{([\s\S]*?)\n\}\)/)?.[1]
  assert.ok(eligibility)
  assert.doesNotMatch(eligibility, /modelFilter|statusFilter|filteredStencilData/, '门户默认机型/状态不得阻止调用后端排序')
  assert.match(stencilDashboardSource, /detailsServerEligible = computed[\s\S]*!activeQuickFilter\.value/)
  assert.match(legacySnapshotsSource, /params\.append\('sort'/)
  assert.match(legacySnapshotsSource, /params\.set\('page'/)
  assert.match(legacySnapshotsSource, /params\.set\('pageSize'/)
  assert.match(stencilDashboardSource, /v-for="item in displayedStencilRows"/)
  assert.match(stencilDashboardSource, /\.stencil-status-pagination \{[\s\S]*margin-top: 0;[\s\S]*padding-top: 0;/)
})

test('钢网状态分页查询只发送 page/pageSize 与重复 sort，不发送筛选参数', () => {
  const params = buildStencilStatusDetailsQuery(2, 10, [
    { column: 'date', direction: 'desc' },
    { column: 'time', direction: 'asc' },
  ])
  assert.equal(params.get('page'), '2')
  assert.equal(params.get('pageSize'), '10')
  assert.deepEqual(params.getAll('sort'), ['resumeDate,desc', 'resumeTime,asc'])
  assert.equal([...params.keys()].filter((key) => key !== 'page' && key !== 'pageSize' && key !== 'sort').length, 0)
})

test('Portal stencil filters: 路由级联 + 独立明细机型/状态筛选', () => {
  const block = stencilFieldBlock()
  const keys = [...block.matchAll(/key: '([^']+)'/g)].map((item) => item[1])
  assert.deepEqual(keys, ['base', 'accountSet', 'workshop', 'line', 'model', 'status'])
  assert.match(block, /key: 'base'[\s\S]*label: '基地'[\s\S]*required: true/)
  assert.match(block, /key: 'accountSet'[\s\S]*label: '账套'[\s\S]*required: true[\s\S]*dependsOn: 'base'/)
  assert.match(block, /key: 'workshop'[\s\S]*label: '制造部'[\s\S]*dependsOn: 'accountSet'/)
  assert.match(block, /key: 'line'[\s\S]*label: '线体'[\s\S]*multiple: true[\s\S]*showSelectAll: true[\s\S]*required: false[\s\S]*dependsOn: 'accountSet'/)
  assert.match(block, /key: 'model'[\s\S]*label: '机型'[\s\S]*fieldType: 'select'[\s\S]*multiple: true[\s\S]*showSelectAll: true[\s\S]*searchable: true[\s\S]*defaultSelected: true/)
  assert.doesNotMatch(block, /key: 'model'[\s\S]*dependsOn:/)
  assert.match(block, /key: 'model'[\s\S]*placeholder: '请选择机型'/)
  assert.doesNotMatch(block, /majorLine/)
  assert.match(block, /key: 'status'[\s\S]*label: '状态'[\s\S]*multiple: true[\s\S]*showSelectAll: true/)
  assert.match(block, /placeholder: '不选则展示全部数据'/)
  assert.match(portalSource, /stencil_status: \['base', 'accountSet', 'workshop', 'line'\]/)
  assert.doesNotMatch(portalSource, /stencil_status: \['base', 'accountSet', 'workshop', 'line', 'model'/)
  assert.match(stencilDashboardSource, /matchesQueryValue\(item\.model, 'model'\)/)
})

test('机型多选连续勾选/取消/清空保留完整候选，恢复旧清空逻辑时断言必须失败', () => {
  assertModelCandidatesSurvive(portalSource)
  const broken = portalSource.replace("key !== 'status' && key !== 'model'", "key !== 'status'")
  assert.notEqual(broken, portalSource)
  assert.throws(() => assertModelCandidatesSurvive(broken), /不得重置候选列表/)
})

test('机型候选从当前上游快照派生，兼容 model/longcheerModel/bpcode 且不受已选机型限制', () => {
  const query = { base: '惠州', accountSet: '惠州-制造-SMT库', workshop: 'SMT二车间', line: '24S04', model: 'M149 MB,M150 MB' }
  const rows = mapStencilStatusRows(query, { factoryCode: 'LCT_MESSMT' }, [
    { apid: 'a', line: '24S04', workshopDesc: 'SMT二车间', model: 'M149 MB' },
    { apid: 'b', line: '24S04', workshopDesc: 'SMT二车间', longcheerModel: 'M150 MB' },
    { apid: 'c', line: '24S04', workshopDesc: 'SMT二车间', bpcode: 'M151 MB' },
    { apid: 'd', line: '24S04', workshopDesc: 'SMT二车间', model: 'M149 MB' },
    { apid: 'e', line: '24S05', workshopDesc: 'SMT二车间', model: 'OTHER-LINE' },
    { apid: 'f', line: '24S04', workshopDesc: 'SMT一车间', model: 'OTHER-SHOP' },
  ])
  assert.deepEqual(collectStencilModels(rows, query), ['M149 MB', 'M150 MB', 'M151 MB'])
  assert.equal(buildStencilModelScopeKey(query), buildStencilModelScopeKey({ ...query, model: '' }))
})

test('机型字段只启用多选搜索，所有原 placeholder 保持原样', () => {
  const block = stencilFieldBlock()
  const ast = ts.createSourceFile('fields.ts', `const fields = [${block}]`, ts.ScriptTarget.Latest, true)
  const statement = ast.statements[0] as ts.VariableStatement
  const fields = statement.declarationList.declarations[0]!.initializer as ts.ArrayLiteralExpression
  const model = fields.elements.find((element) => ts.isObjectLiteralExpression(element)
    && element.properties.some((property) => ts.isPropertyAssignment(property) && property.name.getText(ast) === 'key'
      && property.initializer.getText(ast) === "'model'"))!
  const config = vm.runInNewContext(`(${model.getText(ast)})`)
  assert.equal(config.multiple, true)
  assert.equal(config.searchable, true)
  assert.equal(config.compactDropdown, true)
  assert.equal(config.placeholder, '请选择机型')
  assert.deepEqual([...block.matchAll(/placeholder: '([^']+)'/g)].map((item) => item[1]), [
    '不选则默认全部制造部', '不选则默认全部线体', '请选择机型', '不选则展示全部数据',
  ])
  const check = (text: string) => assert.match(text, /multiple: true[\s\S]*searchable: true/)
  check(model.getText(ast))
  assert.throws(() => check(model.getText(ast).replace('multiple: true', 'multiple: false')))
  assert.throws(() => check(model.getText(ast).replace('searchable: true', 'searchable: false')))
})

test('KBN-12 line multi-select keeps its dropdown scrollbar pointer-interactive', () => {
  assert.match(multiComboboxSource, /\.multi-combobox__dropdown \{[\s\S]*?overflow: auto;[\s\S]*?pointer-events: auto;/)
  assert.doesNotMatch(multiComboboxSource, /\.multi-combobox__dropdown \{[\s\S]*?pointer-events: none;/)
})

test('KBN-12 latest-resume-status labels match the detail payload exactly, with explicit legacy aliases only', () => {
  const expected: Array<[string, string]> = [
    ['ArmorPlateStatus_NeedClean', '待清洗'],
    ['ArmorPlateStatus_Scrap', '报废'],
    ['ArmorPlateStatus_In', '入库'],
    ['ArmorPlateStatus_New', '登记'],
    ['ArmorPlateStatus_NeedCheckIn', '待钢网检测登记'],
    ['ArmorPlateStatus_NeedCheck', '待检测'],
    ['ArmorPlateStatus_EndUsing', '禁用'],
    ['ArmorPlateStatus_Out', '出库'],
    ['ArmorPlateStatus_StartUsing', '启用'],
    ['ArmorPlateStatus_Using', '使用中'],
    ['ArmorPlateStatus_CheckPass', '检测完成'],
  ]
  for (const [source, label] of expected) {
    assert.equal(stencilStatusLabel(source), label, source)
  }
  assert.equal(stencilStatusLabel('ArmorPlateStatus_EndUsing'), '禁用')
  assert.equal(stencilStatusLabel('ArmorPlateStatus_ProcessClean'), '待检测')
  assert.equal(stencilStatusLabel('未知状态'), '未知状态')
  assert.doesNotMatch(legacySnapshotsSource, /trimmed\.includes\('Using'\)/)
})

test('KBN-12 detail keeps blank work-order and globally sorts merged rows by date plus time descending', () => {
  assert.equal(stencilDetailWorkOrderCode({ workOrderCode: '' }), '')
  assert.equal(stencilDetailWorkOrderCode({ mocode: 'MO-ROW-1' }), 'MO-ROW-1')
  assert.doesNotMatch(legacySnapshotsSource, /workOrderCode:\s*[^\n]*header, 'moCode'/)
  assert.deepEqual(
    sortStencilStatusRowsByDateTimeDescending([
      { id: 'older', date: '2026-09-06', time: '23:59:59' },
      { id: 'latest', date: '2026-09-07', time: '08:02:01' },
      { id: 'middle', date: '2026-9-7', time: '8:01:59' },
    ]).map((row) => row.id),
    ['latest', 'middle', 'older'],
  )
})

test('KBN-12 frontend preserves NULL F values as blanks without KPI or color classification', () => {
  assert.match(stencilDashboardSource, /tensionF:\s*item\.tensionF \?\? null/)
  assert.match(stencilDashboardSource, /tensionDiffF:\s*item\.tensionDiffF \?\? null/)
  assert.match(stencilDashboardSource, /if \(!hasFiniteValue\(value\)\) return ''/)
  assert.match(stencilDashboardSource, /return value \?\? ''/)
  assert.match(stencilDashboardSource, /const tensionKeys = \['tensionA', 'tensionB', 'tensionC', 'tensionD', 'tensionE'\]/)
  assert.doesNotMatch(stencilDashboardSource, /case 'tensionF':\s*\n\s*return getTensionClass/)
  assert.doesNotMatch(stencilDashboardSource, /case 'tensionDiffF':\s*\n\s*return getTensionDiffClass/)
  assert.doesNotMatch(stencilDashboardSource, /case 'tensionDiffE':\s*\n\s*return getTensionDiffClass/)
  assert.match(stencilDashboardSource, /key: 'pendingInspection', label: '待检测'/)
  assert.match(stencilDashboardSource, /key: 'other', label: '退回'/)
  assert.match(stencilDashboardSource, /stencilStatusDistributionBucket\(item\.status\) === definition\.label/)
  assert.match(stencilDashboardSource, /layoutStencilTableMetrics/)
  assert.match(stencilDashboardSource, /STENCIL_TABLE_BODY_FONT_PX/)
  assert.match(stencilDashboardSource, /white-space: nowrap/)
  const columnBlock = stencilDashboardSource.match(/const DEFAULT_STENCIL_COLUMN_ORDER[^=]*= \[([\s\S]*?)\n\]/)?.[1] ?? ''
  const defaultColumns = [...columnBlock.matchAll(/'([^']+)'/g)].map((match) => match[1])
  assert.equal(defaultColumns.at(-1), 'tensionDiffF', 'first-screen columns must end at tensionDiffF')
  assert.match(stencilDashboardSource, /EXTENDED_STENCIL_COLUMN_KEYS/)
  assert.match(stencilDashboardSource, /columnOrder = ref<StencilColumnKey\[\]>\(\[\.\.\.ALL_STENCIL_COLUMN_KEYS\]\)/)
  assert.match(stencilDashboardSource, /resetColumnOrder\(\)(?:: void)? \{\s*\n\s*columnOrder\.value = \[\.\.\.ALL_STENCIL_COLUMN_KEYS\]/)
  for (const field of ['workOrderCode', 'maxUsage', 'version', 'table', 'maintainer', 'tensionF', 'tensionDiffF']) {
    assert.match(stencilDashboardSource, new RegExp(`'${field}'`), `source-backed detail column missing: ${field}`)
  }
})

function cascadeStencilStatusOptions(
  routes: Array<Record<string, unknown>>,
  query: Record<string, unknown> = {},
) {
  return productionFn<(
    routes: Array<Record<string, unknown>>,
    query?: Record<string, unknown>,
  ) => {
    base: string[]
    accountSet: string[]
    majorLine: string[]
    workshop: string[]
    workshopName: string[]
    line: string[]
    status: string[]
  }>(kbn12, 'cascadeStencilStatusOptions')(routes, query)
}

function matchStencilStatusRouteId(
  routes: Array<Record<string, unknown>>,
  query: Record<string, unknown> = {},
) {
  return productionFn<(
    routes: Array<Record<string, unknown>>,
    query?: Record<string, unknown>,
  ) => string | null>(kbn12, 'matchStencilStatusRouteId')(routes, query)
}

const STENCIL_CATALOG = [
  {
    routeId: 'KBN12_LCT_MESSMT~23S16',
    factoryCode: 'LCT_MESSMT',
    sscode: '23S16',
    workshopName: 'SMT2',
    workshopDesc: '三部SMT贴片车间',
  },
  {
    routeId: 'KBN12_LCT_MESSMT~23S18',
    factoryCode: 'LCT_MESSMT',
    sscode: '23S18',
    workshopName: 'SMT3',
    workshopDesc: 'SMT二车间',
  },
  { routeId: 'KBN12_LCT_MES3HSMT~3H01', factoryCode: 'LCT_MES3HSMT', sscode: '3H01', workshopName: 'FA', workshopDesc: '3H SMT车间' },
  { routeId: 'KBN12_LCT_MESNCSMT~NC01', factoryCode: 'LCT_MESNCSMT', sscode: 'NC01', workshopName: 'NC', workshopDesc: '南昌SMT车间' },
]

test('基地 options are 惠州 and 南昌; 制造部 cascades from 基地', () => {
  assert.deepEqual(cascadeStencilStatusOptions(STENCIL_CATALOG, {}).base, ['惠州', '南昌'])
  assert.deepEqual(cascadeStencilStatusOptions(STENCIL_CATALOG, {}).accountSet, [])
  assert.deepEqual(
    cascadeStencilStatusOptions(STENCIL_CATALOG, { base: '惠州' }).accountSet,
    [
      '惠州-制造-制造一部【二期4楼】',
      '惠州-制造-制造一部【二期2&3楼】',
      '惠州-制造-制造五部',
      '惠州-制造-制造三部【二期】',
      '惠州-制造-制造三部【三期】',
      // 账套展示名统一为客户《筛选项统一.xlsx》统称（后端 sourceSystemCode 口径）。
      '惠州-制造-汽车电子【三期】',
    ],
  )
  assert.deepEqual(
    cascadeStencilStatusOptions(STENCIL_CATALOG, { base: '南昌' }).accountSet,
    [
      '南昌-制造-制造三部',
      '南昌-制造-制造五部',
      '南昌-制造-制造二部',
      '南昌-制造-制造一部',
    ],
  )
})

test('制造部 options are static C# FeederMonitor items when 基地 selected', () => {
  assert.deepEqual(
    cascadeStencilStatusOptions(STENCIL_CATALOG, { base: '惠州' }).accountSet.length,
    6,
  )
  assert.deepEqual(cascadeStencilStatusOptions(STENCIL_CATALOG, {}).majorLine, [])
  assert.deepEqual(cascadeStencilStatusOptions(STENCIL_CATALOG, {}).workshop, [])
})

test('cascadeStencilStatusOptions does not prefill workshop/line from routes', () => {
  const byAccountSet = cascadeStencilStatusOptions(STENCIL_CATALOG, {
    base: '惠州',
    accountSet: '惠州SMT',
  })
  assert.deepEqual(byAccountSet.workshop, [])
  assert.deepEqual(byAccountSet.line, [])
})

test('线体 options load from Oracle only (not route catalog)', () => {
  const allLines = cascadeStencilStatusOptions(STENCIL_CATALOG, {
    base: '惠州',
    accountSet: '惠州SMT',
  })
  assert.deepEqual(allLines.line, [])

  const byWorkshop = cascadeStencilStatusOptions(STENCIL_CATALOG, {
    base: '惠州',
    accountSet: '惠州SMT',
    workshop: '三部SMT贴片车间',
  })
  assert.deepEqual(byWorkshop.line, [])
})

function resolveStencilStatusRouteIds(
  routes: Array<Record<string, unknown>>,
  query: Record<string, unknown> = {},
  options: Record<string, unknown> = {},
) {
  return productionFn<(
    routes: Array<Record<string, unknown>>,
    query?: Record<string, unknown>,
    options?: Record<string, unknown>,
  ) => { routeIds: string[]; truncated: boolean }>(kbn12, 'resolveStencilStatusRouteIds')(routes, query, options)
}

test('omit line uses ALL_LINES factory route for 惠州SMT', () => {
  const catalog = Array.from({ length: 35 }, (_, index) => ({
    routeId: `KBN12_LCT_MESSMT~L${index}`,
    factoryCode: 'LCT_MESSMT',
    sscode: `L${index}`,
  }))
  const resolved = resolveStencilStatusRouteIds(catalog, {
    accountSet: '惠州SMT',
  })
  assert.deepEqual(resolved.routeIds, ['KBN12_LCT_MESSMT'])
})

test('omit line ignores panel cache and still uses ALL_LINES factory route', () => {
  const write = productionFn<
    (values: Record<string, unknown>, workshop: readonly string[], line: readonly string[]) => void,
    [Record<string, unknown>, readonly string[], readonly string[]]
  >(kbn12, 'writeStencilFilterOptionsCache')
  const resolveForQuery = productionFn<
    (
      routes: Array<Record<string, unknown>>,
      query: Record<string, unknown>,
    ) => { routeIds: string[] },
    [Array<Record<string, unknown>>, Record<string, unknown>]
  >(kbn12, 'resolveStencilStatusRouteIdsForQuery')
  const values = { base: '惠州', accountSet: '惠州3号楼SMT' }
  write(values, ['LCT_MES3HSMT'], ['34S11', '34S12', '34S15'])
  const catalog = [{ routeId: 'KBN12_LCT_MES3HSMT', factoryCode: 'LCT_MES3HSMT', sscode: 'ALL_LINES' }]
  const { routeIds } = resolveForQuery(catalog, values)
  assert.deepEqual(routeIds, ['KBN12_LCT_MES3HSMT'])
})

test('select-all lines uses ALL_LINES factory route for 惠州SMT when panel options confirm full selection', () => {
  const catalog = [
    { routeId: 'KBN12_LCT_MESSMT~23S16', factoryCode: 'LCT_MESSMT', sscode: '23S16' },
    { routeId: 'KBN12_LCT_MESSMT~23S17', factoryCode: 'LCT_MESSMT', sscode: '23S17' },
    { routeId: 'KBN12_LCT_MESSMT~23S18', factoryCode: 'LCT_MESSMT', sscode: '23S18' },
  ]
  const resolved = resolveStencilStatusRouteIds(
    catalog,
    { accountSet: '惠州SMT', line: ['23S16', '23S17', '23S18'] },
    { panelLineOptions: ['23S16', '23S17', '23S18'] },
  )
  assert.deepEqual(resolved.routeIds, ['KBN12_LCT_MESSMT'])
})

test('select-all lines matches panel dropdown options not route catalog', () => {
  const catalog = [
    { routeId: 'KBN12_LCT_MESNCSMT~NB4SMT08', factoryCode: 'LCT_MESNCSMT', sscode: 'NB4SMT08' },
  ]
  const panelLines = ['NB4SMT08', 'NB4SMT09', 'NB4SMT10']
  const resolved = resolveStencilStatusRouteIds(
    catalog,
    {
      accountSet: '南昌SMT',
      line: panelLines,
    },
    { panelLineOptions: panelLines },
  )
  assert.equal(resolved.routeIds.length, 1)
  assert.equal(resolved.routeIds[0], 'KBN12_LCT_MESNCSMT')
})

test('selected lines without panel options use exact routes instead of an ALL_LINES download', () => {
  const catalog = [
    { routeId: 'KBN12_LCT_MESNCSMT~NB4SMT08', factoryCode: 'LCT_MESNCSMT', sscode: 'NB4SMT08' },
  ]
  const panelLines = ['NB4SMT08', 'NB4SMT09', 'NB4SMT10']
  const resolved = resolveStencilStatusRouteIds(catalog, {
    accountSet: '南昌SMT',
    line: panelLines,
  })
  assert.deepEqual(resolved.routeIds, [
    'KBN12_LCT_MESNCSMT~NB4SMT08',
    'KBN12_LCT_MESNCSMT~NB4SMT09',
    'KBN12_LCT_MESNCSMT~NB4SMT10',
  ])
})

test('multiple lines use their exact routes for 惠州SMT', () => {
  const catalog = [
    { routeId: 'KBN12_LCT_MESSMT~23S16', factoryCode: 'LCT_MESSMT', sscode: '23S16' },
    { routeId: 'KBN12_LCT_MESSMT~23S17', factoryCode: 'LCT_MESSMT', sscode: '23S17' },
    { routeId: 'KBN12_LCT_MESSMT~23S18', factoryCode: 'LCT_MESSMT', sscode: '23S18' },
  ]
  const resolved = resolveStencilStatusRouteIds(catalog, {
    accountSet: '惠州SMT',
    line: '23S16,23S18',
  })
  assert.deepEqual(resolved.routeIds, ['KBN12_LCT_MESSMT~23S16', 'KBN12_LCT_MESSMT~23S18'])
})

test('accountSet + line resolves an exact routeId', () => {
  assert.deepEqual(
    resolveStencilStatusRouteIds(STENCIL_CATALOG, {
      accountSet: '惠州SMT',
      line: '23S16',
    }).routeIds,
    ['KBN12_LCT_MESSMT~23S16'],
  )
  assert.deepEqual(
    resolveStencilStatusRouteIds([], {
      accountSet: '惠州-制造-制造三部',
      line: '12S03',
    }).routeIds,
    ['KBN12_LCT_MESProd~12S03'],
  )
})

test('route matching uses 账套名称 plus 线体 via exact route', () => {
  assert.equal(
    matchStencilStatusRouteId(STENCIL_CATALOG, {
      accountSet: '惠州SMT',
      line: '23S16',
    }),
    'KBN12_LCT_MESSMT~23S16',
  )
  assert.equal(
    matchStencilStatusRouteId(STENCIL_CATALOG, {
      accountSet: 'LCT_MESSMT',
      line: '23S16',
    }),
    'KBN12_LCT_MESSMT~23S16',
  )
})

test('single line selection uses an exact route', () => {
  const catalog = [
    { routeId: 'KBN12_LCT_MESSMT~23S02', factoryCode: 'LCT_MESSMT', sscode: '23S02' },
    { routeId: 'KBN12_LCT_MESSMT~23S03', factoryCode: 'LCT_MESSMT', sscode: '23S03' },
  ]
  const resolved = resolveStencilStatusRouteIds(catalog, {
    accountSet: '惠州-制造-SMT库',
    line: '23S02',
  })
  assert.deepEqual(resolved.routeIds, ['KBN12_LCT_MESSMT~23S02'])
})

test('direct stencil navigation uses base + accountSet only', () => {
  assert.match(routerSource, /'\/stencil-status': \['base', 'accountSet'\]/)
})

test('status filter uses seven fixed options; empty selection shows all data', () => {
  const {
    defaultStencilStatusFilterValue,
    resolveStencilStatusSelection,
    buildStencilStatusSnapshotQuery,
    displayStencilStatusFilterOptions,
    sanitizeStencilStatusFilterValue,
  } = kbn12
  const defaults = defaultStencilStatusFilterValue()
  assert.equal(defaults.split(',').length, 6)
  assert.equal(defaults.includes('报废'), false)
  assert.deepEqual(resolveStencilStatusSelection({}), [
    '待检测',
    '待清洗',
    '使用中',
    '出库',
    '入库',
    '退回',
  ])
  assert.deepEqual(displayStencilStatusFilterOptions(), ['待检测', '待清洗', '使用中', '出库', '入库', '退回', '报废'])
  assert.deepEqual(cascadeStencilStatusOptions([], {}).status, displayStencilStatusFilterOptions())
  assert.deepEqual(cascadeStencilStatusOptions([], { base: '南昌', accountSet: '南昌-制造-华为库' }).status, displayStencilStatusFilterOptions())
  assert.deepEqual(resolveStencilStatusSelection({ status: '' }), [])
  assert.deepEqual(resolveStencilStatusSelection({ status: '使用中' }), ['使用中'])
  assert.deepEqual(resolveStencilStatusSelection({ status: '报废' }), ['报废'])
  assert.equal(kbn12.stencilStatusDistributionBucket('报废'), '报废')
  assert.equal(sanitizeStencilStatusFilterValue('使用中,报废'), '使用中,报废')
  assert.equal(sanitizeStencilStatusFilterValue('检测完成,启用,停用,在库,其它'), '待检测,入库,退回')
  const snapshotQuery = buildStencilStatusSnapshotQuery({}, { status: '' })
  assert.equal(snapshotQuery.status, '')
  assert.deepEqual(resolveStencilStatusSelection(snapshotQuery), [])
})

test('status options are available locally without status discovery or cached candidates', () => {
  const kbn12Source = readFileSync(new URL('../src/api/kbn12StencilPortal.ts', import.meta.url), 'utf8')
  const activeSource = kbn12Source.replace(/^\s*\/\/.*$/gm, '')
  assert.doesNotMatch(activeSource, /fetchStencilStatusStatuses|loadStencilStatuses|statusesByFactory/)
  assert.match(kbn12Source, /status: displayStencilStatusFilterOptions\(\)/)
  assert.match(portalSource, /status: displayStencilStatusFilterOptions\(\)/)
  assert.doesNotMatch(portalSource, /status: cached.status/)
  assert.doesNotMatch(portalSource, /status: accountScopeMatches && Array\.isArray\(loaded.status\)/)
  assert.ok((portalSource.match(/status: defaultStencilStatusFilterValue\(\)/g) || []).length >= 2)
})

test('account cascade never requests statuses and preserves fixed options on workshop failure', async () => {
  const originalAdapter = httpClient.defaults.adapter
  const requests: string[] = []
  kbn12.clearStencilStatusOracleCatalog()
  httpClient.defaults.adapter = async (config) => {
    requests.push(config.url || '')
    assert.ok(!String(config.url).endsWith('/statuses'), '禁止获取状态接口')
    return { config, status: 200, statusText: 'OK', headers: {}, data: [] }
  }
  try {
    const values = { base: '南昌', accountSet: '南昌-制造-华为库' }
    const loaded = await kbn12.loadStencilStatusCascadeOptions('accountSet', values, [])
    assert.deepEqual(loaded.options.status, kbn12.displayStencilStatusFilterOptions())
    assert.ok(requests.length > 0, '车间仍通过原接口获取')
    assert.ok(requests.every(url => !url.endsWith('/statuses')))
    httpClient.defaults.adapter = async () => { throw new Error('synthetic workshop failure') }
    const failed = await kbn12.loadStencilStatusCascadeOptions('accountSet', values, [])
    assert.deepEqual(failed.options.status, kbn12.displayStencilStatusFilterOptions())
    kbn12.clearStencilStatusOracleCatalog()
    httpClient.defaults.adapter = async (config) => {
      const url = new URL(config.url || '', 'http://test.local')
      assert.equal(url.searchParams.has('q'), false, '包含匹配不能被后端前缀查询截断')
      const data = url.pathname.endsWith('/lines')
        ? [{ sscode: '23S16' }, { sscode: '23S17' }]
        : [{ segcode: '制造六部', segdesc: '制造六部' }]
      return { config, status: 200, statusText: 'OK', headers: {}, data }
    }
    for (const scope of [values, { ...values, workshop: '制造六部' }]) {
      const searched = await kbn12.loadStencilStatusCascadeOptions('accountSet', scope, [], 's1')
      assert.deepEqual(searched.options.line, ['23S16', '23S17'])
      assert.deepEqual(await kbn12.loadStencilStatusLineCascadeOptions(scope, [], '16'), ['23S16'])
    }
  } finally {
    httpClient.defaults.adapter = originalAdapter
    kbn12.clearStencilStatusOracleCatalog()
  }
})

test('snapshot query carries base + factory + SSCODE + model', () => {
  const snapshotQuery = buildStencilStatusSnapshotQuery({
    base: '惠州',
    accountSet: '惠州 SMT',
    line: '23S16',
    model: 'M152',
    status: '使用中',
    sortBy1: '使用次数',
  })
  assert.equal(snapshotQuery.base, '惠州')
  assert.equal(snapshotQuery.accountSet, '惠州 SMT')
  assert.equal(snapshotQuery.line, '23S16')
  assert.equal(snapshotQuery.model, 'M152')
  assert.equal(snapshotQuery.status, '使用中')
  assert.equal(snapshotQuery.sortBy1, '使用次数')
  assert.equal('majorLine' in snapshotQuery, false)
  assert.equal('workshopName' in snapshotQuery, false)
})

test('snapshot query preserves multi-line selection as CSV', () => {
  const snapshotQuery = buildStencilStatusSnapshotQuery({
    accountSet: '惠州 SMT',
    line: ['23S18', '23S16'],
  })
  assert.equal(snapshotQuery.line, '23S16,23S18')
})

test('Portal filters derive options from cascadeStencilStatusOptions', () => {
  assert.match(filterSource, /cascadeStencilStatusOptions/)
  assert.match(filterSource, /matchStencilStatusRouteId/)
})

test('StencilStatusDashboard keeps the core KPI layout and adds stock/outbound metrics', () => {
  assert.match(stencilDashboardSource, /const outboundStencilTotal = computed\(\(\) =>[\s\S]*pendingInspection[\s\S]*pendingClean[\s\S]*inUse[\s\S]*outbound/)
  assert.match(stencilDashboardSource, /钢网在库数量/)
  assert.match(stencilDashboardSource, /statusSummary\.inStock/)
  assert.match(stencilDashboardSource, /钢网出库数量/)
  assert.match(stencilDashboardSource, /\{\{ outboundStencilTotal \}\}/)
  assert.match(stencilDashboardSource, /grid-auto-flow: column/)
  assert.match(stencilDashboardSource, /grid-template-rows: repeat\(2, minmax\(0, 1fr\)\)/)
  assert.match(stencilDashboardSource, /grid-template-columns: minmax\(0, 1\.2fr\) minmax\(0, 2fr\) minmax\(0, 1\.7fr\)/)
  assert.match(stencilDashboardSource, /\.kpi-range-card \{[\s\S]*?gap: 4px;/)
  assert.match(stencilDashboardSource, /\.overview-kpi-tile__label \{[\s\S]*?font-size: var\(--overview-font-label\)[\s\S]*?white-space: nowrap;/)
  assert.match(stencilDashboardSource, /\.overview-kpi-tile__value \{[\s\S]*?font-size: var\(--overview-font-value\)/)
  assert.match(stencilDashboardSource, /overview-kpi-tile--outbound/)
  assert.match(stencilDashboardSource, /\.overview-kpi-tile--outbound \.overview-kpi-tile__metric \{[\s\S]*?margin-left: auto;/)
  assert.match(stencilDashboardSource, /class="overview-kpi-tile__sub-item">待检测/)
  assert.match(stencilDashboardSource, /class="overview-kpi-tile__sub-separator"[^>]*>·</)
  assert.match(stencilDashboardSource, /class="overview-kpi-tile__sub-item">待清洗/)
  assert.match(stencilDashboardSource, /\.overview-kpi-tile__sub \{[\s\S]*?display: grid;[\s\S]*?grid-template-columns: minmax\(0, 1fr\) auto minmax\(0, 1fr\);[\s\S]*?white-space: nowrap;/)
})

test('StencilStatusDashboard adds table-only quick filters for status and range metrics', () => {
  assert.match(stencilDashboardSource, /const activeQuickFilter = ref<StencilQuickFilter \| null>\(null\)/)
  assert.match(stencilDashboardSource, /const tableFilteredStencilData = computed\(\(\) =>[\s\S]*activeQuickFilter\.value/)
  assert.match(stencilDashboardSource, /stencilStatusDistributionBucket\(item\.status\) === filter\.value/)
  assert.match(stencilDashboardSource, /const toggleStatusQuickFilter = \(label: string\)/)
  assert.match(stencilDashboardSource, /const toggleRangeQuickFilter = \(key: RangeStatKey\)/)
  assert.match(stencilDashboardSource, /const clearQuickFilter = \(\): void => \{[\s\S]*activeQuickFilter\.value = null/)
  assert.match(stencilDashboardSource, /const sortedStencilData = computed\(\(\) => \{[\s\S]*tableFilteredStencilData\.value\.map/)
  assert.match(stencilDashboardSource, /<button[\s\S]*class="status-mini-card"[\s\S]*:aria-pressed="isQuickFilterActive\('status', segment\.label\)"[\s\S]*@click="toggleStatusQuickFilter\(segment\.label\)"/)
  assert.match(stencilDashboardSource, /<button[\s\S]*class="kpi-range-card"[\s\S]*:aria-pressed="isQuickFilterActive\('range', stat\.key\)"[\s\S]*@click="toggleRangeQuickFilter\(stat\.key\)"/)
  assert.match(stencilDashboardSource, /@click="resetColumnOrder"/)
  assert.match(stencilDashboardSource, /function resetColumnOrder\(\): void \{[\s\S]*clearQuickFilter\(\)/)
  assert.match(stencilDashboardSource, /\.status-mini-card\.is-active[\s\S]*box-shadow:/)
  assert.match(stencilDashboardSource, /\.kpi-range-card\.is-active[\s\S]*box-shadow:/)
})

test('buildStencilAccountScopeKey tracks base + accountSet only', () => {
  const accountScope = productionFn<(values: Record<string, unknown>) => string, [Record<string, unknown>]>(
    kbn12,
    'buildStencilAccountScopeKey',
  )
  assert.equal(
    accountScope({ base: '南昌', accountSet: '南昌-制造-SMT库', workshop: 'SMT一车间' }),
    'resume-bigsscode-v3|南昌|南昌-制造-SMT库',
  )
})

test('stencilAccountScopeMatches ignores cache version suffix', () => {
  const matches = productionFn<
    (storedScope: unknown, values: Record<string, unknown>) => boolean,
    [unknown, Record<string, unknown>]
  >(kbn12, 'stencilAccountScopeMatches')
  const values = { base: '惠州', accountSet: '惠州3号楼SMT' }
  assert.equal(matches('resume-bigsscode-v2|惠州|惠州3号楼SMT', values), true)
  assert.equal(matches('resume-bigsscode-v3|惠州|惠州3号楼SMT', values), true)
  assert.equal(matches('resume-bigsscode-v3|南昌|南昌-制造-SMT库', values), false)
})

test('buildStencilFilterScopeKey tracks base + accountSet + workshop for lines', () => {
  const scope = productionFn<(values: Record<string, unknown>) => string, [Record<string, unknown>]>(
    kbn12,
    'buildStencilFilterScopeKey',
  )
  assert.equal(
    scope({ base: '南昌', accountSet: '南昌-制造-SMT库', workshop: 'SMT一车间' }),
    '南昌|南昌-制造-SMT库|SMT一车间',
  )
  assert.equal(
    scope({ base: '惠州', accountSet: '惠州-制造-SMT库' }),
    '惠州|惠州-制造-SMT库|',
  )
})

test('stencil filter options cache retains cascade for five minutes', () => {
  const write = productionFn<
    (values: Record<string, unknown>, workshop: readonly string[], line: readonly string[]) => void,
    [Record<string, unknown>, readonly string[], readonly string[]]
  >(kbn12, 'writeStencilFilterOptionsCache')
  const read = productionFn<
    (values: Record<string, unknown>) => { workshop: string[]; line: string[] } | null,
    [Record<string, unknown>]
  >(kbn12, 'readStencilFilterOptionsCache')
  const values = { base: '南昌', accountSet: '南昌-制造-SMT库', workshop: 'SMT一车间' }
  write(values, ['SMT一车间'], ['NC01', 'NC02'])
  const hit = read(values)
  assert.ok(hit)
  assert.deepEqual(hit?.workshop, ['SMT一车间'])
  assert.deepEqual(hit?.line, ['NC01', 'NC02'])
})

test('stencil filter options cache key falls back to account scope without workshop', () => {
  const write = productionFn<
    (values: Record<string, unknown>, workshop: readonly string[], line: readonly string[]) => void,
    [Record<string, unknown>, readonly string[], readonly string[]]
  >(kbn12, 'writeStencilFilterOptionsCache')
  const read = productionFn<
    (values: Record<string, unknown>) => { workshop: string[]; line: string[] } | null,
    [Record<string, unknown>]
  >(kbn12, 'readStencilFilterOptionsCache')
  const values = { base: '南昌', accountSet: '南昌-制造-SMT库' }
  write(values, ['SMT一车间', 'SMT二车间'], ['NC01'])
  const hit = read(values)
  assert.ok(hit)
  assert.deepEqual(hit?.workshop, ['SMT一车间', 'SMT二车间'])
})

test('loadStencilStatusCascadeOptions loads resume-log Oracle workshops and lines', async () => {
  const kbn12Source = readFileSync(new URL('../src/api/kbn12StencilPortal.ts', import.meta.url), 'utf8')
  assert.match(kbn12Source, /fetchStencilStatusWorkshops/)
  assert.match(kbn12Source, /fetchStencilStatusWorkshopLines/)
  assert.match(kbn12Source, /fetchStencilStatusLines/)
  assert.match(kbn12Source, /formatStencilLineOptions/)
  assert.match(kbn12Source, /resolveStencilWorkshopsForCascade/)
  assert.match(kbn12Source, /formatStencilLineOptions\(oracleLines, factoryCode, queryPrefix, \{\s*workshopSelected: Boolean\(workshopLabel\),?\s*\}\)/)
  assert.match(portalSource, /loadStencilStatusCascadeOptions as loadStencilStatusOracleCascade/)
  assert.match(kbn12Source, /deferredLines: true/)
  assert.match(kbn12Source, /loadStencilStatusLineCascadeOptions/)
  assert.match(portalSource, /prefetchStencilStatusLineOptions/)
  assert.match(portalSource, /stencilLineOptionsLoading/)
})

test('resolveStencilWorkshopsForCascade uses resume-log workshops only', () => {
  const resolve = productionFn<
    (
      oracleWorkshops: Array<{ segcode: string; segdesc: string }>,
      routes: Array<Record<string, unknown>>,
      query: Record<string, unknown>,
    ) => Array<{ segcode: string; segdesc: string }>,
    [Array<{ segcode: string; segdesc: string }>, Array<Record<string, unknown>>, Record<string, unknown>]
  >(kbn12, 'resolveStencilWorkshopsForCascade')
  const catalog = [
    { routeId: 'a', factoryCode: 'LCT_MESNCSMT', sscode: 'NC01', workshopName: 'NC', workshopDesc: '南昌SMT车间' },
  ]
  const merged = resolve(
    [{ segcode: '制造六部', segdesc: '制造六部' }],
    catalog,
    { accountSet: '南昌-制造-SMT库' },
  )
  assert.deepEqual(merged.map((item) => item.segcode), ['制造六部'])
})

test('resolveStencilDetailWorkshop maps empty Oracle BIGSSCODE to 空 without query fallback', () => {
  const resolve = productionFn<
    (workshopCode: unknown, workshopDesc: unknown) => string,
    [unknown, unknown]
  >(kbn12, 'resolveStencilDetailWorkshop')
  assert.equal(resolve('', ''), '空')
  assert.equal(resolve(null, undefined), '空')
  assert.equal(resolve('汽车电子', '汽车电子'), '汽车电子')
  assert.equal(resolve('制造三部', ''), '制造三部')
})

test('formatStencilWorkshopOptionsFromOracle exposes resume-log BIGSSCODE', () => {
  const format = productionFn<
    (workshops: Array<{ segcode: string; segdesc: string }>) => string[],
    [Array<{ segcode: string; segdesc: string }>]
  >(kbn12, 'formatStencilWorkshopOptionsFromOracle')
  assert.deepEqual(format([{ segcode: '制造六部', segdesc: '制造六部' }]), ['制造六部'])
  assert.deepEqual(
    format([
      { segcode: '', segdesc: '' },
      { segcode: '制造三部', segdesc: '制造三部' },
      { segcode: '汽车电子', segdesc: '汽车电子' },
    ]),
    ['汽车电子', '制造三部'],
  )
})

test('stencilMajorLineFromAccountSet maps 南昌账套 to Oracle 大线', () => {
  const resolve = productionFn<(accountSet: string) => string, [string]>(
    kbn12,
    'stencilMajorLineFromAccountSet',
  )
  assert.equal(resolve('南昌-制造-SMT库'), '制造一部')
  assert.equal(resolve('南昌-制造-组包库'), '制造三部')
  assert.equal(resolve('南昌-制造-荣耀库'), '制造五部')
  assert.equal(resolve('南昌-制造-华为库'), '制造六部')
})

test('stencilMajorLineFromAccountSet maps 惠州3号楼SMT to 制造三部 TBLSS scope', () => {
  const resolve = productionFn<(accountSet: string) => string, [string]>(
    kbn12,
    'stencilMajorLineFromAccountSet',
  )
  assert.equal(resolve('惠州3号楼SMT'), '制造三部')
  assert.equal(resolve('LCT_MES3HSMT'), '制造三部')
})

test('stencilMajorLineFromFactoryCode aligns with backend account scope for all KBN-12 factories', () => {
  const resolve = productionFn<(factoryCode: string) => string, [string]>(
    kbn12,
    'stencilMajorLineFromFactoryCode',
  )
  const expected: Record<string, string> = {
    LCT_MES01: '制造一部',
    LCT_MESProd: '制造三部',
    LCT_MES05: '制造五部',
    LCT_MESSMT: '制造六部',
    LCT_MES3HSMT: '制造三部',
    LCT_MESAE: '汽车电子',
    LCT_MESNC: '制造三部',
    LCT_MESNCSHR: '制造五部',
    LCT_MESNCHW: '制造六部',
    LCT_MESNCSMT: '制造一部',
  }
  for (const [factoryCode, majorLine] of Object.entries(expected)) {
    assert.equal(resolve(factoryCode), majorLine, factoryCode)
  }
})

test('resolveStencilStatusRouteIdsForQuery uses ALL_LINES when multiple lines selected', () => {
  const write = productionFn<
    (values: Record<string, unknown>, workshop: readonly string[], line: readonly string[]) => void,
    [Record<string, unknown>, readonly string[], readonly string[]]
  >(kbn12, 'writeStencilFilterOptionsCache')
  const resolveForQuery = productionFn<
    (
      routes: Array<Record<string, unknown>>,
      query: Record<string, unknown>,
    ) => { routeIds: string[] },
    [Array<Record<string, unknown>>, Record<string, unknown>]
  >(kbn12, 'resolveStencilStatusRouteIdsForQuery')
  const values = { base: '惠州', accountSet: '惠州3号楼SMT' }
  write(values, ['LCT_MES3HSMT'], ['34S11', '34S12'])
  const catalog = [{ routeId: 'KBN12_LCT_MES3HSMT', factoryCode: 'LCT_MES3HSMT', sscode: 'ALL_LINES' }]
  const { routeIds } = resolveForQuery(catalog, {
    ...values,
    line: '34S11,34S12',
  })
  assert.deepEqual(routeIds, ['KBN12_LCT_MES3HSMT'])
})

test('full line selection for 惠州3号楼SMT uses ALL_LINES factory route from panel lines', () => {
  const resolve = productionFn<
    (
      routes: Array<Record<string, unknown>>,
      query: Record<string, unknown>,
      options?: { panelLineOptions?: readonly string[] },
    ) => { routeIds: string[] },
    [Array<Record<string, unknown>>, Record<string, unknown>, { panelLineOptions?: readonly string[] }?]
  >(kbn12, 'resolveStencilStatusRouteIds')
  const catalog = [
    { routeId: 'KBN12_LCT_MES3HSMT', factoryCode: 'LCT_MES3HSMT', sscode: 'ALL_LINES' },
    { routeId: 'KBN12_LCT_MES3HSMT~23S16', factoryCode: 'LCT_MESSMT', sscode: '23S16' },
  ]
  const { routeIds } = resolve(
    catalog,
    {
      accountSet: '惠州3号楼SMT',
      line: '34S11,34S12',
    },
    { panelLineOptions: ['34S11', '34S12'] },
  )
  assert.deepEqual(routeIds, ['KBN12_LCT_MES3HSMT'])
})

test('loaded route matcher no longer special-cases STENCIL_STATUS onto factoryCode + line', () => {
  const catalog = [
    { routeId: 'stencil-catalog-alpha', factoryCode: 'LCT_MESSMT', sscode: '23S16' },
  ]
  assert.equal(
    matchDashboardRouteId('stencil_status', catalog, { factoryCode: 'LCT_MESSMT', line: '23S16' }),
    null,
  )
  assert.equal(
    resolveLoadedDashboardRouteId('STENCIL_STATUS', catalog, { routeId: 'stencil-catalog-alpha' }),
    'stencil-catalog-alpha',
  )
})

test('snapshot route resolver accepts accountSet + line via exact route', () => {
  const catalog = [
    { routeId: 'KBN12_LCT_MESSMT~23S04', factoryCode: 'LCT_MESSMT', sscode: '23S04' },
    { routeId: 'KBN12_LCT_MESSMT~23S16', factoryCode: 'LCT_MESSMT', sscode: '23S16' },
  ]
  assert.equal(
    resolveLoadedDashboardRouteId('STENCIL_STATUS', catalog, {
      accountSet: '惠州SMT',
      line: '23S04',
    }),
    'KBN12_LCT_MESSMT~23S04',
  )
})

test('required 账套 blocks 线体 until selected', () => {
  assert.equal(isCascadeParentBlocking({ parentValue: '', parentRequired: true, parentOptions: ['惠州-制造-SMT库'] }), true)
  assert.equal(isCascadeParentBlocking({ parentValue: '惠州-制造-SMT库', parentRequired: true, parentOptions: ['惠州-制造-SMT库'] }), false)
})

test('KBN-12 snapshot scopeKey uses STENCIL_STATUS, opaque routeId, and excludes token', () => {
  const key = buildDashboardSnapshotScopeKey({
    dashboardCode: SNAPSHOT_SCOPE_DASHBOARD_CODES.stencilStatus,
    routeId: 'stencil-catalog-alpha',
    query: {
      routeId: 'stencil-catalog-alpha',
      accountSet: '惠州-制造-SMT库',
      token: 'SECRET-TOKEN-VALUE',
    },
    authScope: { factoryId: 'factory-a' },
  })
  assert.equal(key.includes('SECRET-TOKEN-VALUE'), false)
  assert.equal(key.includes(SNAPSHOT_SCOPE_DASHBOARD_CODES.stencilStatus), true)
  assert.equal(key.includes('stencil-catalog-alpha'), true)
})

test('stencilPortalScopeFromFactoryCode maps factoryCode to Portal labels', () => {
  const scope = productionFn<{ base: string; accountSet: string }, [string]>(
    kbn12,
    'stencilPortalScopeFromFactoryCode',
  )('LCT_MESSMT')
  assert.equal(scope.base, '惠州')
  assert.equal(scope.accountSet, '惠州-制造-制造三部【二期】')
})

test('buildStencilLineOptionsFromAccountSet lists lines for 制造部', () => {
  const list = productionFn<
    (routes: Array<Record<string, unknown>>, query: Record<string, unknown>) => string[],
    [Array<Record<string, unknown>>, Record<string, unknown>]
  >(kbn12, 'buildStencilLineOptionsFromAccountSet')
  const catalog = [
    { routeId: 'a', factoryCode: 'LCT_MESSMT', sscode: '23S16' },
    { routeId: 'b', factoryCode: 'LCT_MESSMT', sscode: '23S17' },
    { routeId: 'c', factoryCode: 'LCT_MES3HSMT', sscode: '3H01' },
  ]
  assert.deepEqual(list(catalog, { accountSet: '惠州SMT' }), ['23S16', '23S17'])
})

test('mergeStencilWorkshopLineOptions skips factory prefix when workshop selected', () => {
  const merge = productionFn<
    (
      oracleLines: readonly string[],
      routes: Array<Record<string, unknown>>,
      query: Record<string, unknown>,
      workshopLabel: unknown,
      queryPrefix?: string,
    ) => string[],
    [
      readonly string[],
      Array<Record<string, unknown>>,
      Record<string, unknown>,
      unknown,
      string?,
    ]
  >(kbn12, 'mergeStencilWorkshopLineOptions')
  const catalog = [
    { routeId: 'a', factoryCode: 'LCT_MESSMT', sscode: '23S16' },
    { routeId: 'b', factoryCode: 'LCT_MESSMT', sscode: '23S17' },
    { routeId: 'c', factoryCode: 'LCT_MES3HSMT', sscode: '3H01' },
  ]
  assert.deepEqual(
    merge(['23S16', 'ORACLE_ONLY'], catalog, { accountSet: '惠州SMT' }, 'SMT一车间'),
    ['23S16', 'ORACLE_ONLY'],
  )
  assert.deepEqual(
    merge(['34S11', '23S16'], catalog, { accountSet: '惠州3号楼SMT', workshop: '制造三部' }, '制造三部'),
    ['23S16', '34S11'],
  )
  assert.deepEqual(
    merge(['34S11', '23S16'], catalog, { accountSet: '惠州3号楼SMT' }, '制造三部'),
    ['34S11'],
  )
})

test('stencilFactoryCodeFromAccountSet maps 制造部展示名 to uppercase MES factoryCode', () => {
  const resolve = productionFn<(accountSet: string) => string, [string]>(
    kbn12,
    'stencilFactoryCodeFromAccountSet',
  )
  assert.equal(resolve('惠州-制造-SMT库'), 'LCT_MESSMT')
  assert.equal(resolve('惠州SMT'), 'LCT_MESSMT')
})

await Promise.all(pending)

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  process.stdout.write(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.message ? `\n  ${item.message}` : ''}\n`)
}
process.stdout.write(`KBN-12 tests ${results.length - failed.length}/${results.length} passed\n`)
if (failed.length > 0) {
  process.exitCode = 1
} else {
  process.stdout.write('KBN-12 stencil portal selector tests passed\n')
}
