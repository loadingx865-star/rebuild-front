import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import ts from 'typescript'
import {
  cascadeHmiWorkOrderFilterOptions,
  cascadeHmiWorkOrderWorkshopOptions,
  clearHmiWorkOrderDiscovery,
  displayProcessSection,
  KBN13_CSHARP_FACTORY_CODES,
  KBN13_PROCESS_VARIANTS,
  resolveHmiWorkOrderLineOptions,
  resolveHmiWorkOrderProcessSectionOptions,
  resolveHmiWorkOrderDiscoveryRouteId,
  resolveHmiWorkOrderDiscoveryRouteIds,
  fetchHmiWorkOrderDiscoveryWithFallback,
  isHmiWorkOrderDiscoveryFallbackAllowed,
  resolveHmiWorkOrderRouteId,
  resolveHmiWorkOrderRouteIdsForWorkshop,
  resolveHmiWorkOrderSourceSelection,
  resolveProcessVariantFromSection,
  normalizeDiscoveryRecord,
  setHmiWorkOrderDiscovery,
} from '../src/api/kbn13HmiWorkOrderPortal.ts'
import { filterWorkOrderDepartmentsForBase } from '../src/api/kbn02WorkOrderPortalFilters.ts'
import {
  mapHmiWorkOrderViewModel,
  projectHmiSmtVisibleRows,
  selectHmiTimelyRate,
} from '../src/api/kbn13HmiWorkOrderMapping.ts'
import {
  buildHmiWorkOrderFilterHint,
  describeHmiWorkOrderDataTier,
  isHmiWorkOrderOracleLiveRoute,
} from '../src/api/kbn13HmiWorkOrderPortalMeta.ts'
import {
  cascadeHmiWorkOrderSnapshotFilterOptions,
  extractHmiWorkshopLabels,
  unwrapHmiWorkOrderSnapshotPayload,
} from '../src/api/kbn13HmiWorkOrderPortalSnapshot.ts'
import { dashboardTitleMap } from '../src/config/dashboardComponents.ts'

const results: Array<{ name: string; ok: boolean; message?: string }> = []

const hmiPortalApiSource = readFileSync(
  fileURLToPath(new URL('../src/api/kbn13HmiWorkOrderPortal.ts', import.meta.url)),
  'utf8',
)
const portalViewSource = readFileSync(
  fileURLToPath(new URL('../src/views/Portal.vue', import.meta.url)),
  'utf8',
)
const legacySnapshotSource = readFileSync(
  fileURLToPath(new URL('../src/api/legacyDashboardSnapshots.ts', import.meta.url)),
  'utf8',
)
const hmiPortalMetaSource = readFileSync(
  fileURLToPath(new URL('../src/api/kbn13HmiWorkOrderPortalMeta.ts', import.meta.url)),
  'utf8',
)
const referenceBoardSource = readFileSync(
  fileURLToPath(new URL('../src/components/dashboard/ReferenceWorkOrderBoard.vue', import.meta.url)),
  'utf8',
)

