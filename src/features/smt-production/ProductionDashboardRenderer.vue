<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import BaseChart from '@/components/chart/BaseChart.vue'
import ScreenPixelTableLines from '@/components/chart/ScreenPixelTableLines.vue'
import TechHeader from '@/components/common/TechHeader.vue'
import HorizontalScrollbar from '@/components/common/HorizontalScrollbar.vue'
import DutyStaffPanel from '@/components/dashboard/DutyStaffPanel.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import DefectDetailsDialog from '@/components/dashboard/DefectDetailsDialog.vue'
import { createDefectDetailsContext, useDefectDetailsDialog } from '@/composables/useDefectDetailsDialog'
import type { DefectRankingType } from '@/types/defectDetails'
import A6RegionPanel from '@/features/smt-production/A6RegionPanel.vue'
import HorizontalScrollingChart from '@/components/chart/HorizontalScrollingChart.vue'
import { useTableBodyScrollbarGutter } from '@/composables/useTableBodyScrollbarGutter'
import { chartColors } from '@/config/chartColors'
import type { SmtLineBoardStaticTables } from '@/config/dashboards/smt_production_achievement'
import { SMT_STATION_CHART_COUNT, SMT_STATION_CHART_DATASETS, SMT_PRODUCTION_REFRESH_INTERVAL } from '@/config/smtProduction'
import { SMT_STATION_DISPLAY_ORDER } from '@/config/smtStationDisplayOrder'
import { resolveSmtProductionHeaderUpdatedAt } from '@/api/smtProduction'
import { isKbn01InspectionForQuery } from '@/api/kbn01Inspection'
import type { EChartsOptionType } from '@/plugins/echarts'
import type {
  SmtDashboardRouteContext,
  SmtHourlyOutputPoint,
  SmtProductionResponse,
  SmtShiftCode,
  SmtWorkOrderRow,
} from '@/types/smtProduction'
import { filterHourlyPointsByShift, resolveProductionShift } from '@/utils/smtShift'
import {
  resolveYieldCellTone,
  sortYieldRowsByStationOrder,
  sortYieldRowsByOperationSequence,
  sortYieldRowsByCapacityOrder,
  sortYieldRowsByPyGapAsc,
} from '@/features/smt-production/yieldTable'
import { useHorizontalScroll } from '@/features/smt-production/useHorizontalScroll'
import {
  RING_INNER_RADIUS_PERCENT,
  RING_OUTER_RADIUS_PERCENT,
  useRingValueFontFit,
} from '@/features/smt-production/ringValueFontFit'
import { applyDashboardSourceUpdatedAt, DEFAULT_DASHBOARD_STALE_SLA_MS, useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'
import { onDisplayFullscreenChange } from '@/utils/displayFullscreen'
import { SHANGHAI_TIME_ZONE } from '@/utils/formatDashboardLoadTime'
import {
  environmentGaugeOption as buildEnvironmentGaugeOption,
  type EnvironmentGaugeLayout,
  type EnvironmentMetric,
} from './environmentGauge'

const props = defineProps<{
  response: SmtProductionResponse
  routeContext: SmtDashboardRouteContext
  title: string
  styleVariant: 'LINE_STYLE'
  presentationVariant?: 'default' | 'demo-hmi'
  emphasizeText?: boolean
  containerGridAligned?: boolean
  staticLineTables?: SmtLineBoardStaticTables
  sourceUpdatedAt?: string | null
  apiMode?: boolean
  dataStale?: boolean
  /**
   * #25(b)：维修线专属样式开关。是否属于维修线由调用方（路由/线体编码）判定后传入，
   * 本组件不自行推断；缺省 false，即普通线体外观。
   */
  isRepairLine?: boolean
}>()

const deviceViewport = ref<HTMLElement | null>(null)
const hmiBorderHost = ref<HTMLElement | null>(null)
const hmiBordersReady = ref(false)
const hmiBorderColor = computed(() => props.isRepairLine ? 'rgba(255, 143, 31, 0.62)' : 'rgba(130, 170, 205, 0.82)')
let devicePointerStart = 0
let deviceScrollStart = 0
let deviceDragging = false

/**
 * A8「FPY/PY 明细」的横向浏览 —— **两张表各一份控制器**（用户要求「数据多的时候支持左右滑动」）：
 *   · `generalYieldScroll`：通用侧 `线体看板-通用`（列宽 121px，可视 8 列）；
 *   · `hmiYieldScroll`    ：HMI 侧 `线体看板-HMI` （列宽 130px，可视**总 6 列** = 行首「工序」+ 5 工序列）。
 *
 * 需要哪些操作、为什么不能只靠原生滚动条、以及「仅溢出时才拦截滚轮」等约定，
 * 全部写在 `useHorizontalScroll.ts` 的文件头（含 2026-09-28 实测数据）。
 */
// 键盘左右键按两列步进，触屏/鼠标拖拽与底部滚动条仍可逐像素浏览。
const generalYieldScroll = useHorizontalScroll(242)
const hmiYieldScroll = useHorizontalScroll(130)
/**
 * 模板只用到「容器 ref + 是否溢出 + 是否拖动」三样；
 * 解构成**顶层绑定**，保证模板能自动解包（处理器是函数，直接用控制器的即可）。
 */
const generalYieldViewport = generalYieldScroll.viewport
const generalYieldScrollable = generalYieldScroll.isScrollable
const generalYieldDragging = generalYieldScroll.isDragging
const hmiYieldViewport = hmiYieldScroll.viewport
const hmiYieldScrollable = hmiYieldScroll.isScrollable
const hmiYieldDragging = hmiYieldScroll.isDragging
const orderTableBody = ref<HTMLElement | null>(null)
const pointTableBody = ref<HTMLElement | null>(null)
const orderScrollbarGutter = useTableBodyScrollbarGutter(orderTableBody)
const pointScrollbarGutter = useTableBodyScrollbarGutter(pointTableBody)

function handleDevicePointerDown(event: PointerEvent) {
  if (!deviceViewport.value) return
  event.preventDefault()
  deviceDragging = true
  devicePointerStart = event.clientX
  deviceScrollStart = deviceViewport.value.scrollLeft
  deviceViewport.value.focus({ preventScroll: true })
  deviceViewport.value.setPointerCapture(event.pointerId)
}

function handleDevicePointerMove(event: PointerEvent) {
  if (!deviceDragging || !deviceViewport.value) return
  event.preventDefault()
  deviceViewport.value.scrollLeft = deviceScrollStart - (event.clientX - devicePointerStart)
}

function handleDevicePointerUp(event: PointerEvent) {
  if (!deviceViewport.value) return
  event.preventDefault()
  deviceDragging = false
  if (deviceViewport.value.hasPointerCapture(event.pointerId)) {
    deviceViewport.value.releasePointerCapture(event.pointerId)
  }
}

function handleDevicePointerCancel(event: PointerEvent) {
  if (!deviceViewport.value) return
  deviceDragging = false
  if (deviceViewport.value.hasPointerCapture(event.pointerId)) {
    deviceViewport.value.releasePointerCapture(event.pointerId)
  }
}

function handleDeviceWheel(event: WheelEvent) {
  if (!deviceViewport.value) return
  event.preventDefault()
  deviceViewport.value.scrollBy({ left: event.deltaX || event.deltaY, behavior: 'smooth' })
}

function handleDeviceKeydown(event: KeyboardEvent) {
  if (!deviceViewport.value) return
  if (event.key === 'ArrowRight') deviceViewport.value.scrollBy({ left: 110, behavior: 'smooth' })
  if (event.key === 'ArrowLeft') deviceViewport.value.scrollBy({ left: -110, behavior: 'smooth' })
}
/**
 * 看板时间统一以服务端时间为基准，再叠加本机流逝时间：
 *   · 优先读取同源前端服务器 `/healthz` 的 HTTP `Date` 响应头（4180/nginx 都会返回）；
 *   · 若请求失败，回退到快照里的 `serverTime`；
 *   · 两者都拿不到时才使用本机时间。
 * 每份新快照 / 每 5 分钟重新校准一次，避免大屏本机时钟漂移。
 */
const clockTick = ref(Date.now())
const serverTimeOffsetMs = ref(0)
/** 同源前端服务器时间一旦同步成功，后续快照 serverTime 不再覆盖它。 */
let frontendServerTimeSynced = false
watch(
  () => props.response.serverTime,
  (value) => {
    if (frontendServerTimeSynced) return
    const parsed = value ? Date.parse(value) : Number.NaN
    if (Number.isFinite(parsed)) serverTimeOffsetMs.value = parsed - Date.now()
  },
  { immediate: true },
)
const now = computed(() => new Date(clockTick.value + serverTimeOffsetMs.value))

async function syncServerTime(): Promise<void> {
  try {
    const response = await fetch(`/healthz?ts=${Date.now()}`, { method: 'HEAD', cache: 'no-store' })
    const dateHeader = response.headers.get('date')
    const parsed = dateHeader ? Date.parse(dateHeader) : Number.NaN
    if (Number.isFinite(parsed)) {
      frontendServerTimeSynced = true
      serverTimeOffsetMs.value = parsed - Date.now()
    }
  } catch {
    // 取不到前端服务器时间时保留快照 serverTime / 本机时间兜底。
  }
}
let serverTimeSyncTimer: ReturnType<typeof setInterval> | undefined
const dataLoadedAt = ref<string | null>(null)
const snapshotUpdatedAt = computed(() => {
  if (props.apiMode) {
    return resolveSmtProductionHeaderUpdatedAt(props.response)
      ?? props.sourceUpdatedAt
      ?? null
  }
  return props.sourceUpdatedAt ?? null
})
const {
  showExitFullscreen,
  exitToPortal,
  loadedAtSource,
  dataLoadedDateParts,
  dataLoadedTimeLabel,
  dataLoadedStale,
  staleMinutesLabel,
} = useDashboardHeaderChrome({
  apiMode: props.apiMode ?? false,
  localLoadedAt: dataLoadedAt,
  staleOverride: () => props.dataStale ?? false,
  staleSlaMs: Math.max(DEFAULT_DASHBOARD_STALE_SLA_MS, SMT_PRODUCTION_REFRESH_INTERVAL * 2 + 5_000),
})
watch(
  snapshotUpdatedAt,
  (value) => {
    if (value) {
      dataLoadedAt.value = value
      return
    }
    if (props.apiMode) {
      dataLoadedAt.value = null
    } else {
      applyDashboardSourceUpdatedAt(dataLoadedAt, value)
    }
  },
  { immediate: true },
)
// Select each chart's inputs so an independent panel update cannot rebuild its options.
const hourlyData = computed(() => props.response.regions.a7)
const processData = computed(() => props.response.regions.a8)
// 完整一天的时段以源 TPSEQ 起点划分两班；单班响应继续使用 MES 声明班次。
const generalHourlyDayStart = computed(() => props.presentationVariant === 'demo-hmi'
  ? null
  : resolveFullDayHourlyStart(hourlyData.value.points))
const autoShift = computed(() => {
  if (generalHourlyDayStart.value !== null) {
    const minutes = now.value.getHours() * 60 + now.value.getMinutes()
    return (minutes - generalHourlyDayStart.value + 1440) % 1440 < 720 ? 'DAY' : 'NIGHT'
  }
  // 当班以接口下发的小时柱班次为准：MES 各线体班次窗口不在整点（南昌 S4_A=7:50-19:50、
  // 惠州 SMT S3_A=8:10-20:10），按墙钟 08:00/20:00 切分会把首/末柱判到另一个班次而被过滤掉。
  const declared = hourlyData.value.points.find(
    (point) => point.shift === 'DAY' || point.shift === 'NIGHT',
  )?.shift
  return declared ?? resolveProductionShift(now.value)
})
// #17：取消手动切换班次，selectedShift 只读跟随当前当班（接口当班班次优先，其次墙钟）。
const selectedShift = computed<SmtShiftCode>(() => autoShift.value)
let clockTimer: ReturnType<typeof setInterval> | undefined

onMounted(() => {
  void syncServerTime()
  serverTimeSyncTimer = window.setInterval(() => { void syncServerTime() }, 300_000)
  clockTimer = window.setInterval(() => {
    clockTick.value = Date.now()
  }, 1000)
})
onUnmounted(() => {
  window.clearInterval(clockTimer)
  window.clearInterval(serverTimeSyncTimer)
})

const regions = computed(() => props.response.regions)

/** 通用线体无良率数据时仍保持 A8 的八列结构，保证表格与产能图对齐。 */
const DEFAULT_STATION_QUALITY_COLUMNS = ['印刷', '贴片1', '贴片2', '回流', 'AOI1_A', 'AOI1_B', 'SPI_A', 'SPI_B'] as const
const STATION_QUALITY_METRICS = [
  // 目标行（`isTargetRow`）没有目标时留空，且后端用 0 表示「未配置目标」时也留空，见 `formatTargetPercent`；
  // 其余行的缺失值仍用「—」占位（用户 2026-11-03 只点了目标那几格）。
  { label: 'FPY目标', valueKey: 'fpyTarget', targetKey: null, isTargetRow: true },
  { label: 'FPY', valueKey: 'fpy', targetKey: 'fpyTarget', isTargetRow: false },
  { label: 'PY目标', valueKey: 'pyTarget', targetKey: null, isTargetRow: true },
  { label: 'PY', valueKey: 'finalYield', targetKey: 'pyTarget', isTargetRow: false },
] as const

/**
 * 2026-10-21 用户口径：A8「主要工站产能达成及良率达成」图按接口下发的**工序序号升序**。
 * 2026-10-24 补充：工序序号来自当前在制工单的路线，切换工单后路线可能缺少部分良率工序，
 * 导致大量序号为空、顺序随刷新变化。只有**全部行都有序号**时才按序号排序；否则回退到
 * 接口下发的 C# list3 产能顺序（与工单无关），最后才回退 0929 的静态工站顺序。
 * 表格仍按 `yieldTableOrderedRows` 的 PY 缺口口径，图/表不同序是预期行为。
 */
const yieldOrderedA8Rows = computed(() => {
  const rows = processData.value.rows
  const hasCompleteSequence = rows.length > 0
    && rows.every((row) => Number.isFinite(row.opSequence))
  if (hasCompleteSequence) return sortYieldRowsByOperationSequence(rows)
  const byCapacityOrder = sortYieldRowsByCapacityOrder(rows, processData.value.capacityRows ?? [])
  return byCapacityOrder ?? sortYieldRowsByStationOrder(rows, SMT_STATION_DISPLAY_ORDER)
})

/**
 * A8 **表格**列序（2026-09-29 客户新口径，覆盖 0929 #5 的「工序号顺序」）：
 * 按「PY 实际值 − PY 目标值」升序 —— 缺口最大（最低于目标）的工站排最前。
 *
 * ⚠️ **只用于两张 FPY/PY 明细表的列**。主要工站产能图度量的是**产能（投入/产出）**，
 * 仍按 `yieldOrderedA8Rows`（工序号顺序），故图、表不同序是预期行为。
 */
const yieldTableOrderedRows = computed(() => sortYieldRowsByPyGapAsc(processData.value.rows))

/** HMI 良率表的列行（与通用表同序）。 */
const hmiYieldTableRows = computed(() => yieldTableOrderedRows.value)

/** HMI 良率表的**列数** = 行首「工序」列 + 每个工序列。 */
const hmiYieldColumnCount = computed(() => hmiYieldTableRows.value.length + 1)
/** 首列和八个工站平分视口；更多列按相同比例展开，使用原生横向滚动条。 */
const HMI_YIELD_COLUMNS_THAT_FIT = 9
const hmiYieldTableStyle = computed(() => {
  const columns = hmiYieldColumnCount.value
  return {
    '--hmi-yield-columns': String(columns),
    '--hmi-yield-table-width': columns > HMI_YIELD_COLUMNS_THAT_FIT
      ? `${columns / HMI_YIELD_COLUMNS_THAT_FIT * 100}%` : '100%',
  }
})

/**
 * 有工序行时的**唯一数据源**：表头（工序列）与单元格都从它派生。
 *
 * ⚠️ 2026-09-28 修复：早前表头取「已排序的行名」，单元格却再用
 * `normalizeStationQualityKey()` 回表匹配 / 按位置兑底 —— 工站名里只要含非字母数字
 * （中文，如「印刷」「贴片1」）就会被归一成空串，于是**多列命中同一行**：
 * 不同表头下出现同一个工站的值，排序看上去也是乱的（实测 mock 组装：印刷与回流两列同值）。
 * 现在两者共用一份行列表，配对在**结构上**不可能错。
 */
const stationQualitySourceRows = computed(() =>
  yieldTableOrderedRows.value.filter((row) => displayText(row.station)),
)

const stationQualityColumns = computed(() => {
  const rows = stationQualitySourceRows.value
  if (rows.length > 0) return rows.map((row) => displayText(row.station))
  // 该线本次没有任何工序行（接口无良率数据）→ 用静态列名占位（不参与排序，也无值）。
  const configuredColumns = props.staticLineTables?.stationQualityColumns
  // HMI 维持自己的六列兜底；通用线体看板仍与 A8 产能图保持八列对齐。
  if (props.presentationVariant === 'demo-hmi' && configuredColumns?.length) return [...configuredColumns]
  return [...DEFAULT_STATION_QUALITY_COLUMNS]
})

function displayText(value: string | undefined): string {
  return typeof value === 'string' ? value : ''
}

/**
 * #11：左侧工单列表的悬浮提示必须跟随当前行（此前提示固定显示首行信息）。
 * 内容全部取自该行自身数据，避免单元格截断后看不到完整工单号。
 */
function workOrderRowTooltip(row: SmtWorkOrderRow): string {
  return [
    `工单 ${row.workOrderNo}`,
    row.product ? `机型 ${row.product}` : '',
    `开立数 ${formatNumber(row.planned)}`,
    `投入 ${formatNumber(row.input)}`,
    `产出 ${formatNumber(row.output)}`,
    `完工 ${formatNumber(row.completed)}`,
  ]
    .filter(Boolean)
    .join('｜')
}

/**
 * 工序良率表的单元格。
 *
 * 构造上分两档，**不允许混用**（混用就是 2026-09-28 那三个 Bug 的共同成因）：
 *   · 有工序行：每列取**同一行**的 4 个指标，值与底色完全由自己的行决定；
 *   · 无工序行：整表进静态兜底（列名/值/底色均取自 `staticLineTables`，
 *     且只在 mock 演示源下显示值；生产环境显示「—」且**不着色**）。
 *
 * ⚠️ 颜色规则见 `yieldTable.ts`：实际 < 目标 → `bad`（红）；高于/**等于**目标不着色；
 *    无值（「—」）不着色；不得回退静态表的底色。
 */
const stationQualityRows = computed(() => {
  const sourceRows = stationQualitySourceRows.value
  const fallbackRows = props.staticLineTables?.stationQualityRows ?? []
  const useStaticFallback = sourceRows.length === 0

  return STATION_QUALITY_METRICS.map((metric, metricIndex) => ({
    label: metric.label,
    cells: stationQualityColumns.value.map((column, columnIndex) => {
      // 只有目标行缺值留空；其余行仍用「—」占位。
      const emptyCellText = metric.isTargetRow ? '' : '—'
      if (useStaticFallback) {
        const fallbackCell = fallbackRows[metricIndex]?.cells[columnIndex]
        const usingFallbackValue = props.response.meta.source === 'mock'
        return {
          value: usingFallbackValue ? fallbackCell?.value || emptyCellText : emptyCellText,
          tone: resolveYieldCellTone({
            value: undefined,
            target: undefined,
            usingFallbackValue,
            fallbackTone: fallbackCell?.tone,
          }),
        }
      }
      // 表头与单元格同源：columnIndex 就是该行在「已排序行列表」里的下标。
      const sourceRow = sourceRows[columnIndex]
      const value = sourceRow?.[metric.valueKey]
      const target = metric.targetKey ? sourceRow?.[metric.targetKey] : null
      const hasValue = hasFiniteNumber(value)

      return {
        value: metric.isTargetRow ? formatTargetPercent(value) : (hasValue ? formatPercent(value) : '—'),
        tone: resolveYieldCellTone({ value, target, usingFallbackValue: false }),
      }
    }),
  }))
})

// 两张 FPY/PY 明细表：列数变化后重新量一次「是否溢出」（容器尺寸变化由 ResizeObserver 覆盖）。
watch(
  [stationQualityColumns, generalYieldViewport, hmiYieldViewport],
  () => {
    generalYieldScroll.measure()
    hmiYieldScroll.measure()
  },
  { immediate: true, flush: 'post' },
)
/**
 * 示例客户客户标识由门户筛选的“机型”决定，而不是由固定的 HMI 客户入口决定。
 * 预览/全屏查询带有筛选值时优先使用筛选值；没有筛选值时回退到接口返回的实际机型。
 */
const selectedModel = computed(() => {
  const routeModel = props.routeContext.model?.trim()
  if (routeModel) return routeModel
  return props.response.regions.a2.model?.trim() ?? ''
})
/**
 * HMI 机型可多选，筛选值/链接里按逗号拼接（如 `P15,P15R`）。
 * 头部按「、」展示；「示例客户定制模组」标识判断改为**按成员命中**，
 * 否则多选后 `=== '示例客户定制模组'` 判假、logo 会消失。
 */
const selectedModels = computed(() => selectedModel.value
  .split(',')
  .map((value) => value.trim())
  .filter((value, index, values) => value && values.indexOf(value) === index))
const identityInfo = computed(() => ({
  // General reads the current shift even when an old date remains in the URL.
  date: props.presentationVariant === 'demo-hmi'
    ? props.routeContext.date || regions.value.a2.date
    : regions.value.a2.date,
  line: props.routeContext.line || regions.value.a2.lineLabel || regions.value.a2.line,
  model: selectedModels.value.join('、'),
}))
const showCustomerMark = computed(() => selectedModels.value.includes('示例客户定制模组'))
const visibleStaff = computed(() => {
  const matching = regions.value.a4.rows.filter((member) => !member.shift || member.shift === selectedShift.value)
  return matching.length ? matching : regions.value.a4.rows
})
/** 通用线体左侧表格只补空单元格，不改变实际数据和统计口径。 */
const workOrderEmptyRowCount = computed(() => Math.max(0, 4 - regions.value.a3.rows.length))
const visibleHours = computed(() => {
  if (generalHourlyDayStart.value !== null) {
    return hourlyData.value.points.filter((point) => {
      const slot = parseHourMinute(normalizeHourLabel(point.hour))!
      const isDay = (slot.hour * 60 + slot.minute - generalHourlyDayStart.value! + 1440) % 1440 < 720
      return isDay === (selectedShift.value === 'DAY')
    })
  }
  const points = filterHourlyPointsByShift(hourlyData.value.points, selectedShift.value)
  return props.presentationVariant === 'demo-hmi'
    ? sortHmiHourlyPoints(points, selectedShift.value)
    : points
})
const deploymentPointSummary = computed(() => {
  const inspection = props.response.inspection
  const currentScope = isKbn01InspectionForQuery(inspection, props.routeContext)
  const counts = currentScope ? inspection?.counts : null
  return [{
    deployment: counts?.equipmentCount ?? '—',
    required: counts?.inspectedCount ?? '—',
    configured: counts?.reviewedCount ?? '—',
    unconfigured: counts?.completedCount ?? '—',
  }]
})
/** 设备点检汇总表至少保持 1 行，补齐的行逐列留空。 */
const deploymentPointEmptyRowCount = computed(() => Math.max(0, 1 - deploymentPointSummary.value.length))

function toFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function sumNumbers(values: unknown[]): number | null {
  if (values.length === 0) return null
  const numbers = values.map(toFiniteNumber)
  if (!numbers.every((value): value is number => value !== null)) return null
  return numbers.reduce((sum, value) => sum + value, 0)
}

function safeRatioPercent(numerator: unknown, denominator: unknown): number | null {
  const numeratorValue = toFiniteNumber(numerator)
  const denominatorValue = toFiniteNumber(denominator)
  return numeratorValue === null || denominatorValue === null || denominatorValue === 0
    ? null
    : (numeratorValue / denominatorValue) * 100
}

/** Legacy {@code KanBanDetail_D5.js} OutputPersent: floor(output / input * 10000) / 100 */
function csharpHourlyAchievementRate(output: unknown, input: unknown): number | null {
  const outputValue = toFiniteNumber(output)
  const inputValue = toFiniteNumber(input)
  if (outputValue === null || inputValue === null) return null
  if (inputValue === 0) return props.presentationVariant === 'demo-hmi' ? null : 0
  return Math.floor((outputValue / inputValue) * 10_000) / 100
}

const shiftTotals = computed(() => ({
  input: sumNumbers(visibleHours.value.map((point) => point.input)),
  output: sumNumbers(visibleHours.value.map((point) => point.output)),
  target: sumNumbers(visibleHours.value.map((point) => point.target)),
}))
const shiftRate = computed(() => csharpHourlyAchievementRate(shiftTotals.value.output, shiftTotals.value.input))

/**
 * C# **HMI**（`XMKB_ZZ.js`）的「累计达成率」口径：
 *   `Math.floor(累计产出 / TotalTarget * 10000) / 100`（截断 2 位百分数）
 * 其中 `TotalTarget` = 到此刻折算的累计小时目标 = 后端 `a1.currentTarget`。
 *
 * ⚠️ 与 `shiftRate`（产出/投入，= C# 通用 `KanBanDetail_D5.js` 口径）不同：
 *   客户 2026-10-08 裁定线体看板对齐**老系统（HMI）**，故 HMI 面板改用本口径。
 * `a1.currentAchievementRate` 是 0..1 比值，这里换算成百分数并保持 C# 的截断方式。
 */
const hmiAchievementRate = computed(() => {
  const rate = regions.value.a1.currentAchievementRate
  if (typeof rate !== 'number' || !Number.isFinite(rate)) return shiftRate.value
  return Math.floor(rate * 10_000) / 100
})

/**
 * C# **HMI**「平均投入 / 平均产出」的分母 = `totalPlanHours`
 * （到当前时刻「小时目标>0」的小时数，当前小时按分钟折算，见 `a1.planHourCount`）。
 * 组件未下发该值时回退到可见小时数，避免整列变空。
 */
const hmiAverageDenominator = computed<number | null>(() => {
  const planned = regions.value.a1.planHourCount
  if (typeof planned === 'number' && Number.isFinite(planned) && planned > 0) return planned
  return visibleHours.value.length > 0 ? visibleHours.value.length : null
})

function formatNumber(value: unknown): string {
  const numeric = toFiniteNumber(value)
  return numeric === null ? '—' : new Intl.NumberFormat('en-US').format(Math.round(numeric))
}

function formatPercent(value: unknown): string {
  const numeric = toFiniteNumber(value)
  return numeric === null ? '—' : `${numeric.toFixed(numeric >= 100 ? 1 : 2)}%`
}

/**
 * 圆环（通用 + HMI）的零值及零目标显示 `0%`，缺失值仍沿用空值占位「—」。
 * 2026-10-28 用户对「线体看板-通用」提出零目标要显示 0%；2026-11-03 对「线体看板-HMI」
 * 提出同一口径（环形图的 0 显示成破折号）。
 */
function formatRingPercent(value: unknown): string {
  return toFiniteNumber(value) === 0 ? '0%' : formatPercent(value)
}

/**
 * 良率**目标**（环形图「目标：」「FPY/PY Target:」与明细表的 FPY目标 / PY目标 行）：
 * 后端没带出目标时**留空** —— 用户 2026-11-03 截图圈出环形图「目标：0%」与工序表
 * 「FPY目标 0.00%」，原话「没有值带出的时候显示空就好了，例如后端没有带出目标值，
 * 显示（目标：）不需要 '-'」「没有目标为空即可」。
 *
 * 目标缺失有两种形态：`null`（快照没有该字段）和 `0`（C# 快照用 0 表示未配置目标，
 * 例如截图里 FAI/COSMETIC1 两个工序），两者都留空；负数按非法值处理，同样留空。
 * 只有真正配置了正目标才显示百分比（小数位沿用 `formatPercent` 原规则）。
 */
function formatTargetPercent(value: unknown): string {
  const numeric = toFiniteNumber(value)
  return numeric === null || numeric <= 0 ? '' : formatPercent(numeric)
}

function formatRepairNumber(value: unknown): string {
  const numeric = toFiniteNumber(value)
  return numeric === null ? '' : formatNumber(numeric)
}

function formatRepairPercent(value: unknown): string {
  const numeric = toFiniteNumber(value)
  if (numeric === null) return ''
  return numeric === 0 ? '0%' : `${numeric.toFixed(2)}%`
}

function formatSignedNumber(value: unknown): string {
  const numeric = toFiniteNumber(value)
  return numeric === null ? '—' : `${numeric >= 0 ? '+' : ''}${formatNumber(numeric)}`
}

/**
 * 0929「线体看板-通用」#3：总差异 / 当前差异为**负数**时用红色（`.bad`），
 * 其余（含 0 与正数）用绿色（`.good`）。
 *
 * 之所以传原始数值而不是格式化后的字符串：格式化结果是 `+92` / `-144`，
 * 用 startsWith('-') 解析会把 `—`（无值）误判；这里复用 `toFiniteNumber` 语义，
 * 无值时不着红（保持绿色，与原型一致）。
 */
function differenceTone(value: unknown): 'bad' | 'good' {
  const numeric = toFiniteNumber(value)
  return numeric !== null && numeric < 0 ? 'bad' : 'good'
}

function hasFiniteNumber(value: unknown): boolean {
  return toFiniteNumber(value) !== null
}

/**
 * HMI 侧 A8「FPY/PY 明细」判色（渲染为 `.below-target`）：实际 < 目标才变红，
 * 高于/**等于**目标不变色。与通用侧 `yieldTable.ts` 的 `resolveYieldCellTone()`
 * **规则相同、类名不同**（通用侧用 `.bad`，色值 #ff3f37；HMI 用 `.below-target`，色值 #ea4431）。
 *
 * 说明：通用侧原先还有一个 `statusClass()`（实际 ≥ 目标为 `good`），
 * 2026-09-28 起通用侧改走 `resolveYieldCellTone()`（它同时负责「不得透出静态兜底色」），
 * `statusClass()` 已无调用方，故删除。
 */
function belowTargetClass(value: unknown, target: unknown): string {
  const numeric = toFiniteNumber(value)
  const targetValue = toFiniteNumber(target)
  return numeric !== null && targetValue !== null && numeric < targetValue ? 'below-target' : ''
}

/**
 * 深色看板背景上的柱状/折线数值标签。
 *
 * #8 / #9（用户裁定 2026-09-23）：数值颜色回到原型的「标签跟随所属系列颜色」——
 * 原型实测 HMI 每小时产出与主要工站图的投入标签为橙色、产出标签为蓝色，即与柱色一致。
 * 描边保留（远距离下同色文字仍需要深色包边才不糊）。
 */
function createChartValueLabel(
  fontSize = 14,
  options: {
    hideZero?: boolean
    position?: 'top' | 'inside' | 'insideTop'
    distance?: number
    color?: string
  } = {},
) {
  return {
    show: true,
    position: options.position ?? ('top' as const),
    // 默认对齐 ECharts 的 distance: 5，仅显式传入时才拉开与柱顶的距离。
    distance: options.distance ?? 5,
    color: options.color ?? '#ffffff',
    fontSize,
    fontWeight: 700 as const,
    textBorderColor: 'rgba(2, 10, 24, 0.92)',
    textBorderWidth: 2,
    formatter: (params: { value: unknown }) => {
      const numeric = toFiniteNumber(params.value)
      if (numeric === null) return ''
      if (options.hideZero && numeric === 0) return ''
      return formatNumber(numeric)
    },
  }
}

/**
 * 每小时间槽的「小时 + 分钟」解析。
 *
 * R5 / R40（复核失败）根因：横轴数据来自 `regions.a7.points[].hour`，而它是
 * `smtProduction.ts` 里 `displayText(row.hourSlot)` 的直传值。对测试后端
 * （192.0.2.11:8080）实测 `hourlyTrend.rows[].hourSlot` 的真实形状是
 * **点分隔**的 `H.MM.SS` / `H.MMSS`：
 *   "20.00.00"、"8.00.00"、"0.00.00"、"20.100"、"19.500"、"20.200"。
 * 旧实现只认冒号（"08:00"）与纯数字（"800"/"0800"），点分隔样本落到
 * `return raw`，横轴原样显示 "20.00.00" —— 这就是「时间段格式异常」。
 *
 * 统一点分隔的解析口径：第一个点之前是小时，点之后的前两位是分钟
 * （末段是 "MMSS"，"00"/"100"/"500" 都取前两位即 00/10/50）。
 */
function parseHourMinute(raw: string): { hour: number; minute: number } | null {
  // 1) 点分隔（后端实测）："20.00.00" / "8.00.00" / "20.100" / "19.500"。
  const dotted = raw.match(/^(\d{1,2})\.(\d{1,4})(?:\.(\d{1,2}))?$/)
  if (dotted) {
    return { hour: Number(dotted[1]), minute: Number(dotted[2].slice(0, 2).padEnd(2, '0')) }
  }
  // 2) 冒号分隔："08:00" / "08:00:00" / "08:00:00.000"，允许带时区后缀（"08:00+08:00"）。
  const colon = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/)
  if (colon) return { hour: Number(colon[1]), minute: Number(colon[2]) }
  // 3) "0800:00" —— 冒号前是紧凑 HHMM，冒号后是秒。
  const compactColon = raw.match(/^(\d{3,4}):(\d{1,2})$/)
  if (compactColon) {
    const compact = compactColon[1].padStart(4, '0')
    return { hour: Number(compact.slice(0, 2)), minute: Number(compact.slice(2)) }
  }
  // 4) 日期时间："2026-08-13T08:00:00+08:00" / "2026-08-13 08:00:00"。
  const dateTime = raw.match(/[T\s](\d{1,2}):(\d{2})/)
  if (dateTime) return { hour: Number(dateTime[1]), minute: Number(dateTime[2]) }
  // 5) 中文："8时" / "8时30分" / "08点"。
  const cjk = raw.match(/^(\d{1,2})\s*[时点](?:\s*(\d{1,2})\s*分?)?/)
  if (cjk) return { hour: Number(cjk[1]), minute: cjk[2] ? Number(cjk[2]) : 0 }
  // 6) 纯数字：1~2 位是小时，3~4 位是 HHMM，5~6 位是 HHMMSS。
  const digits = raw.match(/^\d{1,6}$/)
  if (digits) {
    const text = digits[0]
    if (text.length <= 2) return { hour: Number(text), minute: 0 }
    const compact = text.padStart(text.length <= 4 ? 4 : 6, '0')
    return { hour: Number(compact.slice(0, 2)), minute: Number(compact.slice(2, 4)) }
  }
  // 7) 时间戳：10 位秒 / 13 位毫秒。年份须落在合理区间，
  //    避免把 "20260813"（shiftDay）之类的日期串误判成时间戳。
  const epoch = raw.match(/^\d{10}$|^\d{13}$/)
  if (epoch) {
    const numeric = Number(raw)
    const date = new Date(raw.length === 13 ? numeric : numeric * 1000)
    const year = date.getFullYear()
    if (Number.isFinite(year) && year >= 2000 && year <= 2100) {
      return { hour: date.getHours(), minute: date.getMinutes() }
    }
  }
  return null
}

