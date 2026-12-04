<script setup lang="ts">
/**
 * SMT维修工单看板
 *
 * 布局结构：
 * - 顶部：标题、更新时间、车间编号、SMT工单数
 * - 左上角：每日SMT维修工单趋势图
 * - 右侧：工单明细表格
 * - 左下角：SMT工单表格
 */

import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { useRoute } from 'vue-router'
import type { EChartsOptionType } from '@/plugins/echarts'
import TechHeader from '@/components/common/TechHeader.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import BaseChart from '@/components/chart/BaseChart.vue'
import DashboardChartFrame from '@/components/dashboard/DashboardChartFrame.vue'
import DashboardSnapshotStatusBanner from '@/components/dashboard/DashboardSnapshotStatusBanner.vue'
import IndustrialIcon from '@/components/dashboard/IndustrialIcon.vue'
import { globalWSManager } from '@/websocket/globalManager'
import { isDashboardApiMode } from '@/api/dashboardMode'
import { buildDashboardQuery } from '@/api/dashboardQuery'
import { normalizeDashboardSnapshotQuery } from '@/api/dashboardSnapshotScope'
import { fetchSmtRepairWorkOrderSnapshot } from '@/api/legacyDashboardSnapshots'
import {
  filterSmtRepairWorkOrderSummary,
  resolveSmtRepairWorkOrderSnRows,
  splitSmtRepairFilterSelection,
  type SmtRepairWorkOrderSummaryRow,
} from '@/api/kbn17SmtRepairWorkOrderMapping'
import { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'
import { useDashboardSnapshotDisplay } from '@/composables/useDashboardSnapshotDisplay'
import { applyDashboardSourceUpdatedAt, useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'
import { attachDetailTableRowSnap, releaseDetailTableRowSnapForElement } from '@/composables/useDetailTableRowSnap'
import { chartColors, chartRgba, lineChartPalette } from '@/config/chartColors'
import { createLinearGradient } from '@/chart/dashboardTheme'

const props = withDefaults(
  defineProps<{
    /** Portal 确认后的筛选值；直连路由则回退读取 route.query。 */
    previewQuery?: Record<string, string>
  }>(),
  {
    previewQuery: () => ({}),
  },
)

const route = useRoute()
const apiMode = isDashboardApiMode()
const portalQuery = computed(() => buildDashboardQuery(route.query, props.previewQuery))
const selectedMoCode = ref('')
const dataLoadedAt = ref<string | null>(null)

const readQueryValue = (key: string) => {
  const value = props.previewQuery[key] ?? route.query[key]
  const normalized = Array.isArray(value) ? value[0] : value
  const result = String(normalized ?? '').trim()
  // Portal 会为勾选字段保留旧版兼容标记，标记本身不应参与演示数据生成。
  return result === '1' ? '' : result
}

const activeFilters = computed(() => ({
  base: readQueryValue('base'),
  // 新筛选键优先，继续兼容历史直连链接中的 accountSet。
  department: readQueryValue('department') || readQueryValue('accountSet'),
  workshop: readQueryValue('workshop'),
  // 筛选面板统一显示“项目”，底层工单数据仍沿用 model 字段。
  project: readQueryValue('project') || readQueryValue('model'),
  customer: readQueryValue('customer'),
  workOrder: readQueryValue('workOrder'),
}))

const filterSummary = computed(() => {
  const values = Object.values(activeFilters.value).filter(Boolean)
  return values.length > 0 ? `筛选：${values.join(' / ')}` : '筛选：全部数据'
})

type WorkshopInfo = {
  workshopCode: string
  ts: string
  smtOrderCount: number
}

const workshopInfo = ref<WorkshopInfo>({
  workshopCode: 'TS4',
  ts: 'TS4',
  smtOrderCount: 60,
})

const filterSeed = computed(() => {
  const source = Object.entries(activeFilters.value)
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}:${value}`)
    .join('|')

  return [...source].reduce((total, character, index) => total + character.charCodeAt(0) * (index + 3), 17)
})

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

type TrendChartAxis = {
  countMin?: number
  countMax?: number
  countInterval?: number
  pctMin?: number
  pctMax?: number
  pctInterval?: number
}

/** 对齐 C# SmtRepairMoController / Java DefaultSmtRepairWorkOrderTrendQuery 的百分比轴。 */
function percentAxisRange(values: number[]): { min: number; max: number; interval: number } {
  const nums = values.filter((value) => Number.isFinite(value))
  if (nums.length === 0) return { min: 0, max: 100, interval: 20 }
  let min = Math.floor(Math.min(...nums))
  let max = Math.ceil(Math.max(...nums))
  if (min !== max) {
    const remainder = (max - min) % 5
    if (remainder > 0) min -= 5 - remainder
  }
  min -= 5
  max += 5
  if (min < 0) min = 0
  if (max <= min) max = min + 10
  return { min, max, interval: (max - min) / 5 }
}

function countAxisRange(values: number[]): { min: number; max: number; interval: number } {
  const nums = values.filter((value) => Number.isFinite(value))
  if (nums.length === 0) return { min: 0, max: 10, interval: 2 }
  const min = 0
  let max = Math.ceil(Math.max(...nums))
  max += 5
  if (max <= min) max = min + 10
  return { min, max, interval: (max - min) / 5 }
}

function resolveTrendPercentAxis(
  rates: number[],
  axis?: TrendChartAxis,
): { min: number; max: number; interval: number } {
  if (
    axis
    && Number.isFinite(axis.pctMin)
    && Number.isFinite(axis.pctMax)
    && Number.isFinite(axis.pctInterval)
    && (axis.pctInterval ?? 0) > 0
  ) {
    return {
      min: 0,
      max: axis.pctMax as number,
      interval: axis.pctInterval as number,
    }
  }
  return percentAxisRange(rates)
}

function resolveTrendCountAxis(
  counts: number[],
  axis?: TrendChartAxis,
): { min: number; max: number; interval: number } {
  if (
    axis
    && Number.isFinite(axis.countMin)
    && Number.isFinite(axis.countMax)
    && Number.isFinite(axis.countInterval)
    && (axis.countInterval ?? 0) > 0
  ) {
    return {
      min: 0,
      max: axis.countMax as number,
      interval: axis.countInterval as number,
    }
  }
  return countAxisRange(counts)
}

type DailyTrendData = {
  categories: string[]
  orderCount: number[]
  overdueOrderCount: number[]
  completedOrderCount: number[]
  closeRate: number[]
  axis?: TrendChartAxis
}

const defaultDailyTrendData: DailyTrendData = {
  categories: ['05-05', '05-06', '05-07', '05-08', '05-09', '05-10', '05-11', '05-12'],
  orderCount: [48, 45, 47, 62, 69, 54, 55, 60],
  overdueOrderCount: [24, 23, 23, 28, 31, 32, 37, 35],
  completedOrderCount: [86, 40, 46, 21, 20, 34, 59, 5],
  closeRate: [97.7, 90.91, 92, 75, 80, 87.18, 90.77, 55.56],
}

const toNumberSeries = (value: unknown, fallback: number[]) =>
  Array.isArray(value)
    ? value.map((item) => {
        const numeric = Number(item)
        return Number.isFinite(numeric) ? numeric : 0
      })
    : fallback

const normalizeDailyTrend = (data: Record<string, unknown>): DailyTrendData => ({
  categories: Array.isArray(data.categories)
    ? data.categories.map((item) => String(item))
    : defaultDailyTrendData.categories,
  orderCount: toNumberSeries(data.orderCount, defaultDailyTrendData.orderCount),
  overdueOrderCount: toNumberSeries(
    data.overdueOrderCount ?? data.overdueCount ?? data.qiLineHours,
    defaultDailyTrendData.overdueOrderCount,
  ),
  completedOrderCount: toNumberSeries(
    data.completedOrderCount ?? data.completedCount ?? data.jiangLineHours,
    defaultDailyTrendData.completedOrderCount,
  ),
  closeRate: toNumberSeries(data.closeRate ?? data.completionRate, defaultDailyTrendData.closeRate),
  axis: data.axis && typeof data.axis === 'object' ? data.axis as TrendChartAxis : undefined,
})

const dailyTrendData = ref<DailyTrendData>(defaultDailyTrendData)
const snByMo = ref<Record<string, WorkOrderDetail[]>>({})

/**
 * Portal 预览没有真实接口时，按筛选条件稳定地产生一组可扫读的演示数据。
 * 同一个筛选组合每次刷新都会得到同一组数据，便于演示和截图比对。
 */
const filteredDailyTrendData = computed<DailyTrendData>(() => {
  if (apiMode) return dailyTrendData.value
  const source = dailyTrendData.value
  const factor = 0.84 + (filterSeed.value % 19) / 100
  const drift = (filterSeed.value % 7) - 3

  return {
    categories: source.categories,
    orderCount: source.orderCount.map((value) => Math.max(8, Math.round(value * factor + drift))),
    overdueOrderCount: source.overdueOrderCount.map((value, index) =>
      Math.max(2, Math.round(value * (factor - 0.04) + (index % 2))),
    ),
    completedOrderCount: source.completedOrderCount.map((value) =>
      Math.max(3, Math.round(value * (factor + 0.03) + drift)),
    ),
    closeRate: source.closeRate.map((value, index) =>
      Number(clamp(value + drift * 0.7 + (index % 2 ? 0.35 : -0.25), 58, 99.8).toFixed(2)),
    ),
  }
})

const dailyTrendOption = computed<EChartsOptionType>(() => {
  const trend = filteredDailyTrendData.value
  const trendFont = {
    tooltip: 16,
    legend: 16,
    axis: 15,
    label: 15,
  }
  const countValues = [
    ...trend.orderCount,
    ...trend.overdueOrderCount,
    ...trend.completedOrderCount,
  ]
  const axisSource = apiMode ? dailyTrendData.value.axis : undefined
  const countAxis = resolveTrendCountAxis(countValues, axisSource)
  const percentAxis = resolveTrendPercentAxis(trend.closeRate, axisSource)

  return {
  backgroundColor: 'transparent',
  animationDuration: 420,
  animationDurationUpdate: 300,
  animationEasing: 'cubicOut',
  tooltip: {
    trigger: 'axis',
      axisPointer: { type: 'shadow', shadowStyle: { color: chartRgba.accentSoft } },
    backgroundColor: chartRgba.cardBg,
    borderColor: chartRgba.cardBorder,
    textStyle: { color: chartColors.textLight, fontSize: trendFont.tooltip },
    extraCssText: 'box-shadow: 0 6px 12px rgba(2, 9, 19, 0.48); border-radius: 8px;',
    formatter: (params: any) => {
      const items = Array.isArray(params) ? params : [params]
      const category = items[0]?.axisValue ?? ''
      return [
        String(category),
        ...items.map(
          (item: any) =>
            `${item.marker ?? ''}${item.seriesName}：${item.value}${item.seriesName === '关闭率' ? '%' : ''}`,
        ),
      ].join('<br/>')
    },
  },
  legend: {
    data: ['工单数', '超期工单数', '完工数', '关闭率'],
    textStyle: { color: chartColors.textLight, fontSize: trendFont.legend, fontWeight: 700 },
    top: 2,
    itemWidth: 14,
    itemHeight: 9,
    itemGap: 16,
  },
  grid: {
    left: 44,
    right: 48,
    bottom: 30,
    top: 42,
    containLabel: true,
  },
  xAxis: {
    type: 'category',
      data: trend.categories,
    axisLine: { lineStyle: { color: chartRgba.axisLine } },
    axisTick: { show: false },
    axisLabel: { color: chartColors.textLight, fontSize: trendFont.axis, fontWeight: 700 },
  },
  yAxis: [
    {
      type: 'value',
      name: '数量',
      min: countAxis.min,
      max: countAxis.max,
      interval: countAxis.interval,
      nameTextStyle: { color: chartColors.textLight, fontSize: trendFont.axis, fontWeight: 700 },
      axisLine: { show: false, lineStyle: { color: chartRgba.axisLine } },
      axisTick: { show: false },
      axisLabel: { color: chartColors.textLight, fontSize: trendFont.axis, fontWeight: 700 },
      splitLine: { lineStyle: { color: chartRgba.splitLine, type: 'dashed' } },
    },
    {
      type: 'value',
      name: '关闭率',
      min: percentAxis.min,
      max: percentAxis.max,
      interval: percentAxis.interval,
      nameTextStyle: { color: chartColors.textLight, fontSize: trendFont.axis, fontWeight: 700 },
      axisLine: { show: false, lineStyle: { color: chartRgba.axisLine } },
      axisTick: { show: false },
      axisLabel: { color: chartColors.textLight, fontSize: trendFont.axis, fontWeight: 700, formatter: '{value}%' },
      splitLine: { show: false },
    },
  ],
  series: [
    {
      name: '工单数',
      type: 'bar',
      data: trend.orderCount,
      itemStyle: {
        color: createLinearGradient(lineChartPalette.accent, lineChartPalette.primary, 0.98, 0.72),
        borderRadius: [3, 3, 0, 0],
      },
      barWidth: 24,
      barMaxWidth: 26,
      barGap: '12%',
      barCategoryGap: '30%',
      label: { show: true, position: 'top', distance: 4, color: lineChartPalette.accent, fontSize: trendFont.label, fontWeight: 700 },
      emphasis: { focus: 'series' },
    },
    {
      name: '超期工单数',
      type: 'bar',
      data: trend.overdueOrderCount,
      itemStyle: {
        color: createLinearGradient(chartColors.danger, chartColors.danger, 0.98, 0.78),
        borderRadius: [3, 3, 0, 0],
      },
      barWidth: 24,
      barMaxWidth: 26,
      barGap: '12%',
      label: { show: true, position: 'top', distance: 4, color: chartColors.danger, fontSize: trendFont.label, fontWeight: 700 },
      emphasis: { focus: 'series' },
    },
    {
      name: '完工数',
      type: 'bar',
      data: trend.completedOrderCount,
      itemStyle: {
        color: createLinearGradient(chartColors.success, chartColors.success, 0.98, 0.78),
        borderRadius: [3, 3, 0, 0],
      },
      barWidth: 24,
      barMaxWidth: 26,
      barGap: '12%',
      label: { show: true, position: 'top', distance: 4, color: chartColors.success, fontSize: trendFont.label, fontWeight: 700 },
      emphasis: { focus: 'series' },
    },
    {
      name: '关闭率',
      type: 'line',
      yAxisIndex: 1,
      data: trend.closeRate,
      smooth: true,
      itemStyle: { color: chartColors.warning },
      lineStyle: { width: 3, color: chartColors.warning },
      symbol: 'circle',
      symbolSize: 6,
      showSymbol: true,
      label: {
        show: true,
        position: 'top',
        distance: 7,
        color: chartColors.warning,
        fontSize: trendFont.label,
        fontWeight: 700,
        formatter: ({ value }: { value: unknown }) => `${value}%`,
      },
      emphasis: { focus: 'series' },
    },
  ],
  }
})

type WorkOrderDetail = {
  sn: string
  inboundDate: string
  receiver: string
  receiveTime: string
}

type WorkOrderSummary = {
  model: string
  orderNo: string
  totalStock: number
  time0_12h: number
  time12_24h: number
  time1_3d: number
  time3_7d: number
  time7dPlus: number
}

const workOrderDetailTop = ref<WorkOrderDetail[]>([
  { sn: 'HGA300F2', inboundDate: '2025-09-29 20:00:00', receiver: '杨成通', receiveTime: '2025-09-29 18:48:42' },
  { sn: 'HGA300D2', inboundDate: '2025-09-29 19:30:00', receiver: '赵文杰', receiveTime: '2025-09-29 17:30:15' },
  { sn: 'HGA300E1', inboundDate: '2025-09-29 18:00:00', receiver: '林纯辉', receiveTime: '2025-09-29 16:20:30' },
  { sn: 'HGA300A3', inboundDate: '2025-09-29 17:30:00', receiver: '王明', receiveTime: '2025-09-29 15:45:00' },
  { sn: 'HGA300B4', inboundDate: '2025-09-29 16:00:00', receiver: '李勇', receiveTime: '2025-09-29 14:30:20' },
  { sn: 'HGA300C5', inboundDate: '2025-09-29 15:00:00', receiver: '张伟', receiveTime: '2025-09-29 13:15:45' },
])

const workOrderSummary = ref<WorkOrderSummary[]>(apiMode ? [] : [
  {
    model: 'ALL',
    orderNo: '-',
    totalStock: 131,
    time0_12h: 45,
    time12_24h: 32,
    time1_3d: 28,
    time3_7d: 18,
    time7dPlus: 8,
  },
  {
    model: 'B7575',
    orderNo: '10HZW72LJ3A507225',
    totalStock: 11,
    time0_12h: 5,
    time12_24h: 3,
    time1_3d: 2,
    time3_7d: 1,
    time7dPlus: 0,
  },
  {
    model: 'B7839',
    orderNo: '10HZW72LJ3A507226',
    totalStock: 1,
    time0_12h: 0,
    time12_24h: 1,
    time1_3d: 0,
    time3_7d: 0,
    time7dPlus: 0,
  },
  {
    model: 'B7840',
    orderNo: '10HZW72LJ3A507227',
    totalStock: 15,
    time0_12h: 8,
    time12_24h: 4,
    time1_3d: 2,
    time3_7d: 1,
    time7dPlus: 0,
  },
  {
    model: 'B7841',
    orderNo: '10HZW72LJ3A507228',
    totalStock: 22,
    time0_12h: 10,
    time12_24h: 6,
    time1_3d: 4,
    time3_7d: 2,
    time7dPlus: 0,
  },
  {
    model: 'B7842',
    orderNo: '10HZW72LJ3A507229',
    totalStock: 18,
    time0_12h: 7,
    time12_24h: 5,
    time1_3d: 3,
    time3_7d: 2,
    time7dPlus: 1,
  },
  {
    model: 'B7843',
    orderNo: '10HZW72LJ3A507230',
    totalStock: 8,
    time0_12h: 3,
    time12_24h: 2,
    time1_3d: 2,
    time3_7d: 1,
    time7dPlus: 0,
  },
  {
    model: 'B7844',
    orderNo: '10HZW72LJ3A507231',
    totalStock: 12,
    time0_12h: 5,
    time12_24h: 4,
    time1_3d: 2,
    time3_7d: 1,
    time7dPlus: 0,
  },
])

const filteredWorkOrderSummary = computed<WorkOrderSummary[]>(() => {
  if (apiMode) {
    return filterSmtRepairWorkOrderSummary(workOrderSummary.value, {
      project: activeFilters.value.project,
      customer: activeFilters.value.customer,
      workOrder: activeFilters.value.workOrder,
    })
  }

  const sourceRows = workOrderSummary.value.filter((item) => item.model !== 'ALL')
  const factor = 0.86 + (filterSeed.value % 13) / 100

  const adjustedRows = sourceRows.map((item, index) => {
    const offset = (filterSeed.value + index) % 3
    const buckets = [item.time0_12h, item.time12_24h, item.time1_3d, item.time3_7d, item.time7dPlus].map(
      (value, bucketIndex) => Math.max(0, Math.round(value * factor + (bucketIndex === 4 ? offset % 2 : 0))),
    )

    return {
      ...item,
      totalStock: buckets.reduce((total, value) => total + value, 0),
      time0_12h: buckets[0],
      time12_24h: buckets[1],
      time1_3d: buckets[2],
      time3_7d: buckets[3],
      time7dPlus: buckets[4],
    }
  })

  const all = adjustedRows.reduce<WorkOrderSummary>(
    (summary, item) => ({
      ...summary,
      totalStock: summary.totalStock + item.totalStock,
      time0_12h: summary.time0_12h + item.time0_12h,
      time12_24h: summary.time12_24h + item.time12_24h,
      time1_3d: summary.time1_3d + item.time1_3d,
      time3_7d: summary.time3_7d + item.time3_7d,
      time7dPlus: summary.time7dPlus + item.time7dPlus,
    }),
    { model: 'ALL', orderNo: '-', totalStock: 0, time0_12h: 0, time12_24h: 0, time1_3d: 0, time3_7d: 0, time7dPlus: 0 },
  )

  return filterSmtRepairWorkOrderSummary([all, ...adjustedRows], activeFilters.value)
})

/** 对齐 C# divTableSmtMo：表体可视区域固定 20 行，超出滚动。 */
/**
 * 可视正文行数（原型约 9~10 行）。
 *
 * R77（客户 2026-09-30：「表格没有铺满容器，字体偏小」）：
 * 原来取 20 行 → 行高只有 28px，而字号公式 `rowHeight×0.42 + 8` 又被 `min(12, …)` 钉在天花板，
 * 于是**行高再大字号也不涨**、20 行时字号恒为 20px（原型 ~25px）。
 * 取 12 行后行高 ≈ 44px、字号 ≈ 26px，与原型同一量级；表格仍按 shell 高度铺满（见
 * `updateSmtMoTableLayout`：rowHeight = shell ÷ (VISIBLE + 2)）。
 */
const SMT_MO_VISIBLE_BODY_ROWS = 12

/**
 * 工单明细表（右栏）的可视行数。
 *
 * 原型里明细表约 17 行、行距 ~67 画布像素、字号 ~25px，并且**是要滚动的**
 * （24 条数据 > 17 行可视 → 出现滚动条）—— 见 `看板原型/15.SMT维修工单看板/SMT维修工单看板.jpg`。
 * 原来这里没传 `targetBodyRowCount`，行高固定 36px → 24 行只占 900px，
 * 容器 1224px 里下方空着 324px（客户第一句「表格没有铺满容器」）。
 * 传 17 之后由脚本按容器反解步距（≈68px），可视区被整行铺满，同时保留逐行滚动。
 */
const DETAIL_VISIBLE_BODY_ROWS = 17
const SMT_MO_MIN_ROW_HEIGHT_PX = 22

const smtMoTableShellRef = ref<HTMLElement | null>(null)
const smtMoBodyScrollRef = ref<HTMLElement | null>(null)
const detailTableWrapRef = ref<HTMLElement | null>(null)
const smtMoBodyViewportStyle = ref<Record<string, string>>({})
let smtMoLayoutFrame: number | undefined
let smtMoSnapBound = false
let smtMoScrollEndTimer: ReturnType<typeof window.setTimeout> | undefined
let detailTableSnap: { cleanup: () => void; refreshLayout: () => void } | undefined

const smtMoTableShellStyle = {
  '--smt-mo-visible-rows': String(SMT_MO_VISIBLE_BODY_ROWS),
} as const

function measureOccupiedHeight(element: HTMLElement): number {
  const style = getComputedStyle(element)
  const marginTop = Number.parseFloat(style.marginTop) || 0
  const marginBottom = Number.parseFloat(style.marginBottom) || 0
  return element.offsetHeight + marginTop + marginBottom
}

const TABLE_COL_PAD_PX = 10
const SMT_MO_COL_MIN_PX = 52
const DETAIL_COL_MIN_PX = 64

function applyColgroupWidths(table: HTMLTableElement, widths: number[]) {
  let colgroup = table.querySelector('colgroup')
  if (!colgroup) {
    colgroup = document.createElement('colgroup')
    table.prepend(colgroup)
  }
  // replaceChildren 需要 Chromium 86；旧 APK 在这里抛错会中断列宽和后续行高同步。
  while (colgroup.firstChild) colgroup.removeChild(colgroup.firstChild)
  for (const width of widths) {
    const col = document.createElement('col')
    col.style.width = `${width}px`
    colgroup.appendChild(col)
  }
  const tableWidth = widths.reduce((sum, width) => sum + width, 0)
  table.style.tableLayout = 'fixed'
  table.style.width = `${tableWidth}px`
  table.style.minWidth = `${tableWidth}px`
}

function expandWidthsToFill(widths: number[], available: number): number[] {
  const total = widths.reduce((sum, width) => sum + width, 0)
  if (available <= total || total <= 0) return widths
  const extra = available - total
  const grown = widths.map((width) => width + Math.floor((extra * width) / total))
  let leftover = available - grown.reduce((sum, width) => sum + width, 0)
  let index = 0
  while (leftover > 0) {
    grown[index % grown.length] += 1
    leftover -= 1
    index += 1
  }
  return grown
}

function measureNowrapColumnWidths(
  tables: HTMLTableElement[],
  colCount: number,
  minWidth: number,
): number[] {
  const widths = Array.from({ length: colCount }, () => minWidth)
  const touched = new Set<HTMLElement>()

  for (const table of tables) {
    table.style.tableLayout = 'auto'
    table.style.width = 'max-content'
    table.style.minWidth = 'max-content'
    table.querySelectorAll('col').forEach((col) => {
      if (col instanceof HTMLElement) col.style.width = ''
    })
    table.querySelectorAll('th, td').forEach((node) => {
      if (!(node instanceof HTMLTableCellElement)) return
      node.style.width = 'auto'
      node.style.maxWidth = 'none'
      node.style.overflow = 'visible'
      node.style.textOverflow = 'clip'
      node.style.whiteSpace = 'nowrap'
      touched.add(node)
    })
  }

  for (const table of tables) {
    void table.offsetWidth
    table.querySelectorAll('th, td').forEach((node) => {
      if (!(node instanceof HTMLTableCellElement)) return
      const index = node.cellIndex
      if (index < 0 || index >= colCount) return
      widths[index] = Math.max(widths[index], Math.ceil(node.scrollWidth) + TABLE_COL_PAD_PX)
    })
  }

  for (const node of touched) {
    node.style.width = ''
    node.style.maxWidth = ''
    node.style.overflow = ''
    node.style.textOverflow = ''
    node.style.whiteSpace = ''
  }

  return widths
}

function applySmtMoColumnWidths() {
  const shell = smtMoTableShellRef.value
  const body = smtMoBodyScrollRef.value
  if (!shell || !body) return

  const headerTable = shell.querySelector('.smt-mo-table-head')
  const bodyTable = body.querySelector('.smt-mo-table-body')
  if (!(headerTable instanceof HTMLTableElement) || !(bodyTable instanceof HTMLTableElement)) return

  const colCount = headerTable.querySelectorAll('thead th').length
  if (colCount === 0) return

  const minWidths = measureNowrapColumnWidths([headerTable, bodyTable], colCount, SMT_MO_COL_MIN_PX)
  const scroller = shell.querySelector('.smt-mo-table-hscroll')
  const available = scroller instanceof HTMLElement ? scroller.clientWidth : shell.clientWidth
  const widths = expandWidthsToFill(minWidths, available)
  const tableWidth = widths.reduce((sum, width) => sum + width, 0)

  applyColgroupWidths(headerTable, widths)
  applyColgroupWidths(bodyTable, widths)
  shell.style.setProperty('--smt-mo-col-model', `${widths[0] ?? SMT_MO_COL_MIN_PX}px`)
  shell.style.setProperty('--smt-mo-col-order', `${widths[1] ?? SMT_MO_COL_MIN_PX}px`)
  shell.style.setProperty('--smt-mo-col-metric', `${Math.max(...widths.slice(2), SMT_MO_COL_MIN_PX)}px`)
  shell.style.setProperty('--smt-mo-table-min-width', `${tableWidth}px`)
}

function applyDetailColumnWidths() {
  const wrap = detailTableWrapRef.value
  if (!wrap) return
  const table = wrap.querySelector('table')
  if (!(table instanceof HTMLTableElement)) return

  const colCount = table.querySelectorAll('thead th').length
  if (colCount === 0) return

  const minWidths = measureNowrapColumnWidths([table], colCount, DETAIL_COL_MIN_PX)
  const widths = expandWidthsToFill(minWidths, wrap.clientWidth)
  applyColgroupWidths(table, widths)
}

function measureSmtMoRowStride(fallback: number): number {
  const body = smtMoBodyScrollRef.value
  if (!body) return fallback
  const rows = Array.from(body.querySelectorAll('tbody tr')) as HTMLElement[]
  if (rows.length >= 2) {
    const stride = rows[1].offsetTop - rows[0].offsetTop
    if (stride > 0) return stride
  }
  if (rows[0] instanceof HTMLElement && rows[0].offsetHeight > 0) {
    return rows[0].offsetHeight
  }
  return fallback
}

function snapSmtMoBodyScroll() {
  const body = smtMoBodyScrollRef.value
  if (!body) return
  const stride = measureSmtMoRowStride(0)
  if (stride <= 0) return
  const max = Math.max(0, body.scrollHeight - body.clientHeight)
  const alignedMax = Math.floor((max + 0.5) / stride) * stride
  const next = Math.min(alignedMax, Math.max(0, Math.round(body.scrollTop / stride) * stride))
  if (Math.abs(body.scrollTop - next) > 0.5) body.scrollTop = next
}

function onSmtMoBodyScroll() {
  if (smtMoScrollEndTimer) window.clearTimeout(smtMoScrollEndTimer)
  smtMoScrollEndTimer = window.setTimeout(snapSmtMoBodyScroll, 100)
}

function onSmtMoBodyWheel(event: WheelEvent) {
  const body = smtMoBodyScrollRef.value
  if (!body) return
  const stride = measureSmtMoRowStride(0)
  if (stride <= 0 || Math.abs(event.deltaY) < 1) return
  event.preventDefault()
  const direction = event.deltaY > 0 ? 1 : -1
  const max = Math.max(0, body.scrollHeight - body.clientHeight)
  const alignedMax = Math.floor((max + 0.5) / stride) * stride
  const current = Math.round(body.scrollTop / stride) * stride
  body.scrollTop = Math.min(alignedMax, Math.max(0, current + direction * stride))
}

function bindSmtMoRowSnap() {
  const body = smtMoBodyScrollRef.value
  if (!body || smtMoSnapBound) return
  smtMoSnapBound = true
  body.addEventListener('wheel', onSmtMoBodyWheel, { passive: false })
  body.addEventListener('scroll', onSmtMoBodyScroll, { passive: true })
  body.addEventListener('scrollend', snapSmtMoBodyScroll)
}

function unbindSmtMoRowSnap() {
  const body = smtMoBodyScrollRef.value
  if (smtMoScrollEndTimer) window.clearTimeout(smtMoScrollEndTimer)
  if (body && smtMoSnapBound) {
    body.removeEventListener('wheel', onSmtMoBodyWheel)
    body.removeEventListener('scroll', onSmtMoBodyScroll)
    body.removeEventListener('scrollend', snapSmtMoBodyScroll)
  }
  smtMoSnapBound = false
}

function horizontalScrollbarSize(scroller: Element | null): number {
  if (!(scroller instanceof HTMLElement)) return 0
  return Math.max(0, scroller.offsetHeight - scroller.clientHeight)
}

function applySmtMoTableLayout() {
  const shell = smtMoTableShellRef.value
  const body = smtMoBodyScrollRef.value
  const sectionCard = shell?.closest('.section-card')
  if (!shell || !body || !(sectionCard instanceof HTMLElement)) {
    return
  }

  const cardStyle = getComputedStyle(sectionCard)
  const cardInnerHeight = sectionCard.clientHeight
    - (Number.parseFloat(cardStyle.paddingTop) || 0)
    - (Number.parseFloat(cardStyle.paddingBottom) || 0)
  const title = sectionCard.querySelector('.section-title')
  const titleHeight = title instanceof HTMLElement ? measureOccupiedHeight(title) : 0
  const shellBudget = Math.max(0, cardInnerHeight - titleHeight)

  shell.style.flex = '1 1 auto'
  shell.style.height = `${shellBudget}px`
  shell.style.maxHeight = `${shellBudget}px`
  shell.style.minHeight = '0'

  // The header table has a header row plus the ALL summary row. Reserve both
  // rows in the same canvas coordinate system as the 20 visible detail rows.
  const rowHeight = Math.max(
    SMT_MO_MIN_ROW_HEIGHT_PX,
    Math.floor(shell.clientHeight / (SMT_MO_VISIBLE_BODY_ROWS + 2)),
  )
  /*
   * R77：`baseFontSize` 的上限由 12 提到 26 —— 原值把字号钉死在 20px（12+8），
   * 行高再大也不涨，是客户说的「字体偏小」的直接原因。
   * 比例 0.42 + 常量 8 是原型拟合出来的（原型行高 ~61px / 字号 ~25px）；
   * 再用 `rowHeight - 6` 收口，保证字号不超出行高（逐行都不裁切）。
   */
  const baseFontSize = Math.max(10, Math.min(26, Math.round(rowHeight * 0.42)))
  const fontSize = Math.max(18, Math.min(baseFontSize + 8, rowHeight - 6))

  shell.style.setProperty('--smt-mo-row-height', `${rowHeight}px`)
  shell.style.setProperty('--smt-mo-font-size', `${fontSize}px`)
  shell.style.setProperty('--smt-mo-head-font-size', `${Math.max(18, Math.min(Math.max(10, baseFontSize - 1) + 8, rowHeight - 6))}px`)
  applySmtMoColumnWidths()
  void body.offsetHeight

  const headerTable = shell.querySelector('.smt-mo-table-head')
  const headerHeight = headerTable instanceof HTMLElement
    ? headerTable.offsetHeight
    : rowHeight * 2
  const hBar = horizontalScrollbarSize(shell.querySelector('.smt-mo-table-hscroll'))
  const stride = Math.max(1, measureSmtMoRowStride(rowHeight))
  const bodyBudget = Math.max(0, shell.clientHeight - headerHeight - hBar)
  const visibleRows = Math.max(1, Math.min(
    SMT_MO_VISIBLE_BODY_ROWS,
    Math.floor(bodyBudget / stride),
  ))
  const viewportHeight = visibleRows * stride

  smtMoBodyViewportStyle.value = {
    height: `${viewportHeight}px`,
    maxHeight: `${viewportHeight}px`,
    flex: '0 0 auto',
  }

  applyDetailColumnWidths()
  detailTableSnap?.refreshLayout()
  fitDetailTableToCompleteRows()
  snapSmtMoBodyScroll()
}

function updateSmtMoTableLayout() {
  if (smtMoLayoutFrame !== undefined) return
  smtMoLayoutFrame = requestAnimationFrame(() => {
    applySmtMoTableLayout()
    smtMoLayoutFrame = requestAnimationFrame(() => {
      applySmtMoTableLayout()
      smtMoLayoutFrame = undefined
    })
  })
}

function fitDetailTableToCompleteRows() {
  const wrap = detailTableWrapRef.value
  if (!wrap) return
  const header = wrap.querySelector('thead')
  const headerHeight = header instanceof HTMLElement ? header.offsetHeight : 0
  const rows = Array.from(wrap.querySelectorAll('tbody tr')) as HTMLElement[]
  const stride = rows.length >= 2
    ? rows[1].offsetTop - rows[0].offsetTop
    : rows[0]?.offsetHeight || 0
  if (stride <= 0) return

  const hBar = horizontalScrollbarSize(wrap)
  const visibleRows = Math.max(1, Math.floor(Math.max(0, wrap.clientHeight - headerHeight) / stride))
  const snapped = headerHeight + visibleRows * stride
  wrap.style.flex = '0 0 auto'
  wrap.style.height = `${snapped + hBar}px`
  wrap.style.maxHeight = `${snapped + hBar}px`
}

function bindDetailTableRowSnap() {
  const wrap = detailTableWrapRef.value
  if (!wrap || detailTableSnap) return
  releaseDetailTableRowSnapForElement(wrap)
  detailTableSnap = attachDetailTableRowSnap(wrap, {
    sectionSelector: '.section-card',
    excludeSelectors: ['.section-title', '.detail-context'],
    resizeHeight: true,
    scrollSnap: true,
    defaultRowHeight: 36,
    defaultHeaderHeight: 36,
    /* 行高由容器反解（见 DETAIL_VISIBLE_BODY_ROWS 注释）：步距 = 可用高 ÷ (17+1)。 */
    targetBodyRowCount: DETAIL_VISIBLE_BODY_ROWS,
    minRowHeight: 36,
    rowHeightCssVar: '--work-order-detail-row-height',
    headHeightCssVar: '--work-order-detail-head-row-height',
  })
  wrap.dataset.detailRowSnap = 'managed'
}

function bindSmtMoTableLayout() {
  const shell = smtMoTableShellRef.value
  if (!shell) return
  bindSmtMoRowSnap()
  bindDetailTableRowSnap()
  updateSmtMoTableLayout()
}

const smtMoSummaryRow = computed(() =>
  filteredWorkOrderSummary.value.find((item) => item.model === 'ALL') ?? null,
)

const smtMoDetailRows = computed(() =>
  filteredWorkOrderSummary.value.filter((item) => item.model !== 'ALL'),
)

type WorkOrderDetailContext = {
  orderNo: string
  model: string
}

const workOrderDetailContext = ref<Partial<WorkOrderDetailContext>>({})

const detailContext = computed<WorkOrderDetailContext>(() => {
  const firstDetailRow = filteredWorkOrderSummary.value.find((item) => item.model !== 'ALL')
  return {
    orderNo:
      activeFilters.value.workOrder ||
      workOrderDetailContext.value.orderNo ||
      firstDetailRow?.orderNo ||
      '-',
    model: activeFilters.value.project || workOrderDetailContext.value.model || firstDetailRow?.model || '-',
  }
})

const displayedWorkshopCode = computed(() =>
  activeFilters.value.workshop || workshopInfo.value.workshopCode || workshopInfo.value.ts || '-',
)

const filteredWorkOrderDetail = computed<WorkOrderDetail[]>(() => {
  if (apiMode) {
    const detailRows = filteredWorkOrderSummary.value.filter((item) => item.model !== 'ALL')
    if (detailRows.length === 0) return []
    const selectedOrders = splitSmtRepairFilterSelection(activeFilters.value.workOrder)
    const orderNo = selectedOrders.length > 0
      ? detailRows.map((item) => item.orderNo).join(',')
      : detailRows.find((item) => item.orderNo === selectedMoCode.value)?.orderNo || detailRows[0]?.orderNo
    return resolveSmtRepairWorkOrderSnRows(snByMo.value, orderNo)
  }

  // 使用接近现场数据长度的 SN，验证长编码在表格中的完整展示效果。
  const longSnPrefix = '20010008460391627035'
  const receivers = ['杨成通', '赵文杰', '林纯辉', '王明', '李勇', '张伟', '周凯', '陈旭']
  const sourceRows = workOrderDetailTop.value.length > 0 ? workOrderDetailTop.value : [
    { sn: 'HGA300F2', inboundDate: '2025-09-29 20:00:00', receiver: '杨成通', receiveTime: '2025-09-29 18:48:42' },
  ]
  const targetCount = 24

  return Array.from({ length: Math.max(targetCount, sourceRows.length) }, (_, index) => {
    const source = sourceRows[index % sourceRows.length]
    const day = 29 - Math.floor(index / 8)
    const hour = 20 - (index % 8) * 2
    const inboundHour = hour < 0 ? hour + 24 : hour
    const receiveHour = Math.max(0, inboundHour - 1)
    return {
      sn: `${longSnPrefix}${String(85 + index).padStart(3, '0')}`,
      inboundDate: `2025-09-${String(Math.max(1, day)).padStart(2, '0')} ${String(inboundHour).padStart(2, '0')}:00:00`,
      receiver: receivers[(filterSeed.value + index) % receivers.length] || source.receiver,
      receiveTime: `2025-09-${String(Math.max(1, day)).padStart(2, '0')} ${String(receiveHour).padStart(2, '0')}:${String((index * 7) % 60).padStart(2, '0')}:15`,
    }
  })
})

const selectWorkOrderRow = (item: WorkOrderSummary) => {
  if (item.model === 'ALL' || item.orderNo === '-') return
  selectedMoCode.value = item.orderNo
  workOrderDetailContext.value = {
    orderNo: item.orderNo,
    model: item.model,
  }
}

const handleDataUpdate = (data: any) => {
  if (data.dailyTrend) dailyTrendData.value = normalizeDailyTrend(data.dailyTrend)
  if (data.workOrderDetailTop) workOrderDetailTop.value = data.workOrderDetailTop
  if (data.workOrderSummary) workOrderSummary.value = data.workOrderSummary
  if (data.workshopInfo) {
    workshopInfo.value = {
      ...workshopInfo.value,
      ...data.workshopInfo,
      workshopCode: String(data.workshopInfo.workshopCode ?? workshopInfo.value.workshopCode),
      ts: String(data.workshopInfo.ts ?? workshopInfo.value.ts),
      smtOrderCount: Number.isFinite(Number(data.workshopInfo.smtOrderCount))
        ? Number(data.workshopInfo.smtOrderCount)
        : workshopInfo.value.smtOrderCount,
    }
  }
  if (data.workOrderDetailContext || data.workOrderMeta) {
    workOrderDetailContext.value = {
      ...workOrderDetailContext.value,
      ...(data.workOrderDetailContext || data.workOrderMeta),
    }
  }
  applyDashboardSourceUpdatedAt(
    dataLoadedAt,
    typeof data?.sourceUpdatedAt === 'string' ? data.sourceUpdatedAt : undefined,
  )
}

const apiSnapshot = useDashboardSnapshot(
  (refreshOptions) => {
    const routeId = typeof portalQuery.value.routeId === 'string' ? portalQuery.value.routeId.trim() : ''
    if (!routeId) {
      return Promise.resolve({
        status: 400,
        data: null,
        error: { code: 'ROUTE_ID_REQUIRED', message: '缺少 routeId，请从 Portal 重新选择筛选条件', status: 400 },
      })
    }
    return fetchSmtRepairWorkOrderSnapshot({ ...portalQuery.value, routeId }, refreshOptions)
  },
  {
    enabled: apiMode,
    getSourceUpdatedAt: (data) => data.sourceUpdatedAt,
    scopeKey: () => JSON.stringify(normalizeDashboardSnapshotQuery(portalQuery.value)),
  },
)
const apiDisplay = useDashboardSnapshotDisplay(apiSnapshot, {
  enabled: apiMode,
  hasRows: () => (apiSnapshot.data.value?.workOrderSummary.length ?? 0) > 0
    || (apiSnapshot.data.value?.dailyTrend.categories.length ?? 0) > 0,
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
  apiMode,
  apiSnapshot: apiMode ? apiSnapshot : undefined,
  localLoadedAt: dataLoadedAt,
})

watch(apiSnapshot.data, (data) => {
  if (!data) return
  applyDashboardSourceUpdatedAt(dataLoadedAt, data.sourceUpdatedAt)
  workshopInfo.value = data.workshopInfo
  dailyTrendData.value = data.dailyTrend
  workOrderSummary.value = data.workOrderSummary
  snByMo.value = data.snByMo
  const firstDetailRow = data.workOrderSummary.find((item) => item.model !== 'ALL' && item.orderNo !== 'ALL')
  if (firstDetailRow) {
    selectedMoCode.value = activeFilters.value.workOrder || firstDetailRow.orderNo
    workOrderDetailContext.value = {
      orderNo: firstDetailRow.orderNo,
      model: firstDetailRow.model,
    }
  }
})

onMounted(() => {
  void nextTick(() => {
    bindSmtMoTableLayout()
  })
  window.addEventListener('resize', updateSmtMoTableLayout, { passive: true })

  if (apiMode) return

  globalWSManager.subscribe('dashboard:smt_repair_workorder:data', handleDataUpdate)
  globalWSManager.send({
    type: 'subscribe',
    subscriptionKeys: ['dashboard:smt_repair_workorder:data'],
  })
})

watch([smtMoDetailRows, filteredWorkOrderDetail], () => {
  void nextTick(() => {
    updateSmtMoTableLayout()
  })
})

onUnmounted(() => {
  if (smtMoLayoutFrame) cancelAnimationFrame(smtMoLayoutFrame)
  unbindSmtMoRowSnap()
  detailTableSnap?.cleanup()
  detailTableSnap = undefined
  window.removeEventListener('resize', updateSmtMoTableLayout)
  globalWSManager.unsubscribe('dashboard:smt_repair_workorder:data', handleDataUpdate)
})
</script>

<template>
  <div class="tech-dashboard dashboard-bg" data-ui-version="industrial-v2">
    <div class="dashboard-container">
      <TechHeader height="70px" right-width="560px" tech-title="SMT维修工单看板" reference-contract>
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
            <template #leading>
              <div class="workshop-summary" aria-label="车间信息">
                <div class="workshop-summary-item">
                  <span class="workshop-summary-label">车间编号</span>
                  <strong>{{ displayedWorkshopCode }}</strong>
                </div>
                <div class="workshop-summary-item workshop-summary-item--count">
                  <span class="workshop-summary-label">SMT工单数</span>
                  <strong>{{ workshopInfo.smtOrderCount }}</strong>
                </div>
              </div>
            </template>
          </DashboardHeaderChrome>
        </template>
      </TechHeader>

      <DashboardSnapshotStatusBanner
        v-if="apiDisplay.showBanner.value"
        :status="apiDisplay.status.value"
        :refresh-count="apiSnapshot.refreshCount.value"
        :warming-retry-count="apiSnapshot.warmingRetryCount.value"
        :last-updated-at="apiSnapshot.lastUpdatedAt.value"
        @retry="apiDisplay.retryLoading" @cancel="apiDisplay.cancelLoading" @close="apiDisplay.closeLoading"
      />

      <div class="main-content" data-dashboard-visual="operations-v2">
        <div class="top-section">
          <div class="left-panel">
            <div class="top-inner">
              <div class="section-card tech-card" data-surface="analysis" data-visual-region="smt-repair-workorder-trend">
                <DashboardChartFrame class="repair-order-chart-frame" title="每日SMT维修工单趋势图" compact>
                  <template #icon><IndustrialIcon name="trend" :size="18" decorative /></template>
                  <BaseChart
                    visual-preset="business-dark"
                    :option="dailyTrendOption"
                    :style="{ width: '100%', height: '100%' }"
                  />
                  <template #footer>
                    <small class="chart-data-note">注：今日数据及时刷新，昨日及之前的数据均为锁定</small>
                  </template>
                </DashboardChartFrame>
              </div>
            </div>
            <div class="bottom-inner">
              <div class="section-card tech-card" data-surface="table" data-visual-region="smt-repair-workorder-summary-table">
                <div class="section-title">
                  <IndustrialIcon name="report" :size="17" decorative /><span>SMT工单</span>
                </div>
                <div
                  ref="smtMoTableShellRef"
                  class="table-wrapper smt-mo-table-shell"
                  :style="smtMoTableShellStyle"
                >
                  <div class="smt-mo-table-hscroll" data-visual-scroll-container="smt-repair-workorder-summary-hscroll">
                    <div class="smt-mo-table-stack">
                      <table class="tech-table smt-table smt-mo-table smt-mo-table-head">
                    <colgroup>
                      <col class="col-model" />
                      <col class="col-order" />
                      <col class="col-metric" span="6" />
                    </colgroup>
                    <thead>
                      <tr>
                        <th>机型</th>
                        <th>工单号</th>
                        <th>总库存</th>
                        <th>0-12H</th>
                        <th>12-24H</th>
                        <th>1-3天</th>
                        <th>3-7天</th>
                        <th>7天以上</th>
                      </tr>
                    </thead>
                    <tbody v-if="smtMoSummaryRow">
                      <tr class="is-summary-row">
                        <td class="smt-model-cell text-highlight" :title="smtMoSummaryRow.model">{{ smtMoSummaryRow.model }}</td>
                        <td class="smt-order-no-cell" :title="smtMoSummaryRow.orderNo">{{ smtMoSummaryRow.orderNo }}</td>
                        <td>{{ smtMoSummaryRow.totalStock }}</td>
                        <td>{{ smtMoSummaryRow.time0_12h }}</td>
                        <td>{{ smtMoSummaryRow.time12_24h }}</td>
                        <td :class="{ 'text-warning': smtMoSummaryRow.time1_3d > 0 }">{{ smtMoSummaryRow.time1_3d }}</td>
                        <td :class="{ 'text-warning': smtMoSummaryRow.time3_7d > 0 }">{{ smtMoSummaryRow.time3_7d }}</td>
                        <td :class="{ 'text-danger': smtMoSummaryRow.time7dPlus > 0 }">{{ smtMoSummaryRow.time7dPlus }}</td>
                      </tr>
                    </tbody>
                      </table>
                      <div
                        ref="smtMoBodyScrollRef"
                        class="smt-mo-table-body-scroll"
                        :style="smtMoBodyViewportStyle"
                        data-detail-row-snap="managed"
                        data-visual-scroll-container="smt-repair-workorder-summary-body-scroll"
                      >
                        <table class="tech-table smt-table smt-mo-table smt-mo-table-body">
                      <colgroup>
                        <col class="col-model" />
                        <col class="col-order" />
                        <col class="col-metric" span="6" />
                      </colgroup>
                      <tbody>
                        <tr
                          v-for="item in smtMoDetailRows"
                          :key="item.model + item.orderNo"
                          :class="{ 'is-selected': item.orderNo === selectedMoCode }"
                          @click="selectWorkOrderRow(item)"
                        >
                          <td class="smt-model-cell" :title="item.model">{{ item.model }}</td>
                          <td class="smt-order-no-cell" :title="item.orderNo">{{ item.orderNo }}</td>
                          <td>{{ item.totalStock }}</td>
                          <td>{{ item.time0_12h }}</td>
                          <td>{{ item.time12_24h }}</td>
                          <td :class="{ 'text-warning': item.time1_3d > 0 }">{{ item.time1_3d }}</td>
                          <td :class="{ 'text-warning': item.time3_7d > 0 }">{{ item.time3_7d }}</td>
                          <td :class="{ 'text-danger': item.time7dPlus > 0 }">{{ item.time7dPlus }}</td>
                        </tr>
                      </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div class="right-panel">
            <div class="section-card tech-card" data-surface="table" data-visual-region="smt-repair-workorder-detail-table">
              <div class="section-title work-order-title">
                <div class="section-title-main">
                  <IndustrialIcon name="database" :size="17" decorative /><span>工单明细</span>
                </div>
                <span class="filter-summary" :title="filterSummary">{{ filterSummary }}</span>
                <span class="detail-count">{{ filteredWorkOrderDetail.length }} 条</span>
              </div>
              <div class="detail-context" aria-label="工单上下文信息">
                <div class="detail-context-item">
                  <span class="detail-context-label">工单号:</span>
                  <strong :title="detailContext.orderNo">{{ detailContext.orderNo }}</strong>
                </div>
                <div class="detail-context-item detail-context-item--model">
                  <span class="detail-context-label">机型:</span>
                  <strong :title="detailContext.model">{{ detailContext.model }}</strong>
                </div>
              </div>
              <div
                ref="detailTableWrapRef"
                class="sub-section single-work-order-table"
                data-detail-row-snap="managed"
                data-visual-scroll-container="smt-repair-workorder-detail-table-scroll"
              >
                <table class="tech-table">
                  <thead>
                    <tr>
                      <th>SN</th>
                      <th>入库日期</th>
                      <th>收板人</th>
                      <th>收板时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="item in filteredWorkOrderDetail" :key="item.sn">
                      <td>{{ item.sn }}</td>
                      <td>{{ item.inboundDate }}</td>
                      <td>{{ item.receiver }}</td>
                      <td>{{ item.receiveTime }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tech-dashboard {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
}

.dashboard-container {
  width: 100%;
  height: 100%;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-sizing: border-box;
}

.dashboard-header {
  flex: 0 0 50px;
  display: flex;
  justify-content: center;
  align-items: center;
  position: relative;
  padding: 12px 20px;
  background: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  box-sizing: border-box;
}

.update-time {
  font-size: 16px;
  color: var(--accent-cyan);
  font-weight: 500;
}

.tech-title {
  font-size: 24px;
  text-align: center;
}

.header-right-content {
  width: 100%;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 24px;
}

.workshop-summary {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 18px;
}

.workshop-summary-item {
  display: inline-flex;
  align-items: baseline;
  gap: 7px;
  white-space: nowrap;
  color: var(--refresh-copy);
  font-size: 12px;
  font-weight: 600;
}

.workshop-summary-label {
  color: var(--refresh-muted);
  font-weight: 500;
}

.workshop-summary-item strong {
  color: var(--refresh-copy);
  font-size: 17px;
  font-variant-numeric: tabular-nums;
}

.workshop-summary-item--count strong {
  color: var(--refresh-cyan);
}

.main-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
}

.top-section {
  flex: 1;
  display: flex;
  gap: 10px;
  min-height: 0;
}

.bottom-section {
  flex: 1;
  display: flex;
  gap: 10px;
  min-height: 0;
}

.left-panel {
  flex: 1;
  min-width: 0;
  display: grid;
  grid-template-rows: minmax(0, 1fr) minmax(0, 1fr);
  gap: 10px;
}

.top-inner {
  min-height: 0;
  overflow: hidden;
}

.bottom-inner {
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.right-panel {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  --work-order-detail-title-size: 24px;
  --work-order-detail-meta-size: 13px;
  /* R77：明细表字号 18/20 → 24/26（原型约 25/25；客户「字体偏小」）。
     列宽改按原型后 SN 列有 41%×1224≈500px，24px 的 22 位串（≈290px）装得下；
     行高由 row-snap 脚本按容器反解（36~49px），24px 字在 36px 行里也不裁切。 */
  --work-order-detail-head-font-size: 26px;
  --work-order-detail-font-size: 24px;
  --work-order-detail-row-height: 36px;
}

.right-panel > .section-card {
  flex: 1 1 0;
  min-height: 0;
}

.sub-section {
  flex: 1;
  min-height: 0;
  overflow: auto;
  margin-bottom: 8px;
}

.sub-section:last-child {
  margin-bottom: 0;
}

.sub-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--accent-cyan);
  padding: 7px 8px;
  background: rgba(5, 31, 63, 0.72);
  border-bottom: 1px solid var(--border-color);
  margin-bottom: 8px;
}

.section-card {
  padding: 12px;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  height: 100%;
  background: var(--card-bg-solid) !important;
  border: 1px solid var(--border-color);
  box-shadow: var(--shadow-card);
  transition: all 0.3s ease;
}

.section-card:hover {
  border-color: var(--border-hover);
  box-shadow: var(--shadow-card-hover);
}

:deep(.tech-card) {
  background: var(--card-bg) !important;
  border: 1px solid var(--border-color);
  box-shadow: var(--shadow-card);
  cursor: pointer;
}

.section-title {
  flex: 0 0 auto;
  font-size: 24px;
  font-weight: 700;
  color: var(--text-primary);
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border-color);
  margin-bottom: 8px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.section-title::before {
  content: '';
  display: block;
  width: 3px;
  height: 14px;
  background: linear-gradient(180deg, var(--accent-cyan), var(--accent-blue));
  border-radius: 2px;
}

.tech-dashboard .left-panel :deep(.dashboard-chart-frame__title),
.tech-dashboard .left-panel .section-title,
.tech-dashboard .right-panel .section-title {
  color: var(--text-primary);
  font-weight: 700;
  font-size: var(--work-order-detail-title-size, 24px);
}

.tech-dashboard .right-panel .work-order-title {
  min-height: 46px;
}

.tech-dashboard .left-panel :deep(.dashboard-chart-frame__description) {
  display: none;
}

.chart-container {
  flex: 1;
  min-height: 0;
}

.table-wrapper {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.tech-table {
  font-size: 12px;
}

.tech-table th,
.tech-table td {
  padding: 6px 8px;
}

.table-wrapper.smt-mo-table-shell {
  --smt-mo-col-model: 120px;
  --smt-mo-col-order: 220px;
  --smt-mo-col-metric: 88px;
  --smt-mo-table-min-width: calc(
    var(--smt-mo-col-model) + var(--smt-mo-col-order) + (var(--smt-mo-col-metric) * 6)
  );
  --smt-mo-row-height: 24px;
  --smt-mo-font-size: 19px;
  --smt-mo-head-font-size: 18px;
  --smt-mo-visible-rows: 20;
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.smt-mo-table-hscroll {
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior: contain;
}

.smt-mo-table-hscroll::-webkit-scrollbar {
  height: 6px;
}

.smt-mo-table-hscroll::-webkit-scrollbar-track {
  background: rgba(8, 125, 240, 0.08);
}

.smt-mo-table-hscroll::-webkit-scrollbar-thumb {
  background: rgba(8, 125, 240, 0.42);
  border-radius: 3px;
}

.smt-mo-table-stack {
  display: flex;
  flex-direction: column;
  min-width: var(--smt-mo-table-min-width);
  height: 100%;
  min-height: 0;
}

.smt-mo-table-head {
  flex: 0 0 auto;
}

.smt-mo-table-body-scroll {
  flex: 0 0 auto;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overflow-anchor: none;
  overscroll-behavior: contain;
}

.smt-mo-table-body-scroll::-webkit-scrollbar {
  width: 6px;
}

.smt-mo-table-body-scroll::-webkit-scrollbar-track {
  background: rgba(8, 125, 240, 0.08);
}

.smt-mo-table-body-scroll::-webkit-scrollbar-thumb {
  background: rgba(8, 125, 240, 0.42);
  border-radius: 3px;
}

.smt-mo-table-body-scroll::-webkit-scrollbar-thumb:hover {
  background: rgba(8, 125, 240, 0.64);
}

.smt-table th,
.smt-table td {
  box-sizing: border-box;
  padding: 0 4px;
  font-size: var(--smt-mo-font-size, 19px);
  line-height: var(--smt-mo-row-height, 24px);
  font-variant-numeric: tabular-nums;
}

.tech-dashboard .right-panel .tech-table,
.tech-dashboard .smt-table,
.tech-dashboard .smt-mo-table {
  width: 100%;
  min-width: var(--smt-mo-table-min-width, 100%);
  table-layout: fixed;
  border-collapse: collapse;
  border-spacing: 0;
}

.tech-dashboard .smt-table th,
.tech-dashboard .smt-mo-table th {
  color: var(--accent-cyan);
  font-size: var(--smt-mo-head-font-size, 18px);
  font-weight: 700;
  text-align: center;
  height: var(--smt-mo-row-height, 30px);
  white-space: nowrap;
  word-break: normal;
  overflow: visible;
}

.tech-dashboard .right-panel .tech-table th {
  color: var(--accent-cyan);
  font-size: var(--work-order-detail-head-font-size, 20px);
  font-weight: 700;
  text-align: center;
  height: var(--work-order-detail-row-height, 36px);
  white-space: nowrap;
}

.tech-dashboard .smt-table td,
.tech-dashboard .smt-mo-table td {
  color: var(--text-primary);
  font-size: var(--smt-mo-font-size, 19px);
  font-weight: 400;
  text-align: center;
  height: var(--smt-mo-row-height, 30px);
}

.tech-dashboard .right-panel .tech-table td {
  color: var(--text-primary);
  font-size: var(--work-order-detail-font-size, 18px);
  font-weight: 400;
  text-align: center;
  height: var(--work-order-detail-row-height, 36px);
}

.tech-dashboard .smt-mo-table col.col-model {
  width: var(--smt-mo-col-model, 82px);
}

.tech-dashboard .smt-mo-table col.col-order {
  width: var(--smt-mo-col-order, 156px);
}

.tech-dashboard .smt-mo-table col.col-metric {
  width: var(--smt-mo-col-metric, 46px);
}

.tech-dashboard .smt-mo-table th:nth-child(1),
.tech-dashboard .smt-mo-table td:nth-child(1),
.tech-dashboard .smt-mo-table th:nth-child(2),
.tech-dashboard .smt-mo-table td:nth-child(2) {
  text-align: center;
}

.tech-dashboard .smt-mo-table th:nth-child(n + 3),
.tech-dashboard .smt-mo-table td:nth-child(n + 3) {
  text-align: center;
}

.tech-dashboard .smt-mo-table-body tbody tr {
  height: var(--smt-mo-row-height, 30px);
  max-height: var(--smt-mo-row-height, 30px);
}

.tech-dashboard .smt-mo-table-body tbody td {
  height: var(--smt-mo-row-height, 30px) !important;
  max-height: var(--smt-mo-row-height, 30px) !important;
  padding-top: 0 !important;
  padding-bottom: 0 !important;
  line-height: var(--smt-mo-row-height, 30px) !important;
  vertical-align: middle;
}

.tech-dashboard .smt-mo-table td.smt-model-cell,
.tech-dashboard .smt-mo-table td.smt-order-no-cell {
  overflow: visible;
  white-space: nowrap;
  word-break: normal;
  overflow-wrap: normal;
  vertical-align: middle;
}

.tech-dashboard .smt-mo-table td.smt-model-cell {
  padding-right: 6px;
}

.tech-dashboard .smt-mo-table td.smt-order-no-cell {
  padding-right: 4px;
  font-variant-numeric: normal;
  letter-spacing: 0;
}

.tech-dashboard .smt-mo-table-head tbody tr {
  cursor: default;
}

.tech-dashboard .smt-mo-table-head tbody tr.is-summary-row td {
  background: rgb(5, 31, 63);
  box-shadow: inset 0 -1px 0 rgba(18, 92, 141, 0.5);
}

.tech-dashboard .smt-mo-table-body tbody tr {
  cursor: pointer;
}

.tech-dashboard .smt-mo-table-body tbody tr.is-selected td {
  background: rgba(56, 189, 248, 0.12);
}

.tech-dashboard .smt-table .text-highlight,
.tech-dashboard .smt-table .text-warning,
.tech-dashboard .smt-table .text-danger,
.tech-dashboard .smt-mo-table .text-highlight,
.tech-dashboard .smt-mo-table .text-warning,
.tech-dashboard .smt-mo-table .text-danger {
  font-weight: 400;
}

.tech-dashboard .smt-table .text-highlight,
.tech-dashboard .smt-mo-table .text-highlight {
  color: var(--accent-cyan);
}

.tech-dashboard .smt-table .text-warning,
.tech-dashboard .smt-mo-table .text-warning {
  color: var(--accent-orange);
}

.tech-dashboard .smt-table .text-danger,
.tech-dashboard .smt-mo-table .text-danger {
  color: var(--accent-red);
}

.tech-dashboard .right-panel .tech-table th,
.tech-dashboard .right-panel .tech-table td {
  padding-inline: 6px;
  border-right: 1px solid rgba(224, 230, 255, 0.2);
  height: var(--work-order-detail-row-height, 36px) !important;
  line-height: 1.35;
  overflow: visible;
  white-space: nowrap;
  text-overflow: clip;
}

.tech-dashboard .right-panel .tech-table th:last-child,
.tech-dashboard .right-panel .tech-table td:last-child {
  border-right: 0;
}

.tech-dashboard .smt-table th:nth-child(1),
.tech-dashboard .smt-table td:nth-child(1),
.tech-dashboard .smt-table th:nth-child(2),
.tech-dashboard .smt-table td:nth-child(2) {
  text-align: center;
}

.tech-dashboard .smt-table th:nth-child(n + 3),
.tech-dashboard .smt-table td:nth-child(n + 3) {
  text-align: center;
}

.tech-dashboard .smt-table td.smt-model-cell {
  overflow: visible;
  white-space: nowrap;
  word-break: normal;
  overflow-wrap: normal;
  vertical-align: middle;
  padding-right: 10px;
}

.tech-dashboard .smt-table td.smt-order-no-cell {
  overflow: visible;
  white-space: nowrap;
  line-height: inherit;
  font-size: var(--smt-mo-font-size, 19px);
}

.tech-dashboard .smt-table th:nth-child(1),
.tech-dashboard .smt-table th:nth-child(2) {
  text-align: center;
}

.text-highlight {
  color: var(--accent-cyan);
  font-weight: 400;
}

.text-danger {
  color: var(--accent-red);
  font-weight: 400;
}

.table-wrapper::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

.table-wrapper::-webkit-scrollbar-track {
  background: rgba(2, 9, 19, 0.72);
  border-radius: 3px;
}

.table-wrapper::-webkit-scrollbar-thumb {
  background: rgba(8, 125, 240, 0.45);
  border-radius: 3px;
}

.table-wrapper::-webkit-scrollbar-thumb:hover {
  background: rgba(8, 125, 240, 0.64);
}

/* 页面组A视觉护栏：维修工单长字段使用容器滚动，图表区域保留稳定高度。 */
.dashboard-container,
.main-content,
.top-section,
.left-panel,
.right-panel,
.top-inner,
.bottom-inner,
.section-card,
.chart-container,
.table-wrapper,
.sub-section {
  min-width: 0;
}

.tech-title,
.update-time,
.section-title,
.sub-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tech-title,
.update-time,
.section-title,
.sub-title {
  white-space: nowrap;
}

.chart-container {
  min-height: 150px;
}

.table-wrapper:not(.smt-mo-table-shell) .tech-table,
.sub-section .tech-table {
  min-width: max-content;
}

.tech-dashboard .right-panel .sub-section .tech-table {
  min-width: max-content;
}

.tech-table th,
.tech-table td {
  white-space: nowrap;
}

.table-wrapper,
.sub-section {
  overscroll-behavior: contain;
}

/* Industrial v2: give the repair flow a stronger scan order without changing table data. */
.dashboard-container {
  padding: 8px;
  gap: 8px;
}

.top-section,
.left-panel {
  gap: 8px;
}

.section-card {
  padding: 0 14px 12px;
  border-radius: var(--refresh-radius);
  background: linear-gradient(150deg, var(--refresh-surface-raised), var(--refresh-surface)) !important;
  border-color: var(--refresh-line);
  box-shadow: inset 0 0 24px rgba(0, 110, 196, 0.09);
}

:deep(.tech-card) {
  cursor: default;
}

.section-title {
  min-height: 46px;
  margin-bottom: 8px;
  padding: 0;
  border-bottom-color: rgba(18, 92, 141, 0.6);
  color: var(--refresh-copy);
  font-size: 24px;
  letter-spacing: 0.04em;
  line-height: 1.2;
}

.section-title::before {
  width: 5px;
  height: 15px;
  background: var(--refresh-cyan);
  box-shadow: 0 0 10px rgba(0, 216, 243, 0.24);
}

.sub-title {
  padding: 6px 8px;
  border: 0;
  border-radius: 4px;
  background: rgba(8, 125, 240, 0.06);
  color: var(--refresh-copy);
  font-size: 11px;
}

.tech-table th,
.tech-table td {
  height: 30px;
  padding: 0 10px;
  border-bottom-color: rgba(18, 92, 141, 0.5);
}

.tech-table th {
  color: var(--refresh-muted);
  font-size: 18px;
}

.tech-dashboard .right-panel .tech-table th {
  color: var(--accent-cyan);
  font-size: var(--work-order-detail-head-font-size, 20px) !important;
}

.tech-dashboard .right-panel .tech-table td {
  font-size: var(--work-order-detail-font-size, 18px) !important;
}

.tech-table tbody tr:nth-child(even) td {
  background: rgba(8, 125, 240, 0.035);
}

.tech-table tbody tr:hover td {
  background: rgba(0, 216, 243, 0.07);
}

.tech-dashboard .smt-mo-table th,
.tech-dashboard .smt-mo-table td {
  box-sizing: border-box;
  height: var(--smt-mo-row-height, 30px) !important;
  max-height: var(--smt-mo-row-height, 30px) !important;
  padding: 0 4px !important;
  line-height: var(--smt-mo-row-height, 30px) !important;
  vertical-align: middle;
  border-bottom: 1px solid rgba(18, 92, 141, 0.5);
}

.tech-dashboard .smt-mo-table th {
  color: var(--accent-cyan);
  font-size: var(--smt-mo-head-font-size, 18px);
  background: rgb(2, 13, 30);
  white-space: nowrap;
}

.tech-dashboard .smt-mo-table td {
  font-size: var(--smt-mo-font-size, 19px);
}

.tech-dashboard .smt-mo-table td.smt-model-cell,
.tech-dashboard .smt-mo-table td.smt-order-no-cell {
  white-space: nowrap;
}

.tech-dashboard .smt-mo-table th:nth-child(n + 3),
.tech-dashboard .smt-mo-table td:nth-child(n + 3) {
  white-space: nowrap;
}

.tech-dashboard .smt-mo-table-head tbody tr.is-summary-row td {
  background: rgb(5, 31, 63) !important;
}

.tech-dashboard .smt-mo-table-head tbody tr.is-summary-row:hover td {
  background: rgb(5, 31, 63) !important;
}

.main-content[data-dashboard-visual='operations-v2'] {
  overflow: hidden;
}

.top-inner > .section-card,
.bottom-inner > .section-card {
  height: 100%;
  min-height: 0;
}

:deep(.repair-order-chart-frame .dashboard-chart-frame__caption) {
  align-items: center;
  min-height: 44px;
}

:deep(.repair-order-chart-frame .dashboard-chart-frame__title) {
  font-size: 24px;
  line-height: 28px;
}

:deep(.repair-order-chart-frame .dashboard-chart-frame__footer) {
  padding-top: 3px;
  border-top: 0;
  color: var(--refresh-muted);
  font-size: 16px;
  line-height: 1.25;
  white-space: nowrap;
}

.bottom-inner > .section-card {
  flex: 1 1 auto;
  min-height: 0;
}

.section-card {
  cursor: default;
}

.section-card:hover {
  border-color: var(--refresh-line);
  box-shadow: inset 0 0 24px rgba(0, 110, 196, 0.09);
}

.section-title {
  min-height: 46px;
  padding: 0;
}

.work-order-title {
  gap: 10px;
}

.section-title-main {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
}

.detail-context {
  flex: 0 0 auto;
  min-width: 0;
  min-height: 34px;
  margin-bottom: 8px;
  padding: 0 2px 7px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  border-bottom: 1px solid rgba(18, 92, 141, 0.6);
  color: var(--refresh-copy);
  font-size: var(--work-order-detail-meta-size, 13px);
}

.detail-context-item {
  min-width: 0;
  max-width: 68%;
  display: inline-flex;
  align-items: baseline;
  gap: 7px;
}

.detail-context-item--model {
  max-width: 32%;
  justify-content: flex-end;
}

.detail-context-label {
  flex: 0 0 auto;
  color: var(--refresh-muted);
  font-weight: 500;
}

.detail-context-item strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--refresh-copy);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.filter-summary {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--refresh-muted);
  font-size: var(--work-order-detail-meta-size, 13px);
  font-weight: 500;
  letter-spacing: 0;
}

.detail-count {
  flex: 0 0 auto;
  color: var(--accent-cyan);
  font-size: var(--work-order-detail-meta-size, 13px);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.section-title::before {
  display: none;
}

.section-title :deep(svg),
.sub-title :deep(svg) {
  color: var(--accent-cyan);
}

.sub-title {
  display: flex;
  align-items: center;
  gap: 6px;
}

.single-work-order-table {
  margin-bottom: 0;
  overflow-x: auto;
  scrollbar-gutter: stable;
}

/*
 * R77（客户 2026-09-30：「表格没有铺满容器，字体偏小」+ 追加「滚动效果出现bug了」）—— 工单明细表：
 *
 * ⚠️ **不要用 `table{height:100%}` + `tr{height:auto}` 去「撑满」**。试过，会改掉**行距**：
 *    24 行时行高被摊成 49px（原 36px），可视行数从 33 掉到 24，用户就看不到原来的逐行滚动了
 *    —— 客户原话「滚动效果出现bug了」。而且行距一变，row-snap 的步距与吸附点若不同源还会半行吸附。
 *
 * ✔ 现在的做法（与左栏 SMT工单表、也是原型一致）：**行高由容器高度反解**，
 *    见 `bindDetailTableRowSnap()` 的 `targetBodyRowCount: DETAIL_VISIBLE_BODY_ROWS`：
 *    脚本按 `可用高 ÷ (17+1)` 算出步距写进 `--work-order-detail-row-height`，
 *    wrapper 高度 = 步距 × 18 → **行距 = CSS 变量 = row-snap 步距，三者同源**，所以
 *    ① 可视区被整行铺满（不再有 324px 留白）；② 行数多于 17 行时**照常逐行滚动**（吸附不半行）；
 *    ③ 字号可以跟着行距一起放大（原型 17 行 × ~67px、字号 ~25px）。
 * ② 字号：见 `.right-panel` 上的 `--work-order-detail-*` token（规则本身带 !important）。
 * ③ 列宽不用管：`applyDetailColumnWidths()` 已按「内容实测宽度 → expandWidthsToFill」写 colgroup，
 *    字号变大后它会跟着重算（不要在这里写死 colgroup，会被它 replaceChildren 掉）。
 */

/*
 * R77 附：把明细表单元格的左右内边距**确定性**恢复成设计值 6px。
 *
 * 设计值是 `.right-panel .tech-table th/td { padding-inline-start/end: 6px }`（(0,3,1)），
 * 但 `dashboard-refresh.css` 的全局表格规则在**压缩构建**里特异性更高（(0,4,3)），
 * 把 padding 顶成 `0 10px` —— 同一份代码 dev 6px / dist 10px，属「仅用户环境复现」那一类。
 * 实测（初始提交 eeddf1b 的构建 vs 当前构建、同样注入 24 行）：SN 列 222px → 208px、SN 溢出 13 → 31px。
 * 这里是**恢复**（不改变设计），所以连同 6px 一起写死在高特异性层。
 */
.tech-dashboard[data-ui-version='industrial-v2'] .right-panel .single-work-order-table .tech-table th,
.tech-dashboard[data-ui-version='industrial-v2'] .right-panel .single-work-order-table .tech-table td {
  padding-left: 6px;
  padding-right: 6px;
}

.text-warning {
  color: var(--accent-orange);
  font-weight: 400;
}
</style>
