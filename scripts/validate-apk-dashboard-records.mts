import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import postcss from 'postcss'
import { computed, isProxy, reactive, ref } from 'vue'
import { copyRecord } from '../src/utils/plainRecord.ts'
import { mapPasteHeadUsage, mapSuctionNozzleUsage } from '../src/api/kbn10UsageMapping.ts'
import { createStatusDistributionOption } from '../src/chart/industrialPresets.ts'
import { chartColors } from '../src/config/chartColors.ts'
import { mapStencilStatusRows } from '../src/api/legacyDashboardSnapshots.ts'
import { resolveStencilStatusSelection, stencilStatusDistributionBucket } from '../src/api/kbn12StencilPortal.ts'
import { sameStencilRows } from '../src/utils/stencilRows.ts'
import { mapMaterialDeduction, rowColorTone, formatMetric, formatNextReelNo } from '../src/api/kbn04MaterialDeductionMapping.ts'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const plain = (value: unknown) => JSON.parse(JSON.stringify(value))

function astFor(source: string): ts.SourceFile {
  const script = source.includes('<script')
    ? source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)?.[1] : source
  assert.ok(script, '缺少 script setup')
  return ts.createSourceFile('subject.ts', script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
}

function named(ast: ts.SourceFile, names: string[]): string {
  return names.map((name) => {
    const node = ast.statements.find((item) => ts.isFunctionDeclaration(item) && item.name?.text === name
      || ts.isVariableStatement(item) && item.declarationList.declarations.some((d) => d.name.getText(ast) === name))
    assert.ok(node, `找不到生产代码 ${name}`)
    return node.getText(ast).replace(/^export\s+/, '')
  }).join('\n')
}

function snapshotWatch(ast: ts.SourceFile): string {
  const node = ast.statements.find((item) => ts.isExpressionStatement(item)
    && ts.isCallExpression(item.expression) && item.expression.expression.getText(ast) === 'watch'
    && item.expression.arguments[0]?.getText(ast) === 'apiSnapshot.data')
  assert.ok(node, '找不到快照 watch')
  return node.getText(ast)
}

// 只在隔离 VM 中注入「响应式对象展开得到空对象」故障；不修改 Vue/全局 Object，
// 不把此模拟当作现场 APK 的内核机理已复现。
function execute(source: string, context: Record<string, unknown>, fault: boolean): void {
  const before: ts.TransformerFactory<ts.SourceFile> = (ctx) => (root) => {
    const visit: ts.Visitor = (node) => ts.isSpreadAssignment(node)
      ? ts.factory.updateSpreadAssignment(node, ts.factory.createCallExpression(
        ts.factory.createIdentifier('__spreadSource'), undefined, [node.expression],
      )) : ts.visitEachChild(node, visit, ctx)
    return ts.visitNode(root, visit) as ts.SourceFile
  }
  const output = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    transformers: { before: [before] },
  }).outputText
  runInNewContext(output, {
    computed, ref, copyRecord,
    __spreadSource: (value: unknown) => fault && isProxy(value) ? {} : value,
    ...context,
  })
}

function runWatch(source: string, data: object, names: string[], fault: boolean) {
  const state = Object.fromEntries(names.map((name) => [name, ref<unknown>([])]))
  const callbacks: Array<(data: unknown) => void> = []
  execute(source, {
    ...state, apiSnapshot: { data: {} }, dataLoadedAt: {},
    applyDashboardSourceUpdatedAt: () => {}, resetMatrixPage: () => {},
    sameStencilRows,
    syncSpecTableLayout: () => {}, syncUsageTableLayout: () => {},
    nextTick: (callback: () => void) => callback(),
    watch: (_source: unknown, callback: (data: unknown) => void) => callbacks.push(callback),
  }, fault)
  assert.equal(callbacks.length, 1)
  callbacks[0]!(reactive(data))
  return { state, update: (next: object) => callbacks[0]!(reactive(next)) }
}