/**
 * 每小时产出横轴时间标签：统一按 "HH:MM" 展示（800、0800 视为 8 点 00 分）。
 * 无法识别的值原样返回，标签不会变空。
 */
function normalizeHourLabel(value: unknown): string {
  const raw =
    typeof value === 'number' && Number.isFinite(value)
      ? String(value)
      : typeof value === 'string'
        ? value.trim()
        : ''
  if (!raw) return raw

  const parsed = parseHourMinute(raw)
  if (!parsed) return raw
  if (parsed.hour > 23 || parsed.minute > 59) return raw
  return `${String(parsed.hour).padStart(2, '0')}:${String(parsed.minute).padStart(2, '0')}`
}

/** Order HMI slots by clock time; night shifts run from evening through the next morning. */
function sortHmiHourlyPoints(points: SmtHourlyOutputPoint[], shift: SmtShiftCode): SmtHourlyOutputPoint[] {
  return points.map((point, index) => {
    const label = normalizeHourLabel(point.hour)
    const match = label.match(/^(\d{2}):(\d{2})$/)
    let minutes = match && Number(match[1]) < 24 && Number(match[2]) < 60
      ? Number(match[1]) * 60 + Number(match[2])
      : Number.POSITIVE_INFINITY
    // Split at noon, away from the variable MES shift boundaries (07:50/08:10/08:20).
    if (shift === 'NIGHT' && minutes < 12 * 60) minutes += 24 * 60
    return { point, minutes, index }
  }).sort((left, right) => left.minutes - right.minutes || left.index - right.index)
    .map(({ point }) => point)
}

/**
 * 仅完整、连续的 24 个小时时段才拆为两班，避免把 7:50 等单班首柱裁掉。
 * 起点来自接口 TPSEQ 顺序，不写死 08:00，也不按有无产出裁剪未来时段。
 * 部分/缺失/异常时段无法确定班次边界时保留原来的声明班次规则。
 */
function resolveFullDayHourlyStart(points: SmtHourlyOutputPoint[]): number | null {
  if (points.length !== 24) return null
  const minutes = points.map((point) => {
    const label = normalizeHourLabel(point.hour)
    const slot = /^(\d{2}):(\d{2})$/.test(label) ? parseHourMinute(label) : null
    return slot && slot.hour < 24 && slot.minute < 60 ? slot.hour * 60 + slot.minute : null
  })
  const start = minutes[0]
  if (start === null || start === undefined) return null
  if (!minutes.every((minute, index) => minute === (start + index * 60) % 1440)) return null
  return start < 720 ? start : start - 720
}

/**
 * 每小时投入/产出图的纵轴按柱状数据峰值自适应。
 *
 * 旧口径固定至少 500，低产能线体（例如峰值约 100）只能占图高的很小一段；
 * 这里按峰值预留约 5% 顶部空间，并从易读刻度中选择每格间隔，保证柱体充分铺开。
 *
 * 2026-10-23 补强（用户：「产能低时柱状图高度没有等比例放大」—— 低产能正是出问题的场景）：
 * 投入/产出是**件数**，原实现在峰值很小时会给出 2.5 / 0.8 这种小数刻度（峰值 8 → 0,2.5,5,7.5,10）。
 * 现在步长一律取 ≥1 的整数，上界取「步长的整数倍且 ≥ 峰值×1.05」的最小值：
 *   峰值 108 → 120（间隔 30）；峰值 8 → 9（间隔 3）；峰值 3 → 4（间隔 1）；峰值 375 → 400（间隔 100）。
 * 大产能线体的结果与旧实现一致（原本就是 4 格整数刻度）。
 *
 * 峰值的**口径**（投入/产出，还是把目标也算进来）不在这里定，由调用方 `hourlyAxisPeak` 给出 ——
 * 现口径是 max(投入, 产出, 目标)，保证目标虚线永远落在绘图区内。
 */
function resolveHourlyAxisTicks(peak: number): { max: number; interval: number } {
  if (!Number.isFinite(peak) || peak <= 0) return { max: 100, interval: 20 }
  const desiredTop = peak * 1.05
  const rawInterval = desiredTop / 4
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawInterval)))
  const normalized = rawInterval / magnitude
  const niceStep = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((value) => value >= normalized) ?? 10
  const scaledStep = niceStep * magnitude
  // 件数轴：步长不得小于 1，且必须是整数（0.8 一档的「件」没有意义）。
  const interval = scaledStep < 1 ? 1 : Math.ceil(scaledStep)
  const intervals = Math.max(1, Math.ceil(desiredTop / interval))
  return { max: interval * intervals, interval }
}

/**
 * 纵轴标尺的峰值：**投入 / 产出 / 目标** 三者取最大。
 *
 * 用户 2026-10-23 二次裁定：「改成按 max(投入/产出峰值, 目标峰值)」。
 * 只取投入/产出时，目标偏高（例如新线体目标 500、实际才 108）目标虚线会被算到绘图区之外
 * （实测 y ≈ −468，直接跑出画布）；把目标并进峰值后，标尺一定盖得住目标线。
 * 代价：目标明显高于实际产能的时段柱子会短一些 —— 这是用户明确选择的取舍。
 */
const hourlyAxisPeak = computed(() =>
  visibleHours.value.reduce((peak, point) => {
    const input = toFiniteNumber(point.input) ?? 0
    const output = toFiniteNumber(point.output) ?? 0
    const target = toFiniteNumber(point.target) ?? 0
    return Math.max(peak, input, output, target)
  }, 0),
)
const hourlyAxisTicks = computed(() => resolveHourlyAxisTicks(hourlyAxisPeak.value))

const hourlyOption = computed<EChartsOptionType>(() => ({
  animation: false,
  color: ['#117cff', '#f0a400', '#48e14c'],
  grid: { left: 64, right: 30, top: 72, bottom: 48 },
  // #13：深色盘底上图表文字统一用白色（与 HMI 侧同口径），远距离辨识度更高。
  legend: { top: 12, textStyle: { color: '#ffffff', fontSize: 16 }, itemWidth: 16, itemHeight: 10 },
  tooltip: {
    trigger: 'axis',
    backgroundColor: 'rgba(3, 16, 36, .96)',
    borderColor: '#0876be',
    textStyle: { color: '#fff' },
  },
  xAxis: {
    type: 'category',
    data: visibleHours.value.map((item) => item.hour),
    axisLine: { lineStyle: { color: '#1a5d8e' } },
    axisLabel: {
      color: '#ffffff',
      fontSize: 15,
      formatter: (value: unknown) => normalizeHourLabel(value),
    },
  },
  yAxis: {
    type: 'value',
    // 上界和步长一起显式给出：只给上界时 ECharts 会按 4 等分自己拆（峰值 8 → 0/2.25/4.5/6.75/9 的小数刻度）。
    // 峰值取 max(投入, 产出, 目标)，目标偏高时标尺也盖得住目标折线。
    max: hourlyAxisTicks.value.max,
    interval: hourlyAxisTicks.value.interval,
    splitLine: { lineStyle: { color: 'rgba(22, 115, 175, .28)', type: 'dashed' } },
    axisLabel: { color: '#ffffff', fontSize: 14 },
  },
  series: [
    {
      name: '投入',
      type: 'bar',
      // 百分比宽度随小时数量和绘图区宽度伸缩，避免少量小时仍挤成固定窄柱。
      barWidth: '18%',
      barMaxWidth: 48,
      // 保留投入/产出组内间距和标签错位，柱宽随类目带宽变化。
      barGap: '80%',
      barCategoryGap: '35%',
      label: createChartValueLabel(14, { hideZero: true, position: 'top', distance: 8, color: '#117cff' }),
      data: visibleHours.value.map((item) => toFiniteNumber(item.input)),
      itemStyle: { borderRadius: [2, 2, 0, 0] },
    },
    {
      name: '产出',
      type: 'bar',
      barWidth: '18%',
      barMaxWidth: 48,
      barGap: '80%',
      barCategoryGap: '35%',
      // #5：与投入的标签再做纵向错位（贴柱顶 vs 抬高一档），两柱等高时数值也不会并排粘连。
      // 0929 #4：产出柱由青色改为黄色（#f0a400），与下方「主要工站产能达成」的产出数颜色一致。
      label: createChartValueLabel(14, { hideZero: true, position: 'top', distance: 22, color: '#f0a400' }),
      data: visibleHours.value.map((item) => toFiniteNumber(item.output)),
      itemStyle: { borderRadius: [2, 2, 0, 0] },
    },
    {
      name: '目标值',
      type: 'line',
      data: visibleHours.value.map((item) => toFiniteNumber(item.target)),
      // 0929「线体看板-通用」#4：目标折线改为绿色虚线（与 HMI 侧同口径）。
      symbol: 'none',
      lineStyle: { color: '#48e14c', width: 2, type: 'dashed' },
      label: { show: false },
      z: 4,
    },
  ],
}))