function test(name: string, fn: () => void): void {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

test('HMI 执行时长按制程区分 60/72 小时，包装数量匹配优先显示绿色', () => {
  const script = referenceBoardSource.split('<script setup lang="ts">')[1]!.split('</script>')[0]!
  const ast = ts.createSourceFile('ReferenceWorkOrderBoard.ts', script, ts.ScriptTarget.Latest, true)
  const names = new Set(['executionTone', 'getPackagingCompletionTone', 'getPackagingCompletedValue'])
  const functions = ast.statements.filter((statement) => {
    if (ts.isFunctionDeclaration(statement)) return names.has(statement.name?.text ?? '')
    return ts.isVariableStatement(statement)
      && statement.declarationList.declarations.some((item) => ts.isIdentifier(item.name) && names.has(item.name.text))
  }).map((statement) => statement.getText(ast)).join('\n')
  const context = vm.createContext({ boardVariant: { value: 'smt' } })
  vm.runInContext(ts.transpileModule(`${functions}\nglobalThis.tones = { executionTone, getPackagingCompletionTone }`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, context)

  const samples = [0, 47.99, 48, 48.01, 60, 60.01, 70, 72, 72.01]
  for (const [variant, expected] of [
    ['smt', ['normal', 'normal', 'normal', 'warning', 'warning', 'critical', 'critical', 'critical', 'critical']],
    ['preassembly', ['normal', 'normal', 'normal', 'warning', 'warning', 'critical', 'critical', 'critical', 'critical']],
    ['packaging', ['normal', 'normal', 'normal', 'warning', 'warning', 'critical', 'critical', 'critical', 'critical']],
    ['assembly', ['normal', 'normal', 'normal', 'warning', 'warning', 'warning', 'warning', 'warning', 'critical']],
  ] as const) {
    context.boardVariant.value = variant
    samples.forEach((hours, index) => {
      assert.equal(context.tones.executionTone(hours), expected[index], `${variant}/${hours}h`)
    })
  }

  context.boardVariant.value = 'packaging'
  for (const [hours, expected] of [[48, 'normal'], [48.01, 'warning'], [60, 'warning'], [60.01, 'critical'], [100, 'critical']] as const) {
    const row = { inputQty: 100, mesCompletedQty: 90, erpCompletedQty: 80, executionHours: hours }
    for (const key of ['mesCompletedQty', 'erpCompletedQty']) {
      assert.equal(context.tones.getPackagingCompletionTone(row, key), expected)
    }
    const mesMatch = { ...row, mesCompletedQty: 100 }
    assert.equal(context.tones.getPackagingCompletionTone(mesMatch, 'mesCompletedQty'), 'success')
    assert.equal(context.tones.getPackagingCompletionTone(mesMatch, 'erpCompletedQty'), expected)
    const erpMatch = { ...row, erpCompletedQty: 90 }
    assert.equal(context.tones.getPackagingCompletionTone(erpMatch, 'erpCompletedQty'), 'success')
    assert.equal(context.tones.getPackagingCompletionTone(erpMatch, 'mesCompletedQty'), expected)
  }
})

const routes = [
  {
    routeId: 'KBN13_LCT_MES01_ASSEMBLY',
    factoryCode: 'LCT_MES01',
    processVariant: 'ASSEMBLY',
    customType: 'NORMAL',
  },
]

const discovery = [{
  factoryCode: 'LCT_MES01',
  paramCode: '制造一部生产达成看板（组装）',
  paramAlias: '24F01,24F02',
  segName: '制造一部',
  processName: '组装',
}]
setHmiWorkOrderDiscovery('LCT_MES01', discovery)

test('制程段别名可解析为 processVariant', () => {
  assert.equal(resolveProcessVariantFromSection('组装'), 'ASSEMBLY')
  assert.equal(displayProcessSection('ASSEMBLY'), '组装')
})

test('discovery 保留 PARAMCODE/PARAMALIAS 原始空白并保留空派生字段', () => {
  const raw = normalizeDiscoveryRecord({
    paramCode: '  制造一部生产达成看板（组装）  ',
    paramAlias: '\t24F01,24F02 ',
    segName: '',
    processName: '',
  })
  assert.deepEqual(raw, {
    paramCode: '  制造一部生产达成看板（组装）  ',
    paramAlias: '\t24F01,24F02 ',
    segName: '',
    processName: '',
  })
  assert.deepEqual(
    normalizeDiscoveryRecord({ paramCode: ' ', paramAlias: '\t', segName: undefined, processName: undefined }),
    { paramCode: ' ', paramAlias: '\t', segName: '', processName: '' },
  )
  assert.equal(normalizeDiscoveryRecord({ paramCode: '', paramAlias: '24F01', segName: '', processName: '' }), null)
  assert.equal(normalizeDiscoveryRecord({ paramCode: '24F01', paramAlias: null, segName: '', processName: '' }), null)
})

test('基地+制造部+制程段可解析唯一 routeId', () => {
  const routeId = resolveHmiWorkOrderRouteId(routes, {
    base: '惠州',
    department: '惠州制造一部',
    workshop: '制造一部',
    processSection: '组装',
  })
  assert.equal(routeId, 'KBN13_LCT_MES01_ASSEMBLY')
})

test('ASSEMBLY 快照可映射为 ReferenceWorkOrderBoard 行', () => {
  const snapshot = {
    components: {
      hmiWorkOrder: {
        header: {
          factoryCode: 'LCT_MES01',
          processVariant: 'ASSEMBLY',
          segDisplayName: '组装车间A',
          sourceUpdatedAt: '2026-08-13T15:15:08+08:00',
        },
        workOrderTable: {
          kind: 'ASSEMBLY',
          totalRows: 1,
          truncated: false,
          rows: [
            {
              projectCode: 'XM-M381',
              sscode: '24F01',
              moCode: 'MO-FIXTURE-001',
              moPlanQty: 800,
              inputQty: 640,
              cosmetic1Qty: 600,
              assemblyWipQty: 40,
              cosmetic2Qty: 580,
              moWipQty: 60,
              workOrderHours: 12.5,
              moType: 'NORMAL',
              productionType: 'NORMAL',
            },
          ],
        },
        summary: {
          normal: [
            {
              projectCode: 'XM-M381',
              ngQty: 0,
              inputQty: 640,
              completedQty: 580,
              uncompletedQty: 60,
            },
          ],
          rework: [],
        },
      },
    },
  }

  const viewModel = mapHmiWorkOrderViewModel(snapshot, { line: '24F01' })
  assert.equal(viewModel.boardPayload.rows.length, 1)
  assert.equal(viewModel.boardPayload.rows[0].workOrderNo, 'MO-FIXTURE-001')
  assert.equal(viewModel.boardPayload.rows[0].assemblyWipQty, 40)
  assert.equal(viewModel.boardPayload.normalSummaryData[0].project, 'XM-M381')
  // C#「工单数量」列取 INPUTQTY；工单条数仍单独保留。
  assert.equal(viewModel.boardPayload.normalSummaryData[0].inputQty, 640)
  assert.equal(viewModel.boardPayload.normalSummaryData[0].orderCount, 1)
  // 后端 completedQty/uncompletedQty 原样透传。
  assert.equal(viewModel.boardPayload.normalSummaryData[0].completedCount, 580)
  assert.equal(viewModel.boardPayload.normalSummaryData[0].unfinishedCount, 60)
})

/**
 * C# `HMIWorkOrder_ViewBoard.js` 的「工单数量」列取 `INPUTQTY`（投入数量合计），
 * 不是明细行数；工单条数只作为没有 inputQty 的老快照回退值。
 */
test('ASSEMBLY 汇总「工单数量」取 C# INPUTQTY，缺省才回退工单条数', () => {
  const row = (projectCode: string, moCode: string) => ({
    projectCode,
    sscode: '23F06',
    moCode,
    moPlanQty: 100,
    inputQty: 90,
    cosmetic1Qty: 90,
    assemblyWipQty: 0,
    cosmetic2Qty: 80,
    moWipQty: 10,
    workOrderHours: 1,
    moType: 'NORMAL',
    productionType: 'NORMAL',
  })
  const snapshot = {
    components: {
      hmiWorkOrder: {
        header: { processVariant: 'ASSEMBLY', segDisplayName: '组装车间' },
        workOrderTable: {
          kind: 'ASSEMBLY',
          rows: [
            row('P10', 'MO-P10-1'),
            row('P10', 'MO-P10-2'),
            row('P10', 'MO-P10-3'),
            row('P15R', 'MO-P15R-1'),
          ],
        },
        summary: {
          normal: [
            { projectCode: 'P10', ngQty: 0, inputQty: 270, completedQty: 240, uncompletedQty: 30 },
            { projectCode: 'P15R', ngQty: 0, inputQty: 90, completedQty: 80, uncompletedQty: 10 },
          ],
          rework: [],
        },
      },
    },
  }

  const viewModel = mapHmiWorkOrderViewModel(snapshot, {})
  assert.deepEqual(
    viewModel.boardPayload.normalSummaryData.map((item) => [item.project, item.inputQty, item.orderCount]),
    [['P10', 270, 3], ['P15R', 90, 1]],
  )

  // 后端补条数字段后，条数单独记录；C# 的工单数量列仍取 inputQty。
  const withBackendCount = JSON.parse(JSON.stringify(snapshot))
  withBackendCount.components.hmiWorkOrder.summary.normal[0].orderCount = 99
  const withField = mapHmiWorkOrderViewModel(withBackendCount, {})
  assert.equal(withField.boardPayload.normalSummaryData[0].orderCount, 99)
  assert.equal(withField.boardPayload.normalSummaryData[0].inputQty, 270)

  // 行级筛选（line/project）不得影响汇总数量：C# summary 不受这些筛选影响。
  const filtered = mapHmiWorkOrderViewModel(snapshot, { line: 'NOT-EXIST' })
  assert.equal(filtered.boardPayload.rows.length, 0)
  assert.deepEqual(
    filtered.boardPayload.normalSummaryData.map((item) => [item.project, item.inputQty]),
    [['P10', 270], ['P15R', 90]],
  )
})

test('选中车间时使用 summaryByWorkshop 与逐车间及时率，不展示跨车间行', () => {
  const workshop = (bigsscode: string, sscode: string, project: string, inputQty: number) => ({
    bigsscode,
    segName: bigsscode,
    processName: '组装',
    sscodeSet: [sscode],
    normal: [{ projectCode: project, ngQty: 0, orderCount: 1, inputQty, completedQty: 60, uncompletedQty: inputQty - 60 }],
    rework: [],
  })
  const timely = (project: string) => ({
    month: '2026-10',
    dayHeaders: ['01'],
    returnByLine: { enabled: true, thresholdHours: 3, rowDimension: 'sscode', rows: [] },
    repairByProject: {
      enabled: true,
      thresholdHours: 12,
      rowDimension: 'projectCode',
      rows: [{ key: project, monthRatePct: 90, dayRatePct: [90] }],
      total: { key: '汇总', monthRatePct: 90, dayRatePct: [90] },
    },
  })
  const snapshot = {
    components: {
      hmiWorkOrder: {
        header: { processVariant: 'ASSEMBLY', segDisplayName: '组装车间' },
        workOrderTable: {
          kind: 'ASSEMBLY',
          rows: [
            { projectCode: 'P10', sscode: 'S1', moCode: 'MO-1', moPlanQty: 100, inputQty: 90, cosmetic2Qty: 80, workOrderHours: 1 },
            { projectCode: 'P15', sscode: 'S2', moCode: 'MO-2', moPlanQty: 100, inputQty: 70, cosmetic2Qty: 60, workOrderHours: 1 },
          ],
        },
        summary: {
          normal: [
            { projectCode: 'P10', ngQty: 0, orderCount: 1, inputQty: 90, completedQty: 80, uncompletedQty: 10 },
            { projectCode: 'P15', ngQty: 0, orderCount: 1, inputQty: 70, completedQty: 60, uncompletedQty: 10 },
          ],
          rework: [],
        },
        summaryByWorkshop: [
          workshop('一车间生产达成看板（组装）', 'S1', 'P10', 90),
          workshop('二车间生产达成看板（组装）', 'S2', 'P15', 70),
        ],
        timelyRate: timely('ROUTE'),
        timelyRateByWorkshop: [
          { bigsscode: '一车间生产达成看板（组装）', segName: '一车间', processName: '组装', sscodeSet: ['S1'], timelyRate: timely('P10') },
          { bigsscode: '二车间生产达成看板（组装）', segName: '二车间', processName: '组装', sscodeSet: ['S2'], timelyRate: timely('P15') },
        ],
      },
    },
  }

  // bigsscode 是 Portal 回传的 C# PARAMCODE，优先按它匹配。
  const byBigsscode = mapHmiWorkOrderViewModel(snapshot, { bigsscode: '一车间生产达成看板（组装）', SSCODE: 'S1' })
  assert.deepEqual(
    byBigsscode.boardPayload.normalSummaryData.map((item) => [item.project, item.inputQty]),
    [['P10', 90]],
  )
  const body = unwrapHmiWorkOrderSnapshotPayload(snapshot)
  assert.equal(selectHmiTimelyRate(body, { bigsscode: '一车间生产达成看板（组装）' })?.repairByProject?.rows?.[0]?.key, 'P10')

  // 只有完整 SSCODE 列表时也能匹配；空车间必须为空，不回退跨车间 summary。
  const bySscode = mapHmiWorkOrderViewModel(snapshot, { SSCODE: 'S2' })
  assert.deepEqual(
    bySscode.boardPayload.normalSummaryData.map((item) => [item.project, item.inputQty]),
    [['P15', 70]],
  )
  const emptyScope = mapHmiWorkOrderViewModel(snapshot, { SSCODE: 'S9' })
  assert.deepEqual(emptyScope.boardPayload.normalSummaryData, [])
  assert.equal(selectHmiTimelyRate(body, { SSCODE: 'S9' }), null)
  // 未选车间时返回 null，由 fetch 端回退路由级 timelyRate（兼容直接打开路由）。
  assert.equal(selectHmiTimelyRate(body, {}), null)
})

test('PRE_ASSEMBLY 快照按 Java/C# 字段映射并支持线体/项目级联', () => {
  const snapshot = {
    components: {
      hmiWorkOrder: {
        header: { processVariant: 'PRE_ASSEMBLY', segDisplayName: '预组车间' },
        workOrderTable: {
          kind: 'PRE_ASSEMBLY',
          totalRows: 1,
          truncated: false,
          rows: [{
            projectCode: 'XM-PRE',
            moCode: 'MO-PRE-001',
            itemCode: 'ITEM-PRE-001',
            sscode: 'PRE-LINE-A',
            moPlanQty: 500,
            erpUnendQty: 410,
            moUnactQty: 390,
            uninputQty: 80,
            workOrderHours: 51.25,
          }],
        },
      },
    },
  }
  const viewModel = mapHmiWorkOrderViewModel(snapshot, { SSCODE: 'PRE-LINE-A' })
  assert.deepEqual(viewModel.boardPayload.rows[0], {
    project: 'XM-PRE',
    workOrderNo: 'MO-PRE-001',
    materialNo: 'ITEM-PRE-001',
    line: 'PRE-LINE-A',
    orderQty: 500,
    completedQty: 0,
    remainingQty: 390,
    notInputQty: 80,
    scrapQty: 0,
    disassemblyQty: 0,
    executionHours: 51.25,
    erpRemainingQty: 410,
    mesRemainingQty: 390,
  })
  assert.deepEqual(cascadeHmiWorkOrderSnapshotFilterOptions(snapshot, { SSCODE: 'PRE-LINE-A' }), {
    workshop: ['预组车间'],
    line: ['PRE-LINE-A'],
    project: ['XM-PRE'],
  })
})

test('PACKAGING 快照按 Java/C# 字段映射并支持线体/项目级联', () => {
  const snapshot = {
    components: {
      hmiWorkOrder: {
        header: { processVariant: 'PACKAGING', segDisplayName: '包装车间' },
        workOrderTable: {
          kind: 'PACKAGING',
          totalRows: 1,
          truncated: false,
          rows: [{
            projectCode: 'XM-PKG',
            moCode: 'MO-PKG-001',
            itemCode: 'FULL-ITEM-001',
            headItemCode: 'HEAD-ITEM-001',
            sscode: 'PK-LINE-A',
            moPlanQty: 300,
            inputQty: 290,
            moActQty: 280,
            erpEndQty: 275,
            workOrderHours: 61.5,
            closeOrderTime: '2026-09-14T10:11:12Z',
          }],
        },
      },
    },
  }
  const viewModel = mapHmiWorkOrderViewModel(snapshot, { SSCODE: 'PK-LINE-A' })
  assert.deepEqual(viewModel.boardPayload.rows[0], {
    project: 'XM-PKG',
    workOrderNo: 'MO-PKG-001',
    materialNo: 'FULL-ITEM-001',
    line: 'PK-LINE-A',
    orderQty: 300,
    completedQty: 280,
    remainingQty: 20,
    notInputQty: 0,
    scrapQty: 0,
    disassemblyQty: 0,
    executionHours: 61.5,
    fullMaterialNo: 'FULL-ITEM-001',
    headMaterialNo: 'HEAD-ITEM-001',
    inputQty: 290,
    mesCompletedQty: 280,
    erpCompletedQty: 275,
    closeNode: '2026-09-14 18:11:12',
  })
  assert.deepEqual(cascadeHmiWorkOrderSnapshotFilterOptions(snapshot, { SSCODE: 'PK-LINE-A' }), {
    workshop: ['包装车间'],
    line: ['PK-LINE-A'],
    project: ['XM-PKG'],
  })
})

test('空路由目录不展示静态 fallback 选项', () => {
  const options = cascadeHmiWorkOrderFilterOptions([], { base: '惠州' })
  assert.deepEqual(options.base, [])
  assert.deepEqual(options.processSection, [])
})

test('路由级联只展示后端已发布制程段', () => {
  const options = cascadeHmiWorkOrderFilterOptions(routes, {
    base: '惠州',
    department: '惠州制造一部',
    workshop: '制造一部',
  })
  assert.deepEqual(options.processSection, ['组装'])
})

test('惠州基地不展示南昌账套', () => {
  const csharpRoutes = KBN13_CSHARP_FACTORY_CODES.flatMap((factoryCode) =>
    KBN13_PROCESS_VARIANTS.map((processVariant) => ({
      routeId: `KBN13_${factoryCode}_${processVariant}`,
      factoryCode,
      processVariant,
      customType: 'NORMAL',
    })),
  )
  const options = cascadeHmiWorkOrderFilterOptions(csharpRoutes, { base: '惠州' })
  for (const label of options.department ?? []) {
    assert.ok(!label.includes('南昌'), `惠州基地不应展示南昌账套：${label}`)
  }
  const filtered = filterWorkOrderDepartmentsForBase(options.department ?? [], '惠州', csharpRoutes)
  assert.ok(!filtered.some((label) => label.includes('南昌')))
})

test('快照 header 支持 segDesc 等别名作为车间展示名', () => {
  assert.deepEqual(
    extractHmiWorkshopLabels({ header: { segDesc: '三部组装车间' } }),
    ['三部组装车间'],
  )
  assert.deepEqual(
    cascadeHmiWorkOrderSnapshotFilterOptions({ header: { segDesc: '三部组装车间' }, workOrderTable: { rows: [] } }),
    { workshop: ['三部组装车间'], line: [], project: [] },
  )
})

test('账套选定后从 TBLSYSPARAM discovery 聚合车间并收窄制程段', () => {
  const routes = [
    {
      routeId: 'KBN13_LCT_MES01_ASSEMBLY',
      factoryCode: 'LCT_MES01',
      processVariant: 'ASSEMBLY',
    },
    {
      routeId: 'KBN13_LCT_MES01_SMT',
      factoryCode: 'LCT_MES01',
      processVariant: 'SMT',
    },
  ]
  const discovered = [
    { factoryCode: 'LCT_MES01', paramCode: '组装A车间（组装）', paramAlias: '24F01', segName: '组装A车间', processName: '组装' },
    { factoryCode: 'LCT_MES01', paramCode: 'SMT车间（SMT）', paramAlias: '24S01', segName: 'SMT车间', processName: 'SMT' },
  ]
  setHmiWorkOrderDiscovery('LCT_MES01', discovered)
  const workshops = cascadeHmiWorkOrderWorkshopOptions(routes, {
    base: '惠州',
    department: '惠州制造一部',
  })
  assert.deepEqual(workshops, ['组装A车间', 'SMT车间'])
  const workshopRouteIds = resolveHmiWorkOrderRouteIdsForWorkshop(routes, {
    base: '惠州',
    department: '惠州制造一部',
    workshop: '组装A车间',
  })
  assert.deepEqual(
    resolveHmiWorkOrderProcessSectionOptions(routes, {
      base: '惠州',
      department: '惠州制造一部',
      workshop: '组装A车间',
    }, workshopRouteIds),
    ['组装'],
  )
  clearHmiWorkOrderDiscovery()
  setHmiWorkOrderDiscovery('LCT_MES01', discovery)
})

test('SMT 快照字段按 C# ViewBoard.js 映射且保留 ReferenceWorkOrderBoard 视觉契约', () => {
  const viewModel = mapHmiWorkOrderViewModel({
    components: {
      hmiWorkOrder: {
        header: { processVariant: 'SMT' },
        workOrderTable: {
          kind: 'SMT',
          rows: [{
            projectCode: 'XM-SMT',
            moCode: 'MO-SMT-001',
            itemCode: 'ITEM-SMT-001',
            sscode: '3F-SMT',
            moPlanQty: 100,
            completionQty: 70,
            uncompleteQty: 30,
            uninputQty: 10,
            moScrapQty: 2,
            offMoQty: 3,
            workOrderHours: 49.5,
          }],
        },
      },
    },
  }, { SSCODE: '3F-SMT' })
  assert.deepEqual(viewModel.boardPayload.rows[0], {
    project: 'XM-SMT',
    workOrderNo: 'MO-SMT-001',
    materialNo: 'ITEM-SMT-001',
    line: '3F-SMT',
    orderQty: 100,
    completedQty: 70,
    remainingQty: 30,
    notInputQty: 10,
    scrapQty: 2,
    disassemblyQty: 3,
    executionHours: 49.5,
  })
  assert.equal(viewModel.boardPayload.rows[0].closeNode, undefined)
})

test('SMT SSCODE 只按英文逗号匹配原始 token，保留大小写与空格', () => {
  const payload = {
    components: {
      hmiWorkOrder: {
        workOrderTable: {
          kind: 'SMT',
          rows: [
            { moCode: 'MO-A', projectCode: 'P-A', sscode: '  Line-A  ' },
            { moCode: 'MO-B', projectCode: 'P-B', sscode: 'line-a' },
          ],
        },
      },
    },
  }
  assert.deepEqual(
    mapHmiWorkOrderViewModel(payload, { SSCODE: '  Line-A  ,line-a' }).boardPayload.rows.map((row) => row.workOrderNo),
    ['MO-A', 'MO-B'],
  )
  assert.deepEqual(
    mapHmiWorkOrderViewModel(payload, { SSCODE: '  line-a  ' }).boardPayload.rows,
    [],
  )
  assert.deepEqual(
    mapHmiWorkOrderViewModel(payload, { SSCODE: '  Line-A  ，line-a' }).boardPayload.rows,
    [],
  )
})

test('显式空/错/无匹配 SSCODE 与 SMT 缺 scope 都不得回退全 route；Assembly 无 scope 保持兼容', () => {
  const smtPayload = {
    components: {
      hmiWorkOrder: {
        workOrderTable: {
          kind: 'SMT',
          rows: [{ moCode: 'MO-A', projectCode: 'P-A', sscode: 'Line-A' }],
        },
      },
    },
  }
  for (const query of [
    { SSCODE: '' },
    { SSCODE: ['Line-A'] },
    { SSCODE: 'UNKNOWN' },
    { workshop: 'SMT车间' },
    {},
  ]) {
    assert.deepEqual(mapHmiWorkOrderViewModel(smtPayload, query).boardPayload.rows, [], JSON.stringify(query))
  }
  assert.deepEqual(
    mapHmiWorkOrderViewModel({
      components: {
        hmiWorkOrder: {
          workOrderTable: {
            kind: 'ASSEMBLY',
            rows: [{ moCode: 'MO-A', projectCode: 'P-A', sscode: 'Line-A' }],
          },
        },
      },
    }, {}).boardPayload.rows.map((row) => row.workOrderNo),
    ['MO-A'],
  )
  assert.deepEqual(
    cascadeHmiWorkOrderSnapshotFilterOptions(smtPayload, { workshop: 'SMT车间' }),
    { workshop: [], line: [], project: [] },
  )
  assert.deepEqual(
    cascadeHmiWorkOrderSnapshotFilterOptions(smtPayload, { SSCODE: '' }),
    { workshop: [], line: [], project: [] },
  )
  assert.deepEqual(
    cascadeHmiWorkOrderSnapshotFilterOptions(smtPayload, { SSCODE: 'UNKNOWN' }),
    { workshop: [], line: [], project: [] },
  )
})

test('SMT 同页重复 MO 仅首条保留状态，跨页重新计首条且其它 variant 不变', () => {
  const raw = {
    components: {
      hmiWorkOrder: {
        workOrderTable: {
          kind: 'SMT',
          rows: [
            {
              moCode: 'MO-NEG', projectCode: 'P', sscode: 'Line-A', moPlanQty: -7,
              completionQty: -2, uncompleteQty: -5, moScrapQty: -3, offMoQty: -4,
            },
            {
              moCode: 'MO-NEG', projectCode: 'P', sscode: 'Line-A', moPlanQty: -9,
              completionQty: 8, uncompleteQty: 1, moScrapQty: 6, offMoQty: 5,
            },
          ],
        },
      },
    },
  }
  const rows = mapHmiWorkOrderViewModel(raw, { SSCODE: 'Line-A' }).boardPayload.rows
  const pageOne = projectHmiSmtVisibleRows(rows)
  assert.equal(pageOne[0].completedQty, -2)
  assert.equal(pageOne[0].scrapQty, -3)
  assert.equal(pageOne[0].disassemblyQty, -4)
  assert.equal(pageOne[1].completedQty, 0)
  assert.equal(pageOne[1].scrapQty, 0)
  assert.equal(pageOne[1].disassemblyQty, 0)
  assert.equal(pageOne[1].remainingQty, -9)
  assert.equal(rows[1].completedQty, 8)
  const pageTwo = projectHmiSmtVisibleRows([rows[1]])
  assert.equal(pageTwo[0].completedQty, 8)
  assert.equal(pageTwo[0].scrapQty, 6)
  const assemblyRows = mapHmiWorkOrderViewModel({
    components: {
      hmiWorkOrder: {
        workOrderTable: {
          kind: 'ASSEMBLY',
          rows: [
            { moCode: 'MO-NEG', projectCode: 'P', sscode: 'Line-A', moPlanQty: -7, inputQty: -2, moWipQty: -5 },
            { moCode: 'MO-NEG', projectCode: 'P', sscode: 'Line-A', moPlanQty: -9, inputQty: 8, moWipQty: 1 },
          ],
        },
      },
    },
  }, {}).boardPayload.rows
  assert.deepEqual(projectHmiSmtVisibleRows(assemblyRows), assemblyRows)
})

test('SMT SSCODE scope has no route-wide fallback when no row matches', () => {
  const payload = {
    header: { segDisplayName: '惠州SMT三楼', sscodeSet: ['3F-SMT', '4F-SMT'] },
    workOrderTable: {
      kind: 'SMT',
      rows: [{ projectCode: 'XM-SMT', sscode: '3F-SMT' }],
    },
  }
  assert.deepEqual(
    cascadeHmiWorkOrderSnapshotFilterOptions(payload, { SSCODE: 'UNKNOWN-SMT' }),
    { workshop: ['惠州SMT三楼'], line: [], project: [] },
  )
})

/**
 * 2026-09-27 用户报案：「下面的选择项在上面的选项选择后，范围应该是上面选中的范围」。
 *
 * 实测（真实后端）：HMI 在制工单的快照**按 processVariant 路由**提供数据
 * （`KBN13_<factory>_SMT/PRE_ASSEMBLY/ASSEMBLY/PACKAGING`）；discovery 里却有
 * `板测 / 二检 / 测试` 这类**没有对应 variant 的制程名**。旧契约把它们照原样下发
 * （「忠实展示 C# discovery，让路由解析 fail-closed」），结果是用户选完 车间+板测 后
 * 线体/项目**永远是空的**、也不会有任何快照请求（死胡同）。
 *
 * 新契约：制程段候选 = discovery 的 processName ∩ **本看板已发布路由的 variant**。
 * 过滤是**路由驱动**的（不是写死白名单），后端补上板测路由后它会自动回到候选里。
 */
test('制程段只下发能落到快照路由的项：贴片（有 SMT 路由）展示、板测（无路由）不下发', () => {
  const sourceRoutes = [{
    routeId: 'KBN13_LCT_MESSMT_SMT',
    factoryCode: 'LCT_MESSMT',
    processVariant: 'SMT',
  }]
  const sourceRows = [
    { factoryCode: 'LCT_MESSMT', paramCode: '惠州SMT三楼贴片', paramAlias: '3F-SMT', segName: '惠州SMT三楼', processName: '贴片' },
    { factoryCode: 'LCT_MESSMT', paramCode: '惠州SMT三楼板测', paramAlias: '3F-ICT', segName: '惠州SMT三楼', processName: '板测' },
  ]
  setHmiWorkOrderDiscovery('LCT_MESSMT', sourceRows)
  const query = { base: '惠州', department: '惠州SMT', workshop: '惠州SMT三楼' }
  assert.deepEqual(cascadeHmiWorkOrderWorkshopOptions(sourceRoutes, query), ['惠州SMT三楼'])
  assert.deepEqual(resolveHmiWorkOrderProcessSectionOptions(sourceRoutes, query), ['贴片'])
  // 路由驱动（非白名单）：同一批 discovery 在有 PRE_ASSEMBLY 路由时会把「预组」放行。
  const withPreAssembly = [...sourceRoutes, { routeId: 'KBN13_LCT_MESSMT_PRE_ASSEMBLY', factoryCode: 'LCT_MESSMT', processVariant: 'PRE_ASSEMBLY' }]
  setHmiWorkOrderDiscovery('LCT_MESSMT', [...sourceRows, {
    factoryCode: 'LCT_MESSMT', paramCode: '惠州SMT三楼预组', paramAlias: '3F-PRE', segName: '惠州SMT三楼', processName: '预组',
  }])
  assert.deepEqual(resolveHmiWorkOrderProcessSectionOptions(withPreAssembly, query), ['贴片', '预组'])
  setHmiWorkOrderDiscovery('LCT_MES01', discovery)
  clearHmiWorkOrderDiscovery('LCT_MESSMT')
})

test('该车间只有无路由制程（板测）时，制程段候选为空而不是给出死胡同', () => {
  const sourceRoutes = [{
    routeId: 'KBN13_LCT_MESSMT_SMT',
    factoryCode: 'LCT_MESSMT',
    processVariant: 'SMT',
  }]
  setHmiWorkOrderDiscovery('LCT_MESSMT', [{
    factoryCode: 'LCT_MESSMT',
    paramCode: '惠州SMT三楼板测',
    paramAlias: '3F-ICT',
    segName: '惠州SMT三楼',
    processName: '板测',
  }])
  const query = {
    base: '惠州',
    department: '惠州SMT',
    workshop: '惠州SMT三楼',
  }
  assert.deepEqual(cascadeHmiWorkOrderWorkshopOptions(sourceRoutes, query), ['惠州SMT三楼'])
  assert.deepEqual(resolveHmiWorkOrderProcessSectionOptions(sourceRoutes, query), [])
  // 历史链接里显式带 processSection=板测 仍然能解析出原始参数（不误路由、不发快照）。
  assert.equal(resolveHmiWorkOrderRouteId(sourceRoutes, { ...query, processSection: '板测' }), null)
  setHmiWorkOrderDiscovery('LCT_MES01', discovery)
  clearHmiWorkOrderDiscovery('LCT_MESSMT')
})

test('线体候选来自当前车间+制程段的 discovery PARAMALIAS（快照预热时也能选）', () => {
  const sourceRoutes = [
    { routeId: 'KBN13_LCT_MESSMT_SMT', factoryCode: 'LCT_MESSMT', processVariant: 'SMT' },
    { routeId: 'KBN13_LCT_MESSMT_ASSEMBLY', factoryCode: 'LCT_MESSMT', processVariant: 'ASSEMBLY' },
  ]
  setHmiWorkOrderDiscovery('LCT_MESSMT', [
    { factoryCode: 'LCT_MESSMT', paramCode: '三楼贴片 PARAM', paramAlias: '3F-SMT-A,3F-SMT-B', segName: '惠州SMT三楼', processName: '贴片' },
    { factoryCode: 'LCT_MESSMT', paramCode: '三楼组装 PARAM', paramAlias: '3F-ASM-A', segName: '惠州SMT三楼', processName: '组装' },
    { factoryCode: 'LCT_MESSMT', paramCode: '四楼贴片 PARAM', paramAlias: '4F-SMT-A', segName: '惠州SMT四楼', processName: '贴片' },
  ])
  const base = { base: '惠州', department: '惠州SMT' }
  // 未选车间/制程段 → 无线体候选
  assert.deepEqual(resolveHmiWorkOrderLineOptions(sourceRoutes, base), [])
  // 车间 + 制程段 → 只给该组合登记的线体
  assert.deepEqual(
    resolveHmiWorkOrderLineOptions(sourceRoutes, { ...base, workshop: '惠州SMT三楼', processSection: '贴片' }),
    ['3F-SMT-A', '3F-SMT-B'],
  )
  assert.deepEqual(
    resolveHmiWorkOrderLineOptions(sourceRoutes, { ...base, workshop: '惠州SMT三楼', processSection: '组装' }),
    ['3F-ASM-A'],
  )
  assert.deepEqual(
    resolveHmiWorkOrderLineOptions(sourceRoutes, { ...base, workshop: '惠州SMT四楼', processSection: '贴片' }),
    ['4F-SMT-A'],
  )
  // cascadeHmiWorkOrderFilterOptions 也要带上同一份线体（否则 Portal 的 else 分支会把它清空）
  assert.deepEqual(
    cascadeHmiWorkOrderFilterOptions(sourceRoutes, { ...base, workshop: '惠州SMT三楼', processSection: '贴片' }).line,
    ['3F-SMT-A', '3F-SMT-B'],
  )
  setHmiWorkOrderDiscovery('LCT_MES01', discovery)
  clearHmiWorkOrderDiscovery('LCT_MESSMT')
})

test('选中板测只保留原始参数，不误路由且不触发快照', () => {
  const sourceRoutes = [{
    routeId: 'KBN13_LCT_MESSMT_SMT',
    factoryCode: 'LCT_MESSMT',
    processVariant: 'SMT',
  }]
  setHmiWorkOrderDiscovery('LCT_MESSMT', [{
    factoryCode: 'LCT_MESSMT',
    paramCode: '惠州SMT三楼板测 PARAM',
    paramAlias: '3F-ICT-A',
    segName: '惠州SMT三楼',
    processName: '板测',
  }])
  const query = {
    base: '惠州',
    department: '惠州SMT',
    workshop: '惠州SMT三楼',
    processSection: '板测',
  }
  assert.deepEqual(resolveHmiWorkOrderSourceSelection(sourceRoutes, query), {
    factoryCode: 'LCT_MESSMT',
    bigsscode: '惠州SMT三楼板测 PARAM',
    sscode: '3F-ICT-A',
    processName: '板测',
  })
  assert.equal(resolveHmiWorkOrderRouteId(sourceRoutes, query), null)
  const hint = buildHmiWorkOrderFilterHint(sourceRoutes, query)
  assert.equal(hint, '当前组合暂不可用，请调整')
  assert.match(portalViewSource, /if \(!routeId\) return/)
  setHmiWorkOrderDiscovery('LCT_MES01', discovery)
  clearHmiWorkOrderDiscovery('LCT_MESSMT')
})

test('discovery 使用 HMI route-scoped endpoint 与精确响应字段', () => {
  assert.match(
    hmiPortalApiSource,
    /fetchReadyDashboardDirectoryResult<unknown>\(\s*`\/v1\/dashboards\/HMI_WORK_ORDER_WIP\/routes\/\$\{encodeURIComponent\(id\)\}\/discovery`/,
  )
  assert.doesNotMatch(hmiPortalApiSource, /CONTROL_CENTER_GENERAL\/factories/)
  assert.doesNotMatch(hmiPortalApiSource, /paramGroupCode/)
  for (const field of ['paramCode', 'paramAlias', 'segName', 'processName']) {
    assert.match(hmiPortalApiSource, new RegExp(`row\\.${field}`))
  }
})

test('discovery 失败只提示安全状态并交给手动重试', () => {
  assert.doesNotMatch(hmiPortalApiSource, /hmiWorkOrderDiscoveryByRoute/)
  assert.doesNotMatch(hmiPortalApiSource, /hmiWorkOrderDiscoveryInflight/)
  assert.doesNotMatch(hmiPortalApiSource, /hmiWorkOrderDiscoveryGeneration/)
  assert.doesNotMatch(hmiPortalApiSource, /encodeRouteId/)
  assert.doesNotMatch(hmiPortalApiSource, /retryDelaysMs/)
  /*
   * 状态码不再就地写文案：统一委派 formatUserFacingFilterError（界面只留短提示、细节进 console）。
   * 各状态的**输出契约**由 scripts/validate-dashboard-snapshot-retry.mts 的文案矩阵守着，这里只锁「必须委派」。
   */
  assert.match(hmiPortalApiSource, /formatUserFacingFilterError/)
  /*
   * 「重试」是 UI 侧的动作（FilterPanel 的 `.route-meta-retry` → `retryFilterOptions`），
   * API 层只负责把失败带着共享口径浮到界面，不能被吞掉。
   */
  assert.match(hmiPortalApiSource, /formatUserFacingFilterError/)
})

test('discovery route 只能从当前 FACCODE 的已发布路由解析', () => {
  const candidates = [
    { ...routes[0], routeId: 'KBN13_LCT_MES01_PRE_ASSEMBLY', processVariant: 'PRE_ASSEMBLY' },
    routes[0],
  ]
  const query = { base: '惠州', department: '惠州制造一部' }
  assert.equal(resolveHmiWorkOrderDiscoveryRouteId(candidates, query), candidates[0].routeId)
  assert.equal(resolveHmiWorkOrderDiscoveryRouteId(candidates, { base: '南昌', department: '南昌组包' }), null)
})

test('discovery 候选按所选制程优先，并对同厂其它路由保留回退顺序', () => {
  const factoryRoutes = [
    { ...routes[0], routeId: 'KBN13_LCT_MES01_PRE_ASSEMBLY', processVariant: 'PRE_ASSEMBLY' },
    { ...routes[0], routeId: 'KBN13_LCT_MES01_ASSEMBLY', processVariant: 'ASSEMBLY' },
    { ...routes[0], routeId: 'KBN13_LCT_MES01_PACKAGING', processVariant: 'PACKAGING' },
    { ...routes[0], routeId: 'KBN13_LCT_MES01_SMT', processVariant: 'SMT' },
  ]
  assert.deepEqual(resolveHmiWorkOrderDiscoveryRouteIds(factoryRoutes, {}), [
    'KBN13_LCT_MES01_ASSEMBLY',
    'KBN13_LCT_MES01_PACKAGING',
    'KBN13_LCT_MES01_SMT',
    'KBN13_LCT_MES01_PRE_ASSEMBLY',
  ])
  assert.deepEqual(resolveHmiWorkOrderDiscoveryRouteIds(factoryRoutes, { processSection: '预组' }), [
    'KBN13_LCT_MES01_PRE_ASSEMBLY',
    'KBN13_LCT_MES01_ASSEMBLY',
    'KBN13_LCT_MES01_PACKAGING',
    'KBN13_LCT_MES01_SMT',
  ])
  assert.deepEqual(resolveHmiWorkOrderDiscoveryRouteIds(factoryRoutes, { base: '南昌' }), [])
})

test('单条 discovery 路由 503 时换同厂路由，401 立即中止', async () => {
  const rows = [{ paramCode: 'P', paramAlias: 'S1', segName: 'W', processName: '组装' }]
  const failures = [
    Object.assign(new Error('服务暂不可用，请重试'), { status: 503, code: 'DATA_TEMPORARILY_UNAVAILABLE' }),
    Object.assign(new Error('无权限'), { status: 401, code: 'AUTHENTICATION_REQUIRED' }),
  ]
  assert.equal(isHmiWorkOrderDiscoveryFallbackAllowed(failures[0]), true)
  assert.equal(isHmiWorkOrderDiscoveryFallbackAllowed(failures[1]), false)
  assert.equal(isHmiWorkOrderDiscoveryFallbackAllowed({ code: 'DATA_WARMING_UP', status: 202 }), true)
  assert.equal(isHmiWorkOrderDiscoveryFallbackAllowed({ code: 'LOAD_CANCELLED' }), false)

  const tried: string[] = []
  const result = await fetchHmiWorkOrderDiscoveryWithFallback(
    ['R1', 'R2', 'R3'],
    async (routeId) => {
      tried.push(routeId)
      if (routeId === 'R1') throw failures[0]
      return rows
    },
  )
  assert.deepEqual(tried, ['R1', 'R2'])
  assert.deepEqual(result, rows)

  const authTried: string[] = []
  await assert.rejects(
    fetchHmiWorkOrderDiscoveryWithFallback(['R1', 'R2'], async (routeId) => {
      authTried.push(routeId)
      throw failures[1]
    }),
  )
  assert.deepEqual(authTried, ['R1'])
})

test('Portal 将 discovery 结果写入当前账套级联并支持打开/恢复加载', () => {
  assert.match(portalViewSource, /resolveHmiWorkOrderDiscoveryRouteIds\(routes, values\)/)
  assert.match(portalViewSource, /fetchHmiWorkOrderDiscoveryWithFallback\(discoveryRouteIds\)/)
  assert.match(portalViewSource, /setHmiWorkOrderDiscovery\(factoryCode, discovered\)/)
  /*
   * 断言必须匹配 `{ ...copyRecord(filterValues.value) }`：展开 reactive 对象在目标运行时上会得到
   * 空对象，仓库规矩是先用 copyRecord 转普通对象（见 utils/plainRecord.ts）。
   */
  assert.match(
    portalViewSource,
    /loadHmiWorkOrderDiscoveryCascade\(\{ \.\.\.copyRecord\(filterValues\.value\) \}\)/,
  )
  assert.match(portalViewSource, /await loadHmiWorkOrderDiscoveryCascade\(values\)/)
  assert.match(portalViewSource, /手动重试筛选选项失败/)
})

test('车间/制程/路由级联消费已存储 discovery，而非空 Map 覆盖', () => {
  assert.doesNotMatch(hmiPortalApiSource, /cascadeHmiWorkOrderWorkshopOptions\([^)]*new Map\(\)/)
  assert.doesNotMatch(portalViewSource, /cascadeHmiWorkOrderWorkshopOptions\([^)]*new Map\(\)/)
  assert.doesNotMatch(portalViewSource, /resolveHmiWorkOrderRouteIdsForWorkshop\([^)]*new Map\(\)/)
})

test('C# 全量账套×四制程可级联出完整筛选', () => {
  const csharpRoutes = KBN13_CSHARP_FACTORY_CODES.flatMap((factoryCode) =>
    KBN13_PROCESS_VARIANTS.map((processVariant) => ({
      routeId: `KBN13_${factoryCode}_${processVariant}`,
      factoryCode,
      processVariant,
      customType: 'NORMAL',
    })),
  )
  assert.equal(csharpRoutes.length, 48)
  for (const factoryCode of KBN13_CSHARP_FACTORY_CODES) {
    setHmiWorkOrderDiscovery(factoryCode, KBN13_PROCESS_VARIANTS.map((processVariant) => ({
      factoryCode,
      paramCode: `${factoryCode}-${processVariant}（${processVariant}）`,
      paramAlias: '24F01',
      segName: `${factoryCode}车间`,
      processName: displayProcessSection(processVariant),
    })))
  }
  const options = cascadeHmiWorkOrderFilterOptions(csharpRoutes, { base: '惠州', workshop: 'LCT_MES01车间' })
  assert.equal(cascadeHmiWorkOrderFilterOptions(csharpRoutes).department?.length, 0)
  assert.equal(options.base?.length, 2)
  assert.ok(options.department && options.department.length >= 5)
  const nanchang = cascadeHmiWorkOrderFilterOptions(csharpRoutes, { base: '南昌' })
  assert.ok(nanchang.department?.includes('南昌-制造-制造二部'), nanchang.department?.join(','))
  assert.ok(nanchang.department?.includes('南昌-制造-制造六部'), nanchang.department?.join(','))
  assert.deepEqual([...options.processSection].sort(), ['SMT', '预组', '组装', '包装'].sort())
  const routeId = resolveHmiWorkOrderRouteId(csharpRoutes, {
    base: '惠州',
    department: '惠州SMT',
    workshop: 'LCT_MESSMT车间',
    processSection: 'SMT',
  })
  assert.equal(routeId, 'KBN13_LCT_MESSMT_SMT')
})

test('没有 discovery 时不伪造车间/制程选项，也不解析路由', () => {
  clearHmiWorkOrderDiscovery()
  const noDataRoutes = [{
    routeId: 'KBN13_LCT_MES01_ASSEMBLY', factoryCode: 'LCT_MES01', processVariant: 'ASSEMBLY',
  }]
  const options = cascadeHmiWorkOrderFilterOptions(noDataRoutes, { base: '惠州', department: '惠州制造一部' })
  assert.deepEqual(options.workshop, [])
  assert.deepEqual(options.processSection, [])
  assert.equal(resolveHmiWorkOrderRouteId(noDataRoutes, {
    base: '惠州', department: '惠州制造一部', workshop: '制造一部', processSection: '组装',
  }), null)
  setHmiWorkOrderDiscovery('LCT_MES01', discovery)
})

test('重复 workshop+process discovery 按 C# 首条原始记录选择，不合并范围', () => {
  const ambiguous = [
    ...discovery,
    { ...discovery[0], paramCode: '制造一部生产达成看板（组装）-B', paramAlias: '24F03' },
  ]
  setHmiWorkOrderDiscovery('LCT_MES01', ambiguous)
  const query = { base: '惠州', department: '惠州制造一部', workshop: '制造一部', processSection: '组装' }
  assert.equal(resolveHmiWorkOrderRouteId(routes, query), 'KBN13_LCT_MES01_ASSEMBLY')
  assert.deepEqual(resolveHmiWorkOrderSourceSelection(routes, query), {
    factoryCode: 'LCT_MES01',
    bigsscode: discovery[0].paramCode,
    sscode: discovery[0].paramAlias,
    processName: discovery[0].processName,
  })
  setHmiWorkOrderDiscovery('LCT_MES01', [ambiguous.at(-1)!, ...discovery])
  assert.equal(resolveHmiWorkOrderSourceSelection(routes, query)?.sscode, '24F03')
  setHmiWorkOrderDiscovery('LCT_MES01', discovery)
})

test('唯一组合提交原 PARAMCODE 与 PARAMALIAS 列表', () => {
  const source = resolveHmiWorkOrderSourceSelection(routes, {
    base: '惠州', department: '惠州制造一部', workshop: '制造一部', processSection: '组装',
  })
  assert.deepEqual(source, {
    factoryCode: 'LCT_MES01',
    bigsscode: '制造一部生产达成看板（组装）',
    sscode: '24F01,24F02',
    processName: '组装',
  })
})

test('四种 KBN-13 制程均走各自 Oracle 真实快照合同', () => {
  for (const variant of KBN13_PROCESS_VARIANTS) {
    assert.equal(describeHmiWorkOrderDataTier('LCT_MES01', variant), 'oracle_live')
    assert.equal(isHmiWorkOrderOracleLiveRoute({ ...routes[0], processVariant: variant }), true)
  }
  assert.equal(describeHmiWorkOrderDataTier('LCT_MES01', 'ASSEMBLY'), 'oracle_live')
  assert.equal(describeHmiWorkOrderDataTier('LCT_MES01', 'SMT'), 'oracle_live')
  assert.equal(isHmiWorkOrderOracleLiveRoute(routes[0]), true)
  assert.equal(isHmiWorkOrderOracleLiveRoute({ ...routes[0], processVariant: 'SMT' }), true)
})

test('制程枚举必须有对应行合同，且不能跨车间泄漏或用错误范围补数据', () => {
  const contracts = {
    PRE_ASSEMBLY: { source: { moUnactQty: -7 }, field: 'mesRemainingQty', expected: -7 },
    ASSEMBLY: { source: { cosmetic1Qty: 17 }, field: 'appearance1Qty', expected: 17 },
    PACKAGING: { source: { headItemCode: '90-HEAD' }, field: 'headMaterialNo', expected: '90-HEAD' },
    SMT: { source: { uncompleteQty: -3 }, field: 'remainingQty', expected: -3 },
  } satisfies Record<typeof KBN13_PROCESS_VARIANTS[number], {
    source: Record<string, unknown>; field: string; expected: string | number
  }>
  assert.deepEqual(Object.keys(contracts).sort(), [...KBN13_PROCESS_VARIANTS].sort())
  for (const kind of KBN13_PROCESS_VARIANTS) {
    const contract = contracts[kind]
    const snapshot = {
      header: { processVariant: kind },
      workOrderTable: {
        kind,
        rows: ['LINE-A', 'LINE-B'].map((sscode) => ({
          projectCode: sscode, moCode: `MO-${sscode}`, itemCode: 'ITEM', sscode,
          moPlanQty: 20, ...contract.source,
        })),
      },
    }
    const rows = mapHmiWorkOrderViewModel(snapshot, { SSCODE: 'LINE-B' }).boardPayload.rows
    assert.equal(rows.length, 1, kind)
    assert.equal(rows[0].line, 'LINE-B', kind)
    assert.equal(Reflect.get(rows[0], contract.field), contract.expected, kind)
    for (const SSCODE of ['', 'UNKNOWN']) {
      assert.deepEqual(mapHmiWorkOrderViewModel(snapshot, { SSCODE }).boardPayload.rows, [], kind)
    }
  }
})

test('实际看板复用制程别名解析，API缺关单时间不得回填演示日期', () => {
  assert.match(referenceBoardSource, /displayProcessSection\(resolveProcessVariantFromSection\(selectedProcessSection\.value\)\)/)
  assert.equal(displayProcessSection(resolveProcessVariantFromSection('贴合')), '预组')
  assert.equal(displayProcessSection(resolveProcessVariantFromSection('预组段')), '预组')
  assert.equal(displayProcessSection(resolveProcessVariantFromSection('包装前段')), '包装')
  assert.match(referenceBoardSource, /props\.disableLiveSubscription \|\| props\.dataPayload != null\s*\? undefined\s*:\s*PACKAGING_CLOSE_NODES/)
})

test('包装关单Instant按既有业务时区显示，兼容旧本地时间字符串', () => {
  for (const closeOrderTime of ['2026-09-14T10:11:12Z', '2026-09-14T18:11:12+08:00', '2026-09-14 18:11:12']) {
    const snapshot = { workOrderTable: { kind: 'PACKAGING', rows: [{ closeOrderTime, sscode: 'LINE-A' }] } }
    assert.equal(mapHmiWorkOrderViewModel(snapshot, { SSCODE: 'LINE-A' }).boardPayload.rows[0].closeNode, '2026-09-14 18:11:12')
  }
})

test('HMI snapshot 请求携带 C# 原始筛选键，终态错误不走预热轮询', () => {
  assert.match(legacySnapshotSource, /queryParams/)
  assert.match(legacySnapshotSource, /SSCODE: hmiRawQueryValue\(rawSscode\)/)
  assert.match(legacySnapshotSource, /bigsscode: hmiRawQueryValue\(query\.bigsscode\)/)
  assert.match(hmiPortalMetaSource, /DASHBOARD_VARIANT_UNSUPPORTED/)
  assert.match(hmiPortalMetaSource, /HMI_ROUTE_NOT_CONFIGURED/)
  assert.match(portalViewSource, /query\.process = source\.processName/)
  assert.match(portalViewSource, /queryParams/)
  assert.match(portalViewSource, /cascadeHmiWorkOrderSnapshotFilterOptions\(snapshotPayload, snapshotQuery\)/)
  assert.match(portalViewSource, /hmiWorkOrderSnapshotCacheKey/)
  assert.match(portalViewSource, /source\.bigsscode, source\.sscode, source\.processName/)
  assert.match(portalViewSource, /isHmiWorkOrderTerminalErrorCode\(code\)/)
  assert.match(portalViewSource, /formatHmiWorkOrderTerminalError\(code\)/)
  // #26：明细表要「按可视高度自适应填满 + 数据不足补空白行」，
  // 因此可视行数必须由容器高度测算得来，不能写成常量（曾误改为固定 5 行）。
  assert.match(referenceBoardSource, /const detailPageSize = ref\(1\)/)
  assert.match(referenceBoardSource, /function measureDetailPageSize\(\)/)
  assert.match(referenceBoardSource, /detailPadRowCount/)
  assert.match(referenceBoardSource, /class="detail-table-pad-row"/)
  assert.doesNotMatch(referenceBoardSource, /DETAIL_PAGE_SIZE\s*=\s*5\b/)
  // HMI 明细支持手动上一页/下一页，继续禁止定时自动翻页。
  assert.match(referenceBoardSource, /projectHmiSmtVisibleRows\(rows\.value\)/)
  assert.match(referenceBoardSource, /\.reference-table-scroll\s*\{[^}]*overflow-y:\s*auto/)
  assert.doesNotMatch(referenceBoardSource, /setInterval/)
  assert.doesNotMatch(referenceBoardSource, /DETAIL_CAROUSEL_INTERVAL_MS/)
  assert.doesNotMatch(referenceBoardSource, /scrollDetailPage/)
  assert.match(referenceBoardSource, /reference-pagination/)
  assert.match(referenceBoardSource, /currentDetailPage/)
  assert.match(referenceBoardSource, /totalDetailPages/)
  assert.match(referenceBoardSource, /@click="changeDetailPage\(-1\)">上一页/)
  assert.match(referenceBoardSource, /@click="changeDetailPage\(1\)">下一页/)
  // #28：表头行与数据行共用同一个行高变量，保证两者高度一致。
  assert.match(referenceBoardSource, /--reference-table-row-height/)
  /*
   * R82（用户 2026-10-12：「2 个样式（组装 / 其他）所有表格字体都调大 + 主体大小统一」）：
   * 字号必须只从两个令牌取 —— 汇总表与明细表、组装与预组/包装/贴片共用同一组值，
   * 任何一格回写成硬编码 px 都会让「统一」失效（浏览器侧逐格量溢出的门禁见
   * `scripts/acceptance/r82-hmi-workorder-table-font.mjs`）。
   */
  const tableFontTokens = ['--reference-table-header-font-size', '--reference-table-body-font-size']
  for (const token of tableFontTokens) {
    assert.match(referenceBoardSource, new RegExp(`${token}:\\s*\\d+px`))
  }
  const tableRuleBlocks = referenceBoardSource.match(/\.(?:summary-table|reference-table)[^{}]*\{[^}]*\}/g) ?? []
  const tableFontBlocks = tableRuleBlocks.filter((block) => /font-size\s*:/.test(block))
  assert.ok(tableFontBlocks.length >= 4, `表格字号声明过少：${tableFontBlocks.join(' ')}`)
  for (const block of tableFontBlocks) {
    for (const declaration of block.match(/font-size\s*:[^;]+;/g) ?? []) {
      assert.match(declaration, /var\(--reference-table-(header|body)-font-size/, block)
    }
  }
  // #29：两个汇总表各自的固定可视行数（正常 5 行 / 返工 7 行）+ 补空白。
  assert.match(referenceBoardSource, /const NORMAL_SUMMARY_ROW_COUNT = 5\b/)
  assert.match(referenceBoardSource, /const REWORK_SUMMARY_ROW_COUNT = 7\b/)
  assert.match(referenceBoardSource, /normalSummaryPadRowCount/)
  assert.match(referenceBoardSource, /reworkSummaryPadRowCount/)
  // 显式声明为 managed，避免被全局 useDetailTableRowSnapAll 抢走行高接管。
  assert.match(referenceBoardSource, /data-detail-row-snap="managed"/)
  assert.match(referenceBoardSource, /isRealHmiSmtRow\(source\)/)
  assert.match(referenceBoardSource, /v-for="\(row, rowIndex\) in pagedDetailRows" :key="`\$\{row\.workOrderNo\}-\$\{rowIndex\}`"/)
})

test('正常匹配组装路由不展示实现说明', () => {
  const pilotRoutes = [
    {
      routeId: 'KBN13_LCT_MES01_ASSEMBLY',
      factoryCode: 'LCT_MES01',
      processVariant: 'ASSEMBLY',
      customType: 'NORMAL',
    },
  ]
  const hint = buildHmiWorkOrderFilterHint(pilotRoutes, {
    base: '惠州',
    department: '惠州制造一部',
    workshop: '制造一部',
    processSection: '组装',
  })
  assert.equal(hint, '')
})

test('正常匹配贴片路由及初始选择不展示技术提示', () => {
  const smtRoutes = [{
    routeId: 'KBN13_LCT_MESSMT_SMT',
    factoryCode: 'LCT_MESSMT',
    processVariant: 'SMT',
  }]
  setHmiWorkOrderDiscovery('LCT_MESSMT', [{
    factoryCode: 'LCT_MESSMT', paramCode: 'SMT三楼贴片', paramAlias: '3F-SMT',
    segName: 'SMT三楼', processName: '贴片',
  }])
  try {
    const query = { base: '惠州', department: '惠州SMT', workshop: 'SMT三楼', processSection: '贴片' }
    assert.equal(resolveHmiWorkOrderRouteId(smtRoutes, query), 'KBN13_LCT_MESSMT_SMT')
    assert.equal(buildHmiWorkOrderFilterHint(smtRoutes, query), '')
    assert.equal(buildHmiWorkOrderFilterHint(smtRoutes), '')
  } finally {
    clearHmiWorkOrderDiscovery('LCT_MESSMT')
  }
})

test('无授权及未完成选择仍有简短可操作提示', () => {
  assert.equal(buildHmiWorkOrderFilterHint([]), '暂无可用看板')
  assert.equal(buildHmiWorkOrderFilterHint(routes, { base: '惠州' }), '请选择制造部。')
  assert.doesNotMatch(hmiPortalMetaSource, /已匹配路由|SMT 真实数据链路已接入|Oracle 双源已接通/)
})

test('标题口径：HMI 在制工单的 #2/#3 固定为「在制工单查询看板-HMI」，不随制程段变化', () => {
  // 2026-09-27 用户裁定推翻 #33/#34 的制程段前缀口径：筛选面板标题与 Portal 顶部标题一律固定，
  // 与左侧目录名同值（左侧覆盖表本就是这个值）。
  assert.equal(dashboardTitleMap['assembly-work-order'], '在制工单查询看板-HMI')
  assert.match(portalViewSource, /assembly_work_order: '在制工单查询看板-HMI'/) // #1 侧栏
  assert.match(portalViewSource, /const currentDashboardTitle = computed\(/)
  // 不得再出现「该 code 走动态标题」的特例（包括旧常量/函数）。
  assert.doesNotMatch(portalViewSource, /currentDashboardCode\.value === 'assembly-work-order'/)
  assert.doesNotMatch(portalViewSource, /resolveHmiWorkOrderBoardName|HMI_WORK_ORDER_BOARD_TITLE_BASE/)
  // 线体族（通用/WIP）的 #2/#3 已改由「固定 chrome 标题表」按入口取固定名（2026-09-28 用户裁定），
  // 因此这里**不得**再出现「线体族 #2 跟随制程段」的分支；线体族自己的契约见
  // `scripts/validate-portal-chrome-title.mts`。
  assert.doesNotMatch(
    portalViewSource,
    /base\.code === 'smt_production_achievement' \|\| base\.code === 'line_body_wip'/,
  )
})

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  console.log(item.ok ? `✓ ${item.name}` : `✗ ${item.name}: ${item.message}`)
}
if (failed.length > 0) {
  process.exitCode = 1
  throw new Error(`${failed.length} KBN-13 portal validation test(s) failed`)
}