const boardSource = read('src/views/dashboard/BoardTestStatusDashboard.vue')
function checkBoard(source: string, fault: boolean): void {
  const ast = astFor(source)
  const program = named(ast, ['HISTORY_SQUARE_COUNT', 'historyStatus', 'resolveHistoryPass', 'normalizeHistoryItems'])
    + '\n' + snapshotWatch(ast)
  const testHistory = Array.from({ length: 22 }, (_, index) => ({
    pass: index % 2 === 0, sn: `SN-${index}`, resource: index === 0 ? '' : ' RF-01 ',
    status: index % 2 === 0 ? 'GOOD' : 'NG',
  }))
  const row = {
    bigLine: '制造三部', workshop: '测试车间', line: '23T02U1', model: '23T02U1_MBT06',
    station: 6, testCount: 123, ncTotal: 12, rft: 'MBT', testSuccess: 111, testFail: 12,
    dailyTestCount: 123, dailySuccess: 111, dailyFail: 12,
    recentTestCount: 53, recentSuccess: 49, recentFail: 4,
    testHistory, yield: 0, defectRate: null,
  }
  const data = {
    testStatusData: [row], detailOverview: {}, detailWorkOrders: [], detailStaff: [],
    detailPersonnelRows: [], productionSummary: [], yieldRateRows: [], recentSnDetails: [],
  }
  const original = plain(data)
  const { state, update } = runWatch(program, data, Object.keys(data), fault)
  assert.deepEqual(plain(state.testStatusData!.value), [{
    ...row, testHistory: testHistory.slice(0, 20).map((test) => ({
      ...test, resource: test.resource.trim() || row.model,
    })),
  }])
  assert.deepEqual(plain(data), original, '不改写接口快照及嵌套历史')
  update({ ...data, testStatusData: [{ ...row, model: 'REFRESHED', yield: null, defectRate: 0, testHistory: [] }] })
  const refreshed = plain(state.testStatusData!.value)[0]
  assert.equal(refreshed.model, 'REFRESHED')
  assert.equal(refreshed.yield, null)
  assert.equal(refreshed.defectRate, 0)
  assert.deepEqual(refreshed.testHistory, [])
  update({ ...data, testStatusData: [] })
  assert.deepEqual(plain(state.testStatusData!.value), [], '空快照清掉旧行')
}

const pasteSource = read('src/views/dashboard/SmtPasteHeadUsageDashboard.vue')
const suctionSource = read('src/views/dashboard/PasteHeadUsageDashboard.vue')
function checkUsage(source: string, pasteHead: boolean, fault: boolean): void {
  const raw = pasteHead ? {
    summaries: [{ modelCode: 'H24S', totalCount: 3, onlineCount: 2, offlineCount: 1, warningCount: 1, overdueCount: 0 }],
    details: [{ sscode: '34S01', moduleCode: 'PH02', modelCode: 'H24S', pasteCode: '000123',
      maintainDate: '10-01', maintainer: '李勇', nextMaintainDate: '10-21', remainingDays: null }],
  } : {
    specSummaries: [{ suctionSpecs: '0.4mm', onlineTotal: 3, normalUsingQty: 1, warningQty: 2, overdueQty: 0 }],
    details: [{ sscode: '34S01', moduleCode: '02', suctionSpecs: '0.4mm', uptime: '10-01 08:00',
      nextUptime: '10-21 08:00', remainingHours: 0 }],
  }
  const result = (pasteHead ? mapPasteHeadUsage : mapSuctionNozzleUsage)({
    components: { [pasteHead ? 'pasteHeadUsage' : 'suctionNozzleUsage']: {
      ...raw, normalUsingQty: 1, warningMaintainQty: 2, toMaintainQty: 0,
      stationStatuses: [{ sscode: '34S01', modules: [{ moduleCode: 'PH02', status: 1 }] }],
    } },
  })
  assert.ok(result.ok)
  const data = result.data
  const original = plain(data)
  const names = ['statusSummary', 'onlineNozzleLines', 'usageDetails', pasteHead ? 'nozzleSpecSummary' : 'specTable']
  const { state, update } = runWatch(snapshotWatch(astFor(source)), data, names, fault)
  for (const name of names) assert.deepEqual(plain(state[name]!.value), original[name], name)
  const chart: Record<string, unknown> = {}
  execute(named(astFor(source), ['STATUS_VISUAL_COLORS', 'totalNozzles', 'statusCarouselItems', 'nozzleStatusOption'])
    + '\nchart.option = nozzleStatusOption.value; chart.items = statusCarouselItems.value;', {
    statusSummary: state.statusSummary, statusCarouselIndex: ref(1), prefersReducedMotion: ref(false),
    createStatusDistributionOption, chartColors, chart,
  }, fault)
  assert.deepEqual(plain(chart.option).series[0].data.map((item: { value: number }) => item.value), [1, 2, 0])
  assert.deepEqual(plain(chart.items).map((item: { value: number; rate: number }) => [item.value, item.rate]), [
    [1, 33], [2, 67], [0, 0],
  ])
  assert.deepEqual(plain(data), original, '不改写接口快照')
  update({ ...data, usageDetails: [], onlineNozzleLines: [] })
  assert.deepEqual(plain(state.usageDetails!.value), [])
  assert.deepEqual(plain(state.onlineNozzleLines!.value), [])
}