const stationChartRows = computed(() => {
  if (props.apiMode && props.presentationVariant !== 'demo-hmi') {
    return (processData.value.capacityRows ?? processData.value.rows)
      .filter((row) => displayText(row.station))
  }
  const sourceRows = yieldOrderedA8Rows.value.filter((row) => displayText(row.station))
  if (props.apiMode) {
    return sourceRows
  }
  const variant = props.response.context.profile.a6 === 'WIP' ? 'WIP' : 'STAFF'
  const definitions = SMT_STATION_CHART_DATASETS[variant]
  // 每屏 8 站由滚动组件控制；Mock 保留全部工站，数据不足时才补齐演示站位。
  return Array.from({ length: Math.max(sourceRows.length, SMT_STATION_CHART_COUNT) }, (_, index) => {
    const source = sourceRows[index]
    if (source) return source

    const definition = definitions[index]
    const capacityTarget = props.response.baseline.hourlyStd
    const fpyTarget = props.response.baseline.yieldBase - 0.2
    const pyTarget = props.response.baseline.finalYieldBase - 0.1
    return {
      station: definition?.station ?? `工站${index + 1}`,
      capacityTarget,
      capacityActual: Math.round(capacityTarget * (definition?.capacityRatio ?? 1)),
      fpyTarget: Number(fpyTarget.toFixed(2)),
      fpy: Number((props.response.baseline.yieldBase + (definition?.fpyOffset ?? 0)).toFixed(2)),
      pyTarget: Number(pyTarget.toFixed(2)),
      finalYield: Number((props.response.baseline.finalYieldBase + (definition?.finalYieldOffset ?? 0)).toFixed(2)),
    }
  })
})

const hmiStationChartRows = computed(() =>
  yieldOrderedA8Rows.value.filter((row) => displayText(row.station)),
)

const hmiStationChartHost = ref<HTMLElement | null>(null)
const hmiStationPlotWidth = ref(0)
let hmiStationChartObserver: ResizeObserver | undefined
watch(hmiStationChartHost, (host) => {
  hmiStationChartObserver?.disconnect()
  if (!host) return
  const measure = () => {
    // 与图表的固定轴栏 68px、右留白 30px 对齐；使用布局像素，避免大屏缩放影响。
    hmiStationPlotWidth.value = Math.max(0, host.clientWidth - 68 - 30)
  }
  measure()
  hmiStationChartObserver = new ResizeObserver(measure)
  hmiStationChartObserver.observe(host)
}, { flush: 'post' })
onUnmounted(() => hmiStationChartObserver?.disconnect())

/**
 * 0929「线体看板-通用」#4：横坐标改为**水平展示**（不再斜排）。
 *
 * 指标名放不下时由 `overflow: 'truncate'` 截断，完整名称通过图表
 * `tooltip.trigger: 'axis'` 悬浮展示（悬停任一柱即可看到工序全名）。
 * 此前 `rotate: 32` 在 8 个工序时把标签斜排，用户明确要求不要斜着展示。
 */
function stationAxisLabelOption(count: number) {
  return {
    // #13：图表文字改白（深色盘底）。
    color: '#ffffff',
    fontSize: count > 8 ? 12 : 14,
    interval: 0,
    rotate: 0,
    hideOverlap: false,
    overflow: 'truncate' as const,
    width: 96,
  }
}

function stationAxisLabelOptionHmi() {
  return {
    // #25：工序轴标签使用白色，与深色盘底对比更强。
    color: '#ffffff',
    // 每屏最多 8 个工序；超出时画布撑宽，标签仍按每屏槽位分配空间。
    fontSize: 14,
    interval: 0,
    rotate: 0,
    hideOverlap: false,
    overflow: 'truncate' as const,
    width: Math.max(1, Math.min(110, hmiStationPlotWidth.value / Math.max(1, Math.min(SMT_STATION_CHART_COUNT, hmiStationChartRows.value.length)) - 8)),
  }
}

const stationOption = computed<EChartsOptionType>(() => {
  const rows = stationChartRows.value
  /*
   * 「主要工站产能达成」（通用）的滚动方式（用户 2026-10-21）：
   *   「滚动条左右拖动时是将显示不全的图表柱图拖动出来，不是要做成范围滚动条，
   *     需要实现的效果类似 CSS `overflow:auto` 的那种滚动条，Y 轴需要始终保持在当前位置
   *     （可以参考线体看板 HMI 的主要工站产能达成及良率达成）」。
   *
   * 旧实现是 ECharts `dataZoom` 滑块（范围滚动条：锁 8 个工序的**数据窗口**，
   *   拖动时横轴重排、与 Y 轴同画布，视觉上不是浏览器滚动条）——本版删除。
   * 现在：本 option 只描述「全部工站」的一整张画布（`dataZoom` 恒为空数组），
   *   撑宽、平移视口、左侧固定 Y 轴、底部自绘滚动条统一由 `HorizontalScrollingChart` 负责
   *   （与 HMI 侧同一组件）。`grid` 内边距也由该组件按 `axisWidth / gridTop / gridBottom` 覆盖，
   *   这里不再重复声明，免得两处口径打架。
   * 图例同样移到该组件的固定层（ECharts 图例在超宽画布里会跟着横向滚走），
   *   色值仍以本 option 的 `color` 为唯一真源，由 `stationLegendItems` 派生。
   */
  return {
    animation: false,
    color: ['#117cff', '#f0a400'],
    tooltip: {
      trigger: 'axis',
      backgroundColor: '#0f2a45',
      borderColor: '#1a5d8e',
      textStyle: { color: '#e1ebf5' },
    },
    xAxis: {
      type: 'category',
      data: rows.map((row) => row.station),
      axisLine: { lineStyle: { color: '#1a5d8e' } },
      axisLabel: stationAxisLabelOption(rows.length),
    },
    yAxis: {
      type: 'value',
      axisLabel: { color: '#ffffff', fontSize: 14 },
      splitLine: { lineStyle: { color: 'rgba(22, 115, 175, .28)', type: 'dashed' } },
    },
    series: [
      {
        name: '投入数',
        type: 'bar',
        // 工站数量少于一屏时按实际类目宽度铺开，超过一屏仍由外层原生滚动。
        barWidth: '20%',
        barMaxWidth: 64,
        // 保留两柱相对间距，数值标签继续分布在柱内与柱顶。
        barGap: '120%',
        barCategoryGap: '30%',
        // R39：投入数落在柱体上（inside），文字用白色与蓝色柱体拉开对比。
        label: createChartValueLabel(13, { position: 'inside', color: '#ffffff' }),
        data: rows.map((row) => toFiniteNumber(row.capacityTarget)),
      },
      {
        name: '产出数',
        type: 'bar',
        barWidth: '20%',
        barMaxWidth: 64,
        barGap: '120%',
        barCategoryGap: '30%',
        // R39：产出数放柱顶。
        label: createChartValueLabel(13, { position: 'top', distance: 6, color: '#f0a400' }),
        data: rows.map((row) => toFiniteNumber(row.capacityActual)),
      },
    ],
  }
})

/**
 * 「主要工站产能达成」（通用）的固定图例。
 *
 * 名称/颜色都从 `stationOption` 的 `series[].name` + `color[]` 派生，避免图例文案或色值
 * 和柱体两处各写一份而漂移 —— 图例项的名称必须与系列名**逐字相同**，点击才能真正隐藏该系列。
 */
const stationLegendItems = computed(() => {
  const option = stationOption.value
  const colors = Array.isArray(option.color) ? option.color : []
  const series = Array.isArray(option.series) ? option.series : []
  return series.map((item, index) => {
    const record = item as { name?: unknown }
    return { name: String(record.name ?? ''), color: String(colors[index] ?? '#ffffff') }
  })
})

const hmiHourlyOption = computed<EChartsOptionType>(() => ({
  animation: false,
  color: ['#ff7600', '#0b91cf', '#48e14c'],
  // 为“投入 / 产出 / 目标”图例保留稳定的下方安全区，避免横轴与指标名贴近下一块面板。
  grid: { left: 62, right: 26, top: 70, bottom: 60 },
  legend: {
    bottom: 8,
    // #25：深色底上统一使用白色文字，远距离辨识度更高。
    textStyle: { color: '#ffffff', fontSize: 16 },
    itemWidth: 18,
    itemHeight: 10,
  },
  tooltip: {
    trigger: 'axis',
    backgroundColor: '#29324e',
    borderColor: '#77819a',
    textStyle: { color: '#fff' },
  },
  xAxis: {
    type: 'category',
    data: visibleHours.value.map((item) => item.hour),
    axisLine: { lineStyle: { color: '#aab3c5' } },
    axisLabel: {
      color: '#ffffff',
      fontSize: 15,
      formatter: (value: unknown) => normalizeHourLabel(value),
    },
  },
  yAxis: {
    type: 'value',
    /*
     * 用户 2026-10-23（组装生产达成看板截图）：「投入、产出柱状产能低时，柱状图高度没有
     * 等比例放大，影响美观；可以根据【投入、产出】峰值调整高度标尺值」。
     *
     * 改前是 `Math.ceil(Math.max(value.max, 500) / 100) * 100` —— **固定 500 的下限**：
     * 截图里当班峰值只有 108，纵轴照样画到 500，柱子只占图高 1/5 出头，和「主要工站产能达成」
     * 那张（0~120 自适应）并排看着像没数据。
     *
     * 现在与「线体看板-通用」的 `hourlyOption` 吃同一份 `resolveHourlyAxisTicks(峰值)`：
     *   峰值 108 → 0~120（柱高 90%）；峰值 8 → 0~9 间隔 3；峰值 375 → 0~400。
     * 峰值口径 = **max(投入, 产出, 目标)**（用户 2026-10-23 二次裁定）：目标虚线的数值必须落在
     * 绘图区内，否则会被算到画布外看不出目标。目标明显高于实际产能时柱子会相应变短，属已知取舍。
     */
    max: hourlyAxisTicks.value.max,
    // 步长与上界配套下发，低产能时也是整数刻度（峰值 8 → 0/3/6/9）。
    interval: hourlyAxisTicks.value.interval,
    axisLine: { show: true, lineStyle: { color: '#aab3c5' } },
    axisLabel: { color: '#ffffff', fontSize: 14 },
    splitLine: { lineStyle: { color: 'rgba(183, 194, 211, .28)', type: 'dashed' } },
  },
  series: [
    {
      name: '投入',
      type: 'bar',
      /*
       * R69（2026-09-29 用户三项 #1）：「投入和产出两个柱子要靠近，要比和下一个时间的柱子近，
       * 两个时间的距离应该是投入和产出的距离 2 倍」。
       *
       * 改前（R8/R9）想让两根柱「拉开」：柱宽 18px + `barGap 150%` + `barCategoryGap 35%` ——
       * 实测组内 27px / 组间 30px（**比值 1.11，几乎一样宽**），正是用户看到的「投入产出跟别的时点一样远」。
       *
       * 现在把柱宽改成**格宽百分比**（`20%`）并把 `barGap` 收到 `100%`，于是：
       *   组内间距 = 20% 格宽，组间距 = 格宽 − (2×20% + 20%) = **40% 格宽 = 组内的 2 倍**（12 个时点实测 18.6 / 37.2）。
       *
       * ⚠️ 为什么不能用固定 px 柱宽：本图的**可视小时数随当前时间增长**（8→22 点，最多 15 个格），
       *   格宽会变，而「组间距 = 格宽 − 柱组宽」，固定 px 时比值必然漂移
       *   （实测 12 格时 18px+106% 也才 1.99，15 格时掉到 ~1.4）。百分比是相对**格宽**的，比值在任何小时数下恒等于 2。
       * ⚠️ 实测（本轮探针，`barCategoryGap` 取 30% / 40% / 60% 量出的组间距完全相同）：**本图里
       *   `barCategoryGap` 不生效**，真正决定组间距的是「格宽 − 柱组宽」。它保留原值只为少改一处（不影响几何）。
       */
      barWidth: '20%',
      barGap: '100%',
      barCategoryGap: '35%',
      label: createChartValueLabel(14, { hideZero: true, position: 'top', distance: 8, color: '#ff7600' }),
      data: visibleHours.value.map((item) => toFiniteNumber(item.input)),
    },
    {
      name: '产出',
      type: 'bar',
      barWidth: '20%',
      barGap: '100%',
      barCategoryGap: '35%',
      // R9：与投入的标签再做位置差异化（贴柱顶 vs 抬高一档），
      // R69：两柱中心距由 45px 收到 37.2px（组内 18.6 → 标签更近），
      // 因此把「抬高一档」从 22px 加到 26px，保持两个 4 位数标签的纵向错位 ≥ 18px，不会并排粘连。
      label: createChartValueLabel(14, { hideZero: true, position: 'top', distance: 26, color: '#0b91cf' }),
      data: visibleHours.value.map((item) => toFiniteNumber(item.output)),
    },
    {
      name: '目标',
      type: 'line',
      data: visibleHours.value.map((item) => toFiniteNumber(item.target)),
      symbol: 'none',
      lineStyle: { color: '#48e14c', width: 2, type: 'dashed' },
      // #3 / #9：原型的目标线不标注数值（绿色数值会与柱顶的橙/蓝数值挤在同一高度），
      // 只保留虚线本身，数值由 tooltip 提供。
      label: { show: false },
      z: 4,
    },
  ],
}))

const hmiStationOption = computed<EChartsOptionType>(() => {
  const rows = hmiStationChartRows.value
  return {
    animation: false,
    color: ['#ff7600', '#0b91cf'],
    grid: {
      left: 68,
      right: 30,
      top: 66,
      bottom: 46,
    },
    tooltip: {
      trigger: 'axis',
      backgroundColor: '#29324e',
      borderColor: '#77819a',
      textStyle: { color: '#fff' },
    },
    xAxis: {
      type: 'category',
      data: rows.map((row) => row.station),
      axisLine: { lineStyle: { color: '#ffffff', width: 1, opacity: 1 } },
      axisLabel: stationAxisLabelOptionHmi(),
    },
    yAxis: {
      type: 'value',
      axisLine: { show: true, lineStyle: { color: '#ffffff', width: 1, opacity: 1 } },
      // #25：坐标轴文字统一为白色。
      axisLabel: { color: '#ffffff', fontSize: 14 },
      splitLine: { lineStyle: { color: 'rgba(183, 194, 211, .28)', type: 'dashed' } },
    },
    series: [
      {
        name: '目标值',
        type: 'bar',
        // 柱宽按每屏工序槽位缩放，少量工序时限制最大宽度。
        barWidth: '26%',
        barMaxWidth: 48,
        barGap: '70%',
        // R3：指标值标签统一放到柱状图顶部（与原型 18 一致），不再「一个柱体内一个柱顶」。
        label: createChartValueLabel(13, { position: 'top', distance: 6, color: '#ff7600' }),
        data: rows.map((row) => toFiniteNumber(row.capacityTarget)),
      },
      {
        name: '实际产出',
        type: 'bar',
        barWidth: '26%',
        barMaxWidth: 48,
        barGap: '70%',
        label: createChartValueLabel(13, { position: 'top', distance: 22, color: '#0b91cf' }),
        data: rows.map((row) => toFiniteNumber(row.capacityActual)),
      },
    ],
  }
})

// 每个渲染实例保留少量圆环配置；BaseChart 在交给 ECharts 前深拷贝，不改动共享配置。
const emptyRingOption: EChartsOptionType = { animation: false, series: [{ type: 'pie', data: [] }] }
const ringOptionCache: Array<{ value: number; accent: string; option: EChartsOptionType }> = []

function ringOption(value: unknown, accent = '#1685ff'): EChartsOptionType {
  const numeric = toFiniteNumber(value)
  if (numeric === null) {
    return emptyRingOption
  }
  const ringValue = Math.max(0, Math.min(100, numeric))
  const cached = ringOptionCache.find((entry) => entry.value === ringValue && entry.accent === accent)
  if (cached) return cached.option
  const option: EChartsOptionType = {
    animation: false,
    series: [
      {
        type: 'pie',
        // 半径占比与「环内数值字号」共用同一组常量：字号按内圈直径换算（见 ringValueFontFit.ts），
        // 调环宽时两边一起走，不会出现「改了半径、字号没跟上」的错位。
        radius: [`${RING_INNER_RADIUS_PERCENT}%`, `${RING_OUTER_RADIUS_PERCENT}%`],
        center: ['50%', '50%'],
        silent: true,
        label: { show: false },
        data: [
          { value: ringValue, itemStyle: { color: accent } },
          { value: 100 - ringValue, itemStyle: { color: '#12304e' } },
        ],
      },
    ],
  }
  ringOptionCache.push({ value: ringValue, accent, option })
  if (ringOptionCache.length > 8) ringOptionCache.shift()
  return option
}

// 两个指标 × 两种布局，每槽只保留最近读数，时钟或其他面板更新时复用引用。
const environmentGaugeOptionCache = new Map<string, { value: number | null; option: EChartsOptionType }>()

function environmentGaugeOption(
  value: number | null,
  type: EnvironmentMetric,
  layout: EnvironmentGaugeLayout = 'default',
): EChartsOptionType {
  const key = `${type}:${layout}`
  const cached = environmentGaugeOptionCache.get(key)
  if (cached && Object.is(cached.value, value)) return cached.option
  const option = buildEnvironmentGaugeOption(value, type, layout)
  environmentGaugeOptionCache.set(key, { value, option })
  return option
}

/**
 * R76（线体看板 #1）：「不良现象」名被卡片宽度截断后，悬浮给出完整内容。
 *
 * 两块线体看板（HMI / 通用）共用这一套：HMI 侧名称列 2K 实测 256px / 通用侧 360px，都会截断。
 * 通用侧改前是原生 `:title="row.name"`，已换成同款浮层（避免两套浮层同时出）。
 *
 * 为什么不用原生 `title`：本页现有的另一批 `title`（工单行 / ESD 名称 / 工序表头）是**浏览器自带**浮层，
 * 字号小、有 ~1s 延迟、样式不可控；而用户明确要求「tooltips 样式和本页面的其他 tooltips 统一」——
 * 有样式的那一族是图内 ECharts tooltip（HMI 侧为 `#29324e` 底 / `#77819a` 边框 / 白字），浮层照这一族做。
 *
 * 为什么必须 Teleport：`.hmi-top3-card` / `.top3-card` 都在 `overflow: hidden` 的卡片里，
 * 卡片内绝对定位的浮层会被剪掉；而被截断的名字往往比名称列更宽。
 * 所以浮层挂到 `body` 上 + `position: fixed`，用**视口**坐标定位（`getBoundingClientRect` 同坐标系）。
 * ⚠️ 全屏（Fullscreen API）下 `body` 里的节点不渲染，必须改挂到全屏元素内 ——
 *    见 `syncDefectNameTooltipTarget`。
 */
interface DefectNameTooltipState {
  text: string
  left: number
  top: number
  /**
   * 看板画布的缩放比（见 `placeDefectNameTooltip`）—— 浮层挂在 `body` 上，得自己跟上画布缩放。
   * 两块线体看板都走 `ScreenLayout` 的固定画布 + `transform: scale()`。
   */
  scale: number
  /** 宽度上限（浮层自己的坐标系，= CSS 像素 / `scale`）。 */
  maxWidth: number
}
const defectNameTooltip = ref<DefectNameTooltipState | null>(null)
const defectNameTooltipTarget = ref<string | HTMLElement>('body')
/**
 * 浮层的字号 / 内边距 / 最大宽度 —— **必须与 `.defect-name-tooltip` 的 CSS 同值**：
 * 定位要按估算尺寸把浮层夹回视口内，两处不一就会贴边或出屏。
 */
const DEFECT_TOOLTIP_FONT_SIZE = 20
const DEFECT_TOOLTIP_PADDING_X = 10
const DEFECT_TOOLTIP_PADDING_Y = 4
const DEFECT_TOOLTIP_BORDER = 1
const DEFECT_TOOLTIP_LINE_HEIGHT = 1.35
const DEFECT_TOOLTIP_MAX_WIDTH = 520
const DEFECT_TOOLTIP_MARGIN = 8
const DEFECT_TOOLTIP_GAP = 6
let defectTooltipMeasureCanvas: HTMLCanvasElement | null = null

/** 实测一行文字的像素宽（与浮层同字体同字号）—— 用于估算浮层尺寸。 */
const measureDefectTooltipText = (text: string): number => {
  if (typeof document === 'undefined') return text.length * DEFECT_TOOLTIP_FONT_SIZE
  if (!defectTooltipMeasureCanvas) defectTooltipMeasureCanvas = document.createElement('canvas')
  const context = defectTooltipMeasureCanvas.getContext('2d')
  if (!context) return text.length * DEFECT_TOOLTIP_FONT_SIZE
  context.font = `${DEFECT_TOOLTIP_FONT_SIZE}px 'Microsoft YaHei', 'PingFang SC', sans-serif`
  return context.measureText(text).width
}

/** 全屏时把浮层挂到全屏元素内（`body` 里的节点在 Fullscreen API 下不会被渲染）。 */
const syncDefectNameTooltipTarget = (): void => {
  const fullscreenDocument = document as Document & { webkitFullscreenElement?: Element | null }
  const fullscreenElement = fullscreenDocument.fullscreenElement ?? fullscreenDocument.webkitFullscreenElement
  defectNameTooltipTarget.value = fullscreenElement instanceof HTMLElement ? fullscreenElement : 'body'
}

/**
 * 悬浮定位：优先放在名称行上方（不遮住数量/占比），上方没位置就翻到下方，最后四边夹回视口内。
 * ⚠️ 为什么不用「卡片上沿」当上方边界：通用侧 TOP3 卡片有 `h3` 标题、行高随面板自适应，
 *    按卡片上沿翻到下方会把浮层压在**下一行的名字上**（看着像下一行的名字）；
 *    现在最多只在标题下沿/上一行文字底部重叠 ~10px，而且浮层有边框+阴影，不会被认成行内容。
 *    HMI 侧行距 85px，浮层（高 37 + 间距 6）完全落在行间空白里，两边都不碰。
 *
 * 缩放：本页是 2560×1440 **固定画布 + `transform: scale()`**（`ScreenLayout`，`allowUpscale: true`）：
 * 实测 FHD 下 0.75×、2K 下 1×。ECharts 的 tooltip 画在 canvas 里，**跟着画布一起缩放**；
 * 本浮层挂在 `body` 上（视口像素），若不自己缩放，FHD 上会显得比被解释的名字还大、4K 上又比它小。
 * 所以按名称自己的「视觉宽 / 布局宽」求出缩放比，用 `transform: scale()` 把整块浮层（字、内边距、边框）一起缩放。
 */
