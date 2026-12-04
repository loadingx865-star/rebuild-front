import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { fitMaterialDeductionReelNumbers } from '../src/composables/materialDeductionReelFont.ts'
import {
  containsDemoFallback,
  formatMetric,
  formatNextReelNo,
  isStencilCriticalWarning,
  mapMaterialDeduction,
  orderMaterialDeductionWarnings,
  resolveWarningMessageTone,
  rowColorTone,
  shouldEnforceSnapshotSla,
} from '../src/api/kbn04MaterialDeductionMapping.ts'
import {
  applyKbn04ParentChange,
  canConfirmKbn04Filters,
  cascadeSmtMaterialDeductionOptions,
  matchSmtMaterialDeductionRouteId,
  resolveKbn04FieldOptions,
  resolveSmtMaterialDeductionRouteId,
  SMT_MATERIAL_DEDUCTION_LEGACY_ACCOUNT_SETS,
} from '../src/api/kbn04PortalFilters.ts'
import { resolveLoadedDashboardRouteId } from '../src/api/dashboardRouteResolve.ts'
import {
  clearDashboardRouteCatalog,
  fetchRealDashboardFilterOptions,
  getCachedDashboardRoutes,
  getRealDashboardFilterOptions,
  getRealDashboardRouteId,
} from '../src/api/dashboardFilters.ts'
import { httpClient } from '../src/api/http.ts'
import {
  applyFilterPanelParentChange,
  buildClearedFilterPanelValues,
  comboboxAllowsFreeInput,
  hasClearableFilterPanelValues,
  isFilterFieldClearable,
  isFilterPanelConfirmDisabled,
} from '../src/components/portal/filterPanelBehavior.ts'
import {
  buildDashboardSnapshotScopeKey,
  SNAPSHOT_SCOPE_DASHBOARD_CODES,
} from '../src/api/dashboardSnapshotScope.ts'

const mapperSource = readFileSync(new URL('../src/api/kbn04MaterialDeductionMapping.ts', import.meta.url), 'utf8')
const dashboardSource = readFileSync(new URL('../src/views/dashboard/SMTMaterialDeductionDashboard.vue', import.meta.url), 'utf8')
const portalSource = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')

const nestedSnapshot = {
  dashboardCode: 'SMT_MATERIAL_DEDUCTION',
  sourceUpdatedAt: '2026-08-14T11:33:15.429470Z',
  sourceUpdatedAtEstimated: true,
  components: {
    materialDeduction: {
      moCode: 'WO-REDACTED-001',
      rowCount: 2,
      items: [
        {
          sscode: '23S14',
          machinestationcode: '25-10',
          reelno: 'REEL-A',
          reelnoLeftCount: 1138,
          remainderCount: 9999,
          nextReelnoCount: 40,
          timeRemaining: 13.9,
          nextreelno: 'REEL-B',
          rowColor: 'Red',
        },
        {
          sscode: '23S14',
          machineStationCode: '34-4',
          reelNo: 'REEL-C',
          reelnoLeftCount: 0,
          nextReelCount: 12,
          timeRemaining: 20.2,
          nextReelNo: 'REEL-D',
          rowColor: 'Yellow',
        },
      ],
      warningMessages: [
        { message: '23S04（线体）因未及时进行二次物料品质复核，致使停线，请品质人员及时进行复核' },
        { message: 'Feeder编号:KT12F 033274,已达到/超出保养预警时间(2026-10-12)' },
        { message: '钢网编码[LCT3-04879]已退回，请尽快清洗！！' },
      ],
    },
  },
}

/**
 * ⚠️ 带 `sourceSystemCode`：后端 2026-09 起所有看板路由统一返回它，账套展示名由它派生。
 * 不带的话这些用例只覆盖「旧后端回落分支」，测不到真实路径。
 */
const kbn04Routes = [
  { routeId: 'kbn04-hz-smt~23S14', factoryCode: 'HZ', bigsscode: 'LCT_MESSMT', sscode: '23S14', sourceSystemCode: 'MES_ORACLE_HZ_SMT' },
  { routeId: 'kbn04-hz-smt~23S02', factoryCode: 'HZ', bigsscode: 'LCT_MESSMT', sscode: '23S02', sourceSystemCode: 'MES_ORACLE_HZ_SMT' },
  { routeId: 'kbn04-nc-smt~24S01', factoryCode: 'NC', bigsscode: 'LCT_MESNCSMT', sscode: '24S01', sourceSystemCode: 'MES_ORACLE_NC_SMT' },
]

const automotiveRouteWithoutSourceSystemCode = {
  routeId: 'kbn04-hz-ae~AE01',
  factoryCode: 'HZ',
  bigsscode: 'LCT_MESAE',
  sscode: 'AE01',
}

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

test('nested materialDeduction envelope maps items and all warnings', () => {
  const mapped = mapMaterialDeduction(nestedSnapshot, {
    base: '惠州',
    department: '惠州 SMT',
    line: '23S14',
  })
  assert.equal(mapped.ok, true)
  if (!mapped.ok) return
  assert.equal(mapped.data.sourceUpdatedAt, '2026-08-14T11:33:15.429470Z')
  assert.equal(mapped.data.sourceUpdatedAtEstimated, true)
  assert.equal(mapped.data.workOrderNo, 'WO-REDACTED-001')
  assert.equal(mapped.data.lineCode, '23S14')
  assert.deepEqual(mapped.data.warningMessages, [
    { message: '23S04（线体）因未及时进行二次物料品质复核，致使停线，请品质人员及时进行复核', tone: 'critical' },
    { message: 'Feeder编号:KT12F 033274,已达到/超出保养预警时间(2026-10-12)', tone: 'warning' },
    { message: '钢网编码[LCT3-04879]已退回，请尽快清洗！！', tone: 'critical' },
  ])
  assert.deepEqual(mapped.data.stopLineWarnings, [])
  assert.equal(mapped.data.materialDeduction.length, 2)
  assert.deepEqual(mapped.data.materialDeduction[0], {
    station: '25-10',
    reelNo: 'REEL-A',
    remainingCount: 1138,
    nextReelCount: 40,
    remainingTime: 13.9,
    nextReelNo: 'REEL-B',
    rowColor: 'Red',
    tone: 'critical',
  })
  assert.deepEqual(mapped.data.materialDeduction[1], {
    station: '34-4',
    reelNo: 'REEL-C',
    remainingCount: 0,
    nextReelCount: 12,
    remainingTime: 20.2,
    nextReelNo: 'REEL-D',
    rowColor: 'Yellow',
    tone: 'warning',
  })
  assert.equal(containsDemoFallback(mapped.data), false)
})

test('payload and data envelopes unwrap to the same component', () => {
  const inner = nestedSnapshot
  const fromPayload = mapMaterialDeduction({ payload: inner })
  const fromData = mapMaterialDeduction({ data: inner })
  assert.equal(fromPayload.ok, true)
  assert.equal(fromData.ok, true)
  if (!fromPayload.ok || !fromData.ok) return
  assert.deepEqual(fromPayload.data.warningMessages, fromData.data.warningMessages)
  assert.equal(fromPayload.data.materialDeduction[0].station, '25-10')
  assert.equal(fromData.data.sourceUpdatedAtEstimated, true)
})

test('three warning classes keep order, count and original text', () => {
  const mapped = mapMaterialDeduction(nestedSnapshot)
  assert.equal(mapped.ok, true)
  if (!mapped.ok) return
  assert.equal(mapped.data.warningMessages.length, 3)
  assert.equal(mapped.data.warningMessages[0].tone, 'critical')
  assert.equal(mapped.data.warningMessages[1].tone, 'warning')
  assert.equal(mapped.data.warningMessages[2].tone, 'critical')
})