const mappingSource = read('src/api/kbn10UsageMapping.ts')
function checkMatrix(source: string, fault: boolean): void {
  const ast = astFor(source)
  const line = reactive({ slots: { 2: 'warning', 5: 'normal', 34: 'overdue' }, slotLabels: { 2: 'PH02', 34: 'PH34' } })
  const output: Record<string, unknown> = {}
  execute(named(ast, ['compactOnlineLineSlots', 'summarizeOnlineLineSlots']) + `
    output.cells = compactOnlineLineSlots(line);
    output.summary = summarizeOnlineLineSlots([line]);
    output.empty = compactOnlineLineSlots(null);
  `, {
    line, output,
    Object: {
      keys: Object.keys,
      entries: (value: object) => fault && isProxy(value) ? [] : Object.entries(value),
      values: (value: object) => fault && isProxy(value) ? [] : Object.values(value),
    },
  }, fault)
  const expected = Array.from({ length: 34 }, () => null) as unknown[]
  expected[31] = { state: 'overdue', label: 'PH34' }
  expected[32] = { state: 'normal', label: '05' }
  expected[33] = { state: 'warning', label: 'PH02' }
  assert.deepEqual(plain(output.cells), expected, '槽位下沉、顺序、模组号与状态不变')
  assert.deepEqual(plain(output.summary), { normal: 1, warning: 1, overdue: 1 })
  assert.deepEqual(plain(output.empty), Array.from({ length: 34 }, () => null))
}