const placeDefectNameTooltip = (target: HTMLElement, text: string): void => {
  const rect = target.getBoundingClientRect()
  const scale = target.offsetWidth > 0 ? rect.width / target.offsetWidth : 1
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1
  const textWidth = measureDefectTooltipText(text)
  const chromeWidth = DEFECT_TOOLTIP_PADDING_X * 2 + DEFECT_TOOLTIP_BORDER * 2
  /* 宽度上限也要换回浮层自己的坐标系（它的 CSS 像素会被 `scale()` 放大/缩小）。 */
  const maxBaseWidth = Math.max(
    160,
    Math.min(DEFECT_TOOLTIP_MAX_WIDTH, (window.innerWidth - DEFECT_TOOLTIP_MARGIN * 2) / safeScale),
  )
  const baseWidth = Math.min(maxBaseWidth, textWidth + chromeWidth)
  /* 文字可能换行（名字极长），行数要计入高度，否则贴底摆放会被视口夹歪。 */
  const lines = Math.max(1, Math.ceil(textWidth / Math.max(1, maxBaseWidth - chromeWidth)))
  const baseHeight =
    lines * DEFECT_TOOLTIP_FONT_SIZE * DEFECT_TOOLTIP_LINE_HEIGHT +
    DEFECT_TOOLTIP_PADDING_Y * 2 +
    DEFECT_TOOLTIP_BORDER * 2
  const maxLeft = Math.max(DEFECT_TOOLTIP_MARGIN, window.innerWidth - baseWidth * safeScale - DEFECT_TOOLTIP_MARGIN)
  const maxTop = Math.max(DEFECT_TOOLTIP_MARGIN, window.innerHeight - baseHeight * safeScale - DEFECT_TOOLTIP_MARGIN)
  let top = rect.top - baseHeight * safeScale - DEFECT_TOOLTIP_GAP
  if (top < DEFECT_TOOLTIP_MARGIN) top = rect.bottom + DEFECT_TOOLTIP_GAP
  defectNameTooltip.value = {
    text,
    left: Math.min(Math.max(DEFECT_TOOLTIP_MARGIN, rect.left), maxLeft),
    top: Math.min(Math.max(DEFECT_TOOLTIP_MARGIN, top), maxTop),
    scale: safeScale,
    maxWidth: maxBaseWidth,
  }
}

const showDefectNameTooltip = (event: MouseEvent, text: string): void => {
  const target = event.currentTarget
  if (!(target instanceof HTMLElement)) return
  syncDefectNameTooltipTarget()
  placeDefectNameTooltip(target, text)
}

const hideDefectNameTooltip = (): void => {
  defectNameTooltip.value = null
}

interface OrderCellTooltipState {
  text: string
  left: number
  top: number
  scale: number
  maxWidth: number
  arrowLeft: number
  placement: 'top' | 'bottom'
  positioned: boolean
}
const orderCellTooltip = ref<OrderCellTooltipState | null>(null)
const orderCellTooltipElement = ref<HTMLElement | null>(null)
let orderCellTooltipRequest = 0

function hideOrderCellTooltip(): void {
  orderCellTooltipRequest += 1
  orderCellTooltip.value = null
}

async function showOrderCellTooltip(event: MouseEvent): Promise<void> {
  hideOrderCellTooltip()
  const cell = event.currentTarget
  if (!(cell instanceof HTMLElement)) return
  const target = cell.querySelector<HTMLElement>('.order-cell-text')
  if (!target || target.scrollWidth <= target.clientWidth) return

  syncDefectNameTooltipTarget()
  const request = orderCellTooltipRequest
  const rect = target.getBoundingClientRect()
  const ratio = target.offsetWidth > 0 ? rect.width / target.offsetWidth : 1
  const scale = Number.isFinite(ratio) && ratio > 0 ? ratio : 1
  const margin = 8
  orderCellTooltip.value = {
    text: target.textContent ?? '',
    left: 0,
    top: 0,
    scale,
    maxWidth: Math.min(520, (window.innerWidth - margin * 2) / scale),
    arrowLeft: 10,
    placement: 'top',
    positioned: false,
  }

  // 实测渲染后的浮窗尺寸，兼容长文本换行与看板画布缩放。
  await nextTick()
  const tooltip = orderCellTooltipElement.value
  const state = orderCellTooltip.value
  if (request !== orderCellTooltipRequest || !tooltip || !state) return
  const { width, height } = tooltip.getBoundingClientRect()
  const center = rect.left + rect.width / 2
  const left = Math.max(margin, Math.min(center - width / 2, window.innerWidth - width - margin))
  const gap = 8 * scale
  const above = rect.top - height - gap
  const placement = above >= margin ? 'top' : 'bottom'
  state.left = left
  state.top = Math.max(margin, Math.min(
    placement === 'top' ? above : rect.bottom + gap,
    window.innerHeight - height - margin,
  ))
  state.arrowLeft = Math.max(10, Math.min((center - left) / scale, width / scale - 10))
  state.placement = placement
  state.positioned = true
}

let removeDefectTooltipFullscreenListener: (() => void) | undefined

onMounted(() => {
  syncDefectNameTooltipTarget()
  removeDefectTooltipFullscreenListener = onDisplayFullscreenChange(() => {
    hideOrderCellTooltip()
    syncDefectNameTooltipTarget()
  })
  window.addEventListener('resize', hideOrderCellTooltip)
})

onUnmounted(() => {
  hideOrderCellTooltip()
  window.removeEventListener('resize', hideOrderCellTooltip)
  removeDefectTooltipFullscreenListener?.()
  removeDefectTooltipFullscreenListener = undefined
})

/* 数据换了一批（刷新）时名称/行位都可能变，浮层不能继续钉在旧坐标上。 */
watch(() => props.response, hideDefectNameTooltip)
watch(() => props.response, hideOrderCellTooltip)

const dualYieldData = computed(() => (regions.value.a9.variant === 'DUAL_TOP3' ? regions.value.a9 : null))
/**
 * A9 维修明细按接口返回的行展示；仅当接口返回汇总行时显示，不在前端补算。
 */
const repairTableRows = computed(() => (regions.value.a9.variant === 'REPAIR' ? regions.value.a9.rows : []))
const showEsd = computed(
  () => props.presentationVariant === 'demo-hmi' || props.routeContext.showEsd !== false,
)
const showEnvironment = computed(
  () => props.presentationVariant === 'demo-hmi' || props.routeContext.showEnvironment !== false,
)
const showTop3 = computed(
  () => props.presentationVariant === 'demo-hmi' || props.routeContext.showTop3 !== false,
)
const defectDetails = useDefectDetailsDialog(() => createDefectDetailsContext(
  props.response, props.routeContext, props.presentationVariant, showTop3.value,
))
const defectDetailsState = defectDetails.state
function openDefectDetails(rankingType: DefectRankingType, rankNo?: number) {
  hideDefectNameTooltip()
  defectDetails.open(rankingType, rankNo)
}
const deviceData = computed(() =>
  showEsd.value && (regions.value.a10.variant === 'FULL' || regions.value.a10.variant === 'ESD_ONLY')
    ? regions.value.a10.esdMatrix
    : null,
)
const environment = computed(() =>
  showEnvironment.value && (regions.value.a10.variant === 'FULL' || regions.value.a10.variant === 'TEMP_HUMID')
    ? regions.value.a10
    : null,
)
const isEnvironmentOnlyA10 = computed(() => regions.value.a10.variant === 'TEMP_HUMID')
const isDeviceOnlyA10 = computed(() => regions.value.a10.variant === 'ESD_ONLY')
const showDeploymentPoint = computed(
  () => props.presentationVariant === 'demo-hmi' || props.routeContext.showDeploymentPoint !== false,
)
// 点检表缩为单行后，通用左侧 WIP 表补到 11 行；点检隐藏时沿用 15 行。
const projectMinRows = computed(() =>
  !showDeploymentPoint.value ? 15 : 11,
)
// 无 ESD 和温湿度时，对齐 A-WIP-02/10：双圆环在上、两组 TOP3 在下。
const standaloneQuality = computed(() => !deviceColumns.value.length && !environment.value)
const splitQualityPanels = computed(() => standaloneQuality.value && showTop3.value && !!dualYieldData.value)
const qualityGroups = computed(() => dualYieldData.value ? [
  {
    title: '一次良率',
    rankingType: 'FIRST_PASS' as const,
    value: dualYieldData.value.firstPassYield,
    target: dualYieldData.value.firstPassYieldTarget,
    top3: dualYieldData.value.firstTop3,
  },
  {
    title: '最终良率',
    rankingType: 'FINAL_PASS' as const,
    value: dualYieldData.value.finalYield,
    target: dualYieldData.value.finalYieldTarget,
    top3: dualYieldData.value.finalTop3,
  },
] : [])
/**
 * 「一次良率 / 最终良率」圆环中间数值的字号 —— 按内圈直径等比适配（用户 2026-10-23 口径：
 * 字体太大、左右不要贴着内环、随环大小等比缩放）。
 *
 * 两种布局（双圆环单独一行 / 双圆环 + TOP3 合并面板）都由这同一个面板 ref 承接；
 * `v-if` / `v-else` 只渲染其中一个，切换时 ref 指向新的那一个，观察器随之重挂。
 * 公式与量测细节在 `ringValueFontFit.ts`。
 */
const ringValueFitHost = ref<HTMLElement | null>(null)
useRingValueFontFit(ringValueFitHost)
const rightColumnRows = computed(() => {
  const rows = splitQualityPanels.value
    ? ['minmax(0, 1fr)', 'minmax(0, 1.25fr)']
    : standaloneQuality.value
      ? ['minmax(0, 1fr)']
    : ['var(--standard-quality-height, 604px)']
  if (deviceColumns.value.length) rows.push('minmax(0, 1fr)')
  if (environment.value) rows.push(deviceColumns.value.length ? 'var(--standard-environment-height, 170px)' : 'minmax(0, 1fr)')
  return rows.join(' ')
})
const rawDeviceColumns = computed(() => {
  if (!deviceData.value) return []
  const machines = Array.isArray(deviceData.value.machines) ? deviceData.value.machines : []
  const rows = Array.isArray(deviceData.value.rows) ? deviceData.value.rows : []
  return machines.map((machine, machineIndex) => ({
    code: machine,
    // 2026-10-24 用户口径：矩阵是转置的（行索引 = 点位，列索引 = 模组）。比较每列时取该
    // 模组（矩阵的列）所有点位异常次数的**最大值**，不是求和；C# XMKBController.GetESDData
    // 也是按机台 NgCount=max(各通道 ngCount) 再按 NgCount DESC 排序。
    anomalyMax: rows.reduce<number | null>((max, row) => {
      const cell = Array.isArray(row) ? row[machineIndex] : null
      const count = toFiniteNumber(cell?.anomalyCount)
      if (count === null) return max
      return max === null ? count : Math.max(max, count)
    }, null),
    rows: rows.map((row, rowIndex) => {
      const cell = Array.isArray(row) ? row[machineIndex] : null
      const count = toFiniteNumber(cell?.anomalyCount)
      return {
        label: cell?.station || `工站 ${rowIndex + 1}`,
        count,
        // 状态来自当前 ESDRESULT；历史异常次数只参与展示和模组排序。
        status: cell?.status ?? 'empty',
      }
    }),
  }))
})
// ESD 模组按「每列最大值」降序；同值保持矩阵原顺序，没有有效次数的模组排在最后
// （显式比较，避免用 Infinity 相减得到 NaN）。
//
// **两个模板共用本计算属性**（HMI 与通用）——用户要求「对所有包含异常次数的工站模块降序」，
// 排序口径为每列最大异常次数（max(2)>max(1)>max(3) → 2-1-3），不是列内求和。
const deviceColumns = computed(() =>
  rawDeviceColumns.value.slice().sort((left, right) => {
    if (left.anomalyMax === null && right.anomalyMax === null) return 0
    if (left.anomalyMax === null) return 1
    if (right.anomalyMax === null) return -1
    return right.anomalyMax - left.anomalyMax
  }),
)

const kpiItems = computed(() => {
  const a1 = regions.value.a1
  return [
    { label: '总目标', value: formatNumber(a1.dailyTarget), tone: '' },
    { label: '总投入', value: formatNumber(a1.totalInput), tone: '' },
    {
      label: '总差异',
      value: formatSignedNumber(a1.totalDifference),
      tone: differenceTone(a1.totalDifference),
    },
    { label: '当前目标', value: formatNumber(a1.currentTarget), tone: '' },
    { label: '当前产出', value: formatNumber(a1.currentOutput), tone: '' },
    {
      label: '当前差异',
      value: formatSignedNumber(a1.currentDifference),
      tone: differenceTone(a1.currentDifference),
    },
  ]
})

const hmiKpiItems = computed(() => {
  const a1 = regions.value.a1
  return [
    // 口径对齐 C# HMI（`Views/XMKB/ZZ.cshtml` + `XMKB_ZZ.js`，客户 2026-10-08 裁定）：
    //   当班目标格子 `TargetV` = `loginInfo.TodayTarget`（当日计划量，非到此刻折算值）
    //   差异 `chayiVal`      = 累计产出 − `TotalTarget`（到此刻折算累计目标 = a1.currentTarget）
    // 模板统一做一次 formatNumber，这里必须传原始数值；提前格式化会得到字符串，
    // 模板的 toFiniteNumber 只接受 number，二次格式化后整格退化成「—」。
    { label: '当班目标', value: a1.dailyTarget, tone: 'target' },
    // C# HMI 的「总投入 / 总产出」= `InputcountsTotal` / `OutputcountsTotal`，即**当班小时累计**
    // （`XMKB_ZZ.js` 逐小时累加），**不是** workOrder 级的 `lineTotalInputQty` —— 后者按拼板(RCARD)计，
    // SMT 段启用 SN 展开后两者量级差 ~6 倍（实测 34S01：小时累计 3360 vs workOrder 672）。
    { label: '总投入', value: shiftTotals.value.input, tone: 'input' },
    { label: '总产出', value: shiftTotals.value.output, tone: 'output' },
    { label: '差异', value: a1.currentDifference, tone: 'difference' },
    // { label: '差异', value: formatSignedNumber(a1.currentDifference), tone: 'difference' },
  ]
})
</script>