test('empty warningMessages stay empty and do not inject demo alerts', () => {
  const mapped = mapMaterialDeduction({
    sourceUpdatedAt: '2026-08-14T11:33:15.429470Z',
    components: {
      materialDeduction: {
        moCode: 'WO-REDACTED-002',
        rowCount: 0,
        items: [],
        warningMessages: [],
      },
    },
  })
  assert.equal(mapped.ok, true)
  if (!mapped.ok) return
  assert.deepEqual(mapped.data.warningMessages, [])
  assert.equal(containsDemoFallback(mapped.data), false)
})

test('null next reel and missing metrics stay blank, not current reel or zero', () => {
  const mapped = mapMaterialDeduction({
    components: {
      materialDeduction: {
        moCode: 'WO-REDACTED-003',
        rowCount: 1,
        items: [{
          sscode: '23S14',
          machinestationcode: '7-11',
          reelno: 'REEL-CURRENT',
          reelnoLeftCount: null,
          nextReelnoCount: null,
          timeRemaining: null,
          nextreelno: null,
          rowColor: null,
        }],
        warningMessages: [],
      },
    },
  })
  assert.equal(mapped.ok, true)
  if (!mapped.ok) return
  const row = mapped.data.materialDeduction[0]
  assert.equal(row.reelNo, 'REEL-CURRENT')
  assert.equal(row.nextReelNo, null)
  assert.equal(row.remainingCount, null)
  assert.equal(row.nextReelCount, null)
  assert.equal(row.remainingTime, null)
  assert.equal(formatNextReelNo(row.nextReelNo), '-')
  assert.equal(formatMetric(row.remainingCount), '-')
  assert.equal(formatMetric(row.nextReelCount), '-')
  assert.equal(formatMetric(row.remainingTime), '-')
  assert.notEqual(formatNextReelNo(row.nextReelNo), row.reelNo)
})

test('remainderCount is never treated as reel remaining quantity', () => {
  const mapped = mapMaterialDeduction({
    sourceUpdatedAt: '2026-08-14T11:33:15.429470Z',
    components: {
      materialDeduction: {
        moCode: 'WO-REDACTED-002',
        rowCount: 1,
        items: [{
          sscode: '23S14',
          machinestationcode: '11-1',
          reelno: 'REEL-E',
          remainderCount: 8888,
          nextReelnoCount: 1,
          timeRemaining: 5,
          nextreelno: '',
        }],
        warningMessages: [],
      },
    },
  })
  assert.equal(mapped.ok, true)
  if (!mapped.ok) return
  assert.equal(mapped.data.materialDeduction[0].remainingCount, null)
  assert.equal(mapped.data.materialDeduction[0].reelNo, 'REEL-E')
  assert.equal(formatNextReelNo(mapped.data.materialDeduction[0].nextReelNo), '-')
})

test('manufacturingDept prefers query department over base', () => {
  const mapped = mapMaterialDeduction(nestedSnapshot, {
    base: '惠州',
    department: '惠州 SMT',
  })
  assert.equal(mapped.ok, true)
  if (!mapped.ok) return
  assert.equal(mapped.data.manufacturingDept, '惠州 SMT')
})

test('manufacturingDept prefers component department fields over query base', () => {
  const mapped = mapMaterialDeduction({
    components: {
      materialDeduction: {
        departmentName: '惠州 SMT',
        moCode: 'WO-REDACTED-004',
        rowCount: 0,
        items: [],
        warningMessages: [],
      },
    },
  }, { base: '惠州', factory: 'HZ' })
  assert.equal(mapped.ok, true)
  if (!mapped.ok) return
  assert.equal(mapped.data.manufacturingDept, '惠州 SMT')
})

test('remaining time controls the fixed four-color thresholds', () => {
  assert.equal(rowColorTone('Red', 0), 'critical')
  assert.equal(rowColorTone('Yellow', 15), 'critical')
  assert.equal(rowColorTone('LimeGreen', 15.1), 'warning')
  assert.equal(rowColorTone(null, 30), 'warning')
  assert.equal(rowColorTone(null, 30.1), 'neutral')
  assert.equal(rowColorTone('Red', 60), 'neutral')
  assert.equal(rowColorTone('UNKNOWN', 60.1), 'success')
  assert.equal(rowColorTone('UNKNOWN', null), 'neutral')
  const mapped = mapMaterialDeduction({
    components: {
      materialDeduction: {
        moCode: 'WO-REDACTED-005',
        rowCount: 4,
        items: [
          { sscode: '23S14', machinestationcode: '1-1', reelno: 'REEL-R', reelnoLeftCount: 1, timeRemaining: 60, rowColor: 'Red', nextreelno: null },
          { sscode: '23S14', machinestationcode: '1-2', reelno: 'REEL-Y', reelnoLeftCount: 1, timeRemaining: 15, rowColor: 'Yellow', nextreelno: null },
          { sscode: '23S14', machinestationcode: '1-3', reelno: 'REEL-G', reelnoLeftCount: 1, timeRemaining: 10, rowColor: 'LimeGreen', nextreelno: null },
          { sscode: '23S14', machinestationcode: '1-4', reelno: 'REEL-N', reelnoLeftCount: 1, timeRemaining: 30, rowColor: null, nextreelno: null },
        ],
        warningMessages: [],
      },
    },
  })
  assert.equal(mapped.ok, true)
  if (!mapped.ok) return
  assert.deepEqual(mapped.data.materialDeduction.map((row) => row.tone), ['neutral', 'critical', 'critical', 'warning'])
})

test('estimated sourceUpdatedAt does not claim a three-minute SLA', () => {
  assert.equal(shouldEnforceSnapshotSla(true), false)
  assert.equal(shouldEnforceSnapshotSla(false), true)
  assert.doesNotMatch(dashboardSource, /三分钟/)
})

test('missing materialDeduction component is an error, not demo fallback', () => {
  const mapped = mapMaterialDeduction({
    dashboardCode: 'SMT_MATERIAL_DEDUCTION',
    items: [{ reelNo: '105THZ3L26510001ZB' }],
    warningMessages: [],
  })
  assert.equal(mapped.ok, false)
  if (mapped.ok) return
  assert.match(mapped.message, /materialDeduction/)
  assert.equal(containsDemoFallback(mapped), false)
})

test('production mapper does not hardcode the live work order or reel ids', () => {
  assert.doesNotMatch(mapperSource, /109NHZ3L26812A02ZS/)
  assert.doesNotMatch(mapperSource, /WO-REDACTED-001/)
  assert.doesNotMatch(mapperSource, /rowCount:\s*18/)
})