const stencilSource = read('src/views/dashboard/StencilStatusDashboard.vue')
function checkStencil(source: string, fault: boolean): void {
  const ast = astFor(source)
  const query = reactive({ base: '南昌', accountSet: '南昌-制造-制造一部', status: '待检测,待清洗,使用中' })
  const rows = mapStencilStatusRows(query, {}, ['待检测', '待清洗', '使用中', '入库', '登记', '检测完成', '启用', '禁用'].map((status, index) => ({
    model: 'R1103 MB', apid: `000${index}`, area: 'N4SMT06', status,
    resumeDate: '20261020', resumeTime: '12:01:20', operationStatus: '设备清洗',
    usedTimes: index * 100, maxUsageTimes: 80000, plateTable: 'A', version: 'V1', maintainer: '李勇',
    tensionA: 48.6, tensionB: 48.1, tensionC: 48.3, tensionD: 48.1, tensionE: 48.5,
    tensionF: null, tensionDiff1: 0.5, tensionDiff2: 0.1, tensionDiffF: null,
  })))
  const { state, update } = runWatch(named(ast, ['enrichStencilItem']) + '\n' + snapshotWatch(ast),
    { stencilData: rows }, ['stencilData'], fault)
  const expected = rows.map((row) => ({ ...row, cleaningStatus: '', expiryDate: '' }))
  assert.deepEqual(plain(state.stencilData!.value), expected, '快照保留全部列、0和NULL')
  const output: Record<string, unknown> = {}
  const eligible = ref(true)
  const pageData = ref({ details: rows.slice(0, 2) })
  execute(named(ast, [
    'enrichStencilItem', 'STENCIL_STATUS_COLORS', 'statusDefinitions', 'queryFromRoute', 'effectiveQuery',
    'getQueryValue', 'getQueryValues', 'matchesQueryValue', 'matchesWorkshopQuery', 'filteredStencilData',
    'statusSummary', 'pendingActionTotal', 'outboundStencilTotal', 'displayedStencilRows',
  ]) + `
    output.filtered = filteredStencilData.value;
    output.summary = statusSummary.value;
    output.pending = pendingActionTotal.value;
    output.outbound = outboundStencilTotal.value;
    output.page = displayedStencilRows.value;
    output.currentRows = () => displayedStencilRows.value;
    output.currentFiltered = () => filteredStencilData.value;
  `, {
    ...state, output, route: { query: reactive(query) }, props: { previewQuery: {} },
    Object: {
      keys: Object.keys,
      entries: (value: object) => fault && isProxy(value) ? [] : Object.entries(value),
    },
    resolveStencilStatusSelection, stencilStatusDistributionBucket,
    detailsServerEligible: eligible, stencilDetailsData: pageData, localPagedRows: ref(rows.slice(2)),
  }, fault)
  assert.deepEqual(plain(output.filtered), expected.filter(row => ['待检测', '待清洗', '使用中'].includes(stencilStatusDistributionBucket(row.status) || '')))
  for (const selection of ['登记', '检测完成', '启用', '停用', '在库', '登记,待检测', '']) {
    query.status = selection
    const selected = new Set(selection.split(',').filter(Boolean).map(value => stencilStatusDistributionBucket(value) || value))
    assert.deepEqual(plain((output.currentFiltered as () => unknown)()), expected.filter(row =>
      selected.size === 0 || selected.has(stencilStatusDistributionBucket(row.status) || row.status)),
    `固定状态按聚合口径匹配，旧链接兼容：${selection}`)
  }
  query.status = '待检测,待清洗,使用中'
  assert.deepEqual(plain(output.summary), { pendingInspection: 2, pendingClean: 1, inUse: 1, outbound: 0, inStock: 0, other: 0 })
  assert.equal(output.pending, 3)
  assert.equal(output.outbound, 4)
  assert.deepEqual(plain(output.page), expected.slice(0, 2), '分页接口与快照共用完整列映射')
  pageData.value = { details: rows.slice(2) }
  assert.deepEqual(plain((output.currentRows as () => unknown)()), expected.slice(2), '翻页替换全部字段')
  eligible.value = false
  assert.deepEqual(plain((output.currentRows as () => unknown)()), rows.slice(2), '本地分页不改变行')
  update({ stencilData: [] })
  assert.deepEqual(plain((output.currentFiltered as () => unknown)()), [], '空快照清除统计来源')
}

function checkStencilSort(source: string, fault: boolean): void {
  const sortStack = ref([{ column: 'model', direction: 'asc' }])
  const output: Record<string, unknown> = {}
  execute(named(astFor(source), ['toggleColumnSort']) + `
    toggleColumnSort('model');
    output.desc = sortStack.value;
    toggleColumnSort('model');
    output.removed = sortStack.value;
    toggleColumnSort('model');
    output.asc = sortStack.value;
  `, { sortStack, output, MAX_SORT_LEVELS: 3, saveTablePrefs: () => {} }, fault)
  assert.deepEqual(plain(output.desc), [{ column: 'model', direction: 'desc' }])
  assert.deepEqual(plain(output.removed), [])
  assert.deepEqual(plain(output.asc), [{ column: 'model', direction: 'asc' }])
}