<template>
  <main
    ref="hmiBorderHost"
    class="production-dashboard"
    :class="[
      styleVariant.toLowerCase(),
      {
        'container-grid-aligned': containerGridAligned,
        'hmi-special': presentationVariant === 'demo-hmi',
        'has-screen-pixel-borders': presentationVariant === 'demo-hmi' && hmiBordersReady,
        'standard-line': presentationVariant !== 'demo-hmi',
        'text-emphasis': emphasizeText,
        'is-repair-line': isRepairLine,
      },
    ]"
    :data-profile="`${response.context.processSection}:${response.context.line}`"
    :data-a6="response.context.profile.a6"
    :data-a9="response.context.profile.a9"
    :data-a10="response.context.profile.a10"
  >
    <template v-if="presentationVariant === 'demo-hmi'">
      <ScreenPixelTableLines
        :host="hmiBorderHost"
        :color="hmiBorderColor"
        border-selector=".hmi-panel, .hmi-staff-panel, .hmi-identity-panel > div, .hmi-identity-panel span, .hmi-station-table table, .hmi-station-table th, .hmi-station-table td"
        viewport-selector=".hmi-station-table, .hmi-work-order-panel"
        frozen-column-selector=".hmi-station-table tr > :first-child"
        @ready="hmiBordersReady = $event"
      />
      <TechHeader class="hmi-header" height="100px" side-width="470px" right-width="430px" :tech-title="title" reference-contract>
        <template #right>
          <DashboardHeaderChrome
            :date-parts="dataLoadedDateParts"
            :time-label="dataLoadedTimeLabel"
            :loaded-at="loadedAtSource"
            :stale="dataLoadedStale"
            :stale-minutes="staleMinutesLabel"
            :show-exit-fullscreen="showExitFullscreen"
            @exit-fullscreen="exitToPortal"
          >
            <template #trailing>
              <img v-if="showCustomerMark" class="hmi-customer-logo" src="/customer-mark.svg" alt="示例客户" />
            </template>
          </DashboardHeaderChrome>
        </template>
      </TechHeader>

      <section class="hmi-kpi-strip" aria-label="生产关键指标">
        <div v-for="item in hmiKpiItems" :key="item.label" class="hmi-kpi-item" :class="[`is-${item.tone}`,Number(item.value) >= 0?'':'red']">
          <strong>{{ item.label }}</strong>
          <b>{{ item.value === null ? '—' : formatNumber(item.value) }}</b>
        </div>
      </section>

      <section class="hmi-body-grid">
        <div class="hmi-left-column">
          <section class="hmi-panel hmi-identity-panel" data-region="a2">
            <div>
              <span>时间</span><strong>{{ now.toLocaleString('zh-CN', { hour12: false, timeZone: SHANGHAI_TIME_ZONE }) }}</strong>
            </div>
            <div>
              <span>线别</span><strong>{{ identityInfo.line }}</strong>
            </div>
            <div>
              <span>机型</span><strong>{{ identityInfo.model }}</strong>
            </div>
          </section>

          <section class="hmi-panel hmi-work-order-panel" data-region="a3">
            <table>
              <thead>
                <tr>
                  <th>工单</th>
                  <th>开立数</th>
                  <th>投入</th>
                  <th>产出</th>
                  <th>完工</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in regions.a3.rows" :key="row.workOrderNo" :title="workOrderRowTooltip(row)">
                  <!-- 复用通用工单浮窗；空 title 阻止继承行级原生提示，避免双提示。 -->
                  <td
                    title=""
                    @mouseenter="showOrderCellTooltip"
                    @mouseleave="hideOrderCellTooltip"
                  ><span class="order-cell-text">{{ row.workOrderNo }}</span></td>
                  <td>{{ formatNumber(row.planned) }}</td>
                  <td>{{ formatNumber(row.input) }}</td>
                  <td>{{ formatNumber(row.output) }}</td>
                  <td>{{ formatNumber(row.completed) }}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <DutyStaffPanel
            class="hmi-staff-panel"
            :staff="visibleStaff"
            :shift-key="selectedShift"
            :show-title="false"
          />

          <section class="hmi-panel hmi-attendance-panel" data-region="a5">
            <div class="hmi-attendance-item is-standard">
              <svg class="hmi-attendance-icon" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="7" r="3.2" fill="currentColor" />
                <path d="M5.5 20c.45-4.05 2.65-6.2 6.5-6.2s6.05 2.15 6.5 6.2H5.5Z" fill="currentColor" />
              </svg><span>标准:</span><b>{{ formatNumber(regions.a5.standard) }}</b>
            </div>
            <div class="hmi-attendance-item is-attendance">
              <svg class="hmi-attendance-icon" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="7" r="3.2" fill="currentColor" />
                <path d="M5.5 20c.45-4.05 2.65-6.2 6.5-6.2s6.05 2.15 6.5 6.2H5.5Z" fill="currentColor" />
              </svg><span>出勤:</span><b>{{ formatNumber(regions.a5.attendance) }}</b>
            </div>
          </section>

          <section class="hmi-panel hmi-a6-panel" data-region="a6">
            <A6RegionPanel :data="regions.a6" two-line-position-names />
          </section>
        </div>

        <div class="hmi-center-column">
          <section class="hmi-panel hmi-hourly-panel" data-region="a7">
            <header class="hmi-panel-title">
              <h2>每小时产出</h2>
              <div class="hmi-panel-metrics">
                <!-- C# XMKB_ZZ.js：`$("#InputcountsTotal").html(data.data.TotalTarget)`，
                     即 GetProOutByHourTarget 按当前时刻/10 分钟折算的累计目标（a1.currentTarget），
                     不是整班各小时目标之和。 -->
                <span>累计目标数: {{ formatNumber(regions.a1.currentTarget) }}</span>
                <span>累计产出数: {{ formatNumber(shiftTotals.output) }}</span>
                <span>累计达成率: {{ formatPercent(hmiAchievementRate) }}</span>
                <span
                  >平均投入:
                  {{
                    formatNumber(
                      shiftTotals.input === null || !hmiAverageDenominator
                        ? null
                        : shiftTotals.input / hmiAverageDenominator,
                    )
                  }}</span
                >
                <span
                  >平均产出:
                  {{
                    formatNumber(
                      shiftTotals.output === null || !hmiAverageDenominator
                        ? null
                        : shiftTotals.output / hmiAverageDenominator,
                    )
                  }}</span
                >
              </div>
            </header>
            <BaseChart
              :key="`hmi-hourly-${selectedShift}`"
              :option="hmiHourlyOption"
              :not-merge="true"
            />
          </section>

          <section class="hmi-panel hmi-station-panel" data-region="a8">
            <div class="hmi-station-visual">
              <div ref="hmiStationChartHost" class="hmi-station-chart">
                <h2>主要工站产能达成及良率达成</h2>
                <HorizontalScrollingChart
                  :option="hmiStationOption"
                  :item-count="hmiStationChartRows.length"
                  :visible-count="SMT_STATION_CHART_COUNT"
                  title="主要工站产能"
                  item-unit="个工站"
                />
              </div>
              <aside class="hmi-station-note" aria-label="看板寄语">
                <p class="hmi-station-note-cn">永远相信<br />美好的事情即将发生</p>
                <p class="hmi-station-note-en">Always believe that<br />something<br />wonderful is about to happen</p>
              </aside>
            </div>
            <!-- 首列冻结，其余最多同时显示八列；全部工站一次渲染，超出时原生横向滚动。 -->
          <div class="hmi-station-table-shell">
            <div
              ref="hmiYieldViewport"
              class="hmi-station-table"
              :class="{ 'is-scrollable': hmiYieldScrollable, 'is-dragging': hmiYieldDragging }"
              :style="hmiYieldTableStyle"
              tabindex="0"
              :aria-label="`FPY/PY 明细，共 ${hmiYieldTableRows.length} 道工序，可左右拖动浏览`"
              @pointerdown="hmiYieldScroll.onPointerDown"
              @pointermove="hmiYieldScroll.onPointerMove"
              @pointerup="hmiYieldScroll.onPointerUp"
              @pointercancel="hmiYieldScroll.onPointerUp"
              @pointerleave="hmiYieldScroll.onPointerUp"
              @wheel="hmiYieldScroll.onWheel"
              @keydown="hmiYieldScroll.onKeydown"
            >
              <table>
                <thead>
                  <tr>
                    <th>工序</th>
                    <th v-for="row in hmiYieldTableRows" :key="row.station" :title="row.station">
                      {{ row.station }}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th>FPY目标</th>
                    <td v-for="row in hmiYieldTableRows" :key="`${row.station}-fpy-target`">
                      {{ formatTargetPercent(row.fpyTarget) }}
                    </td>
                  </tr>
                  <tr>
                    <th>FPY</th>
                    <td
                      v-for="row in hmiYieldTableRows"
                      :key="`${row.station}-fpy`"
                      :class="belowTargetClass(row.fpy, row.fpyTarget)"
                    >
                      {{ formatPercent(row.fpy) }}
                    </td>
                  </tr>
                  <tr>
                    <th>PY目标</th>
                    <td v-for="row in hmiYieldTableRows" :key="`${row.station}-py-target`">
                      {{ formatTargetPercent(row.pyTarget) }}
                    </td>
                  </tr>
                  <tr>
                    <th>PY</th>
                    <td
                      v-for="row in hmiYieldTableRows"
                      :key="`${row.station}-py`"
                      :class="belowTargetClass(row.finalYield, row.pyTarget)"
                    >
                      {{ formatPercent(row.finalYield) }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
              <HorizontalScrollbar :viewport="hmiYieldViewport" label="FPY/PY 明细横向滚动条" />
            </div>
          </section>
        </div>

        <div class="hmi-right-column" :class="{ 'is-environment-layout': isEnvironmentOnlyA10 }">
          <section class="hmi-panel hmi-quality-panel" data-region="a9">
            <template v-if="dualYieldData">
              <div class="hmi-quality-row" :class="{ 'without-top3': !showTop3 }">
                <div class="hmi-ring-card">
                  <!--
                    用户 2026-10-23：「线体看板-HMI 一次良率与最终良率值，低于目标值，字体为红色
                    参考线体看板通用」→ 与通用侧双圆环（`qualityGroups` 那段）逐字同款：
                    判色走同一个 `resolveYieldCellTone()`，实际 < 目标 → `bad` → `.bad { color: #ff3f37 }`。
                    达标/高于目标时 class 为空，圆环数值保持原来的蓝 `#1685ff` / 绿 `#9bc846`。
                  -->
                  <BaseChart :option="ringOption(dualYieldData.firstPassYield)" :not-merge="true" /><strong
                    :class="resolveYieldCellTone({ value: dualYieldData.firstPassYield, target: dualYieldData.firstPassYieldTarget, usingFallbackValue: false })"
                    >{{ formatRingPercent(dualYieldData.firstPassYield) }}</strong
                  ><span>一次良率</span><em>FPY Target: {{ formatTargetPercent(dualYieldData.firstPassYieldTarget) }}</em>
                </div>
                <div
                  v-if="showTop3" class="hmi-top3-card defect-details-trigger"
                  role="button" tabindex="0" aria-haspopup="dialog" aria-label="查看一次不良TOP3全部明细"
                  @click="openDefectDetails('FIRST_PASS')"
                  @keydown.enter.prevent="openDefectDetails('FIRST_PASS')"
                  @keydown.space.prevent="openDefectDetails('FIRST_PASS')">
                  <div v-for="(row, index) in dualYieldData.firstTop3" :key="row.rankNo ?? index" class="hmi-top3-row">
                    <span
                      @mouseenter="showDefectNameTooltip($event, row.name)"
                      @mouseleave="hideDefectNameTooltip"
                      >{{ row.name }}</span
                    ><b :class="`rank-${index + 1}`"
                    role="button" tabindex="0" aria-haspopup="dialog" :aria-label="`查看${row.name}明细`"
                    @click.stop="openDefectDetails('FIRST_PASS', row.rankNo ?? 0)"
                    @keydown.enter.stop.prevent="openDefectDetails('FIRST_PASS', row.rankNo ?? 0)"
                    @keydown.space.stop.prevent="openDefectDetails('FIRST_PASS', row.rankNo ?? 0)">{{ formatNumber(row.count) }}</b
                    ><em>{{ formatPercent(row.ratio) }}</em>
                  </div>
                </div>
              </div>
              <div class="hmi-quality-row" :class="{ 'without-top3': !showTop3 }">
                <div class="hmi-ring-card is-final">
                  <!-- 同上：判色与通用侧同一个 `resolveYieldCellTone()`，低于目标才变红。 -->
                  <BaseChart :option="ringOption(dualYieldData.finalYield, '#9bc846')" :not-merge="true" /><strong
                    :class="resolveYieldCellTone({ value: dualYieldData.finalYield, target: dualYieldData.finalYieldTarget, usingFallbackValue: false })"
                    >{{ formatRingPercent(dualYieldData.finalYield) }}</strong
                  ><span>最终良率</span><em>PY Target: {{ formatTargetPercent(dualYieldData.finalYieldTarget) }}</em>
                </div>
                <div
                  v-if="showTop3" class="hmi-top3-card defect-details-trigger"
                  role="button" tabindex="0" aria-haspopup="dialog" aria-label="查看最终不良TOP3全部明细"
                  @click="openDefectDetails('FINAL_PASS')"
                  @keydown.enter.prevent="openDefectDetails('FINAL_PASS')"
                  @keydown.space.prevent="openDefectDetails('FINAL_PASS')">
                  <div v-for="(row, index) in dualYieldData.finalTop3" :key="row.rankNo ?? index" class="hmi-top3-row">
                    <span
                      @mouseenter="showDefectNameTooltip($event, row.name)"
                      @mouseleave="hideDefectNameTooltip"
                      >{{ row.name }}</span
                    ><b :class="`rank-${index + 1}`"
                    role="button" tabindex="0" aria-haspopup="dialog" :aria-label="`查看${row.name}明细`"
                    @click.stop="openDefectDetails('FINAL_PASS', row.rankNo ?? 0)"
                    @keydown.enter.stop.prevent="openDefectDetails('FINAL_PASS', row.rankNo ?? 0)"
                    @keydown.space.stop.prevent="openDefectDetails('FINAL_PASS', row.rankNo ?? 0)">{{ formatNumber(row.count) }}</b
                    ><em>{{ formatPercent(row.ratio) }}</em>
                  </div>
                </div>
              </div>
            </template>
            <table v-else class="hmi-repair-table">
              <colgroup>
                <col class="hmi-repair-col--personnel" />
                <col class="hmi-repair-col--quantity" />
                <col span="2" class="hmi-repair-col--flow" />
                <col span="4" class="hmi-repair-col--metric" />
              </colgroup>
              <thead>
                <tr>
                  <th>维修员</th>
                  <th>维修数量</th>
                  <th>投入数</th>
                  <th>产出数</th>
                  <th>维修良率</th>
                  <th>当月维修数</th>
                  <th>当月返修数</th>
                  <th>当月返修率</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in repairTableRows" :key="row.repairer">
                  <td>{{ row.repairer }}</td>
                  <td>{{ formatRepairNumber(row.repairParameterCount) }}</td>
                  <td>{{ formatRepairNumber(row.inputCount) }}</td>
                  <td>{{ formatRepairNumber(row.outputCount) }}</td>
                  <td>{{ formatRepairPercent(row.repairRate) }}</td>
                  <td>{{ formatRepairNumber(row.monthRepairCount) }}</td>
                  <td>{{ formatRepairNumber(row.monthReworkCount) }}</td>
                  <td>{{ formatRepairPercent(row.monthReworkRate) }}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section
            v-if="deviceColumns.length || environment"
            class="hmi-panel hmi-a10-panel"
            :class="{
              'is-environment-only': isEnvironmentOnlyA10,
              'is-device-only': isDeviceOnlyA10,
            }"
            data-region="a10"
          >
            <div
              v-if="deviceColumns.length"
              ref="deviceViewport"
              class="hmi-device-viewport"
              tabindex="0"
              aria-label="设备异常监控，可左右拖动浏览"
              @pointerdown="handleDevicePointerDown"
              @pointermove="handleDevicePointerMove"
              @pointerup="handleDevicePointerUp"
              @pointercancel="handleDevicePointerCancel"
              @wheel="handleDeviceWheel"
              @keydown="handleDeviceKeydown"
              @selectstart.prevent
              @dragstart.prevent
            >
              <article v-for="device in deviceColumns" :key="device.code" class="hmi-device-column">
                <h3>{{ device.code }}</h3>
                <div v-for="row in device.rows" :key="row.label" class="hmi-device-row">
                  <i :class="row.status" /><span>{{ row.label }}</span
                  ><small>异常次数<br />{{ formatNumber(row.count) }}</small>
                </div>
              </article>
            </div>
            <div v-if="environment" class="hmi-gauge-column">
              <div class="hmi-gauge-card">
                <BaseChart
                  v-if="hasFiniteNumber(environment.temperature)"
                  :option="environmentGaugeOption(toFiniteNumber(environment.temperature), 'temperature')"
                  gauge-fit="proportional"
                  :not-merge="true"
                /><strong v-else>—</strong>
              </div>
              <div class="hmi-gauge-card">
                <BaseChart
                  v-if="hasFiniteNumber(environment.humidity)"
                  :option="environmentGaugeOption(toFiniteNumber(environment.humidity), 'humidity')"
                  gauge-fit="proportional"
                  :not-merge="true"
                /><strong v-else>—</strong>
              </div>
            </div>
          </section>
        </div>
      </section>
    </template>
    <template v-else>
      <TechHeader class="dashboard-header" height="104px" side-width="420px" right-width="860px" :tech-title="title" reference-contract>
        <template #right>
          <DashboardHeaderChrome
            :date-parts="dataLoadedDateParts"
            :time-label="dataLoadedTimeLabel"
            :loaded-at="loadedAtSource"
            :stale="dataLoadedStale"
            :stale-minutes="staleMinutesLabel"
            :show-exit-fullscreen="showExitFullscreen"
            @exit-fullscreen="exitToPortal"
          />
        </template>
      </TechHeader>

      <section class="top-strip">
        <div class="attendance-card dashboard-panel">
          <div
            v-for="item in [
              { label: '标准', value: regions.a5.standard },
              { label: '出勤', value: regions.a5.attendance },
              { label: '缺勤', value: regions.a5.shortage },
            ]"
            :key="item.label"
            class="attendance-item"
          >
            <span class="metric-icon-slot" :data-icon="item.label" aria-hidden="true" />
            <span class="metric-label">{{ item.label }}</span>
            <strong>{{ formatNumber(item.value) }}</strong>
          </div>
        </div>
        <div class="kpi-card dashboard-panel">
          <div v-for="item in kpiItems" :key="item.label" class="kpi-item">
            <span class="metric-icon-slot kpi-icon-slot" :data-icon="item.label" aria-hidden="true" />
            <span class="kpi-label">{{ item.label }}</span>
            <strong :class="item.tone">{{ item.value }}</strong>
          </div>
        </div>
        <div class="identity-card dashboard-panel">
          <div>
            <span class="metric-icon-slot identity-icon-slot" data-icon="日期" aria-hidden="true" /><span>日期</span
            ><strong>{{ identityInfo.date }}</strong>
          </div>
          <div>
            <span class="metric-icon-slot identity-icon-slot" data-icon="线体" aria-hidden="true" /><span>线体</span
            ><strong>{{ identityInfo.line }}</strong>
          </div>
          <div>
            <span class="metric-icon-slot identity-icon-slot" data-icon="机型" aria-hidden="true" /><span>机型</span
            ><strong>{{ identityInfo.model }}</strong>
          </div>
        </div>
      </section>

      <section class="dashboard-grid">
        <div
          class="left-column"
          :class="{
            'without-deployment-point': !showDeploymentPoint,
          }"
        >
          <DutyStaffPanel :staff="visibleStaff" :shift-key="selectedShift" :show-title="false" />
          <section class="dashboard-panel order-panel">
            <div class="order-panel__viewport" data-detail-row-snap="managed">
              <table :style="{ '--table-body-scrollbar-width': `${orderScrollbarGutter}px` }">
                <thead>
                  <tr>
                    <th>工单</th>
                    <th>开立</th>
                    <th>投入</th>
                    <th>产出</th>
                    <th>完工</th>
                  </tr>
                </thead>
                <tbody ref="orderTableBody" class="order-panel__body" data-detail-row-snap="managed" @scroll="hideOrderCellTooltip">
                  <tr v-for="row in regions.a3.rows" :key="row.workOrderNo">
                    <td
                      v-for="(text, index) in [row.workOrderNo, formatNumber(row.planned), formatNumber(row.input), formatNumber(row.output), formatNumber(row.completed)]"
                      :key="index"
                      @mouseenter="showOrderCellTooltip"
                      @mouseleave="hideOrderCellTooltip"
                    >
                      <span class="order-cell-text">{{ text }}</span>
                    </td>
                  </tr>
                  <tr v-for="index in workOrderEmptyRowCount" :key="`empty-${index}`" aria-hidden="true">
                    <td v-for="column in 5" :key="column"></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
          <section class="dashboard-panel project-panel">
            <A6RegionPanel :data="regions.a6" :min-rows="projectMinRows" />
          </section>
          <section v-if="showDeploymentPoint" class="dashboard-panel point-panel">
            <table class="deployment-point-table" :style="{ '--table-body-scrollbar-width': `${pointScrollbarGutter}px` }">
              <thead>
                <tr>
                  <th>设备数量</th>
                  <th>已点检</th>
                  <th>已审核</th>
                  <th>已完成</th>
                </tr>
              </thead>
              <tbody ref="pointTableBody" class="point-panel__body" data-detail-row-snap="managed">
                <tr v-for="row in deploymentPointSummary" :key="row.deployment">
                  <td>{{ row.deployment }}</td>
                  <td>{{ row.required }}</td>
                  <td>{{ row.configured }}</td>
                  <td>{{ row.unconfigured }}</td>
                </tr>
                <tr v-for="index in deploymentPointEmptyRowCount" :key="`empty-${index}`" aria-hidden="true">
                  <td v-for="column in 4" :key="column"></td>
                </tr>
              </tbody>
            </table>
          </section>
        </div>

        <div class="center-column">
          <section class="dashboard-panel hourly-panel">
            <header class="panel-header">
              <div>
                <h2>每小时产出</h2>
              </div>
              <div class="shift-controls"></div>
              <p>
                累计投入 <b>{{ formatNumber(shiftTotals.input) }}</b
                ><i /> 累计产出 <b>{{ formatNumber(shiftTotals.output) }}</b
                ><i /> 达成率
                <strong :class="shiftRate !== null && shiftRate >= 100 ? 'good' : 'warn'">{{
                  formatPercent(shiftRate)
                }}</strong>
              </p>
            </header>
            <BaseChart
              :key="`hourly-${selectedShift}`"
              :option="hourlyOption"
              :not-merge="true"
            />
          </section>
          <section class="dashboard-panel station-panel">
            <h2>主要工站产能达成</h2>
            <div
              class="station-chart"
              :data-station-count="stationChartRows.length"
              :data-station-variant="props.response.context.profile.a6"
            >
              <!-- 不再按 snapshotVersion 重挂：每 10s tick dispose+init 一次图表（动画闪烁 + 初始化开销）。
                   数据更新由 BaseChart 的引用监听 + 指纹短路处理，not-merge 保证全量替换语义（性能优化 A2）。 -->
              <!-- 与 HMI 侧同一个外壳（左侧固定 Y 轴 + 原生横向滚动视口 + 自绘滚动条）：
                   每屏 8 个工站（与下方工序表列数一致），多出的工站拖动底部滚动条「拖出来」，
                   Y 轴始终留在原位。
                   `grid-top 54` = 改前 66 − 外套组件底部让给滚动条的 12px 外边距，
                   于是绘图区高度（面板 430 − 标题 34 − 内边距）仍是 284px，柱高不会因加滚动条而变矮。 -->
              <HorizontalScrollingChart
                :option="stationOption"
                :item-count="stationChartRows.length"
                :visible-count="SMT_STATION_CHART_COUNT"
                :axis-width="70"
                :grid-top="54"
                :trailing-inset="38"
                :legend-items="stationLegendItems"
                title="主要工站产能"
                item-unit="个工站"
              />
            </div>
          </section>
          <section class="dashboard-panel station-table-panel">
            <!-- R41：工序列可能多于可视宽度，包一层横向滚动容器；首列「工序」冻结（见样式）。 -->
            <div
              ref="generalYieldViewport"
              class="station-table-viewport"
              data-detail-row-snap="managed"
              :class="{ 'is-scrollable': generalYieldScrollable, 'is-dragging': generalYieldDragging }"
              tabindex="0"
              :aria-label="`FPY/PY 明细，共 ${stationQualityColumns.length} 道工序，可左右拖动浏览`"
              @pointerdown="generalYieldScroll.onPointerDown"
              @pointermove="generalYieldScroll.onPointerMove"
              @pointerup="generalYieldScroll.onPointerUp"
              @pointercancel="generalYieldScroll.onPointerUp"
              @pointerleave="generalYieldScroll.onPointerUp"
              @wheel="generalYieldScroll.onWheel"
              @keydown="generalYieldScroll.onKeydown"
            >
              <table class="fixed-station-matrix">
                <thead>
                  <tr>
                    <th>工序</th>
                    <th v-for="column in stationQualityColumns" :key="column" :title="column">{{ column }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in stationQualityRows" :key="row.label">
                    <td class="station-matrix-label">{{ row.label }}</td>
                    <td v-for="(cell, cellIndex) in row.cells" :key="`${row.label}-${cellIndex}`" :class="cell.tone">
                      {{ cell.value }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <div
          class="right-column"
          :style="{ gridTemplateRows: rightColumnRows }"
          :class="{
            'with-full-environment': environment && deviceColumns.length,
            'without-environment': !environment,
            'environment-only': environment && !deviceColumns.length,
            'without-deployment-point': !showDeploymentPoint,
          }"
        >
          <section v-if="splitQualityPanels && dualYieldData" ref="ringValueFitHost" class="dashboard-panel quality-panel">
            <div class="quality-row quality-row--rings">
              <div class="ring-card">
                <h3>一次良率</h3>
                <div class="ring-chart-wrap">
                  <BaseChart :option="ringOption(dualYieldData.firstPassYield)" :not-merge="true" />
                  <strong :class="resolveYieldCellTone({ value: dualYieldData.firstPassYield, target: dualYieldData.firstPassYieldTarget, usingFallbackValue: false })">{{ formatRingPercent(dualYieldData.firstPassYield) }}</strong>
                </div>
                <span>目标：{{ formatTargetPercent(dualYieldData.firstPassYieldTarget) }}</span>
              </div>
              <div class="ring-card">
                <h3>最终良率</h3>
                <div class="ring-chart-wrap">
                  <BaseChart :option="ringOption(dualYieldData.finalYield)" :not-merge="true" />
                  <strong :class="resolveYieldCellTone({ value: dualYieldData.finalYield, target: dualYieldData.finalYieldTarget, usingFallbackValue: false })">{{ formatRingPercent(dualYieldData.finalYield) }}</strong>
                </div>
                <span>目标：{{ formatTargetPercent(dualYieldData.finalYieldTarget) }}</span>
              </div>
            </div>
          </section>
          <section
            v-else
            ref="ringValueFitHost"
            class="dashboard-panel quality-panel"
            :class="{ 'quality-dual': dualYieldData, 'without-top3': !showTop3 }"
          >
            <div v-for="group in qualityGroups" :key="group.title" class="quality-row" :class="{ 'without-top3': !showTop3 }">
              <div class="ring-card">
                <h3>{{ group.title }}</h3>
                <div class="ring-chart-wrap">
                  <BaseChart :option="ringOption(group.value)" :not-merge="true" />
                  <strong :class="resolveYieldCellTone({ value: group.value, target: group.target, usingFallbackValue: false })">{{ formatRingPercent(group.value) }}</strong>
                </div>
                <span>目标：{{ formatTargetPercent(group.target) }}</span>
              </div>
              <div
                v-if="showTop3" class="top3-card defect-details-trigger"
                role="button" tabindex="0" aria-haspopup="dialog" :aria-label="`查看${group.rankingType === 'FIRST_PASS' ? '一次' : '最终'}不良TOP3全部明细`"
                @click="openDefectDetails(group.rankingType)"
                @keydown.enter.prevent="openDefectDetails(group.rankingType)"
                @keydown.space.prevent="openDefectDetails(group.rankingType)">
                <h3>{{ group.title }} TOP3</h3>
                <div v-for="(row, index) in group.top3" :key="row.rankNo ?? index" class="top-row">
                  <b :class="'rank-' + (index + 1)">{{ index + 1 }}</b>
                  <div
                    class="top-row-name"
                    @mouseenter="showDefectNameTooltip($event, row.name)"
                    @mouseleave="hideDefectNameTooltip"
                    >{{ row.name }}</div
                  >
                  <em :class="'rank-' + (index + 1)"
                    role="button" tabindex="0" aria-haspopup="dialog" :aria-label="`查看${row.name}明细`"
                    @click.stop="openDefectDetails(group.rankingType, row.rankNo ?? 0)"
                    @keydown.enter.stop.prevent="openDefectDetails(group.rankingType, row.rankNo ?? 0)"
                    @keydown.space.stop.prevent="openDefectDetails(group.rankingType, row.rankNo ?? 0)">{{ formatNumber(row.count) }}</em>
                  <strong>{{ formatPercent(row.ratio) }}</strong>
                </div>
              </div>
            </div>
          </section>
          <section v-if="splitQualityPanels && dualYieldData" class="dashboard-panel top3-panel">
            <div
              class="top3-card defect-details-trigger"
              role="button" tabindex="0" aria-haspopup="dialog" aria-label="查看一次不良TOP3全部明细"
              @click="openDefectDetails('FIRST_PASS')"
              @keydown.enter.prevent="openDefectDetails('FIRST_PASS')"
              @keydown.space.prevent="openDefectDetails('FIRST_PASS')">
              <h3>一次良率 TOP3</h3>
              <div v-for="(row, index) in dualYieldData.firstTop3" :key="row.rankNo ?? index" class="top-row">
                <b :class="'rank-' + (index + 1)">{{ index + 1 }}</b>
                <div
                  class="top-row-name"
                  @mouseenter="showDefectNameTooltip($event, row.name)"
                  @mouseleave="hideDefectNameTooltip"
                  >{{ row.name }}</div
                >
                <em :class="'rank-' + (index + 1)"
                    role="button" tabindex="0" aria-haspopup="dialog" :aria-label="`查看${row.name}明细`"
                    @click.stop="openDefectDetails('FIRST_PASS', row.rankNo ?? 0)"
                    @keydown.enter.stop.prevent="openDefectDetails('FIRST_PASS', row.rankNo ?? 0)"
                    @keydown.space.stop.prevent="openDefectDetails('FIRST_PASS', row.rankNo ?? 0)">{{ formatNumber(row.count) }}</em>
                <strong>{{ formatPercent(row.ratio) }}</strong>
              </div>
            </div>
            <div
              class="top3-card defect-details-trigger"
              role="button" tabindex="0" aria-haspopup="dialog" aria-label="查看最终不良TOP3全部明细"
              @click="openDefectDetails('FINAL_PASS')"
              @keydown.enter.prevent="openDefectDetails('FINAL_PASS')"
              @keydown.space.prevent="openDefectDetails('FINAL_PASS')">
              <h3>最终良率 TOP3</h3>
              <div v-for="(row, index) in dualYieldData.finalTop3" :key="row.rankNo ?? index" class="top-row">
                <b :class="'rank-' + (index + 1)">{{ index + 1 }}</b>
                <div
                  class="top-row-name"
                  @mouseenter="showDefectNameTooltip($event, row.name)"
                  @mouseleave="hideDefectNameTooltip"
                  >{{ row.name }}</div
                >
                <em :class="'rank-' + (index + 1)"
                    role="button" tabindex="0" aria-haspopup="dialog" :aria-label="`查看${row.name}明细`"
                    @click.stop="openDefectDetails('FINAL_PASS', row.rankNo ?? 0)"
                    @keydown.enter.stop.prevent="openDefectDetails('FINAL_PASS', row.rankNo ?? 0)"
                    @keydown.space.stop.prevent="openDefectDetails('FINAL_PASS', row.rankNo ?? 0)">{{ formatNumber(row.count) }}</em>
                <strong>{{ formatPercent(row.ratio) }}</strong>
              </div>
            </div>
          </section>
          <section v-if="deviceColumns.length" class="dashboard-panel device-panel">
            <div
              ref="deviceViewport"
              class="device-viewport"
              tabindex="0"
              aria-label="设备异常监控，可左右拖动浏览"
              @pointerdown="handleDevicePointerDown"
              @pointermove="handleDevicePointerMove"
              @pointerup="handleDevicePointerUp"
              @pointercancel="deviceDragging = false"
              @wheel="handleDeviceWheel"
              @keydown="handleDeviceKeydown"
            >
              <article v-for="device in deviceColumns" :key="device.code" class="device-column">
                <h3>{{ device.code }}</h3>
                <div v-for="row in device.rows" :key="row.label" class="device-row">
                  <i :class="row.status" /><span :title="row.label">{{ row.label }}</span
                  ><small>异常次数 {{ formatNumber(row.count) }}</small>
                </div>
              </article>
            </div>
          </section>
          <section v-if="environment" class="environment-row">
            <div class="dashboard-panel gauge-card">
              <BaseChart
                v-if="hasFiniteNumber(environment.temperature)"
                :option="environmentGaugeOption(toFiniteNumber(environment.temperature), 'temperature', 'standard-line')"
                gauge-fit="proportional"
                :not-merge="true"
              />
              <strong v-else class="metric-empty">—</strong>
            </div>
            <div class="dashboard-panel gauge-card">
              <BaseChart
                v-if="hasFiniteNumber(environment.humidity)"
                :option="environmentGaugeOption(toFiniteNumber(environment.humidity), 'humidity', 'standard-line')"
                gauge-fit="proportional"
                :not-merge="true"
              />
              <strong v-else class="metric-empty">—</strong>
            </div>
          </section>
        </div>
      </section>
    </template>

    <DefectDetailsDialog
      v-if="defectDetailsState"
      :key="defectDetailsState.rankingType"
      :open="true"
      :ranking-type="defectDetailsState.rankingType"
      :loading="false"
      :error="defectDetailsState.error"
      :rows="defectDetailsState.rows"
      @close="defectDetails.close"
      @retry="defectDetails.retry"
    />

    <!--
      R76（线体看板 #1）：「不良现象」完整名称浮层（HMI / 通用两块共用）。
      Teleport 到 `body`（全屏时是全屏元素内）：`.hmi-top3-card` / `.top3-card` 的 `overflow: hidden` 会剪掉卡片内的浮层。
      悬浮态才渲染（`v-if`）—— 静止时不在 DOM 里，看板的 DOM 指纹/版面不受影响。
    -->
    <Teleport :to="defectNameTooltipTarget">
      <div
        v-if="orderCellTooltip"
        ref="orderCellTooltipElement"
        class="order-cell-tooltip"
        role="tooltip"
        :data-placement="orderCellTooltip.placement"
        :style="{
          left: `${orderCellTooltip.left}px`,
          top: `${orderCellTooltip.top}px`,
          maxWidth: `${orderCellTooltip.maxWidth}px`,
          transform: `scale(${orderCellTooltip.scale})`,
          visibility: orderCellTooltip.positioned ? 'visible' : 'hidden',
          '--arrow-left': `${orderCellTooltip.arrowLeft}px`,
        }"
      >
        {{ orderCellTooltip.text }}
      </div>
      <div
        v-if="defectNameTooltip"
        class="defect-name-tooltip"
        role="tooltip"
        :style="{
          left: `${defectNameTooltip.left}px`,
          top: `${defectNameTooltip.top}px`,
          maxWidth: `${defectNameTooltip.maxWidth}px`,
          transform: `scale(${defectNameTooltip.scale})`,
          transformOrigin: '0 0',
        }"
      >
        {{ defectNameTooltip.text }}
      </div>
    </Teleport>
  </main>