test('api mode clears static page seed data and does not subscribe websocket on parse failure', () => {
  assert.match(dashboardSource, /if \(apiMode\) \{[\s\S]*materialDeductionData\.value = \[\]/s)
  assert.match(dashboardSource, /if \(!apiMode\) \{\s*globalWSManager\.subscribe\('dashboard:smt_material_deduction:data'/s)
})

test('warning tone honors Nanchang backend levels while retaining legacy fallback', () => {
  assert.equal(isStencilCriticalWarning('钢网编码[LCT3-04879]已退回，请尽快清洗！！'), true)
  assert.equal(isStencilCriticalWarning('Feeder编号:KT12F 033274,已达到/超出保养预警时间(2026-10-12)'), false)
  assert.equal(resolveWarningMessageTone('Feeder编号:KT12F 033274,已达到/超出保养预警时间(2026-10-12)'), 'warning')
  assert.equal(resolveWarningMessageTone('钢网编码[LCT3-04879]已退回，请尽快清洗！！'), 'critical')
  assert.equal(resolveWarningMessageTone('23S04（线体）因未及时进行二次物料品质复核，致使停线，请品质人员及时进行复核'), 'critical')
  assert.equal(resolveWarningMessageTone('待复核的站位：[25-10]', 'YELLOW'), 'warning')
  assert.equal(resolveWarningMessageTone('请测试回流炉炉温', 'YELLOW'), 'warning')
  assert.equal(resolveWarningMessageTone('Feeder编号:KT12F 033274,已达到/超出保养预警时间(2026-10-12)', 'RED'), 'critical')
  assert.equal(resolveWarningMessageTone('待复核的站位：[25-10]'), 'warning')
  assert.equal(resolveWarningMessageTone('来料异常 计划停线时间:2026-09-06 10:30:00', undefined, { stopLine: true }), 'critical')

  const mapped = mapMaterialDeduction({
    components: {
      materialDeduction: {
        moCode: 'WO-REDACTED-WARN',
        rowCount: 0,
        items: [],
        warningMessages: [
          { message: '待复核的站位：[25-10]', level: 'YELLOW' },
          { message: 'Feeder编号:KT12F 033274,已达到/超出保养预警时间(2026-10-12)', level: 'RED' },
          { message: '钢网编码[LCT3-04879]已退回，请尽快清洗！！', level: 'RED' },
          { message: '请测试回流炉炉温', level: 'YELLOW' },
        ],
        stopLineWarnings: [
          { message: '来料异常 计划停线时间:2026-09-06 10:30:00', level: 'RED' },
        ],
      },
    },
  })
  assert.equal(mapped.ok, true)
  if (!mapped.ok) return
  assert.deepEqual(mapped.data.warningMessages.map((item) => item.tone), ['warning', 'critical', 'critical', 'warning'])
  assert.deepEqual(mapped.data.stopLineWarnings.map((item) => item.tone), ['critical'])
})

test('colgroup 六列宽度锁定：站位 160 / 两个料卷编号 460 / 总和 1500', () => {
  // 0928 提单：站位列收窄，空间分给料卷编号与下一料卷编号。
  // 总和必须保持 1500 —— 它决定「料卷剩余数量」「下一料卷数量」两列（6 汉字表头）的可用宽度，
  // 从而决定表头 37px 字号上限（见 useMaterialDeductionTableRowSnap.ts 的推导与
  // scripts/acceptance/kbn04-table-columns.mjs 的 B4 断言）。
  const colWidth = (className: string) => {
    const block = dashboardSource.match(new RegExp(`\\.${className}\\s*\\{([^}]*)\\}`))
    assert.ok(block, `未找到 .${className} 规则`)
    const width = block[1].match(/width:\s*(\d+)px/)
    assert.ok(width, `.${className} 未声明 px 宽度`)
    return Number(width[1])
  }
  const widths = {
    station: colWidth('material-deduction-table__station'),
    reel: colWidth('material-deduction-table__reel'),
    remaining: colWidth('material-deduction-table__remaining'),
    nextCount: colWidth('material-deduction-table__next-count'),
    time: colWidth('material-deduction-table__time'),
    nextReel: colWidth('material-deduction-table__next-reel'),
  }
  assert.deepEqual(widths, { station: 160, reel: 460, remaining: 150, nextCount: 150, time: 120, nextReel: 460 })
  const total = Object.values(widths).reduce((sum, value) => sum + value, 0)
  assert.equal(total, 1500, 'colgroup 六列之和必须保持 1500，否则 6 汉字表头会裁字')
  assert.ok(widths.station < widths.reel && widths.station < widths.nextReel, '站位列必须窄于两个料卷编号列')
  // 站位列不得低于 160：1600px 兜底表宽下 1 单位 = 1.0667px，160 单位 = 170.7px，极值站位串需 163.1px。
  assert.ok(widths.station >= 160, '站位列低于 160 会在窄表（min-width 1600px）场景裁字')
})

test('对齐口径锁定：表头居中 / 站位数据居中 / 料卷编号两列保持左对齐', () => {
  assert.match(
    dashboardSource,
    /\.tech-dashboard \.material-deduction-table thead th \{\s*text-align: center;/,
    '缺「表头标题居中」规则',
  )
  assert.match(
    dashboardSource,
    /\.tech-dashboard \.material-deduction-table tbody td:first-child \{\s*text-align: center;/,
    '缺「站位列数据居中」规则',
  )
  // 料卷编号 / 下一料卷编号必须保持左对齐：不得出现针对这两个 class 的居中规则。
  assert.doesNotMatch(dashboardSource, /reel-no\s*\{[^}]*text-align:\s*center/)
  assert.doesNotMatch(dashboardSource, /next-reel-no\s*\{[^}]*text-align:\s*center/)
  // 不用 !important 抬权（会连全局 nowrap / 行高一起改）。
  assert.doesNotMatch(dashboardSource, /material-deduction-table[^{]*\{[^}]*text-align:\s*center\s*!important/)
})

test('dashboard renders warning tone classes and keeps backend message order', () => {
  assert.match(dashboardSource, /displayWarningMessages/)
  assert.match(dashboardSource, /review-notice__line--/)
  assert.match(dashboardSource, /stopLineWarnings/)
  assert.doesNotMatch(dashboardSource, /待复核的站位：/)
  assert.doesNotMatch(dashboardSource, /十分钟内未进行复核/)
  assert.doesNotMatch(dashboardSource, /item\.nextReelNo \|\| item\.reelNo/)
  assert.doesNotMatch(dashboardSource, /remainingCount \?\? 0/)
  assert.doesNotMatch(dashboardSource, /getTimeTone\(item\.remainingTime\)/)
  assert.match(dashboardSource, /formatNextReelNo|rowColorTone/)
})

test('parent switch and empty cascade do not leak sibling options', () => {
  const hz = cascadeSmtMaterialDeductionOptions(kbn04Routes, { base: '惠州' })
  // 账套展示名统一为客户《筛选项统一.xlsx》统称（后端 sourceSystemCode 口径）。
  assert.deepEqual(hz.department, ['惠州-制造-制造三部【二期】'])
  assert.ok(!(hz.lineCode || []).includes('24S01'))

  const emptyChildren = cascadeSmtMaterialDeductionOptions(kbn04Routes, {
    base: '惠州',
    department: '南昌SMT',
  })
  assert.deepEqual(emptyChildren.lineCode, [])

  const unique = matchSmtMaterialDeductionRouteId(kbn04Routes, {
    base: '惠州',
    department: '惠州 SMT',
    lineCode: '23S14',
  })
  assert.equal(unique, 'kbn04-hz-smt~23S14')
})

test('汽车电子账套在缺少 sourceSystemCode 时仍可显示并匹配', () => {
  const routes = [automotiveRouteWithoutSourceSystemCode]
  const options = cascadeSmtMaterialDeductionOptions(routes, { base: '惠州' })
  assert.deepEqual(options.department, ['惠州-制造-汽车电子【三期】'])
  assert.equal(
    matchSmtMaterialDeductionRouteId(routes, {
      base: '惠州',
      department: '汽车电子',
      lineCode: 'AE01',
    }),
    'kbn04-hz-ae~AE01',
  )
})

const retainedAccountRoutes = [
  { routeId: 'keep-hz-smt', factoryCode: 'HZ', bigsscode: 'LCT_MESSMT', sourceSystemCode: 'MES_ORACLE_HZ_SMT', sscode: 'KEEP01', paramAlias: 'WARN90' },
  { routeId: 'keep-hz-3h', factoryCode: 'HZ', bigsscode: 'LCT_MES3HSMT', sourceSystemCode: 'MES_ORACLE_3H_SMT', sscode: 'KEEP02', paramAlias: 'WARN90' },
  { routeId: 'keep-hz-ae', factoryCode: 'HZ', bigsscode: 'LCT_MESAE', sourceSystemCode: 'MES_ORACLE_HZ_MESAE', sscode: 'KEEP03', paramAlias: 'WARN90' },
  { routeId: 'keep-nc-smt', factoryCode: 'NC', bigsscode: 'LCT_MESNCSMT', sourceSystemCode: 'MES_ORACLE_NC_SMT', sscode: 'KEEP04', paramAlias: 'WARN90' },
]
const removedAccountRoutes = [
  { bigsscode: 'LCT_MES01', sourceSystemCode: 'MES_ORACLE_HZ_MD1', factoryCode: 'HZ', aliases: ['惠州-制造-制造一部【二期4楼】', '惠州-制造-制造一部', '制造一部'] },
  { bigsscode: 'LCT_MESProd', sourceSystemCode: 'MES_ORACLE_HZ_MD3', factoryCode: 'HZ', aliases: ['惠州-制造-制造一部【二期2&3楼】', '惠州-制造-制造三部', '制造三部'] },
  { bigsscode: 'LCT_MES05', sourceSystemCode: 'MES_ORACLE_HZ_MD5', factoryCode: 'HZ', aliases: ['惠州-制造-制造五部', '制造五部'] },
  { bigsscode: 'LCT_MESNCHW', sourceSystemCode: 'MES_ORACLE_NC_HWPU', factoryCode: 'NC', aliases: ['南昌-制造-制造二部', '南昌-制造-华为库', '南昌HW'] },
  { bigsscode: 'oracle-nc-xm-mesncmistb', sourceSystemCode: 'MES_ORACLE_NC_XM', factoryCode: 'NC', aliases: ['南昌-制造-制造三部'] },
  { bigsscode: 'LCT_MESNCSHR', sourceSystemCode: 'MES_ORACLE_NC_RY', factoryCode: 'NC', aliases: ['南昌-制造-制造五部', '南昌-制造-荣耀库', '南昌瑞元'] },
  { bigsscode: 'oracle-nc-ssx-mesnc', sourceSystemCode: 'MES_ORACLE_NC_SSX', factoryCode: 'NC', aliases: ['南昌-制造-制造六部'] },
].map((route, index) => ({ ...route, routeId: `removed-${index}`, sscode: `REMOVED${index}`, paramAlias: 'TRACK_2_WARN90' }))
const oldElevenAccountCatalog = [...removedAccountRoutes, ...retainedAccountRoutes]

test('K04 old eleven-account catalogs expose only the four requested accounts', () => {
  assert.deepEqual(SMT_MATERIAL_DEDUCTION_LEGACY_ACCOUNT_SETS.map((entry) => entry.bigsscode), [
    'LCT_MESSMT', 'LCT_MES3HSMT', 'LCT_MESAE', 'LCT_MESNCSMT',
  ])
  assert.equal(oldElevenAccountCatalog.length, 11)
  assert.deepEqual(cascadeSmtMaterialDeductionOptions(oldElevenAccountCatalog), {
    base: ['惠州', '南昌'], department: [], lineCode: [], track: [],
  })
  assert.deepEqual(cascadeSmtMaterialDeductionOptions(oldElevenAccountCatalog, { base: 'HZ' }).department, [
    '惠州-制造-制造三部【二期】', '惠州-制造-制造三部【三期】', '惠州-制造-汽车电子【三期】',
  ])
  assert.deepEqual(cascadeSmtMaterialDeductionOptions(oldElevenAccountCatalog, { base: 'NC' }).department, ['南昌-制造-制造一部'])
  assert.deepEqual(cascadeSmtMaterialDeductionOptions(removedAccountRoutes), {
    base: [], department: [], lineCode: [], track: [],
  })
})

test('removed account codes, canonical labels and old aliases cannot reenter cascade or resolvers', () => {
  for (const route of removedAccountRoutes) {
    for (const department of [route.bigsscode, ...route.aliases]) {
      const query = { base: route.factoryCode, department, lineCode: route.sscode, track: '2' }
      assert.deepEqual(cascadeSmtMaterialDeductionOptions(oldElevenAccountCatalog, query).lineCode, [], department)
      assert.deepEqual(cascadeSmtMaterialDeductionOptions(oldElevenAccountCatalog, query).track, [], department)
      assert.equal(matchSmtMaterialDeductionRouteId(oldElevenAccountCatalog, query), null, department)
      assert.equal(canConfirmKbn04Filters(oldElevenAccountCatalog, query, true), false, department)
      assert.throws(() => resolveSmtMaterialDeductionRouteId(oldElevenAccountCatalog, query), /ROUTE_NOT_FOUND/)
      assert.throws(() => resolveLoadedDashboardRouteId('smt_material_deduction', oldElevenAccountCatalog, query), /ROUTE_NOT_FOUND/)
    }
    const explicit = { routeId: route.routeId }
    assert.equal(matchSmtMaterialDeductionRouteId(oldElevenAccountCatalog, explicit), null)
    assert.throws(() => resolveSmtMaterialDeductionRouteId(oldElevenAccountCatalog, explicit), /ROUTE_NOT_FOUND/)
    const { sourceSystemCode: _source, ...legacyRoute } = route
    assert.equal(matchSmtMaterialDeductionRouteId([legacyRoute], explicit), null)
    assert.deepEqual(cascadeSmtMaterialDeductionOptions([legacyRoute]).base, [])
  }
})

test('all four retained accounts keep code, canonical label and historical alias resolution', () => {
  const aliases = [
    ['惠州-制造-制造三部【二期】', '惠州-制造-SMT库', '惠州 SMT', '惠州SMT'],
    ['惠州-制造-制造三部【三期】', '惠州3号楼SMT', '三厂SMT'],
    ['惠州-制造-汽车电子【三期】', '汽车电子'],
    ['南昌-制造-制造一部', '南昌-制造-SMT库', '南昌SMT', '南昌 SMT'],
  ]
  retainedAccountRoutes.forEach((route, index) => {
    const { sourceSystemCode: _source, ...legacyRoute } = route
    for (const catalog of [retainedAccountRoutes, [legacyRoute]]) {
      for (const department of [route.bigsscode, ` ${route.bigsscode.toLowerCase()} `, ...aliases[index]]) {
        const query = { base: route.factoryCode, department, lineCode: route.sscode }
        assert.equal(resolveSmtMaterialDeductionRouteId(catalog, query), route.routeId, department)
        assert.equal(matchSmtMaterialDeductionRouteId(catalog, query), route.routeId, department)
        assert.equal(canConfirmKbn04Filters(catalog, query, true), true, department)
        assert.deepEqual(cascadeSmtMaterialDeductionOptions(catalog, query).lineCode, [route.sscode])
      }
    }
  })
})

test('removed, standby, unknown and conflicting source identities fail closed', () => {
  const keep = retainedAccountRoutes[0]
  const invalidRoutes = [
    ...removedAccountRoutes.map((route) => ({ ...keep, sourceSystemCode: route.sourceSystemCode })),
    { ...keep, sourceSystemCode: 'MES_ORACLE_HZ_SMT_STANDBY' },
    { ...keep, sourceSystemCode: 'MES_ORACLE_NC_ZB' },
    { ...keep, sourceSystemCode: 'UNKNOWN_SOURCE' },
    { ...keep, sourceSystemCode: 'MES_ORACLE_3H_SMT' },
    { ...keep, bigsscode: 'LCT_MESProd' },
    { ...keep, bigsscode: 'UNKNOWN_ACCOUNT' },
    { ...keep, sourceSystemCode: '', bigsscode: '' },
    { ...keep, sourceSystemCode: '', source_system_code: 'MES_ORACLE_HZ_MD3' },
    { ...keep, sourceSystemCode: '', 'source-system-code': 'MES_ORACLE_NC_HWPU' },
    { ...keep, sourceSystemCode: '', oracleSourceSystemCode: 'MES_ORACLE_NC_ZB' },
  ]
  for (const route of invalidRoutes) {
    assert.deepEqual(cascadeSmtMaterialDeductionOptions([route]), { base: [], department: [], lineCode: [], track: [] })
    assert.equal(matchSmtMaterialDeductionRouteId([route], { routeId: route.routeId }), null)
    assert.throws(() => resolveSmtMaterialDeductionRouteId([route], { routeId: route.routeId }), /ROUTE_NOT_FOUND/)
  }
})

test('retained source-only identities and legacy route values remain supported', () => {
  const keep = retainedAccountRoutes[0]
  for (const route of [
    { ...keep, bigsscode: '' },
    { ...keep, bigsscode: ' 惠州 SMT ', sourceSystemCode: ' mes_oracle_hz_smt ' },
    { ...keep, bigsscode: 'lct_messmt', sourceSystemCode: '' },
    { ...keep, sourceSystemCode: '', oracle_source_system_code: 'MES_ORACLE_HZ_SMT' },
  ]) {
    const query = { base: 'HZ', department: '惠州 SMT', lineCode: keep.sscode }
    assert.deepEqual(cascadeSmtMaterialDeductionOptions([route], { base: 'HZ' }).department, ['惠州-制造-制造三部【二期】'])
    assert.equal(resolveSmtMaterialDeductionRouteId([route], query), keep.routeId)
  }
})

test('explicit retained route cannot bypass a removed account selection in any selector key', () => {
  for (const key of ['department', 'bigsscode', 'accountSet']) {
    for (const removed of ['LCT_MESProd', '制造三部', '南昌-制造-制造六部']) {
      const query = { routeId: retainedAccountRoutes[0].routeId, [key]: removed }
      assert.equal(matchSmtMaterialDeductionRouteId(oldElevenAccountCatalog, query), null)
      assert.throws(() => resolveSmtMaterialDeductionRouteId(oldElevenAccountCatalog, query), /ROUTE_NOT_FOUND/)
    }
  }
})

test('account allowlist keeps track cascade and unique matching when removed routes overlap', () => {
  const keep = retainedAccountRoutes[0]
  const routes = [
    { ...keep, routeId: 'keep-track-a', paramAlias: 'TRACK_1_WARN90' },
    { ...keep, routeId: 'keep-track-b', paramAlias: 'TRACK_2_WARN90' },
    { ...keep, routeId: 'keep-track-a', sourceSystemCode: 'MES_ORACLE_HZ_MD3', paramAlias: 'TRACK_3_WARN90' },
  ]
  const query = { base: 'HZ', department: '惠州 SMT', lineCode: keep.sscode }
  assert.deepEqual(cascadeSmtMaterialDeductionOptions(routes, query).track, ['A轨', 'B轨'])
  assert.equal(matchSmtMaterialDeductionRouteId(routes, query), null)
  assert.equal(resolveSmtMaterialDeductionRouteId(routes, { ...query, track: '1' }), 'keep-track-a')
  assert.equal(resolveSmtMaterialDeductionRouteId(routes, { ...query, track: '轨道 2' }), 'keep-track-b')
  assert.equal(resolveSmtMaterialDeductionRouteId(routes, { routeId: 'keep-track-a' }), 'keep-track-a')
  assert.equal(canConfirmKbn04Filters(routes, { ...query, track: '3' }, true), false)
})

test('actual filter loading and cached route modules keep old eleven-account responses inside K04 allowlist', async () => {
  const previousAdapter = httpClient.defaults.adapter
  const urls: string[] = []
  httpClient.defaults.adapter = async (config) => {
    urls.push(String(config.url))
    assert.equal(config.url, '/v1/dashboards/SMT_MATERIAL_DEDUCTION/routes')
    return {
      data: { code: 0, message: 'OK', data: oldElevenAccountCatalog },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    }
  }
  try {
    clearDashboardRouteCatalog('SMT_MATERIAL_DEDUCTION')
    const initial = await fetchRealDashboardFilterOptions('smt_material_deduction')
    assert.deepEqual(initial, { base: ['惠州', '南昌'], department: [], lineCode: [], track: [] })
    assert.deepEqual(await fetchRealDashboardFilterOptions('smt_material_deduction'), initial)
    assert.equal(urls.length, 1, 'second load must reuse the old eleven-account HTTP catalog')
    assert.equal(getCachedDashboardRoutes('smt_material_deduction').length, 11)
    assert.deepEqual(getRealDashboardFilterOptions('smt_material_deduction', { base: 'NC' }).department, ['南昌-制造-制造一部'])
    assert.deepEqual(getRealDashboardFilterOptions('smt_material_deduction', { base: 'HZ' }).department, [
      '惠州-制造-制造三部【二期】', '惠州-制造-制造三部【三期】', '惠州-制造-汽车电子【三期】',
    ])
    for (const route of removedAccountRoutes) {
      assert.equal(getRealDashboardRouteId('smt_material_deduction', { routeId: route.routeId }), null)
      assert.equal(getRealDashboardRouteId('smt_material_deduction', {
        base: route.factoryCode, department: route.bigsscode, lineCode: route.sscode, track: '2',
      }), null)
    }
    const keep = retainedAccountRoutes[0]
    assert.equal(getRealDashboardRouteId('smt_material_deduction', {
      base: 'HZ', department: '惠州 SMT', lineCode: keep.sscode,
    }), keep.routeId)
  } finally {
    httpClient.defaults.adapter = previousAdapter
    clearDashboardRouteCatalog('SMT_MATERIAL_DEDUCTION')
  }
})

test('loaded catalog keeps a legitimate empty cascade instead of falling back', () => {
  assert.deepEqual(resolveKbn04FieldOptions([], ['23S14', '24S01'], true), [])
  assert.deepEqual(resolveKbn04FieldOptions(['23S14'], ['23S14', '24S01'], true), ['23S14'])
  assert.doesNotMatch(portalSource, /resolveKbn04FieldOptions/)
})

const duplicateDimensionRoutes = [
  { routeId: 'kbn04-dup-left', factoryCode: 'HZ', bigsscode: 'LCT_MESSMT', sscode: '23S14', paramAlias: 'WARN90' },
  { routeId: 'kbn04-dup-right', factoryCode: 'HZ', bigsscode: 'LCT_MESSMT', sscode: '23S14', paramAlias: 'WARN90' },
]

const trackedAliasRoutes = [
  { routeId: 'kbn04-hz-smt~23S14', factoryCode: 'HZ', bigsscode: 'LCT_MESSMT', sscode: '23S14', paramAlias: 'WARN90' },
  { routeId: 'kbn04-hz-smt~23S14-a', factoryCode: 'HZ', bigsscode: 'LCT_MESSMT', sscode: '23S14', paramAlias: 'TRACK_A_WARN90' },
  { routeId: 'kbn04-hz-smt~23S14-b', factoryCode: 'HZ', bigsscode: 'LCT_MESSMT', sscode: '23S14', paramAlias: 'TRACK_B_WARN90' },
]

const onlyTrackedRoutes = [
  { routeId: 'kbn04-hz-smt~23S14-a', factoryCode: 'HZ', bigsscode: 'LCT_MESSMT', sscode: '23S14', paramAlias: 'TRACK_A_WARN90' },
  { routeId: 'kbn04-hz-smt~23S14-b', factoryCode: 'HZ', bigsscode: 'LCT_MESSMT', sscode: '23S14', paramAlias: 'TRACK_B_WARN90' },
]

test('duplicate factory/line routes do not invent a routeId and throw AMBIGUOUS_ROUTE', () => {
  const query = { base: '惠州', department: '惠州 SMT', lineCode: '23S14' }
  assert.equal(matchSmtMaterialDeductionRouteId(duplicateDimensionRoutes, query), null)
  assert.equal(canConfirmKbn04Filters(duplicateDimensionRoutes, query, true), false)
  assert.throws(
    () => resolveSmtMaterialDeductionRouteId(duplicateDimensionRoutes, query),
    (error: unknown) => error instanceof Error && error.message.includes('AMBIGUOUS_ROUTE'),
  )
})

test('paramAlias WARN90 has no track and TRACK_A/B resolve uniquely', () => {
  const parents = { base: '惠州', department: '惠州 SMT', lineCode: '23S14' }
  const cascade = cascadeSmtMaterialDeductionOptions(trackedAliasRoutes, parents)
  assert.deepEqual([...cascade.track].sort(), ['轨道 A', '轨道 B'])
  assert.equal(matchSmtMaterialDeductionRouteId(trackedAliasRoutes, parents), 'kbn04-hz-smt~23S14')
  assert.equal(
    resolveSmtMaterialDeductionRouteId(trackedAliasRoutes, { ...parents, track: '轨道 A' }),
    'kbn04-hz-smt~23S14-a',
  )
  assert.equal(
    matchSmtMaterialDeductionRouteId(trackedAliasRoutes, { ...parents, track: '轨道 B' }),
    'kbn04-hz-smt~23S14-b',
  )
  assert.equal(canConfirmKbn04Filters(trackedAliasRoutes, { ...parents, track: '轨道 Z' }, true), false)
  assert.throws(
    () => resolveSmtMaterialDeductionRouteId(trackedAliasRoutes, { ...parents, track: '轨道 Z' }),
    (error: unknown) => error instanceof Error && error.message.includes('ROUTE_NOT_FOUND'),
  )
})

test('track-only catalog stays empty until a legal track is selected', () => {
  const parents = { base: '惠州', department: '惠州 SMT', lineCode: '23S14' }
  const cascade = cascadeSmtMaterialDeductionOptions(onlyTrackedRoutes, parents)
  assert.deepEqual([...cascade.track].sort(), ['轨道 A', '轨道 B'])
  assert.equal(matchSmtMaterialDeductionRouteId(onlyTrackedRoutes, parents), null)
  assert.equal(canConfirmKbn04Filters(onlyTrackedRoutes, parents, true), false)
  assert.equal(
    resolveSmtMaterialDeductionRouteId(onlyTrackedRoutes, { ...parents, track: '轨道 A' }),
    'kbn04-hz-smt~23S14-a',
  )
  assert.equal(canConfirmKbn04Filters(onlyTrackedRoutes, { ...parents, track: '轨道 A' }, true), true)
})

test('parent switch clears department, lineCode and track', () => {
  const next = applyKbn04ParentChange({
    base: '惠州',
    department: '惠州 SMT',
    lineCode: '23S14',
    track: '轨道 A',
  }, 'base', '南昌')
  assert.equal(next.base, '南昌')
  assert.equal(next.department, '')
  assert.equal(next.lineCode, '')
  assert.equal(next.track, '')
})

test('catalog ready without unique routeId blocks confirm', () => {
  assert.equal(canConfirmKbn04Filters(duplicateDimensionRoutes, {
    base: '惠州',
    department: '惠州 SMT',
    lineCode: '23S14',
  }, true), false)
  assert.equal(canConfirmKbn04Filters(kbn04Routes, {
    base: '惠州',
    department: '惠州 SMT',
    lineCode: '23S14',
  }, true), true)
})

test('existing Huizhou SMT 23S14 unique path is preserved', () => {
  assert.equal(matchSmtMaterialDeductionRouteId(kbn04Routes, {
    base: '惠州',
    department: '惠州 SMT',
    lineCode: '23S14',
  }), 'kbn04-hz-smt~23S14')
  assert.deepEqual(cascadeSmtMaterialDeductionOptions(kbn04Routes, {
    base: '惠州',
    department: '惠州 SMT',
    lineCode: '23S14',
  }).track, [])
})

const explicitRouteCatalog = [
  { routeId: 'route-warn', factoryCode: 'HZ', bigsscode: 'LCT_MESSMT', sscode: '23S14', paramAlias: 'WARN90' },
  { routeId: 'route-track-a', factoryCode: 'HZ', bigsscode: 'LCT_MESSMT', sscode: '23S14', paramAlias: 'TRACK_A_WARN90' },
]

const duplicateRouteIdCatalog = [
  { routeId: 'route-warn', factoryCode: 'HZ', bigsscode: 'LCT_MESSMT', sscode: '23S14', paramAlias: 'WARN90' },
  { routeId: 'route-warn', factoryCode: 'NC', bigsscode: 'LCT_MESNCSMT', sscode: '24S01', paramAlias: 'WARN90' },
]

test('explicit legal routeId with conflicting track still returns the catalog routeId', () => {
  assert.equal(
    resolveSmtMaterialDeductionRouteId(explicitRouteCatalog, {
      routeId: 'route-warn',
      track: '轨道 Z',
    }),
    'route-warn',
  )
  assert.equal(matchSmtMaterialDeductionRouteId(explicitRouteCatalog, {
    routeId: 'route-warn',
    track: '轨道 Z',
  }), 'route-warn')
})

test('explicit legal routeId with conflicting base/department/lineCode still returns the catalog routeId', () => {
  assert.equal(
    resolveSmtMaterialDeductionRouteId(explicitRouteCatalog, {
      routeId: 'route-warn',
      base: '南昌',
      department: '南昌SMT',
      lineCode: '24S01',
    }),
    'route-warn',
  )
})

test('routeId only or routeId with matching dimensions/track still resolves', () => {
  assert.equal(
    resolveSmtMaterialDeductionRouteId(explicitRouteCatalog, { routeId: 'route-warn' }),
    'route-warn',
  )
  assert.equal(
    resolveSmtMaterialDeductionRouteId(explicitRouteCatalog, {
      routeId: 'route-warn',
      base: '惠州',
      department: '惠州 SMT',
      lineCode: '23S14',
    }),
    'route-warn',
  )
  assert.equal(
    resolveSmtMaterialDeductionRouteId(explicitRouteCatalog, {
      routeId: 'route-track-a',
      track: '轨道 A',
    }),
    'route-track-a',
  )
})

test('missing routeId throws ROUTE_NOT_FOUND and duplicate routeId throws AMBIGUOUS_ROUTE', () => {
  assert.throws(
    () => resolveSmtMaterialDeductionRouteId(explicitRouteCatalog, { routeId: 'route-missing' }),
    (error: unknown) => error instanceof Error && error.message.includes('ROUTE_NOT_FOUND'),
  )
  assert.throws(
    () => resolveSmtMaterialDeductionRouteId(duplicateRouteIdCatalog, { routeId: 'route-warn' }),
    (error: unknown) => error instanceof Error && error.message.includes('AMBIGUOUS_ROUTE'),
  )
})

test('mapper does not display unverified query.track', () => {
  const conflicting = mapMaterialDeduction(nestedSnapshot, {
    routeId: 'route-warn',
    track: '轨道 Z',
  })
  assert.equal(conflicting.ok, true)
  if (!conflicting.ok) return
  assert.notEqual(conflicting.data.track, '轨道 Z')

  const routeOnly = mapMaterialDeduction(nestedSnapshot, { routeId: 'route-warn' })
  assert.equal(routeOnly.ok, true)
  if (!routeOnly.ok) return
  assert.equal(routeOnly.data.track, '')

  const canonical = mapMaterialDeduction(nestedSnapshot, {
    routeId: 'route-track-a',
    track: '轨道 Z',
  }, {
    routeId: 'route-track-a',
    factoryCode: 'HZ',
    bigsscode: 'LCT_MESSMT',
    sscode: '23S14',
    paramAlias: 'TRACK_A_WARN90',
  })
  assert.equal(canonical.ok, true)
  if (!canonical.ok) return
  assert.equal(canonical.data.track, '轨道 A')
})

test('reselecting the same parent value does not clear descendants', () => {
  const current = {
    base: '惠州',
    department: '惠州 SMT',
    lineCode: '23S14',
    track: '轨道 A',
  }
  const next = applyKbn04ParentChange(current, 'base', '惠州')
  assert.equal(next.base, '惠州')
  assert.equal(next.department, '惠州 SMT')
  assert.equal(next.lineCode, '23S14')
  assert.equal(next.track, '轨道 A')
})

test('resolveDashboardRouteId delegates KBN-04 to the catalog resolver without query fail-closed', () => {
  assert.equal(
    resolveLoadedDashboardRouteId('SMT_MATERIAL_DEDUCTION', explicitRouteCatalog, {
      routeId: 'route-warn',
      track: '轨道 Z',
    }),
    'route-warn',
  )
  assert.equal(
    resolveLoadedDashboardRouteId('SMT_MATERIAL_DEDUCTION', explicitRouteCatalog, { routeId: 'route-warn' }),
    'route-warn',
  )
  assert.throws(
    () => resolveLoadedDashboardRouteId('SMT_MATERIAL_DEDUCTION', duplicateDimensionRoutes, {
      base: '惠州',
      department: '惠州 SMT',
      lineCode: '23S14',
    }),
    (error: unknown) => error instanceof Error && error.message.includes('AMBIGUOUS_ROUTE'),
  )
})

test('lowercase and uppercase KBN-04 loaded resolvers share the same strict contract', () => {
  const ncFirstHzSecond = [
    { routeId: 'kbn04-nc-first', factoryCode: 'NC', bigsscode: 'LCT_MESNCSMT', sscode: '23S14' },
    { routeId: 'kbn04-hz-second', factoryCode: 'HZ', bigsscode: 'LCT_MESSMT', sscode: '23S14' },
  ]
  const query = { base: '惠州', department: '惠州 SMT', lineCode: '23S14' }
  assert.equal(resolveLoadedDashboardRouteId('SMT_MATERIAL_DEDUCTION', ncFirstHzSecond, query), 'kbn04-hz-second')
  assert.equal(resolveLoadedDashboardRouteId('smt_material_deduction', ncFirstHzSecond, query), 'kbn04-hz-second')
  assert.equal(
    resolveLoadedDashboardRouteId('smt_material_deduction', ncFirstHzSecond, query),
    resolveLoadedDashboardRouteId('SMT_MATERIAL_DEDUCTION', ncFirstHzSecond, query),
  )
  assert.notEqual(resolveLoadedDashboardRouteId('smt_material_deduction', ncFirstHzSecond, query), 'kbn04-nc-first')
  assert.throws(
    () => resolveLoadedDashboardRouteId('smt_material_deduction', duplicateDimensionRoutes, query),
    (error: unknown) => error instanceof Error && error.message.includes('AMBIGUOUS_ROUTE'),
  )
  assert.equal(
    resolveLoadedDashboardRouteId('smt_material_deduction', explicitRouteCatalog, {
      routeId: 'route-warn',
      track: '轨道 Z',
    }),
    'route-warn',
  )
})

test('FilterPanel wiring validates unique route before confirm', () => {
  assert.doesNotMatch(portalSource, /kbn04TrackAllowInput/)
  assert.match(portalSource, /canConfirmKbn04Filters/)
  assert.match(portalSource, /key: 'track', label: '轨道', fieldType: 'combobox', defaultSelected: true, dependsOn: 'lineCode'/)
  assert.equal(comboboxAllowsFreeInput(undefined), true)
  assert.equal(isFilterPanelConfirmDisabled({
    hasSelectedFields: true,
    hasMissingRequiredFields: false,
    extraConfirmDisabled: false,
  }), false)
  const kept = applyFilterPanelParentChange({
    dashboardCode: 'smt_material_deduction',
    values: {
      base: '惠州',
      department: '惠州 SMT',
      lineCode: '23S14',
      track: '轨道 A',
    },
    changedKey: 'base',
    nextValue: '南昌',
  })
  assert.equal(kept.department, '惠州 SMT')
  assert.equal(kept.lineCode, '23S14')
  assert.equal(kept.track, '轨道 A')
})

test('FilterPanel clear helpers reset all field values and detect clearable state', () => {
  assert.deepEqual(buildClearedFilterPanelValues(['base', 'department', 'line']), {
    base: '',
    department: '',
    line: '',
  })
  assert.equal(hasClearableFilterPanelValues(
    [{ key: 'base' }, { key: 'line' }],
    { base: '惠州', line: '' },
  ), true)
  assert.equal(hasClearableFilterPanelValues(
    [{ key: 'base' }, { key: 'line' }],
    { base: '', line: '' },
  ), false)
  assert.equal(isFilterFieldClearable({ disabled: false, value: 'HZ' }), true)
  assert.equal(isFilterFieldClearable({ disabled: true, value: 'HZ' }), false)
  assert.equal(isFilterFieldClearable({ disabled: false, readonly: true, value: 'HZ' }), false)
  assert.equal(isFilterFieldClearable({ disabled: false, value: '  ' }), false)
})

test('KBN-04 snapshot scopeKey uses SMT_MATERIAL_DEDUCTION, opaque routeId, and excludes token', () => {
  const key = buildDashboardSnapshotScopeKey({
    dashboardCode: SNAPSHOT_SCOPE_DASHBOARD_CODES.smtMaterialDeduction,
    routeId: 'kbn04-hz-smt~23S14',
    query: {
      routeId: 'kbn04-hz-smt~23S14',
      base: 'HZ',
      token: 'SECRET-TOKEN-VALUE',
    },
    authScope: { factoryId: 'factory-a', lineId: '23S14' },
  })
  const reordered = buildDashboardSnapshotScopeKey({
    dashboardCode: SNAPSHOT_SCOPE_DASHBOARD_CODES.smtMaterialDeduction,
    routeId: 'kbn04-hz-smt~23S14',
    query: {
      token: 'SECRET-TOKEN-VALUE',
      base: 'HZ',
      routeId: 'kbn04-hz-smt~23S14',
    },
    authScope: { factoryId: 'factory-a', lineId: '23S14' },
  })
  assert.equal(key.includes('SECRET-TOKEN-VALUE'), false)
  assert.equal(key.includes(SNAPSHOT_SCOPE_DASHBOARD_CODES.smtMaterialDeduction), true)
  assert.equal(key.includes('kbn04-hz-smt~23S14'), true)
  assert.equal(key, reordered)
})

test('source warning categories survive mapping and keep data above moisture without deduplication', () => {
  const mapped = mapMaterialDeduction({ components: { materialDeduction: {
    items: [],
    warningMessages: [
      { message: '湿敏一', level: 'YELLOW', category: 'WET_SENSITIVE' },
      { message: '数据一', level: 'RED', category: 'DATA' },
      { message: '数据一', level: 'YELLOW', category: 'DATA' },
      { message: '湿敏二', level: 'RED', category: 'WET_SENSITIVE' },
    ],
    stopLineWarnings: [{ message: '停线原因', level: 'RED' }],
  } } })
  assert.equal(mapped.ok, true)
  if (!mapped.ok) return
  const ordered = orderMaterialDeductionWarnings(mapped.data.warningMessages, mapped.data.stopLineWarnings)
  assert.deepEqual(ordered.map((entry) => entry.message), ['数据一', '数据一', '停线原因', '湿敏一', '湿敏二'])
  assert.deepEqual(ordered.map((entry) => entry.tone), ['critical', 'warning', 'critical', 'warning', 'critical'])
  assert.equal(mapped.data.warningMessages[0].message, '湿敏一')
  assert.deepEqual(orderMaterialDeductionWarnings([], []), [])
})

test('immediate furnace check leads data warnings before moisture and retains source multiplicity', () => {
  const warnings = [
    { message: '湿敏一', tone: 'critical' as const, category: 'WET_SENSITIVE' as const },
    { message: '数据一', tone: 'critical' as const, category: 'DATA' as const },
    { message: '请测试回流炉炉温', tone: 'warning' as const, category: 'DATA' as const },
    { message: '数据二', tone: 'warning' as const, category: 'DATA' as const },
    { message: '请测试回流炉炉温', tone: 'warning' as const, category: 'DATA' as const },
  ]
  const result = orderMaterialDeductionWarnings(warnings)
  assert.deepEqual(result.map((entry) => entry.message), ['请测试回流炉炉温', '请测试回流炉炉温', '数据一', '数据二', '湿敏一'])
  assert.equal(warnings[0].message, '湿敏一')
  assert.equal(result[0], warnings[2])
  assert.equal(result[1], warnings[4])
})

test('warning sections follow furnace, pending review, last inspection, then intact recheck block', () => {
  const messages = [
    '钢网需要清洗',
    'NXT02B,2-1,Feeder B,REEL_B',
    '上一次全检物料完成时间：2026-01-01 10:00:00',
    '工程未及时确认炉温曲线表',
    '以下站位料卷十分钟内未进行复核：',
    '待复核的站位：[1-1]',
    '接口:[示例];错误:a,b,c,d',
    'NXT01A,1-13,Feeder A,REEL_A',
    '质量未及时确认炉温曲线表',
    '已超22小时请测试回流炉炉温',
    '请测试回流炉炉温',
    'NXT01A,1-13,Feeder A,REEL_A',
  ]
  const warnings = messages.map((message, index) => ({
    message, tone: index % 2 ? 'warning' as const : 'critical' as const, category: 'DATA' as const,
  }))
  const wet = { message: '湿敏超时', tone: 'critical' as const, category: 'WET_SENSITIVE' as const }
  const result = orderMaterialDeductionWarnings([wet, ...warnings])
  assert.deepEqual(result, [...[10, 3, 8, 9, 5, 2, 4, 1, 7, 11, 0, 6].map((index) => warnings[index]), wet])
  assert.deepEqual(warnings.map((entry) => entry.message), messages)
})

test('recheck ordering preserves legacy multiline blocks and does not invent missing notices', () => {
  const legacy = { message: '以下站位料卷十分钟内未进行复核：\r\nNXT01A,1-1,,REEL_A\r\n', tone: 'warning' as const }
  const pending = { message: '待复核的站位：[1-1]', tone: 'warning' as const }
  assert.deepEqual(orderMaterialDeductionWarnings([legacy, pending]), [pending, legacy])
  const data = { message: '普通数据预警', tone: 'critical' as const }
  const row = { message: 'NXT01A,1-1,,REEL_A', tone: 'warning' as const }
  assert.deepEqual(orderMaterialDeductionWarnings([data, row]), [data, row])
  assert.deepEqual(orderMaterialDeductionWarnings([data, row, legacy]), [legacy, row, data])
})

test('料卷编号两列按实际宽度缩小，32位完整显示且短编号恢复原字号', () => {
  function verifyFit(fit: typeof fitMaterialDeductionReelNumbers) {
    let width = 574
    let baseSize = 48
    const labels = ['00001234567890123456789012345678', '98765432109876543210987654321098', '101178259200150581', ''].map((textContent) => ({
      textContent,
      parentElement: { get clientWidth() { return width } },
      style: {
        fontSize: '',
        removeProperty(name: string) { if (name === 'font-size') this.fontSize = '' },
      },
      // 模拟浏览器返回的布局字宽（包含字距、整数取整），执行生产中的适配函数。
      get scrollWidth() {
        return Math.ceil(this.textContent.length * (parseFloat(this.style.fontSize) || baseSize) * 0.59)
      },
    }))
    const root = {
      querySelectorAll(selector: string) {
        assert.equal(selector, '.reel-no > .reel-number-text, .next-reel-no > .reel-number-text')
        return labels
      },
    } as unknown as HTMLElement
    const original = globalThis.getComputedStyle
    globalThis.getComputedStyle = ((element: unknown) => ({
      paddingLeft: '10px', paddingRight: '10px',
      fontSize: `${labels.includes(element as typeof labels[number]) ? baseSize : 0}px`,
    })) as typeof getComputedStyle
    try {
      for (const size of [36, 42, 48]) {
        baseSize = size
        for (const cellWidth of [574, 768]) {
          width = cellWidth
          fit(root)
          for (const label of labels) {
            assert.ok(label.scrollWidth <= width - 20 - 2, `32位编号不得越过左右内边距：${size}/${cellWidth}`)
            assert.ok(!label.style.fontSize || parseFloat(label.style.fontSize) <= baseSize)
          }
          assert.equal(labels[2]!.style.fontSize, '', '常规18位保持基础字号')
          assert.equal(labels[3]!.style.fontSize, '', '空编号不缩小')
        }
      }
      assert.equal(labels[0]!.textContent, '00001234567890123456789012345678', '前导零及完整32位不可丢失')
      width = 574
      fit(root)
      assert.ok(labels[0]!.style.fontSize, '窄列长编号必须缩小')
      labels[0]!.textContent = '1234567890'
      fit(root)
      assert.equal(labels[0]!.style.fontSize, '', '刷新为短编号后恢复字号')
      width = 1200
      fit(root)
      assert.equal(labels[1]!.style.fontSize, '', '列变宽后恢复字号')
    } finally {
      if (original) globalThis.getComputedStyle = original
      else delete (globalThis as any).getComputedStyle
    }
  }
  verifyFit(fitMaterialDeductionReelNumbers)
  const source = readFileSync(new URL('../src/composables/materialDeductionReelFont.ts', import.meta.url), 'utf8')
  const sandbox: any = { exports: {}, getComputedStyle: (element: Element) => globalThis.getComputedStyle(element) }
  assert.ok(source.includes('if (fontSize !== null)'))
  vm.runInNewContext(ts.transpileModule(source.replace('if (fontSize !== null)', 'if (false)'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, sandbox)
  assert.throws(() => verifyFit(sandbox.exports.fitMaterialDeductionReelNumbers), '移除缩小行为必须失败')
  for (const cellClass of ['reel-no', 'next-reel-no']) {
    assert.match(dashboardSource, new RegExp(`class="${cellClass}"[^>]*>\\s*<span class="reel-number-text">`), '两列必须接入实际测宽元素')
  }
  const rowSnapSource = readFileSync(new URL('../src/composables/useMaterialDeductionTableRowSnap.ts', import.meta.url), 'utf8')
  assert.match(rowSnapSource, /applyRowMetrics\(el, rowHeight\)[\s\S]*?fitMaterialDeductionReelNumbers\(el\)/)
})

await Promise.all(pending)

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  process.stdout.write(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.message ? `\n  ${item.message}` : ''}\n`)
}
process.stdout.write(`KBN-04 tests ${results.length - failed.length}/${results.length} passed\n`)
if (failed.length > 0) {
  process.exitCode = 1
} else {
  process.stdout.write('KBN-04 material deduction mapping tests passed\n')
}