const materialSource = read('src/views/dashboard/SMTMaterialDeductionDashboard.vue')
function checkMaterial(source: string, fault: boolean): void {
  const times = [null, 60, 30, -1, 15, 60.1, 30.1]
  const reel32 = '00001234567890123456789012345678'
  const reel48 = reel32 + '1234567890123456'
  assert.equal(reel32.length, 32)
  assert.equal(reel48.length, 48)
  const raw = { components: { materialDeduction: {
    manufacturingDept: '惠州-制造-制造三部【二期】', moCode: '105THZ3L26A19A01ZB',
    warningMessages: [{ message: '待复核的站位：[3-13]', level: 'RED' }],
    items: times.map((timeRemaining, index) => ({
      sscode: '23S02', machinestationcode: `${index}-11`,
      reelno: index === 0 ? reel32 : `${reel48}${index}`,
      reelnoLeftCount: index === 0 ? null : index * 100,
      nextReelnoCount: index === 0 ? null : 0,
      timeRemaining, nextreelno: index === 0 ? null : reel48,
      rowColor: index === 0 ? 'Yellow' : 'Red',
    })),
  } } }
  const mapped = mapMaterialDeduction(raw)
  assert.ok(mapped.ok)
  const data = mapped.data
  const original = plain(data)
  const { state, update } = runWatch(snapshotWatch(astFor(source)), data, [
    'manufacturingDept', 'lineCode', 'workOrderNo', 'track', 'warningMessages', 'stopLineWarnings', 'materialDeductionData',
  ], fault)
  assert.deepEqual(plain(state.materialDeductionData!.value), data.materialDeduction, '快照复制保留所有字段')
  assert.equal(state.lineCode!.value, '23S02')
  assert.equal(state.workOrderNo!.value, data.workOrderNo)
  assert.deepEqual(plain(state.warningMessages!.value), data.warningMessages)
  const output: Record<string, unknown> = {}
  execute(named(astFor(source), ['sortedMaterialData']) + `
    output.rows = () => sortedMaterialData.value;
  `, { ...state, rowColorTone, output }, fault)
  const rows = () => plain((output.rows as () => unknown)()) as Array<Record<string, unknown>>
  const order = [3, 4, 2, 6, 1, 5, 0]
  const expectedTones = ['critical', 'critical', 'warning', 'neutral', 'neutral', 'success', 'warning']
  const expected = order.map((index, position) => ({
    ...data.materialDeduction[index], tone: expectedTones[position],
    rowKey: `${data.materialDeduction[index]!.station}-${data.materialDeduction[index]!.reelNo}-${position}`,
    isGroupStart: position === 0 || expectedTones[position] !== expectedTones[position - 1],
  }))
  assert.deepEqual(rows(), expected, '排序展示行保留全部列、颜色、分组和稳定行键')
  const cells = rows().map(row => [row.station, row.reelNo,
    formatMetric(row.remainingCount as number | null), formatMetric(row.nextReelCount as number | null),
    formatMetric(row.remainingTime as number | null), formatNextReelNo(row.nextReelNo as string | null)])
  assert.deepEqual(cells[0], ['3-11', `${reel48}3`, '300', '0', '-1', reel48])
  assert.deepEqual(cells.at(-1), ['0-11', reel32, '-', '-', '-', '-'], '真实空值保留短横线，前导零完整')
  assert.deepEqual(plain(data), original, '排序和复制不改写原快照')
  update({ ...data, materialDeduction: [{ ...data.materialDeduction[0], station: 'REFRESHED', remainingTime: 0, remainingCount: 0 }] })
  assert.equal(rows()[0]!.station, 'REFRESHED')
  assert.equal(rows()[0]!.remainingTime, 0)
  assert.equal(rows()[0]!.remainingCount, 0)
  update({ ...data, materialDeduction: [] })
  assert.deepEqual(rows(), [], '空快照清空列表')
}