</template>

<style scoped>
.defect-details-trigger { cursor: pointer; }
.defect-details-trigger:focus { outline: 2px solid #75c9e9; outline-offset: -2px; }
.defect-details-trigger:focus:not(:focus-visible) { outline: none; }

.production-dashboard {
  --panel: rgba(3, 20, 43, 0.9);
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  overflow: hidden;
  color: #eef7ff;
  font-family: 'Microsoft YaHei', 'PingFang SC', sans-serif;
  background: #020913 url('/dashboard-bg.png') center/cover no-repeat;
  font-variant-numeric: tabular-nums;
}
.production-dashboard.text-emphasis {
  font-weight: 600;
}
.production-dashboard.text-emphasis .attendance-item strong,
.production-dashboard.text-emphasis .kpi-item strong,
.production-dashboard.text-emphasis .top-row strong,
.production-dashboard.text-emphasis .ring-chart-wrap > strong,
.production-dashboard.text-emphasis .metric-empty {
  font-weight: 700;
}
.production-dashboard.text-emphasis :deep(.staff-copy strong),
.production-dashboard.text-emphasis :deep(.staff-copy span),
.production-dashboard.text-emphasis :deep(.staff-copy small) {
  font-weight: 600;
}

.production-dashboard.container-grid-aligned {
  --container-column-tracks: 540px minmax(0, 1fr) 820px;
  --container-column-gap: 14px;
  --container-row-gap: 12px;
}
.dashboard-header {
  box-sizing: border-box;
}
.dashboard-panel {
  box-sizing: border-box;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid #06679f;
  border-radius: 10px;
  background: linear-gradient(145deg, rgba(5, 31, 63, 0.9), rgba(2, 13, 30, 0.96));
  box-shadow: inset 0 0 24px rgba(0, 110, 196, 0.09);
}
.top-strip {
  height: 132px;
  padding: 14px 24px 12px;
  display: grid;
  grid-template-columns: 632px minmax(0, 1fr) 748px;
  gap: 14px;
  box-sizing: border-box;
}
.attendance-card,
.kpi-card,
.identity-card {
  display: grid;
  align-items: stretch;
}
.attendance-card {
  grid-template-columns: repeat(3, 1fr);
}
.attendance-item {
  display: grid;
  grid-template-columns: 60px 1fr;
  grid-template-rows: 28px 42px;
  align-content: center;
  align-items: center;
  padding: 8px 17px;
  border-right: 1px solid #15405e;
}
.attendance-item:last-child {
  border-right: 0;
}
.metric-icon-slot {
  grid-row: 1 / 3;
  width: 48px;
  height: 48px;
  display: block;
  flex: 0 0 auto;
}
.metric-label {
  color: #c8d7e7;
  font-size: 20px;
  line-height: 24px;
}
.attendance-item strong {
  font-size: 36px;
  font-weight: 500;
  line-height: 42px;
}
.kpi-card {
  grid-template-columns: repeat(6, minmax(0, 1fr));
}
.kpi-item {
  display: grid;
  grid-template-columns: 38px minmax(0, 1fr);
  grid-template-rows: 38px 42px;
  align-content: center;
  column-gap: 8px;
  padding: 0 10px;
  border-right: 1px solid #174461;
}
.kpi-icon-slot {
  grid-row: 1 / 3;
  width: 34px;
  height: 44px;
  align-self: center;
}
.kpi-item:last-child {
  border-right: 0;
}
.kpi-label {
  align-self: end;
  color: #c8d7e7;
  font-size: 18px;
  text-align: left;
}
.kpi-item strong {
  align-self: start;
  font-size: 34px;
  font-weight: 500;
}
.identity-card {
  grid-template-columns: 0.88fr 1.24fr 1.2fr;
}
.identity-card > div {
  display: grid;
  grid-template-columns: 38px minmax(0, 1fr);
  grid-template-rows: 35px 35px;
  align-content: center;
  column-gap: 8px;
  padding: 0 16px;
  border-right: 1px solid #174461;
}
.identity-icon-slot {
  grid-row: 1 / 3;
  width: 34px;
  height: 44px;
  align-self: center;
}
.identity-card > div:last-child {
  border-right: 0;
}
.identity-card > div > span:not(.metric-icon-slot) {
  align-self: end;
  color: #c6d6e6;
  font-size: 18px;
}
.identity-card strong {
  align-self: start;
  overflow: hidden;
  color: #f5f9ff;
  font-size: 24px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dashboard-grid {
  height: calc(100% - 236px);
  padding: 0 24px 22px;
  display: grid;
  grid-template-columns: 540px minmax(0, 1fr) 820px;
  gap: 14px;
  box-sizing: border-box;
}
.left-column {
  display: grid;
  grid-template-rows: var(--standard-staff-height, 330px) var(--standard-order-height, 242px) minmax(428px, 1fr) 110px;
  gap: 12px;
}
.left-column.without-deployment-point {
  grid-template-rows: var(--standard-staff-height, 330px) var(--standard-order-height, 242px) minmax(368px, 1fr);
}
.center-column {
  display: grid;
  grid-template-rows: 410px 430px 278px;
  gap: 12px;
}
.right-column {
  display: grid;
  grid-template-rows: 604px minmax(330px, 1fr) 170px;
  gap: 12px;
}
.right-column.without-environment,
.right-column.environment-only {
  grid-template-rows: 604px minmax(0, 1fr);
}
.container-grid-aligned .top-strip,
.container-grid-aligned .dashboard-grid {
  grid-template-columns: var(--container-column-tracks);
  gap: var(--container-column-gap);
}
.container-grid-aligned .dashboard-grid,
.container-grid-aligned .left-column,
.container-grid-aligned .center-column,
.container-grid-aligned .right-column {
  min-height: 0;
}
.container-grid-aligned .left-column {
  grid-template-rows: var(--standard-staff-height, 330px) var(--standard-order-height, 242px) minmax(428px, 1fr) 110px;
  gap: var(--container-row-gap);
}
.container-grid-aligned .left-column.without-deployment-point {
  grid-template-rows: var(--standard-staff-height, 330px) var(--standard-order-height, 242px) minmax(368px, 1fr);
}
.container-grid-aligned .center-column {
  grid-template-rows: 410px 430px minmax(278px, 1fr);
  gap: var(--container-row-gap);
}
.container-grid-aligned .right-column {
  gap: var(--container-row-gap);
}
h2 {
  margin: 0;
  color: #f4f8ff;
  font-size: 22px;
  font-weight: 650;
}
.order-panel,
.project-panel,
.point-panel,
.station-panel,
.station-table-panel,
.quality-panel,
.top3-panel,
.device-panel {
  padding: 14px 16px;
}
.order-panel {
  display: flex;
  flex-direction: column;
}
.project-panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.project-panel :deep(.a6-region-panel) {
  flex: 1;
  min-height: 0;
}
/*
 * 2026-11-04「线体看板-通用」用户反馈（截图圈出「实际出勤」「标准人力」两列）：
 * 「剔除实际出勤和标准人力空间，给到岗位名称字段的宽度」。
 * 原来三列各占 1/3（`A6RegionPanel` 的 `width: calc(100% / 3)`），只有一位数的列和岗位名称一样宽，
 * 长岗位名被截成「扣合LCD FPC/导…」。现在：
 *   · 实际出勤 / 标准人力 收窄到 `5em`（18px 字号下 = 90px）—— 刚好放下「实际出勤」四个字 + 内边距，
 *     再窄表头本身就会被省略；用 em 而非百分比，小面板（1280/1366）也不会把表头挤掉。
 *   · 岗位名称 `width: auto` 吃掉剩余全部宽度（2560 面板 326px、1920 面板 200px，改前分别是 168/126）。
 * 只作用于通用看板的岗位人力表（`.project-panel` 下的 STAFF 变体）；HMI 的 60/20/20 与站位 WIP 表不动。
 */
.project-panel :deep([data-variant='STAFF'] .a6-region-table th:first-child),
.project-panel :deep([data-variant='STAFF'] .a6-region-table td:first-child) {
  width: auto;
}
.project-panel :deep([data-variant='STAFF'] .a6-region-table th:nth-child(n + 2)),
.project-panel :deep([data-variant='STAFF'] .a6-region-table td:nth-child(n + 2)) {
  width: 5em;
}
.order-panel__viewport {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
/* 表头在滚动区域外，滚动条仅占据数据区的高度。 */
.order-panel__body,
.point-panel__body {
  display: block;
  flex: 1;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-color: #0877ab #051a2e;
  scrollbar-width: thin;
}
.order-panel__body::-webkit-scrollbar,
.point-panel__body::-webkit-scrollbar {
  width: 6px;
}
.order-panel__body::-webkit-scrollbar-track,
.point-panel__body::-webkit-scrollbar-track {
  background: #051a2e;
}
.order-panel__body::-webkit-scrollbar-thumb,
.point-panel__body::-webkit-scrollbar-thumb {
  background: #0877ab;
  border-radius: 3px;
}
.order-panel__viewport table,
.deployment-point-table {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  border-collapse: separate;
  border-spacing: 0;
}
.order-panel__viewport thead,
.deployment-point-table thead {
  display: table;
  flex: 0 0 auto;
  width: calc(100% - var(--table-body-scrollbar-width, 0px));
  table-layout: fixed;
}
.order-panel__body tr,
.point-panel__body tr {
  display: table;
  width: 100%;
  table-layout: fixed;
}
.order-panel__viewport thead th,
.deployment-point-table thead th {
  position: static;
  z-index: 3;
  /* 使用完全不透明的背景，避免主题半透明表头在滚动时透出数据行。 */
  background: #093259 !important;
  background-image: none !important;
  background-color: #093259 !important;
}
table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}
th,
td {
  height: 42px;
  padding: 0 10px;
  border: 1px solid rgba(18, 92, 141, 0.6);
  color: #e8f0fa;
  font-size: 15px;
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
th {
  height: 38px;
  color: #cbdbea;
  background: rgba(9, 50, 89, 0.58);
  font-weight: 600;
}
.point-panel h2,
.station-panel > h2 {
  height: 34px;
}
.order-panel th:first-child {
  /* 工单号允许省略，悬浮提示展示完整内容；数量列优先保证完整显示。 */
  width: 30%;
  text-align: left;
}
.order-panel td:first-child {
  width: 30%;
  text-align: left;
}
.order-panel th,
.order-panel td {
  box-sizing: border-box;
  padding-right: 5px;
  padding-left: 5px;
  /* 0929（第 3 轮「线体看板-通用表格字号统一」）：不再单独写 14px，
     与区域 6（A6）/ 区域 8（FPY/PY）表头同号（基准 18px，见 --line-board-table-font-size）。 */
  font-size: var(--line-board-table-font-size, 18px);
  font-weight: var(--line-board-table-font-weight);
}
.order-panel th:not(:first-child),
.order-panel td:not(:first-child),
.hmi-work-order-panel th:not(:first-child),
.hmi-work-order-panel td:not(:first-child) {
  width: 17.5%;
}
.order-cell-text {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.order-cell-tooltip {
  position: fixed;
  z-index: 3000;
  box-sizing: border-box;
  width: max-content;
  padding: 6px 10px;
  border: 1px solid #303133;
  border-radius: 4px;
  color: #fff;
  background: #303133;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.2);
  font-family: 'Microsoft YaHei', 'PingFang SC', sans-serif;
  font-size: 18px;
  line-height: 1.5;
  white-space: normal;
  overflow-wrap: break-word;
  transform-origin: 0 0;
  pointer-events: none;
}
.order-cell-tooltip::before {
  position: absolute;
  left: var(--arrow-left);
  bottom: -5px;
  width: 8px;
  height: 8px;
  background: #303133;
  content: '';
  transform: translateX(-50%) rotate(45deg);
}
.order-cell-tooltip[data-placement='bottom']::before {
  top: -5px;
  bottom: auto;
}
.point-summary {
  height: 102px;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  border: 1px solid rgba(18, 92, 141, 0.6);
}
.point-summary span {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border-right: 1px solid rgba(18, 92, 141, 0.6);
  color: #b8c9d9;
}
.point-summary span:last-child {
  border-right: 0;
}
.point-summary strong {
  color: #fff;
  font-size: 22px;
}
.point-panel {
  display: grid;
  grid-template-rows: minmax(0, 1fr);
}
.deployment-point-table {
  height: 100%;
}
/* 点检接口固定一行汇总：正文铺满表头下方，不保留固定行高造成的空白。 */
.standard-line .point-panel__body {
  display: grid;
  grid-template-rows: minmax(0, 1fr);
}
.standard-line .point-panel__body tr {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  min-height: 0;
}
.standard-line .deployment-point-table .point-panel__body td {
  display: flex;
  align-items: center;
  justify-content: center;
  width: auto;
  /* 覆盖全局主题的 30px 固定高度，兼容压缩构建的选择器优先级。 */
  height: auto !important;
  min-height: 0;
}
.deployment-point-table th,
.deployment-point-table td {
  box-sizing: border-box;
  width: 26%;
}
.hourly-panel {
  display: grid;
  grid-template-rows: 58px minmax(0, 1fr);
  padding: 14px 18px 8px;
}
.hourly-panel > :deep(.base-chart) {
  min-height: 0;
}
.panel-header {
  height: 58px;
  display: grid;
  /* 三列结构：① 标题+单位 ② 班次标签槽位 ③ 累计投入/产出/达成率。
     2026-09-27 用户裁定：「白班/夜班」标签不再展示（班次仍按时间自动解析，只用于取数）。
     槽位 ② 保留为空占位，否则 `<p>` 会自动落到 180px 列而被挤窄。 */
  grid-template-columns: 190px 180px minmax(0, 1fr);
  align-items: start;
  border-bottom: 1px solid rgba(15, 85, 132, 0.55);
}
.panel-header > div:first-child span {
  display: block;
  margin-top: 6px;
  color: #b3c4d4;
  font-size: 13px;
}
.panel-header p {
  margin: 5px 0 0;
  color: #c7d6e4;
  font-size: 15px;
  text-align: right;
}
.panel-header p i {
  display: inline-block;
  height: 14px;
  margin: 0 12px;
  border-left: 1px solid #225172;
}
.station-panel {
  display: grid;
  grid-template-rows: 34px minmax(0, 1fr);
}
/*
 * 通用侧的工站图外包层：改成 `display: grid` 只是让 `HorizontalScrollingChart`（左侧固定 Y 轴 +
 * 右侧滚动视口 + 底部自绘滚动条）撑满这一行；面板行分配（34px 标题 + 其余）不变。
 */
.station-chart {
  display: grid;
  min-width: 0;
  min-height: 0;
}
.station-table-panel {
  display: block;
}
.station-table-viewport {
  height: 100%;
  overflow-x: auto;
  overflow-y: hidden;
  /**
   * 横向浏览的可见性与手感（2026-09-28 审查补齐）：
   *   · 滚动条 6px 并随主题着色 —— 之前**未主题化**，Windows/Chrome 70 上是默认浅色
   *     经典滚动条（12~17px），会把面板底部仅剩的 16px 余量吃掉；
   *   · 溢出时才给 grab 手型与提示，不溢出时与之前完全一致；
   *   · 拖动中才 `user-select:none`（不夺走平时的文本选择能力）。
   */
  scrollbar-width: thin;
  scrollbar-color: #0877ab #051a2e;
}
.station-table-viewport.is-scrollable {
  cursor: grab;
}
.station-table-viewport.is-dragging {
  cursor: grabbing;
  user-select: none;
  -webkit-user-select: none;
}
.station-table-viewport::-webkit-scrollbar {
  height: 6px;
}
.station-table-viewport::-webkit-scrollbar-track {
  background: #051a2e;
}
.station-table-viewport::-webkit-scrollbar-thumb {
  background: #0877ab;
  border-radius: 3px;
}
.station-table-viewport::-webkit-scrollbar-thumb:hover {
  background: #0a8fc9;
}
.station-table-panel table {
  height: 100%;
}
/**
 * #6（线体看板-通用）：FPY/PY 明细固定显示 **8 个工序列**，其余横向滚动。
 *
 * 列宽推导：2K 画布下本表可视宽实测 1090px（clientWidth，布局 px，不受画布缩放的
 * transform 影响），减去行首「工序」列约 121px = 969px，8 列均分约 121px。
 * 因此每列固定 121px 时，**恰好 8 列可见**，第 9 列起需要拖动；
 * 表格少于 8 列时仍由 `width: 100%` 铺满面板，避免右侧留空。
 * 工序已按「目标 − 实际」降序（差值最大的排最左），所以无需拖动就能看到
 * 缺口最大的 8 道工序。
 *
 * 此前列宽是 auto（9 列一起塞进 1090px ≈ 121px/列），远距离下字与列都偏挤。
 */
.fixed-station-matrix th:not(:first-child),
.fixed-station-matrix td:not(:first-child) {
  width: 121px;
  min-width: 121px;
  box-sizing: border-box;
  white-space: nowrap;
}
.fixed-station-matrix th:first-child,
.fixed-station-matrix td:first-child {
  width: 121px;
  min-width: 121px;
  box-sizing: border-box;
}
/**
 * R41：与 HMI 侧同款 —— FPY/PY 明细的首列「工序」整列冻结。
 * sticky 列必须是不透明底色（面板原本是半透明渐变，透过去会看到滚动内容）。
 * 表头行保留表头色，表体行用面板深色，避免看起来「表头掉色」。
 */
.station-table-panel table thead tr > :first-child {
  position: sticky;
  left: 0;
  z-index: 2;
  background: #0b3255;
}
.station-table-panel table tbody tr > :first-child {
  position: sticky;
  left: 0;
  z-index: 2;
  background: #041428;
}
@supports not (position: sticky) {
  .station-table-panel table thead tr > :first-child,
  .station-table-panel table tbody tr > :first-child {
    position: static;
  }
}
.station-table-panel th,
.station-table-panel td {
  height: 37px;
  font-size: var(--line-board-table-font-size, 18px);
}
.project-panel :deep(.a6-region-table th),
.project-panel :deep(.a6-region-table td),
.point-panel th,
.point-panel td {
  font-size: var(--line-board-table-font-size, 18px);
}

/* 通用线体看板截图标注的三块表格：工单、站位/WIP、FPY/PY 明细统一普通字重。 */
.production-dashboard.standard-line .order-panel th,
.production-dashboard.standard-line .order-panel td,
.production-dashboard.standard-line .project-panel :deep(.a6-region-table th),
.production-dashboard.standard-line .project-panel :deep(.a6-region-table td),
.production-dashboard.standard-line .station-table-panel th,
.production-dashboard.standard-line .station-table-panel td {
  font-weight: 400 !important;
}
.fixed-station-matrix .station-matrix-label {
  color: #f4f8ff;
  font-weight: 600;
}
.quality-panel {
  display: grid;
  grid-template-rows: minmax(0, 1fr);
  gap: 10px;
}
.quality-panel.quality-dual {
  grid-template-rows: minmax(0, 1fr) minmax(0, 1fr);
}
.quality-row {
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  gap: 12px;
  min-height: 0;
}
.quality-row.without-top3 {
  grid-template-columns: minmax(0, 1fr);
}
.quality-panel.without-top3 {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: minmax(0, 1fr);
}
.quality-panel.without-top3 .quality-row {
  display: contents;
}
.quality-panel.without-top3 .quality-row:first-child .ring-card {
  grid-column: 1;
}
.quality-panel.without-top3 .quality-row:last-child .ring-card {
  grid-column: 2;
}
.quality-row--rings {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.top3-panel {
  display: grid;
  grid-template-rows: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.ring-card,
.top3-card {
  min-height: 0;
  border: 1px solid #075e9a;
  border-radius: 8px;
  background: rgba(2, 16, 36, 0.52);
  overflow: hidden;
}
.ring-card {
  display: grid;
  grid-template-rows: 36px minmax(0, 1fr) 30px;
  text-align: center;
}
.ring-card h3,
.top3-card h3 {
  margin: 0;
  padding: 8px 12px;
  font-size: 17px;
  font-weight: 600;
}
.ring-card > span {
  color: #c7d5e3;
  font-size: 14px;
}
.ring-chart-wrap {
  position: relative;
  min-height: 0;
}
.ring-chart-wrap > :deep(.base-chart) {
  position: absolute;
  /* 长写不用 `inset` 简写：简写需 Chrome 87，且只有 `vite build` 的 lightningcss 会展开，
     `vite dev` 不过 lightningcss（详见 DashboardSnapshotStatusBanner.vue 的说明）。 */
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
}
.ring-chart-wrap > strong {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  display: grid;
  place-items: center;
  color: #04d9ff;
  font-size: 25px;
  font-weight: 500;
  pointer-events: none;
}
.top3-card {
  /* 标题保留自身高度，数据行均分剩余空间，随面板高度拉开间距。 */
  display: grid;
  grid-template-rows: max-content;
  grid-auto-rows: minmax(0, 1fr);
  padding: 0 14px 8px;
}
.top-row {
  min-height: 0;
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr) 38px 70px;
  align-items: center;
  gap: 10px;
  border-bottom: 1px solid rgba(21, 85, 128, 0.5);
  font-size: 16px;
}
.top-row b,
.top-row em {
  height: 27px;
  display: grid;
  place-items: center;
  border-radius: 3px;
  color: #fff;
  font-style: normal;
}
.top-row strong {
  text-align: right;
  font-weight: 500;
}
/*
 * 2026-09-29 客户口径：区域 9 的「一次良率 / 最终良率 TOP3」不良现象名
 * **最多两行**，超出两行用省略号截断；完整名称由悬浮提示显示。
 *
 * 兼容性：`-webkit-box` + `-webkit-line-clamp` 是 Chrome 6+ 的写法（现场 Chrome 70 可用），
 * **不用**标准 `line-clamp`（Chrome 未实现）与 `text-wrap` 等新特性。
 */
.top-row-name {
  min-width: 0;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  white-space: normal;
  overflow-wrap: break-word;
  word-break: break-word;
  line-height: 1.3;
}
.rank-1 {
  background: #f03525;
}
.rank-2 {
  background: #e68a00;
}
.rank-3 {
  background: #087df0;
}
.device-panel {
  display: flex;
  flex-direction: column;
}
.device-viewport {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: 7px;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-color: #0877ab #051a2e;
  scrollbar-width: thin;
  scroll-snap-type: x proximity;
  cursor: grab;
  touch-action: pan-y;
}
.device-viewport:active {
  cursor: grabbing;
}
.device-column {
  flex: 0 0 94px;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 10px 8px;
  box-sizing: border-box;
  border: 1px solid #0870aa;
  border-radius: 7px;
  background: rgba(3, 22, 43, 0.76);
  scroll-snap-align: start;
}
.device-column h3 {
  margin: 0 0 8px;
  font-size: 19px;
}
.device-row {
  flex: 1 1 0;
  min-height: 0;
  display: grid;
  grid-template-columns: 14px 1fr;
  align-content: center;
  margin: 0;
  gap: 5px;
}
.device-row i {
  /* #2（0926 复核失败）：与 HMI 侧统一为 12px **正方块**。
     此前通用侧仍是 `border-radius: 50%` 的圆点，而同一条需求要求「所有看板的 ESD
     状态指示灯统一改为正方块」—— 两个入口外观不一致，现场看通用看板时仍是不醒目的圆点。 */
  width: 12px;
  height: 12px;
  /* 0929「线体看板-通用」#7（裁定：只做垂直居中）：名称现为两行，
     取消原先固定 4px 的上边距，改为相对名称块垂直居中。 */
  align-self: center;
  margin-top: 0;
  border-radius: 0;
  box-shadow: 0 0 8px currentColor;
}
.device-row i.normal,
.hmi-device-row i.normal {
  color: rgb(4, 199, 43);
  background: rgb(4, 199, 43);
}
.device-row i.warning,
.hmi-device-row i.warning {
  color: rgb(245, 201, 5);
  background: rgb(245, 201, 5);
}
.device-row i.alarm,
.hmi-device-row i.alarm {
  color: rgb(234, 68, 49);
  background: rgb(234, 68, 49);
}
.device-row i.inactive,
.hmi-device-row i.inactive {
  color: rgb(217, 217, 217);
  background: rgb(217, 217, 217);
}
.device-row i.empty,
.hmi-device-row i.empty {
  /* 无数据按现场口径显示与 PointStatus=3 相同的灰色。 */
  color: rgb(217, 217, 217);
  background: rgb(217, 217, 217);
}
.device-row span {
  font-size: 12px;
  /* 0929「线体看板-通用」#7：ESD 表格文字固定显示两行，超出剪掉；
     完整名称由 `title` 悬浮展示（模板已加 :title="row.label"）。
     `-webkit-line-clamp` 需要配合 display:-webkit-box + -webkit-box-orient，
     这两个属性 Chrome 70（及此前所有版本）均支持，不用 clamp()/line-clamp（新内核才有）。 */
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow-wrap: anywhere;
  word-break: break-word;
  line-height: 1.2;
}
.device-row small {
  grid-column: 2;
  color: #98aec2;
  font-size: 10px;
}
.environment-row {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 12px;
}
.gauge-card {
  position: relative;
  padding: 12px 12px 3px;
}

/* 线体看板-通用：按现场标注放大良率环形图文字，并给上下文字预留更清晰的间距。 */
.standard-line .ring-card {
  grid-template-rows: 48px minmax(0, 1fr) 40px;
  row-gap: 8px;
  align-self: center;
  height: 100%;
  max-height: 540px;
  box-sizing: border-box;
}
.standard-line .ring-card h3 {
  padding-top: 6px;
  font-size: 26px;
  line-height: 1.25;
}
.standard-line .ring-card > span {
  display: flex;
  align-items: center;
  justify-content: center;
  padding-bottom: 2px;
  font-size: 22px;
  line-height: 1.2;
}
.standard-line .ring-chart-wrap > strong {
  /*
   * 字号不再写死 36px：`useRingValueFontFit()` 量到圆环内径后把 px 值写进容器上的
   * `--ring-value-font-size`（公式见 `ringValueFontFit.ts`）。
   * 用户 2026-10-23：「字体太大…数值字体左右不要贴着内环…需要等比放大缩小适配
   * （之前显示隐藏功能会放大该区域环形图）」—— 环变大字号跟着变大，环变小跟着变小。
   * `36px` 只是 JS 落地前的兜底，与改前的现场值一致，避免首帧跳字。
   */
  font-size: var(--ring-value-font-size, 36px);
  line-height: 1;
  /* 量字宽 / 落字号期间都不允许折行，否则「宽度填满内圈」的口径会失效。 */
  white-space: nowrap;
}
.standard-line .kpi-item {
  grid-template-columns: minmax(0, 1fr);
  column-gap: 0;
}
.standard-line .kpi-icon-slot {
  display: none;
}
.standard-line .kpi-label,
.standard-line .kpi-item strong {
  text-align: center;
}
.metric-empty {
  display: grid;
  height: 100%;
  place-items: center;
  color: #9fb2c4;
  font-size: 32px;
  font-weight: 500;
}
.good {
  color: #43eb43 !important;
}
.warn {
  color: #ffad0a !important;
}
.bad {
  color: #ff3f37 !important;
}
.cyan {
  color: #00d8f3 !important;
}
.line_style .dashboard-panel {
  border-radius: 7px;
}

/* 线体看板日期需要在窄屏预览和 WIP 入口中保持完整可读。 */
.line_style .identity-card {
  grid-template-columns: 1.12fr 1.2fr 1.18fr;
}
.line_style .identity-card > div {
  grid-template-columns: 30px minmax(0, 1fr);
  column-gap: 6px;
  padding: 0 10px;
}
.line_style .identity-icon-slot {
  width: 28px;
  height: 40px;
}
.line_style .identity-card > div:first-child strong {
  overflow: visible;
  text-overflow: clip;
  letter-spacing: -0.02em;
}

/* 标准线体看板：保留区域外框，去掉仅用于嵌套分组的内部卡片边框。 */
/**
 * 0929（第 3 轮）：线体看板-通用「表格字号统一」的**唯一来源**。
 *
 * 基准 = 区域 6（A6 人员明细 / WIP）表头实测字号 **18px**（区域 8 的 FPY/PY 明细同为 18px，
 * 用 `.pi/tasks/measure-line-fonts.mjs` 在 2K mock 下量得）。
 * 此前「工单表」单独写 14px，与其余各表不一致，现场像两套字号。
 * 统一后通用侧所有表格的 th / td 都取这个变量，避免以后再各自漂移；
 * HMI 侧自有一套（`.hmi-panel th/td` 18px，HMI 工单表 19px），本变量不作用于 HMI。
 */
.production-dashboard.standard-line {
  --line-board-table-font-size: 18px;
  --standard-staff-height: 330px;
  --standard-order-height: 242px;
  --standard-row-gap: 12px;
  /* 与中间人员区 330px + 间隔 12px + 工单区 242px 对齐，
     设备异常面板因此向上补足高度并与「主要工站产能达成」等高。 */
  --standard-quality-height: calc(var(--standard-staff-height) + var(--standard-row-gap) + var(--standard-order-height));
  --standard-environment-height: 170px;
}

/* 通用各制程统一中间分区高度；点检及右侧模块显隐不挤压工站图。 */
.standard-line .left-column,
.standard-line .center-column,
.standard-line .right-column {
  gap: var(--standard-row-gap);
}
.standard-line .center-column {
  grid-template-rows:
    calc(var(--standard-staff-height) + var(--standard-row-gap) + var(--standard-order-height))
    minmax(0, 1fr)
    var(--standard-environment-height);
}

/* 表头及四行指标均分压缩后的可用高度，覆盖全局表格固定行高。 */
.standard-line .station-table-panel .fixed-station-matrix {
  table-layout: fixed;
}
.standard-line .station-table-panel .fixed-station-matrix th,
.standard-line .station-table-panel .fixed-station-matrix td {
  height: 20% !important;
  padding-top: 0 !important;
  padding-bottom: 0 !important;
  line-height: 1.2;
}

.standard-line :deep(.duty-staff-panel .staff-card) {
  border: 0;
  border-radius: 0;
  box-shadow: none;
}
.standard-line .quality-panel .ring-card,
.standard-line .quality-panel .top3-card,
.standard-line .top3-panel .top3-card {
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}
.standard-line .environment-row {
  overflow: hidden;
  border: 1px solid #06679f;
  border-radius: 10px;
  background: linear-gradient(145deg, rgba(5, 31, 63, 0.9), rgba(2, 13, 30, 0.96));
  box-shadow: inset 0 0 24px rgba(0, 110, 196, 0.09);
}
.standard-line .environment-row > .gauge-card {
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

/* --------------------------------------------------------------------------
 * DemoCustomer HMI presentation
 * The data contract and A6/A9/A10 render branches stay shared. This layer only
 * reproduces the dedicated HMI shell from the approved reference screen.
 * -------------------------------------------------------------------------- */
.production-dashboard.hmi-special {
  /* HMI 试验样板：主体切换到标准线体看板的深蓝色盘，便于和旧紫灰方案对比。 */
  --hmi-bg: var(--line-body-primary-bg, #0a1628);
  --hmi-panel: var(--line-body-secondary-bg, #0e1e35);
  --hmi-panel-border: rgba(130, 170, 205, 0.82);
  --hmi-border: var(--line-body-border-color, rgba(30, 58, 85, 0.76));
  --hmi-blue: #0b91cf;
  --hmi-green: #45e33d;
  --hmi-orange: #ef7a00;
  --hmi-red: #cf737e;
  --hmi-upper-row-height: calc(112px + 12px + 236px + 12px + 250px);
  width: 100%;
  height: 100%;
  color: #f7f9fc;
  background: var(--hmi-bg);
  font-family: 'Microsoft YaHei', 'PingFang SC', sans-serif;
}
.hmi-header {
  box-sizing: border-box;
}
.hmi-customer-logo {
  flex: 0 0 auto;
  width: 58px;
  height: 58px;
  object-fit: contain;
}
.hmi-kpi-strip {
  height: 92px;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  padding: 10px 18px;
  gap: 1px;
  box-sizing: border-box;
  background: var(--hmi-bg);
}
.hmi-kpi-item {
  display: grid;
  grid-template-columns: 1fr 1fr;
  align-items: center;
  border: 1px solid #f3f5f9;
  color: #fff;
  background: #4edb43;
}
.hmi-kpi-item.is-input {
  background: var(--hmi-orange);
}
.hmi-kpi-item.is-output {
  background: #0b7bc4;
}
.hmi-kpi-item.is-difference {
  background: var(--hmi-red);
}
.hmi-kpi-item.is-difference.red b{
  color: #ff0000;
}
.hmi-kpi-item strong,
.hmi-kpi-item b {
  padding: 0 28px;
  font-size: 27px;
  font-weight: 700;
  text-align: center;
  white-space: nowrap;
}
.hmi-kpi-item b {
  align-self: stretch;
  border-left: 1px solid rgba(255, 255, 255, 0.72);
  box-sizing: border-box;
  display: grid;
  font-size: 31px;
  place-items: center;
}
.hmi-body-grid {
  height: calc(100% - 192px);
  display: grid;
  /* HMI 现场画面：左侧信息列略收窄，把空间留给中部产出图表。 */
  grid-template-columns: 530px minmax(0, 1fr) 760px;
  gap: 14px;
  padding: 8px 18px 16px;
  box-sizing: border-box;
}
.hmi-left-column,
.hmi-center-column,
.hmi-right-column {
  min-width: 0;
  min-height: 0;
  display: grid;
  gap: 12px;
}
.hmi-left-column {
  gap: 12px;
  grid-template-rows: 112px 236px 250px 100px minmax(250px, 1fr);
}
.hmi-center-column,
.hmi-right-column {
  /* 与左侧身份、工单、当班人员三行的累计高度保持同一条水平基准线。 */
  grid-template-rows: var(--hmi-upper-row-height) minmax(0, 1fr);
}
.hmi-center-column {
  --hmi-center-row-gap: 12px;
  gap: var(--hmi-center-row-gap);
}
.hmi-panel {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  box-sizing: border-box;
  border: 1px solid var(--hmi-panel-border);
  background: var(--hmi-panel);
}
.hmi-panel table {
  width: 100%;
  height: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}
.hmi-panel th,
.hmi-panel td {
  height: 38px;
  padding: 0 10px;
  border: 1px solid var(--hmi-panel-border);
  color: #f5f7fb;
  font-size: 19px;
  font-weight: 400;
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hmi-panel th {
  background: transparent;
}
.hmi-panel th {
  color: #fafbfe;
  font-weight: 600;
}
/* 缩放后统一按一个屏幕像素绘制，保留 CSS 边框占位，避免横竖线抗锯齿差异。 */
.has-screen-pixel-borders .hmi-panel,
.has-screen-pixel-borders .hmi-staff-panel,
.has-screen-pixel-borders .hmi-identity-panel > div,
.has-screen-pixel-borders .hmi-identity-panel span,
.has-screen-pixel-borders .hmi-station-table table,
.has-screen-pixel-borders .hmi-station-table th,
.has-screen-pixel-borders .hmi-station-table td {
  border-color: transparent !important;
}
.hmi-identity-panel {
  /* padding: 0 10px; */
  display: grid;
  grid-template-rows: repeat(3, 1fr);
}
.hmi-identity-panel > div {
  display: grid;
  /* HMI 身份信息：给时间/线别/机型标签留出稳定的阅读区，避免值区过宽造成左侧拥挤。 */
  grid-template-columns: 160px minmax(0, 1fr);
  align-items: center;
  border-bottom: 1px solid var(--hmi-panel-border);
  font-size: 20px;
}
.hmi-identity-panel > div:last-child {
  border-bottom: 0;
}
.hmi-identity-panel span {
  display: flex;
  align-items: center;
  align-self: stretch;
  border-right: 1px solid var(--hmi-panel-border);
  padding-left: 10px;
  color: #f0f3f9;
}
.hmi-identity-panel strong {
  font-weight: 400;
  padding-left: 10px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hmi-work-order-panel {
  align-self: stretch;
  height: auto !important;
  max-height: none !important;
  min-height: 0 !important;
  padding: 0 10px;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-color: rgba(130, 170, 205, 0.82) transparent;
  scrollbar-width: thin;
}
.hmi-work-order-panel table {
  height: auto;
  /* 少量工单按内容高度排列，余下空间留白，避免表格把行拉伸到整块面板。 */
  min-height: 0;
}
.hmi-work-order-panel thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--hmi-panel);
}
.hmi-work-order-panel::-webkit-scrollbar {
  width: 8px;
}
.hmi-work-order-panel::-webkit-scrollbar-track {
  background: transparent;
}
.hmi-work-order-panel::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: rgba(130, 170, 205, 0.82);
}
.hmi-work-order-panel td:first-child {
  text-align: left;
}
.hmi-work-order-panel th,
.hmi-work-order-panel td {
  box-sizing: border-box;
  /* 覆盖全局表格皮肤的 30px；表头与正文使用同一固定行高。 */
  height: 38px !important;
  border: 0;
  padding: 0 6px;
  font-weight: var(--line-board-table-font-weight);
}
.hmi-work-order-panel th:first-child,
.hmi-work-order-panel td:first-child {
  width: 30%;
}
.hmi-staff-panel {
  min-height: 0;
  padding: 10px !important;
  border-color: var(--hmi-panel-border) !important;
  border-radius: 0 !important;
  background: var(--hmi-panel) !important;
  box-shadow: none !important;
}
.hmi-staff-panel :deep(.staff-viewport) {
  min-height: 0;
}
.hmi-staff-panel :deep(.staff-page) {
  /* #12（0926 复核失败）："IPQC 人员头像上下排布紧贴，图片之间没有间距"。
     上一轮已把行间距从 0 提到 8px，但现场复测仍判紧凑，故再拉到 12px（画布 px）。
     面板高 250px、页顶偏移 45px，可用 205px；两行卡片 2×93 + 12 = 198px，仍有余量。
     仍用 grid `gap`（Chrome 57+），不用 flex gap（Chrome 84+）。 */
  gap: 12px;
}
.hmi-staff-panel :deep(.staff-card) {
  /* 照片的固有尺寸不参与撑高卡片，始终使用人员区分配的行高。 */
  grid-template-rows: minmax(0, 1fr);
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}
.hmi-staff-panel :deep(.staff-copy) {
  /* 2026-09-30：右边 padding 10 → **1px**（与通用侧同一条口径；`padding: 8px 10px` 的简写会覆盖掉基础样式的 1px）。 */
  padding: 8px 1px 8px 10px;
  gap: 4px;
}
/* #12 解决方案："适度增大单元格内的字体尺寸，以有效填字体与头像之间的空白"。
   三档字级各 +2/+1/+1px；头像高度 93px 由面板高度决定，字级仍在其内部，不会撑破卡片。 */
.hmi-staff-panel :deep(.staff-copy strong) {
  font-size: 21px;
}
.hmi-staff-panel :deep(.staff-copy span) {
  font-size: 19px;
}
.hmi-staff-panel :deep(.staff-copy small) {
  color: #f5f7fb;
  /* 2026-09-27 用户裁定（第二轮）：手机号加大，用户给出确定值 **19px**（并在通用模板同步）。
     17px（0926 #12）→ 20px（曾按“+3”实现）→ **19px**（用户确定值）。
     字号层级：岗位 21 / 姓名 19 / 手机号 19；卡片高 108px、三行 + gap 共 68px
     + 上下 padding 18px 仍在卡片内；文字可用宽 134 布局px，11 位号码在 19px 下约 116px，四档实测不截断。 */
  font-size: 19px;
}
.hmi-staff-panel :deep(.staff-card img),
.hmi-staff-panel :deep(.avatar-fallback) {
  /* 宽度交给 `.staff-card` 的 40% 那一列（改前写死 104px，而列宽只有 94px → 右侧被卡片 `overflow: hidden` 裁掉 10px）。 */
  width: 100%;
  min-height: 0;
}
.hmi-staff-panel :deep(.staff-card img) {
  /* 与板测照片完整显示的口径一致：按原始比例缩放，限制在照片栏内。
     不依赖图片加载时 grid 隐式行的百分比高度解析，避免大尺寸竖图被卡片裁切。 */
  height: auto;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  align-self: center;
  /* 有真实用户照片时不铺卡片底色；无照片的 fallback 仍保留占位底色。 */
  background: transparent;
}
.hmi-staff-panel :deep(.avatar-fallback) {
  background: #303854;
}
.hmi-attendance-panel {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 6px;
  padding: 4px 28px;
}
.hmi-attendance-item {
  width: 100%;
  min-width: 0;
  display: grid;
  grid-template-columns: 30px max-content minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  font-size: 19px;
  line-height: 24px;
}
.hmi-attendance-icon {
  width: 28px;
  height: 28px;
  display: block;
  color: var(--hmi-blue);
}
.hmi-attendance-item.is-attendance .hmi-attendance-icon {
  color: var(--hmi-green);
}
.hmi-attendance-item b {
  color: #fff;
  font-size: 22px;
  font-weight: 400;
  text-align: center;
  transform: translateX(4px);
}
.hmi-a6-panel {
  padding: 0;
  height: calc(100% + 4px);
  align-self: end;
  margin-top: -4px;
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.hmi-a6-panel :deep(.a6-region-panel) {
  flex: 1;
  min-height: 0;
  background: transparent;
}
.hmi-a6-panel :deep(.a6-region-viewport) {
  scrollbar-color: rgba(183, 194, 211, 0.55) rgba(41, 50, 78, 0.45);
}
.hmi-a6-panel :deep(.a6-region-table) {
  border-collapse: collapse;
}
.hmi-a6-panel :deep(.a6-region-table th),
.hmi-a6-panel :deep(.a6-region-table td) {
  height: 36px;
  padding: 0 8px;
  border: 0;
  color: #f7f8fb;
  font-size: 18px;
}
.hmi-a6-panel :deep(.a6-region-table th) {
  font-weight: 600;
  background: transparent;
}
.hmi-a6-panel :deep(.a6-region-viewport thead th) {
  background: rgba(53, 62, 89, 0.98);
}
/* HMI 岗位表：缩小字号，给两行岗位名称与相邻行之间保留上下留白。 */
.hmi-a6-panel :deep([data-variant='STAFF'] .a6-region-table th),
.hmi-a6-panel :deep([data-variant='STAFF'] .a6-region-table td) {
  font-size: 16px;
}
/* 岗位名称使用六成宽度，出勤与标准人力各占两成；表头与正文共用列宽。 */
.hmi-a6-panel :deep([data-variant='STAFF'] .a6-region-table th:first-child),
.hmi-a6-panel :deep([data-variant='STAFF'] .a6-region-table td:first-child) {
  width: 60%;
}
.hmi-a6-panel :deep([data-variant='STAFF'] .a6-region-table th:nth-child(n + 2)),
.hmi-a6-panel :deep([data-variant='STAFF'] .a6-region-table td:nth-child(n + 2)) {
  width: 20%;
}
/* 2026-11-05「线体看板-HMI」：岗位行不再固定 56px。
   16px 字 × 1.35 行高 + 上下各 6px 内边距 → 单行约 34px（紧凑），两行自动涨到约 55px；
   超过两行由 `.a6-position-name.is-two-line` 的 `-webkit-line-clamp: 2` 省略，行高不会再多。 */
.hmi-a6-panel :deep([data-variant='STAFF'] .a6-region-table td) {
  min-height: 34px;
  padding: 6px 8px;
  line-height: 1.35;
}
.hmi-a6-panel :deep(.a6-position-name.is-two-line) {
  max-height: 2.7em;
  line-height: 1.35;
}
.hmi-point-panel {
  padding: 0 10px;
}
.hmi-point-panel th,
.hmi-point-panel td {
  height: 41px;
  font-size: 18px;
}
.hmi-panel-title {
  /* R3 / R11：标题与下方 5 个指标之间留出「一个字符」的间隔。
     指标文本字号 20px，故 1 字符 = 20px，用 grid row-gap 承担
     （Chrome 57+ 支持 grid gap；不用 flex gap）。
     面板行高同步 82px → 102px，图表区少 20px（约 540px 仍有富余）。 */
  height: 102px;
  display: grid;
  grid-template-rows: 42px minmax(28px, 1fr);
  align-items: center;
  gap: 0;
  row-gap: 20px;
  padding: 6px 28px 4px;
  box-sizing: border-box;
  white-space: nowrap;
}
.hmi-panel-title h2 {
  grid-column: 1 / -1;
  grid-row: 1;
  width: 100%;
  margin: 0;
  align-self: center;
  justify-self: center;
  color: #fff;
  font-size: 27px;
  font-weight: 700;
  text-align: center;
}
.hmi-panel-metrics {
  grid-column: 1 / -1;
  grid-row: 2;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0;
  overflow: hidden;
}
.hmi-panel-title span {
  flex: 0 0 auto;
  font-size: 17px;
}
/* 指标按内容宽度排布，用左右 margin 撑开间距（Chrome 70 不支持 flex gap）。
   R11：5 个指标之间要「相互隔开 3 个字符距离」。字号 20px → 1 字符 = 20px，
   3 字符 = 60px。相邻两个 span 各出 30px 左右 margin，合计正好 60px。 */
.hmi-panel-metrics span {
  flex: 0 1 auto;
  margin: 0 30px;
  font-size: 20px;
  text-align: center;
}
.hmi-hourly-panel {
  display: grid;
  /* 与 .hmi-panel-title 的 102px 保持一致（R3 / R11 加了 20px 行间距）。 */
  grid-template-rows: 102px minmax(0, 1fr);
}
.hmi-station-panel {
  display: grid;
  grid-template-rows: minmax(0, 1fr) 185px;
  padding: 0 18px 12px;
}
.hmi-station-visual {
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 360px;
  gap: 14px;
}
/*
 * R82（用户 2026-10-08）：「主要工站产能达成及良率达成」这个标题太贴 a8 面板上边框，整体不协调 → 往下挪。
 *
 * 量测口径（都用**画布设计 px**，2K 画布是 `transform: scale()`）：
 *   `h2` 的行盒 40.5px（字号 27px），`.hmi-station-chart` 首行 = 「标题带」，标题 `align-self: center` 在其中居中；
 *   「净空」= `h2` 墨迹顶端 − 面板内容顶（`Range.getBoundingClientRect()`，比行盒顶再低 1px）。
 * 原型（`看板原型/18.HMI-线体看板/HMI线体看板1.jpg`：jpg × 0.7747 = 画布 px）：
 *   a8 面板上边框在 jpg 969（1 画布 px 边框 ≈ 1.29 jpg px）→ 内容顶 ≈ jpg 970.3；标题墨迹顶 jpg 984
 *   → 净空 **13.7 jpg px = 10.6 画布 px**。本仓改前只有 **4.75px**（(48 − 40.5) / 2 + 1），约为原型的一半 —— 用户看到的就是这个。
 * 改法：首行 48px → **60px**（标题仍居中）→ 净空 **10.75px**（≈ 原型），且标题上下留白由 4.75 / 3.75px 变为 **10.75 / 11.25px**（基本对称）。
 * 代价：图表区 343px → **331px**（ECharts `grid` inset 固定 66/46px → 绘图区 231px → 219px，柱仍直立、`400` 值标签不裁切）。
 * 不动的东西：a8 面板总高 / 行分配（`minmax(0,1fr) 185px`）、右侧「寄语」块、下方 FPY/PY 明细表 ——
 *   实测改前改后截图逐像素比对，差异**只落在**标题带与图表区（x ≤ 787、y ≤ 298 于面板截图内），寄语与表格零差异。
 */
.hmi-station-chart {
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-rows: 60px minmax(0, 1fr);
}
.hmi-station-chart h2 {
  margin: 0;
  align-self: center;
  color: #fff;
  font-size: 27px;
  font-weight: 700;
  text-align: center;
  white-space: nowrap;
}
.hmi-station-note {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 18px;
  padding: 18px 8px;
  box-sizing: border-box;
  color: #ef7a00;
  overflow: hidden;
}
.hmi-station-note p {
  margin: 0;
}
.hmi-station-note-cn {
  font-size: 24px;
  font-weight: 700;
  line-height: 1.45;
  white-space: nowrap;
}
.hmi-station-note-en {
  font-size: 20px;
  font-weight: 600;
  line-height: 1.5;
}
.hmi-station-chart :deep(.base-chart) {
  min-height: 0;
}
/* 表格宽度按视口九等分计算，首列冻结，超过八个工站才横向溢出。 */
.hmi-station-table-shell {
  position: relative;
  min-width: 0;
  min-height: 0;
}
.hmi-station-table {
  min-width: 0;
  min-height: 0;
  height: 100%;
  width: 100%;
  max-width: 100%;
  overflow-x: auto;
  overflow-y: hidden;
  /* 溢出时滚动条位于 shell 底部，滚轮和表格拖动继续使用本视口。 */
  scrollbar-width: none;
}
.hmi-station-table.is-scrollable {
  cursor: grab;
}
.hmi-station-table.is-dragging {
  cursor: grabbing;
  user-select: none;
  -webkit-user-select: none;
}
.hmi-station-table::-webkit-scrollbar {
  display: none;
}
.hmi-station-table-shell > .horizontal-scrollbar {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
}
.hmi-station-table table {
  width: var(--hmi-yield-table-width, 100%);
  /* 少于八个工站时同样铺满父容器。 */
  min-width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  border-top: 1px solid var(--hmi-panel-border);
}
.hmi-station-table table th,
.hmi-station-table table td {
  width: calc(100% / var(--hmi-yield-columns, 6));
  box-sizing: border-box;
  /* 每条边仅由一个单元格绘制，冻结首列也使用相同规则。 */
  border: 0;
  border-right: 1px solid var(--hmi-panel-border);
  border-bottom: 1px solid var(--hmi-panel-border);
}
/**
 * R10：FPY/PY 明细固定展示「工序」行表头列。
 *
 * 做法：首列整列 `position: sticky; left: 0`（Chrome 70 支持 sticky，Chrome 56+ 即有），
 * 横向滚动时工序名不随内容移出视野。冻结列必须给不透明底色，否则右侧单元格会透过来；
 * 底色与 `.hmi-panel` 一致（沿用 --hmi-panel 变量，Chrome 49+ 支持自定义属性）。
 * z-index 2：本表表头未做纵向 sticky，不存在与 thead 的层叠冲突；
 * 取 2 只是保证首列压在滚动进来的普通单元格之上。
 */
.hmi-station-table table tr > :first-child {
  position: sticky;
  left: 0;
  z-index: 2;
  border-left: 1px solid var(--hmi-panel-border);
  background: var(--hmi-panel);
}
/* 不支持 sticky 的内核退化为普通单元格，表格仍可横向滚动，只是首列不冻结。 */
@supports not (position: sticky) {
  .hmi-station-table table tr > :first-child {
    position: static;
  }
}
.hmi-station-panel table th,
.hmi-station-panel table td {
  height: 34px;
  font-size: 18px;
  line-height: 1.2;
}
.hmi-station-panel table td.below-target {
  color: #ea4431 !important;
}
.hmi-quality-panel {
  display: grid;
  grid-template-rows: minmax(0, 1fr) minmax(0, 1fr);
  gap: 6px;
  padding: 14px 8px;
}
.hmi-quality-row {
  min-height: 0;
  display: grid;
  /* 收窄环形图列并减少横向留白，把宽度留给两组异常 TOP3 名称。 */
  grid-template-columns: 240px minmax(0, 1fr);
  gap: 8px;
}
.hmi-quality-row.without-top3 {
  grid-template-columns: minmax(0, 1fr);
}
.hmi-ring-card,
.hmi-top3-card {
  position: relative;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 0;
}
.hmi-ring-card {
  --hmi-ring-footer-height: 64px;
  display: grid;
  grid-template-rows: minmax(0, 1fr) 30px;
  text-align: center;
}
.hmi-ring-card :deep(.base-chart) {
  min-height: 0;
}
.hmi-ring-card > strong {
  position: absolute;
  top: calc(50% - 15px);
  right: 0;
  height: 34px;
  left: 0;
  display: grid;
  place-items: center;
  transform: translateY(-50%);
  color: #1685ff;
  font-size: 28px;
  pointer-events: none;
}
.hmi-ring-card.is-final > strong {
  color: #9bc846;
}
.hmi-ring-card > span {
  position: absolute;
  top: calc(50% - 15px);
  right: 0;
  left: 0;
  z-index: 1;
  transform: translateY(-48px);
  color: #1685ff;
  font-size: 20px;
  font-weight: 700;
  pointer-events: none;
}
.hmi-ring-card.is-final > span {
  color: #9bc846;
}
.hmi-ring-card > em {
  color: #fff;
  font-size: 16px;
  font-style: normal;
}
.hmi-top3-card {
  display: grid;
  grid-auto-rows: 1fr;
  align-items: center;
  padding: 18px 8px;
  gap: 8px;
}
.hmi-top3-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 46px 76px;
  align-items: center;
  gap: 12px;
  font-size: 20px;
}
.hmi-top3-row span {
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;   /* 限制显示行数 */
  line-clamp: 2;           /* 标准属性，新浏览器支持 */
  /* 可选：防止长英文/数字不换行导致失效 */
  word-break: break-all;
}

/*
 * R76（线体看板 #1）：「不良现象」完整名称浮层。
 * 配色照图内 ECharts tooltip（HMI 侧两张图都为 `#29324e` 底 / `#77819a` 边框 / 白字）——
 * 悬浮在图上与悬浮在名称上看到的是同一族浮层。
 * ⚠️ **两块线体看板共用这一套取值**（用户 2026-09-30 裁定「同款浮层」）：
 *    通用侧本页两张图的 tooltip 自己就不统一（`rgba(3,16,36,.96)/#0876be` 与 `#0f2a45/#1a5d8e`），
 *    「照哪一张」没有唯一答案，取兄弟看板一致更好；若要逐页配色，加一个变体类即可。
 * 字号**不跟** ECharts 的 14px：名称本身是 20px，浮层比被截断的字还小就失去意义（大屏远距离看）。
 * ⚠️ 字号 / 内边距 / 最大宽度与脚本里的 `DEFECT_TOOLTIP_*` 常量是一对，两处必须同时改（定位按它们估算尺寸）。
 * ⚠️ 画布缩放（FHD 0.75× / 2K 1×）由 `placeDefectNameTooltip` 算出的 `transform: scale()` 跟上，
 *    与图内 tooltip（画在 canvas 里、自然随画布缩放）保持同一观感。
 * ⚠️ `position: fixed` 的浮层挂在 `body`（或全屏元素）上，不受任何 `overflow: hidden` 影响。
 */
.defect-name-tooltip {
  position: fixed;
  z-index: 3000;
  width: max-content;
  /* 兜底的宽度上限；真正的上限由脚本按画布缩放算好、以 inline `max-width` 覆盖（见上）。 */
  max-width: 520px;
  padding: 4px 10px;
  border: 1px solid #77819a;
  border-radius: 4px;
  color: #fff;
  background: #29324e;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.5);
  font-family: 'Microsoft YaHei', 'PingFang SC', sans-serif;
  font-size: 20px;
  line-height: 1.35;
  white-space: normal;
  overflow-wrap: break-word;
  pointer-events: none;
}
.hmi-top3-row b {
  display: grid;
  place-items: center;
  min-height: 42px;
  color: #fff;
  font-weight: 600;
}
.hmi-top3-row em {
  font-style: normal;
  text-align: right;
}
.hmi-top3-row .rank-1 {
  background: #ff121b;
}
.hmi-top3-row .rank-2 {
  background: #ed9220;
}
.hmi-top3-row .rank-3 {
  background: #ffd006;
}
.hmi-repair-table {
  grid-row: 1 / -1;
}
.hmi-repair-col--personnel {
  width: 26%;
}
.hmi-repair-col--quantity {
  width: 10%;
}
.hmi-repair-col--flow {
  width: 8%;
}
.hmi-repair-col--metric {
  width: 12%;
}
.hmi-repair-table thead th {
  height: 70px;
  padding: 6px 4px;
  font-size: 16px;
  line-height: 1.3;
  white-space: normal;
  overflow: visible;
  text-overflow: clip;
  overflow-wrap: anywhere;
  word-break: break-all;
  vertical-align: middle;
}
.hmi-repair-table tbody td {
  padding: 0 4px;
  font-size: 17px;
  white-space: nowrap;
}
.hmi-repair-table tbody td:first-child {
  padding: 6px 8px;
  line-height: 1.35;
  white-space: normal;
  overflow-wrap: break-word;
  word-break: break-all;
  text-overflow: clip;
}
.hmi-a10-panel {
  display: grid;
  /* FULL：为 ESD 区域预留 5 个完整设备列，温湿度仪表盘保持可见。 */
  grid-template-columns: minmax(0, 1fr) 234px;
  gap: 12px;
  padding: 12px;
}
.hmi-a10-panel.is-environment-only {
  grid-template-columns: minmax(0, 1fr);
}
.hmi-a10-panel.is-device-only {
  grid-template-columns: minmax(0, 1fr);
}
.hmi-a10-panel.is-device-only .hmi-device-column {
  /* ESD_ONLY：8 列完整铺开，避免最后一列只显示半列。 */
  flex-basis: 90px;
}
.hmi-device-viewport {
  min-width: 0;
  min-height: 0;
  display: flex;
  gap: 2px;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  cursor: grab;
  user-select: none;
  -webkit-user-select: none;
  touch-action: pan-y;
}
.hmi-device-viewport::-webkit-scrollbar {
  display: none;
}
.hmi-device-viewport:active {
  cursor: grabbing;
}
.hmi-device-column {
  /* 设备矩阵单列收窄，避免 A10 左侧矩阵在 HMI 预览中占宽过多。 */
  flex: 0 0 96px;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border: 2px solid #169ce2;
}
.hmi-device-column h3 {
  margin: 0;
  padding: 6px 0;
  border-bottom: 2px solid #169ce2;
  font-size: 18px;
  text-align: center;
}
.hmi-device-row {
  flex: 1 1 0;
  min-height: 0;
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 6px 4px;
  border-bottom: 1px solid rgba(208, 216, 230, 0.6);
  text-align: center;
}
/**
 * R6：区域 10（ESD 模组异常表）的状态指示灯改为正方块。
 *
 * 尺寸推导（用户裁定：边长 = 该格文字行高的一半；若比现值 12px 更小则取较大值）：
 *   单元格文字 `.hmi-device-row span / small` → font-size: 14px，line-height: 1.15
 *   → 行高 = 14 × 1.15 = 16.1px
 *   → 半个字符高度（按行高）= 8.05px；按字号本身算 = 7px
 *   两者都 < 现值 12px，按裁定「取较大值」→ 最终边长 = 12px。
 * 因此这一次实际生效的是形状变化：圆 → 正方块（同样 12×12 的视觉面积 +27%，
 * 现场看上去更显眼），而不是尺寸数值的放大。
 *
 * 仍沿单元格上分隔线摆放，不压住居中文字，也不溢出所在设备列。
 */
.hmi-device-row i {
  position: absolute;
  top: 10px;
  left: 10px;
  width: 10px;
  height: 10px;
  /* 正方块（不留圆角），替代原来的 border-radius: 50% 圆形指示灯。 */
  border-radius: 0;
  box-shadow: 0 0 6px currentColor;
}
.hmi-device-row span,
.hmi-device-row small {
  font-size: 14px;
  line-height: 1.15;
}
.hmi-device-row span {
  display: block;
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.hmi-device-row small {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-width: 0;
  max-width: 100%;
  text-align: center;
}
.hmi-gauge-column {
  min-width: 0;
  display: grid;
  grid-template-rows: 1fr 1fr;
  gap: 10px;
}
.hmi-a10-panel.is-environment-only .hmi-gauge-column {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: minmax(0, 1fr);
  align-self: stretch;
  height: 100%;
  gap: 12px;
  align-items: center;
}
/**
 * 温湿度仪表卡片（仅温湿度模式）。
 *
 * `aspect-ratio`（Chrome 88）在 chrome70 上被丢弃 → 高度退回 auto，卡片会塌成内容高。
 * 回退值刻意**不用固定 px**（卡片宽度由所在区域栅格决定，无法静态得知），
 * 而是用 `height: 100%` —— 卡片是 `.hmi-gauge-column`（`height: 100%`）里
 * `minmax(0, 1fr)` 那一行的网格项，百分比高度可解析，故旧内核下高度确定且不塌。
 *
 * ⚠️ 不能用 CSS 嵌套写 `@supports` —— 那是 Chrome 112+。
 */
.hmi-a10-panel.is-environment-only .hmi-gauge-card {
  width: 100%;
  /* chrome70 回退：填满所在网格行 */
  height: 100%;
}
.hmi-gauge-card {
  min-height: 0;
  position: relative;
  overflow: hidden;
}

@supports (aspect-ratio: 1 / 0.78) {
  .hmi-a10-panel.is-environment-only .hmi-gauge-card {
    height: auto;
    aspect-ratio: 1 / 0.78;
  }
}
.hmi-gauge-card :deep(.base-chart) {
  min-height: 0;
}
.hmi-gauge-card > strong {
  display: grid;
  height: 100%;
  place-items: center;
  font-size: 28px;
}

/* --------------------------------------------------------------------------
 * #25(b) 维修线专属样式
 * 由 props.isRepairLine 控制（缺省 false）。本组件不判断“是否维修线”，
 * 判定（路由/线体编码）由调用方完成后传入，此处只负责呈现。
 * 以琥珀色强调色替换常规生产线的蓝色主题，便于现场一眼区分维修线。
 * -------------------------------------------------------------------------- */
.production-dashboard.is-repair-line {
  --hmi-blue: #ff8f1f;
  --hmi-border: rgba(255, 143, 31, 0.62);
}
.production-dashboard.is-repair-line .hmi-panel,
.production-dashboard.is-repair-line .dashboard-panel {
  border-color: rgba(255, 143, 31, 0.62);
}
.production-dashboard.is-repair-line .hmi-panel th,
.production-dashboard.is-repair-line .hmi-panel td {
  border-color: rgba(255, 179, 92, 0.6);
}
.production-dashboard.is-repair-line .hmi-header {
  border-bottom-color: rgba(255, 143, 31, 0.85);
}
.production-dashboard.is-repair-line .hmi-station-panel table th,
.production-dashboard.is-repair-line .hmi-station-panel table td {
  border-color: rgba(255, 179, 92, 0.6);
}
</style>