function checkTableStyles(source: string): void {
  const style = source.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1]
  assert.ok(style)
  const css = postcss.parse(style)
  const readProperty = (selector: string, property: string, modern: boolean): string => {
    let value = ''
    css.walkRules((rule) => {
      if (!rule.selectors.includes(selector)) return
      let guarded = false
      for (let parent = rule.parent; parent; parent = parent.parent) {
        if (parent.type === 'atrule') {
          assert.equal(parent.name, 'supports')
          if (!modern) return
          guarded = true
        }
      }
      rule.walkDecls(property, (decl) => {
        assert.ok(guarded || !decl.value.includes('color-mix('), `${selector} ${property} 缺少旧内核静态回退`)
        value = decl.value
      })
    })
    return value
  }
  const selectors = ['.usage-table th', '.usage-table td',
    source.includes('SMT贴片头使用看板') ? '.nozzle-spec-table tbody td' : '.nozzle-spec-table td']
  for (const selector of selectors) {
    assert.equal(readProperty(selector, 'border', false), '1px solid rgba(6, 103, 159, 0.74)')
    assert.match(readProperty(selector, 'border', true), /color-mix\(in srgb, var\(--refresh-line\) 74%, transparent\)/)
  }
  for (const selector of ['.usage-table th', '.nozzle-spec-table thead th']) {
    assert.equal(readProperty(selector, 'background', false), 'rgba(8, 125, 240, 0.13)')
    assert.match(readProperty(selector, 'background', true), /color-mix\(/)
  }
  for (const selector of ['.usage-table tbody tr:nth-child(even) td', '.nozzle-spec-table tbody tr:nth-child(even) th']) {
    assert.equal(readProperty(selector, 'background', false), 'rgba(2, 18, 39, 0.9616)')
    assert.match(readProperty(selector, 'background', true), /color-mix\(/)
  }
  assert.equal(readProperty('.usage-table__visually-hidden th', 'border', false), 'none', '隐藏表头不能显示边框')
}

function checkSpecHeaderLayout(source: string): void {
  const css = postcss.parse(source.match(/<style scoped>([\s\S]*?)<\/style>/)![1]!)
  const headerSelector = '.spec-table-shell .usage-table-header .nozzle-spec-table thead th'
  const header = css.nodes.find(n => n.type === 'rule' && n.selector === headerSelector)
  assert.ok(header?.type === 'rule', '规格表缺少独立表头规则')
  for (const prop of ['height', 'min-height', 'max-height']) {
    const decl = header.nodes.find(n => n.type === 'decl' && n.prop === prop)
    assert.ok(decl?.type === 'decl')
    assert.equal(decl.value, 'var(--usage-table-adaptive-row-h, var(--dash-table-row-h))')
    assert.ok(decl.important, '规格表头行高必须覆盖全局30px皮肤')
  }
  let hiddenDisplay = ''
  css.walkRules('.spec-table-shell .usage-table-body .usage-table__visually-hidden', rule => {
    rule.walkDecls('display', decl => { hiddenDisplay = decl.value })
  })
  assert.equal(hiddenDisplay, 'none', '表体的重复表头不能占用布局空间')
  let rowHeight = ''
  css.walkRules('.spec-table-shell .usage-table-header .nozzle-spec-table thead tr', rule => {
    rule.walkDecls('height', decl => { rowHeight = decl.value })
  })
  assert.equal(rowHeight, 'var(--usage-table-adaptive-row-h, var(--dash-table-row-h))', '表头行与单元格高度同源')
}

for (const fault of [false, true]) {
  checkBoard(boardSource, fault)
  checkUsage(pasteSource, true, fault)
  checkUsage(suctionSource, false, fault)
  checkMatrix(mappingSource, fault)
  checkStencil(stencilSource, fault)
  checkStencilSort(stencilSource, fault)
  checkMaterial(materialSource, fault)
}
checkTableStyles(pasteSource)
checkTableStyles(suctionSource)

// 逐一恢复旧写法，确保同一检查能阻止三个入口及嵌套历史/槽位回归。
const unsafeBoard = boardSource.replaceAll('...copyRecord(item)', '...item')
assert.notEqual(unsafeBoard, boardSource)
assert.throws(() => checkBoard(unsafeBoard, true))
const unsafeHistory = boardSource.replaceAll('...copyRecord(test)', '...test')
assert.notEqual(unsafeHistory, boardSource)
assert.throws(() => checkBoard(unsafeHistory, true), assert.AssertionError)
for (const [source, pasteHead] of [[pasteSource, true], [suctionSource, false]] as const) {
  const unsafe = source.replace(/line: item.line,[\s\S]*?(remaining(?:Days|Hours): item.remaining(?:Days|Hours),)/, '...item,\n$1')
  assert.notEqual(unsafe, source)
  assert.throws(() => checkUsage(unsafe, pasteHead, true), assert.AssertionError)
}
const unsafeSlots = mappingSource.replace('Object.keys(line.slots)', 'Object.entries(line.slots).map(([key]) => key)')
assert.notEqual(unsafeSlots, mappingSource)
assert.throws(() => checkMatrix(unsafeSlots, true), assert.AssertionError)
const unsafeStencil = stencilSource.replace('...copyRecord(item)', '...item')
assert.notEqual(unsafeStencil, stencilSource)
assert.throws(() => checkStencil(unsafeStencil, true), assert.AssertionError)
const unsafeQuery = stencilSource.replace('Object.keys(route.query)', 'Object.entries(route.query).map(([key]) => key)')
assert.notEqual(unsafeQuery, stencilSource)
assert.throws(() => checkStencil(unsafeQuery, true), assert.AssertionError)
const unsafeSort = stencilSource.replace('...copyRecord(item), direction:', '...item, direction:')
assert.notEqual(unsafeSort, stencilSource)
assert.throws(() => checkStencilSort(unsafeSort, true), assert.AssertionError)
for (const part of ['watch', 'sorted']) {
  const split = materialSource.indexOf('const sortedMaterialData')
  const before = materialSource.slice(0, split)
  const after = materialSource.slice(split)
  const unsafe = part === 'watch'
    ? before.replace('...copyRecord(item)', '...item') + after
    : before + after.replace('...copyRecord(item)', '...item')
  assert.notEqual(unsafe, materialSource)
  assert.throws(() => checkMaterial(unsafe, true), assert.AssertionError)
}
for (const source of [pasteSource, suctionSource]) {
  const unsafe = source.replaceAll('border: 1px solid rgba(6, 103, 159, 0.74);', '')
  assert.throws(() => checkTableStyles(unsafe), assert.AssertionError)
  checkSpecHeaderLayout(source)
  const css = postcss.parse(source.match(/<style scoped>([\s\S]*?)<\/style>/)![1]!)
  for (const mutation of ['header-height', 'hidden-header', 'header-row']) {
    const unsafeCss = css.clone()
    if (mutation === 'header-height') {
      unsafeCss.walkRules('.spec-table-shell .usage-table-header .nozzle-spec-table thead th', rule => {
        rule.walkDecls('height', decl => { decl.important = false })
      })
    } else {
      unsafeCss.walkRules(mutation === 'hidden-header'
        ? '.spec-table-shell .usage-table-body .usage-table__visually-hidden'
        : '.spec-table-shell .usage-table-header .nozzle-spec-table thead tr', rule => { rule.remove() })
    }
    const unsafeSource = source.replace(/<style scoped>[\s\S]*?<\/style>/, `<style scoped>${unsafeCss.toString()}</style>`)
    assert.notEqual(unsafeSource, source)
    assert.throws(() => checkSpecHeaderLayout(unsafeSource), assert.AssertionError, mutation)
  }
}
process.stdout.write('APK dashboard validation passed (14 data paths, 4 table style/layout paths, 18 mutation checks)\n')
