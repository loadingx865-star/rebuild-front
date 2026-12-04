<script setup lang="ts">
/**
 * 零缺陷看板
 *
 * 布局结构：
 * - 顶部：标题、更新时间、工单号、SZ
 * - 第1部分上：基础指标卡、统计数据表格、投入产出达成情况图表
 * - 第1部分下：指标数据容器
 * - 第2部分：节拍达成率表格、DT工单数表格、一次不良数表格
 */

import { computed, ref, onMounted, onUnmounted, onActivated, watch, nextTick } from 'vue'
import { useRoute } from 'vue-router'
import type { EChartsOptionType } from '@/plugins/echarts'
import type { LabelLayoutOptionCallbackParams } from 'echarts'
import BaseChart from '@/components/chart/BaseChart.vue'
import TechHeader from '@/components/common/TechHeader.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import DashboardChartFrame from '@/components/dashboard/DashboardChartFrame.vue'
import DashboardMetricCell from '@/components/dashboard/DashboardMetricCell.vue'
import DashboardSwitcher from '@/components/dashboard/DashboardSwitcher.vue'
import DashboardSnapshotStatusBanner from '@/components/dashboard/DashboardSnapshotStatusBanner.vue'
import IndustrialIcon from '@/components/dashboard/IndustrialIcon.vue'
import type { DashboardIconName } from '@/config/dashboardIcons'
import { globalWSManager } from '@/websocket/globalManager'
import { chartColors, chartRgba, lineChartPalette } from '@/config/chartColors'
import { createLinearGradient } from '@/chart/dashboardTheme'
import { buildDashboardQuery } from '@/api/dashboardQuery'
import { applyDashboardSourceUpdatedAt, useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'
import { isDashboardApiMode } from '@/api/dashboardMode'
import {
  fetchZeroDefectSnapshot,
  classifyZeroDefectBeatGoodQtyCellTone,
  collectZeroDefectBeatZeroColumns,
  classifyZeroDefectDtCellTone,
  classifyZeroDefectDefectCellTone,
  isZeroDefectMaintenanceTime,
  computeZeroDefectBeatRowStatsCSharp,
  mapZeroDefectThresholdCellToneToClass,
  resampleZeroDefectSeries,
} from '@/api/legacyDashboardSnapshots'
import {
  buildDashboardSnapshotScopeKey,
  dashboardSnapshotAuthScopeFrom,
} from '@/api/dashboardSnapshotScope'
import { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'
import { useDashboardSnapshotDisplay } from '@/composables/useDashboardSnapshotDisplay'
import { useAuthStore } from '@/store'

const props = withDefaults(
  defineProps<{
    previewQuery?: Record<string, string>
    previewScope?: Record<string, string | undefined>
  }>(),
  {
    previewQuery: () => ({}),
    previewScope: () => ({}),
  },
)

const route = useRoute()
const authStore = useAuthStore()
const apiMode = isDashboardApiMode()
const portalQuery = computed(() => buildDashboardQuery(route.query, props.previewQuery))
const selectedLine = computed(() => String(portalQuery.value.line ?? '').trim())
const canLoadZeroDefectSnapshot = computed(
  () => apiMode && Boolean(String(portalQuery.value.routeId ?? '').trim()),
)
const snapshotScopeKey = computed(() => buildDashboardSnapshotScopeKey({
  dashboardCode: 'ZERO_DEFECT',
  routeId: String(portalQuery.value.routeId ?? '').trim(),
  query: portalQuery.value,
  authScope: dashboardSnapshotAuthScopeFrom(authStore.activeScope, props.previewScope),
}))
const getQueryValue = (value: unknown): string => {
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : ''
  return typeof value === 'string' ? value : ''
}

const taktMinutes = computed(() => {
  const previewValue = props.previewQuery?.taktMinutes
  const routeValue = getQueryValue(route.query.taktMinutes)
  const fromPortal = getQueryValue(portalQuery.value.taktMinutes)
  return Number(previewValue ?? routeValue ?? fromPortal) === 5 ? 5 : 10
})

const apiSnapshot = useDashboardSnapshot(
  (refreshOptions) => fetchZeroDefectSnapshot(portalQuery.value, refreshOptions),
  {
    enabled: canLoadZeroDefectSnapshot,
    scopeKey: snapshotScopeKey,
    getSourceUpdatedAt: (data) => data.sourceUpdatedAt,
  },
)
const apiDisplay = useDashboardSnapshotDisplay(apiSnapshot, {
  enabled: canLoadZeroDefectSnapshot,
  hasRows: () => apiSnapshot.data.value !== null,
})

function applyPortalScopeToTopInfo(): void {
  const line = selectedLine.value
  if (line) {
    topInfo.value.line = line
  }
}

const dataLoadedAt = ref<string | null>(null)

const DEMO_TOP_INFO = {
  model: 'DHI_P784_D30',
  materialNo: '6810AA017579',
  workOrderNo: '110ENC2B26804002ZZ',
  line: 'NA2F02',
}

const DEMO_BUBBLE_METRICS = {
  beat: 10,
  standardManpower: 43,
  uph: 350,
  upph: 300,
  chartStandardLine: 350,
  standardHours: 516,
}

const DEMO_STATISTICS_DATA = {
  cumulativeMustInput: 1800,
  cumulativeInputPerson: 1800,
  cumulativeInput: 1832,
  cumulativeInputGap: 32,
  workOrderAchievementRate: 0.0,
  cumulativeOutput: 1800,
  cumulativeCapacity: 1987,
  cumulativeOutputGap: 187,
  uphAchievementRate: 110.39,
  upphAchievementRate: 110.39,
}

const DEMO_INPUT_OUTPUT_DATA = {
  times: [
    '8:00',
    '8:30',
    '9:00',
    '9:30',
    '10:00',
    '10:30',
    '11:00',
    '11:30',
    '12:00',
    '12:30',
    '13:00',
    '13:30',
    '14:00',
    '14:30',
    '15:00',
    '15:30',
    '16:00',
  ],
  input: [200, 214, 220, 216, 210, 208, 205, 218, 198, 206, 212, 209, 208, 214, 215, 211, 202],
  output: [195, 208, 215, 210, 205, 202, 200, 211, 195, 200, 208, 205, 202, 208, 210, 206, 198],
}

const EMPTY_TOP_INFO = {
  model: '',
  materialNo: '',
  workOrderNo: '',
  line: '',
}

const EMPTY_BUBBLE_METRICS = {
  beat: 0,
  standardManpower: 0,
  uph: 0,
  upph: 0,
  chartStandardLine: 0,
  standardHours: 0,
}

const EMPTY_STATISTICS_DATA = {
  cumulativeMustInput: 0,
  cumulativeInputPerson: 0,
  cumulativeInput: 0,
  cumulativeInputGap: 0,
  workOrderAchievementRate: 0,
  cumulativeOutput: 0,
  cumulativeCapacity: 0,
  cumulativeOutputGap: 0,
  uphAchievementRate: 0,
  upphAchievementRate: 0,
}

const EMPTY_INPUT_OUTPUT_DATA = {
  times: [] as string[],
  input: [] as number[],
  output: [] as number[],
}

const topInfo = ref(apiMode ? { ...EMPTY_TOP_INFO } : { ...DEMO_TOP_INFO })

const bubbleMetrics = ref(apiMode ? { ...EMPTY_BUBBLE_METRICS } : { ...DEMO_BUBBLE_METRICS })

const statisticsData = ref(apiMode ? { ...EMPTY_STATISTICS_DATA } : { ...DEMO_STATISTICS_DATA })

const inputOutputData = ref(
  apiMode ? { ...EMPTY_INPUT_OUTPUT_DATA } : { ...DEMO_INPUT_OUTPUT_DATA },
)

let inputOutputSeriesBaseline = {
  input: [...inputOutputData.value.input],
  output: [...inputOutputData.value.output],
}

const inputOutputChartData = computed(() => {
  if (apiMode) {
    return {
      times: inputOutputData.value.times,
      input: inputOutputData.value.input,
      output: inputOutputData.value.output,
    }
  }

  return buildDemoInputOutputChartData(taktMinutes.value === 5 ? 5 : 10)
})

function buildDemoInputOutputChartData(takt: 5 | 10) {
  const startMinutes = 8 * 60
  const endMinutes = 17 * 60
  const times: string[] = []
  const input: number[] = []
  const output: number[] = []
  let seed = 0
  for (let minutes = startMinutes; minutes <= endMinutes; minutes += takt) {
    times.push(formatInputOutputTimeRange(minutes, minutes + takt))
    input.push(200 + (seed % 21))
    output.push(195 + (seed % 19))
    seed += 1
  }
  return { times, input, output }
}

function formatInputOutputTimeRange(startMinutes: number, endMinutes: number): string {
  return `${formatInputOutputTimeLabel(startMinutes)}-${formatInputOutputTimeLabel(endMinutes)}`
}

function formatInputOutputTimeLabel(totalMinutes: number): string {
  const normalizedMinutes = ((totalMinutes % (24 * 60)) + 24 * 60) % (24 * 60)
  const hours = Math.floor(normalizedMinutes / 60)
  const minutes = normalizedMinutes % 60
  return `${hours}:${String(minutes).padStart(2, '0')}`
}

function resolveInputOutputAxisLabelInterval(categoryCount: number): number | 'auto' {
  if (categoryCount <= 8) return 0
  if (categoryCount <= 16) return 1
  if (categoryCount <= 32) return 2
  return 3
}

const chartStandardLine = computed(
  () =>
    Number(
      bubbleMetrics.value.chartStandardLine ?? bubbleMetrics.value.uph ?? bubbleMetrics.value.upph ?? 0,
    ) || 0,
)

type LayoutTier = 'tight' | 'normal' | 'spacious'

const dashboardContainerRef = ref<HTMLElement | null>(null)
const layoutTier = ref<LayoutTier>('normal')

function resolveLayoutTier(width: number, height: number): LayoutTier {
  // 2K 画布缩放后的可视区域；1920×1080 全屏约 1920×1080。
  if (height < 640 || width < 960) return 'tight'
  if (height >= 1000 && width >= 1800) return 'spacious'
  return 'normal'
}

function updateLayoutTier(): void {
  const element = dashboardContainerRef.value
  if (!element) return
  // 使用布局尺寸（设计画布 px），不用 getBoundingClientRect，避免 Portal scale 误判 tight。
  const width = element.clientWidth
  const height = element.clientHeight
  layoutTier.value = resolveLayoutTier(width, height)
  window.dispatchEvent(new CustomEvent('dashboard:scaleChange'))
  scheduleDetailTableLayoutSync()
}

let layoutResizeObserver: ResizeObserver | undefined

const inputOutputBarLayout = computed(() => {
  const categoryCount = Math.max(inputOutputChartData.value.times.length, 1)
  const tier = layoutTier.value
  const tight = tier === 'tight'
  const spacious = tier === 'spacious'
  const widthBoost = spacious ? 4 : 0

  if (categoryCount <= 4) {
    return {
      barMaxWidth: (tight ? 18 : 24) + widthBoost,
      barCategoryGap: '24%',
      gridTop: tight ? 36 : 40,
      showLabel: true,
    }
  }
  if (categoryCount <= 8) {
    return {
      barMaxWidth: (tight ? 14 : 20) + widthBoost,
      barCategoryGap: '18%',
      gridTop: tight ? 34 : 38,
      showLabel: true,
    }
  }
  if (categoryCount <= 12) {
    return {
      barMaxWidth: (tight ? 12 : 18) + widthBoost,
      barCategoryGap: '12%',
      gridTop: tight ? 32 : 36,
      showLabel: true,
    }
  }
  return {
    barMaxWidth: (tight ? 10 : 14) + widthBoost,
    barCategoryGap: '8%',
    gridTop: tight ? 30 : 34,
    showLabel: !tight,
  }
})

/** Keep the compact input/output chart readable with fewer, wider major y-axis steps. */
const INPUT_OUTPUT_Y_AXIS_MIN_INTERVAL = 200
const INPUT_OUTPUT_Y_AXIS_TARGET_INTERVALS = 4

const inputOutputChartOption = computed((): EChartsOptionType => {
  const chartData = inputOutputChartData.value
  const standardLine = chartStandardLine.value
  const barLayout = inputOutputBarLayout.value
  const hasHourlyPoints =
    chartData.times.length > 0
    && [...chartData.input, ...chartData.output].some((value) => Number.isFinite(value))

  if (!hasHourlyPoints) {
    return {
      backgroundColor: 'transparent',
      graphic: [],
      suppressEmptyGraphic: true,
      xAxis: { type: 'category', data: [] },
      yAxis: { type: 'value', min: 0 },
      series: [{ name: '投入', type: 'bar', data: [] }, { name: '产出', type: 'bar', data: [] }],
    }
  }

  const valueValues = [...chartData.input, ...chartData.output, standardLine]
  const valueMax = Math.max(400, Math.ceil(Math.max(...valueValues, 0) / 100) * 100)
  const yAxisInterval = Math.max(
    INPUT_OUTPUT_Y_AXIS_MIN_INTERVAL,
    Math.ceil(valueMax / INPUT_OUTPUT_Y_AXIS_TARGET_INTERVALS / 100) * 100,
  )
  const yAxisMax = Math.ceil(valueMax / yAxisInterval) * yAxisInterval
  const tier = layoutTier.value
  // 0929 G4：坐标/图例字体加大。
  const axisFontSize = tier === 'spacious' ? 15 : tier === 'tight' ? 12 : 14
  const legendFontSize = tier === 'spacious' ? 14 : tier === 'tight' ? 12 : 13
  const layoutValueLabel = (params: LabelLayoutOptionCallbackParams) => {
    const dataIndex = params.dataIndex ?? 0
    const inputValue = Number(chartData.input[dataIndex] ?? 0)
    const outputValue = Number(chartData.output[dataIndex] ?? 0)
    const currentValue = params.seriesIndex === 0 ? inputValue : outputValue
    const partnerValue = params.seriesIndex === 0 ? outputValue : inputValue
    // 同组出现三位数时，把较低的一项下移；数值相等时默认下移投入。
    // 两根柱都只有一到两位数时，沿用常规柱顶标签位置。
    const hasThreeDigitValue = Math.max(currentValue, partnerValue) >= 100
    const shouldLowerLabel = currentValue < partnerValue
      || (currentValue === partnerValue && params.seriesIndex === 0)
    const lowerBarDrop = hasThreeDigitValue && shouldLowerLabel ? 26 : 0
    const x = params.rect.x + params.rect.width / 2
    return {
      x,
      // 0 值柱顶就是 x 轴，标签底边放在轴线上方 4px，不参与低柱标签下移。
      y: params.rect.y - 4 + (currentValue === 0 ? 0 : lowerBarDrop),
      rotate: 0,
      align: 'center' as const,
      verticalAlign: 'bottom' as const,
    }
  }

  return {
    backgroundColor: 'transparent',
    suppressEmptyGraphic: true,
    animationDuration: 420,
    animationDurationUpdate: 300,
    animationEasing: 'cubicOut',
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: chartRgba.cardBg,
      borderColor: chartRgba.cardBorder,
      borderWidth: 1,
      padding: [10, 14],
      textStyle: { color: chartColors.textLight, fontSize: 12 },
      axisPointer: { type: 'shadow', shadowStyle: { color: chartRgba.accentSoft } },
      formatter: (params: any) => {
        const items = Array.isArray(params) ? params : [params]
        const category = items[0]?.axisValue ?? ''
        return [
          `<div style="margin-bottom: 6px; font-weight: 700;">${String(category)}</div>`,
          ...items.map((item: any) => {
            const rawValue = Array.isArray(item.value) ? item.value[item.encode?.y?.[0] ?? 1] : item.value
            const value = Number(rawValue)
            const displayValue = Number.isFinite(value) ? value.toLocaleString('zh-CN') : String(rawValue ?? '—')
            return `<div>${item.marker ?? ''}${item.seriesName}：${displayValue}</div>`
          }),
        ].join('<br/>')
      },
    },
    legend: {
      data: ['投入', '产出', '标准'],
      right: 8,
      textStyle: { color: chartColors.textPrimary, fontSize: legendFontSize },
      top: 0,
      itemGap: 10,
      itemWidth: 14,
      itemHeight: 9,
      selectedMode: false,
    },
    grid: {
      left: 16,
      right: 8,
      bottom: 6,
      top: barLayout.gridTop,
      containLabel: true,
    },
    xAxis: {
      type: 'category',
      data: chartData.times,
      axisLabel: {
        color: chartColors.textPrimary,
        fontSize: axisFontSize,
        interval: resolveInputOutputAxisLabelInterval(chartData.times.length),
        margin: 8,
        hideOverlap: true,
        rotate: chartData.times.length > 12 ? 32 : 0,
      },
      axisLine: { lineStyle: { color: chartRgba.axisLine } },
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      name: '数量',
      min: 0,
      max: yAxisMax,
      interval: yAxisInterval,
      splitNumber: INPUT_OUTPUT_Y_AXIS_TARGET_INTERVALS,
      nameTextStyle: { color: chartColors.textPrimary, fontSize: axisFontSize, padding: [0, 0, 2, 0] },
      axisLabel: { color: chartColors.textPrimary, fontSize: axisFontSize },
      axisLine: { show: true, lineStyle: { color: chartRgba.axisLine } },
      axisTick: { show: false },
      splitLine: { lineStyle: { color: chartRgba.splitLine, type: 'dashed' } },
    },
    series: [
      {
        name: '投入',
        type: 'bar',
        yAxisIndex: 0,
        data: chartData.input,
        itemStyle: {
          color: '#00AE60',
          borderRadius: [2, 2, 0, 0],
        },
        barMaxWidth: barLayout.barMaxWidth,
        barGap: '16%',
        barCategoryGap: barLayout.barCategoryGap,
        labelLayout: layoutValueLabel,
        label: {
          show: barLayout.showLabel,
          position: 'top',
          align: 'center',
          distance: 4,
          color: chartColors.textPrimary,
          fontSize: axisFontSize + 3,
          fontWeight: 700,
          formatter: (params: any) => String(params.value),
        },
        emphasis: {
          focus: 'series',
          itemStyle: { shadowColor: chartRgba.crosshair, shadowBlur: 8 },
        },
      },
      {
        name: '产出',
        type: 'bar',
        yAxisIndex: 0,
        data: chartData.output,
        itemStyle: {
          color: lineChartPalette.primary,
          borderRadius: [2, 2, 0, 0],
        },
        barMaxWidth: barLayout.barMaxWidth,
        barGap: '16%',
        barCategoryGap: barLayout.barCategoryGap,
        labelLayout: layoutValueLabel,
        label: {
          show: barLayout.showLabel,
          position: 'top',
          align: 'center',
          distance: 4,
          color: chartColors.textPrimary,
          fontSize: axisFontSize + 3,
          fontWeight: 700,
          formatter: (params: any) => String(params.value),
        },
        emphasis: {
          focus: 'series',
          itemStyle: { shadowColor: chartRgba.crosshair, shadowBlur: 8 },
        },
      },
      {
        name: '标准',
        type: 'line',
        yAxisIndex: 0,
        data: chartData.times.map(() => standardLine),
        symbol: 'circle',
        symbolSize: tier === 'spacious' ? 7 : tier === 'tight' ? 5 : 6,
        showSymbol: chartData.times.length <= 14,
        smooth: true,
        lineStyle: { color: lineChartPalette.accent, width: tier === 'tight' ? 2 : 2.5 },
        itemStyle: { color: lineChartPalette.accent },
        emphasis: { focus: 'series' },
      },
    ],
  }
})

const DEMO_METRICS_DATA = {
  currentShiftCqy: 94.22,
  currentShiftCoy: 94.22,
  currentShiftBeatRate: 77.19,
  currentShiftDtMra: 95.37,
  smallLineBeatRate: 85.71,
  currentShiftLossBlocks: 88,
  currentShiftFty: 98.79,
  currentShiftDefectCount: 25,
  currentShiftBeatTotal: 20,
  currentShiftBeat达标Count: 13,
  achievementLine: 6,
  totalBlocks: 7,
  standardValue: 6,
  offline: 6,
  online: 7,
}

const EMPTY_METRICS_DATA = {
  currentShiftCqy: 0,
  currentShiftCoy: 0,
  currentShiftBeatRate: 0,
  currentShiftDtMra: 0,
  smallLineBeatRate: 0,
  currentShiftLossBlocks: 0,
  currentShiftFty: 0,
  currentShiftDefectCount: 0,
  currentShiftBeatTotal: 0,
  currentShiftBeat达标Count: 0,
  achievementLine: 0,
  totalBlocks: 0,
  standardValue: 0,
  offline: 0,
  online: 0,
}

const metricsData = ref(apiMode ? { ...EMPTY_METRICS_DATA } : { ...DEMO_METRICS_DATA })

type NumericCellValue = number | string | null | undefined
type NumericSeries = NumericCellValue[]

interface ThresholdConfig {
  lowerLimit?: number
  upperLimit?: number
  highestUpperLimit?: number
  upph?: number
  min?: number
  max?: number
  large?: number
}

interface ZeroDefectThresholds {
  beat: ThresholdConfig
  dt: ThresholdConfig
  defect: ThresholdConfig
}

// 当前本地模拟数据没有单独下发阈值，先沿用原看板的分段作为兼容默认值。
// 节拍明细时段格着色用 offline/online（最大值下/上限）；红灯统计用 min/max/large（passNum）。
const zeroDefectThresholds = ref<ZeroDefectThresholds>({
  beat: { lowerLimit: 80, upperLimit: 90, min: 24, max: 29, large: 35 },
  dt: {},
  defect: { lowerLimit: 2, upperLimit: 5, highestUpperLimit: 10 },
})

const DEMO_TABLE_END_MINUTES = 17 * 60
const DEMO_NATIVE_TAKT_MINUTES = 5
const DEMO_TABLE_MAX_SLOT_COUNT = Math.floor((DEMO_TABLE_END_MINUTES - 8 * 60) / DEMO_NATIVE_TAKT_MINUTES) + 1

function formatDemoClockLabel(totalMinutes: number): string {
  const normalized = ((totalMinutes % (24 * 60)) + 24 * 60) % (24 * 60)
  const hours = Math.floor(normalized / 60)
  const minutes = normalized % 60
  return `${hours}:${String(minutes).padStart(2, '0')}`
}

const DEMO_NATIVE_BUCKETS = Array.from({ length: DEMO_TABLE_MAX_SLOT_COUNT }, (_, index) => {
  const startMinutes = 8 * 60 + index * DEMO_NATIVE_TAKT_MINUTES
  return {
    startTime: startMinutes,
    displayColumn: formatDemoClockLabel(startMinutes),
  }
})

const extendDemoSeries = (seed: number[], length = DEMO_TABLE_MAX_SLOT_COUNT): number[] =>
  Array.from({ length }, (_, index) => {
    const base = seed[index % seed.length]
    const wave = index % 3
    const tier = Math.floor(index / seed.length)
    return Math.max(0, base + wave + (tier % 2))
  })

function resolvePortalTaktMinutes(): 5 | 10 {
  return taktMinutes.value === 5 ? 5 : 10
}

function resampleDemoNativeSeries(
  seed: number[],
  takt: 5 | 10,
  aggregation: 'sum' | 'flag' = 'sum',
): number[] {
  const native = extendDemoSeries(seed)
  return resampleZeroDefectSeries(DEMO_NATIVE_BUCKETS, native, takt, aggregation).values
}

function buildResampledDemoMaintenanceTimes(takt: 5 | 10): number[] {
  const nativeFlags = Array.from({ length: DEMO_TABLE_MAX_SLOT_COUNT }, (_, index) =>
    (index === DEMO_TABLE_MAX_SLOT_COUNT - 1 ? 1 : 0),
  )
  const resampled = resampleZeroDefectSeries(DEMO_NATIVE_BUCKETS, nativeFlags, takt, 'flag').values
  return resampled.map((_, index, values) => (index === values.length - 1 ? 1 : 0))
}

function resampleDemoTableLabels(takt: 5 | 10): string[] {
  return resampleZeroDefectSeries(
    DEMO_NATIVE_BUCKETS,
    new Array(DEMO_TABLE_MAX_SLOT_COUNT).fill(0),
    takt,
  ).labels
}

interface ThresholdFields {
  maintenanceTimes?: NumericSeries
  maintenanceTime?: NumericSeries | NumericCellValue
  maintainTimes?: NumericSeries
  goodQuantities?: NumericSeries
  goodQuantity?: NumericSeries | NumericCellValue
  lowerLimit?: number
  upperLimit?: number
  highestUpperLimit?: number
  min?: number
  max?: number
  large?: number
  upph?: number
}

interface BeatAchievementItem extends ThresholdFields {
  station: string
  redLightCount?: number
  yellowLightCount?: number
  greenLightCount?: number
  achievementRate?: number
  /** 时段列展示与良品数量着色（与 API goodQuantities 对齐）。 */
  rates: number[]
  /** passNum 序列，用于红灯/黄灯/达成率行统计（与良品数量分离）。 */
  counts?: NumericSeries
}

const DEMO_BEAT_SOURCES = [
  {
    station: 'SPI_A',
    redLightCount: 25,
    greenLightCount: 9,
    achievementRate: 25,
    goodQtySeed: [4, 5, 6, 7, 8, 9, 6, 7, 5, 8, 6, 7, 4, 9, 6, 7, 8],
    passNumSeed: [95, 94, 92, 90, 88, 91, 85, 87, 90, 92, 87, 89, 91, 90, 89, 88, 86],
  },
  {
    station: 'AOI1_A',
    redLightCount: 27,
    greenLightCount: 5,
    achievementRate: 13.89,
    goodQtySeed: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    passNumSeed: [88, 86, 85, 84, 82, 83, 80, 81, 83, 85, 80, 82, 84, 83, 81, 80, 78],
  },
  {
    station: 'AOI2_A',
    redLightCount: 28,
    greenLightCount: 9,
    achievementRate: 22.22,
    goodQtySeed: [6, 7, 6, 7, 7, 6, 7, 6, 7, 6, 7, 6, 7, 6, 7, 6, 7],
    passNumSeed: [92, 91, 90, 89, 88, 89, 87, 88, 89, 90, 87, 88, 90, 89, 88, 87, 85],
  },
  {
    station: 'SPI_B',
    redLightCount: 19,
    greenLightCount: 12,
    achievementRate: 34.29,
    goodQtySeed: [5, 8, 6, 7, 9, 6, 7, 4, 6, 7, 8, 6, 7, 5, 6, 8, 7],
    passNumSeed: [93, 92, 91, 90, 89, 90, 88, 92, 91, 93, 90, 89, 92, 91, 90, 88, 87],
  },
  {
    station: 'AOI1_B',
    redLightCount: 23,
    greenLightCount: 7,
    achievementRate: 20.59,
    goodQtySeed: [6, 7, 6, 7, 6, 7, 6, 7, 6, 7, 6, 7, 6, 7, 6, 7, 6],
    passNumSeed: [86, 84, 83, 82, 81, 85, 79, 80, 82, 84, 81, 83, 85, 82, 80, 79, 77],
  },
] as const

const DEMO_DT_SOURCES = [
  { station: 'SPI_A', monitoringEquipment: 'SPI', lossCount: 207, dtRate: 23.96, countSeed: [15, 14, 12, 10, 0, 1, 0, 2, 0, 8, 4, 6, 8, 5, 8, 7, 7] },
  { station: 'AOI1_A', monitoringEquipment: 'AOI', lossCount: 221, dtRate: 25.85, countSeed: [18, 11, 16, 12, 0, 0, 3, 4, 7, 4, 7, 21, 4, 6, 8, 5, 4] },
  { station: 'AOI2_A', monitoringEquipment: 'AOI', lossCount: 189, dtRate: 21.88, countSeed: [18, 1, 4, 3, 4, 2, 3, 16, 21, 8, 4, 2, 3, 5, 16, 9, 21] },
  { station: 'SPI_B', monitoringEquipment: 'SPI', lossCount: 165, dtRate: 18.42, countSeed: [12, 10, 8, 6, 1, 0, 1, 2, 0, 5, 3, 4, 6, 4, 5, 6, 4] },
  { station: 'AOI1_B', monitoringEquipment: 'AOI', lossCount: 198, dtRate: 22.74, countSeed: [14, 10, 12, 9, 1, 1, 2, 4, 5, 3, 5, 10, 3, 5, 7, 6, 4] },
] as const

const DEMO_DEFECT_SOURCES = [
  { station: 'SPI_A', defectCount: 1, fty: 99.88, countSeed: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { station: 'AOI1_A', defectCount: 5, fty: 99.42, countSeed: [0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 0, 0, 0, 0] },
  { station: 'SPI_B', defectCount: 5, fty: 99.42, countSeed: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0] },
  { station: 'AOI1_B', defectCount: 1, fty: 99.88, countSeed: [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
] as const

function buildDemoBeatRows(takt: 5 | 10): BeatAchievementItem[] {
  const maintenanceTimes = buildResampledDemoMaintenanceTimes(takt)
  return DEMO_BEAT_SOURCES.map((source) => {
    const goodQuantities = resampleDemoNativeSeries([...source.goodQtySeed], takt, 'sum')
    return {
      station: source.station,
      redLightCount: source.redLightCount,
      greenLightCount: source.greenLightCount,
      achievementRate: source.achievementRate,
      goodQuantities,
      rates: goodQuantities,
      counts: resampleDemoNativeSeries([...source.passNumSeed], takt, 'sum'),
      maintenanceTimes,
    }
  })
}

function buildDemoDtRows(takt: 5 | 10): DtWorkOrderItem[] {
  const maintenanceTimes = buildResampledDemoMaintenanceTimes(takt)
  return DEMO_DT_SOURCES.map((source) => ({
    station: source.station,
    monitoringEquipment: source.monitoringEquipment,
    lossCount: source.lossCount,
    dtRate: source.dtRate,
    counts: resampleDemoNativeSeries([...source.countSeed], takt, 'sum'),
    maintenanceTimes,
  }))
}

function buildDemoDefectRows(takt: 5 | 10): FirstPassDefectItem[] {
  const maintenanceTimes = buildResampledDemoMaintenanceTimes(takt)
  return DEMO_DEFECT_SOURCES.map((source) => ({
    station: source.station,
    defectCount: source.defectCount,
    fty: source.fty,
    counts: resampleDemoNativeSeries([...source.countSeed], takt, 'sum'),
    maintenanceTimes,
  }))
}

const beatAchievementData = ref<BeatAchievementItem[]>([])

const resolvedBeatAchievementData = computed(() =>
  apiMode ? beatAchievementData.value : buildDemoBeatRows(resolvePortalTaktMinutes()),
)

interface DtWorkOrderItem extends ThresholdFields {
  station: string
  monitoringEquipment?: string
  lossCount?: number
  dtRate?: number
  counts: NumericSeries
}

const dtWorkOrderData = ref<DtWorkOrderItem[]>([])

const resolvedDtWorkOrderData = computed(() =>
  apiMode ? dtWorkOrderData.value : buildDemoDtRows(resolvePortalTaktMinutes()),
)

interface FirstPassDefectItem extends ThresholdFields {
  station: string
  defectCount?: number
  fty?: number
  counts: NumericSeries
}

const firstPassDefectData = ref<FirstPassDefectItem[]>([])

const resolvedFirstPassDefectData = computed(() =>
  apiMode ? firstPassDefectData.value : buildDemoDefectRows(resolvePortalTaktMinutes()),
)

const formatKpiNumber = (value: unknown, kind: 'integer' | 'percent' = 'integer'): string | number => {
  if (value === null || value === undefined || value === '') return '—'
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return '—'
  if (kind === 'percent') return numeric.toFixed(2)
  return Math.round(numeric)
}

const shiftMetrics = computed(() => {
  const metrics = metricsData.value
  return [
    { key: 'cqy', label: '本段 CQY', value: formatKpiNumber(metrics.currentShiftCqy ?? metrics.currentShiftCoy, 'percent'), unit: '%', size: 'primary' as const, span: 'span-2' as const },
    { key: 'beat-rate', label: '本段节拍平均达成率', value: formatKpiNumber(metrics.currentShiftBeatRate, 'percent'), unit: '%', size: 'primary' as const, span: 'span-2' as const },
    { key: 'dt-max', label: '本段 1-DT%(max)', value: formatKpiNumber(metrics.currentShiftDtMra, 'percent'), unit: '%', size: 'primary' as const, span: 'span-2' as const },
    { key: 'repair-rate', label: '送维修及时率', value: formatKpiNumber(metrics.smallLineBeatRate, 'percent'), unit: '%', size: 'primary' as const, span: 'span-2' as const },
    { key: 'dt-loss', label: '本段 DT 损失块数', value: formatKpiNumber(metrics.currentShiftLossBlocks), size: 'primary' as const, span: 'span-2' as const },
    { key: 'fty', label: '本段 FTY', value: formatKpiNumber(metrics.currentShiftFty, 'percent'), unit: '%', size: 'primary' as const, span: 'span-2' as const },
    { key: 'defect-count', label: '本段不良品数', value: formatKpiNumber(metrics.currentShiftDefectCount), size: 'secondary' as const, span: 'span-2' as const },
    { key: 'beat-total', label: '本段节拍总达成数', value: formatKpiNumber(metrics.currentShiftBeatTotal), size: 'secondary' as const, span: 'span-2' as const },
    { key: 'beat-streak', label: '本段节拍连续达成数', value: formatKpiNumber(metrics.currentShiftBeat达标Count), size: 'secondary' as const, span: 'span-2' as const },
    { key: 'achievement-line', label: '达成时', value: formatKpiNumber(metrics.achievementLine), size: 'secondary' as const, span: 'span-1' as const },
    { key: 'total-blocks', label: '总时', value: formatKpiNumber(metrics.totalBlocks), size: 'secondary' as const, span: 'span-1' as const },
    { key: 'standard-value', label: '标准值', value: formatKpiNumber(metrics.standardValue), size: 'secondary' as const, span: 'span-2' as const },
    { key: 'offline', label: '下限', value: formatKpiNumber(metrics.offline), size: 'secondary' as const, span: 'span-1' as const },
    { key: 'online', label: '上限', value: formatKpiNumber(metrics.online), size: 'secondary' as const, span: 'span-1' as const },
  ]
})

const statisticsMetrics = computed(() => [
  {
    key: 'required-input',
    label: '累计应投入数',
    icon: 'target' as DashboardIconName,
    value: formatKpiNumber(statisticsData.value.cumulativeMustInput ?? statisticsData.value.cumulativeInputPerson),
  },
  {
    key: 'input',
    label: '累计投入数',
    icon: 'database' as DashboardIconName,
    value: formatKpiNumber(statisticsData.value.cumulativeInput),
  },
  {
    key: 'input-gap',
    label: '累计投入 GAP',
    icon: 'exception' as DashboardIconName,
    value: formatKpiNumber(statisticsData.value.cumulativeInputGap),
  },
  {
    key: 'work-order-rate',
    label: '工单达成率',
    icon: 'gauge' as DashboardIconName,
    value: formatKpiNumber(statisticsData.value.workOrderAchievementRate, 'percent'),
    unit: '%',
  },
  {
    key: 'required-output',
    label: '累计应产出数',
    icon: 'schedule' as DashboardIconName,
    value: formatKpiNumber(statisticsData.value.cumulativeCapacity),
  },
  {
    key: 'output',
    label: '累计产出数',
    icon: 'package' as DashboardIconName,
    value: formatKpiNumber(statisticsData.value.cumulativeOutput),
  },
  {
    key: 'output-gap',
    label: '累计产出 GAP',
    icon: 'exception' as DashboardIconName,
    value: formatKpiNumber(statisticsData.value.cumulativeOutputGap),
  },
  {
    key: 'uph-rate',
    label: 'UPPH达成率',
    icon: 'activity' as DashboardIconName,
    value: formatKpiNumber(statisticsData.value.upphAchievementRate ?? statisticsData.value.uphAchievementRate, 'percent'),
    unit: '%',
  },
])

const overviewMetrics = computed(() => [
  {
    key: 'beat',
    label: '节拍(S)',
    value: bubbleMetrics.value.beat,
    unit: 'S',
    tone: 'cyan',
  },
  { key: 'standard-manpower', label: '标准人力', value: bubbleMetrics.value.standardManpower, unit: '人', tone: 'blue' },
  { key: 'uph', label: 'UPH', value: bubbleMetrics.value.uph, unit: '件/H', tone: 'cyan' },
  { key: 'standard-hours', label: '标准工时', value: bubbleMetrics.value.standardHours, unit: 'S', tone: 'blue' },
])

const VISIBLE_BEAT_STATIONS = new Set(['SPI_A', 'AOI1_A', 'AOI2_A'])
const VISIBLE_DT_STATIONS = new Set(['SPI_A', 'AOI1_A', 'AOI2_A'])
const VISIBLE_DEFECT_STATIONS = new Set(['SPI_A', 'AOI1_A', 'SPI_B', 'AOI1_B'])

const visibleBeatAchievementData = computed(() =>
  apiMode
    ? resolvedBeatAchievementData.value
    : resolvedBeatAchievementData.value.filter((item) => VISIBLE_BEAT_STATIONS.has(item.station)),
)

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

const visibleDtWorkOrderData = computed(() =>
  apiMode
    ? resolvedDtWorkOrderData.value
    : resolvedDtWorkOrderData.value.filter((item) => VISIBLE_DT_STATIONS.has(item.station)),
)

const visibleFirstPassDefectData = computed(() =>
  apiMode
    ? resolvedFirstPassDefectData.value
    : resolvedFirstPassDefectData.value.filter((item) => VISIBLE_DEFECT_STATIONS.has(item.station)),
)

type DetailTableKind = 'beat' | 'dt' | 'defect'

const beatTableWrapper = ref<HTMLElement | null>(null)
const dtTableWrapper = ref<HTMLElement | null>(null)
const defectTableWrapper = ref<HTMLElement | null>(null)
const section2Ref = ref<HTMLElement | null>(null)

/** 冻结列最小宽度；实际宽度按表头与数据内容在三表间取最大值。 */
const DETAIL_FROZEN_COL_MIN = [144, 92, 92, 108] as const
let detailFixedColsWidth = DETAIL_FROZEN_COL_MIN.reduce((sum, width) => sum + width, 0)
let detailTimeColumnWidth = 56
/** 工序名称列的基准内容宽度（不含 0929 G3 的半格余量）。 */
let detailFrozenCol1Base: number = DETAIL_FROZEN_COL_MIN[0]
/**
 * 「工序名称」列的**实测内容宽**（未加 DETAIL_FROZEN_COL_MIN 下限）。
 * R65 #3：拿它当「能不能让宽给时段格」的下限 —— 只允许缩到不截断内容为止。
 * 两处测量都会写它：`resolveDetailFrozenColumnWidths`（按字符串量）与
 * `measureUnifiedFrozenColumnWidthsFromDom`（按真实单元格量，后者更权威）。
 */
let detailFrozenCol1Content = 0
const DETAIL_CELL_HORIZONTAL_PAD = 8

/** 时段列表头为 HH:MM；不足时保留该最小宽度并横向滚动。 */
function getDetailTimeColMinPx(takt: number): number {
  return takt === 5 ? 56 : 54
}

/** 时段表头字号下限（再小就看不清了；宁可让格子宽一点）。 */
const TIME_CELL_FONT_MIN = 9
/**
 * 时段表头左右**净空下限**（设计像素）：文字宽 + 2×它 必须 ≤ 格宽。
 *
 * R68 `2` → R70 `5` → **R71 回到 `2`**：R70 用「抬高净空下限」把省下的宽度**不上浮成字号**，
 * 换来 11px 间隙，但代价是字距被压到 `-0.15em`（每字符 6.93px、正常 11.6px）—— 用户看到的是
 * 「标题文字挤到一起 / 像另一种字体」，已否。
 * R71 反过来：**字距不做人为压缩**（与表内数字同口径 `-0.02em`），字号由「取最大」算 ——
 * 46px 方格下得 **16px**（文字 41.2px、两侧各 2.4px），字距正常、不与数字冲突。
 */
const TIME_CELL_FONT_GUTTER = 2

/**
 * 画布的 `transform: scale()` 系数（**屏幕 px → 设计 px** 的换算）。
 *
 * 🔴 为什么必须有它（R68 踩坑实录）：屏幕 px 与设计 px 不是一回事 ——
 * 本仓看板是固定 2560×1440 画布 + 整体 `transform: scale()`（fhd 下 0.75 / wxga 0.43 …）。
 * `Range.getBoundingClientRect()` 返回的是**屏幕** px，而字号（`getComputedStyle().fontSize`）
 * 与列宽变量都是**设计** px。把两者直接相除/相加 = 量到 0.75 倍的字：
 *   · `resolveTimeColumnFontSize` 的 em 比被缩小 → 字号算成 20px（46px 方格里 45.5px 文字 → 越格）；
 *   · `measureCellNaturalWidth` 的冻结列宽度偏小 → 列宽回落到 `DETAIL_FROZEN_COL_MIN`（留白又不均）。
 * `offsetWidth` 不受 transform 影响（设计 px），所以 比值 = 屏幕/设计。
 * ⚠️ 2K 下 scale = 1，两套单位恰好重合 —— 这就是为什么只在 fhd/wxga/hd 才暴露。
 */
function resolveCanvasScale(): number {
  const container = dashboardContainerRef.value
  if (!container || container.offsetWidth <= 0) return 1
  const scale = container.getBoundingClientRect().width / container.offsetWidth
  return Number.isFinite(scale) && scale > 0 ? scale : 1
}

/**
 * 时段表头（HH:MM）字号 = **按实测文字宽自适应**，取「放得下且最大」的那个整数值。
 *
 * 为什么要实测（R68）：旧实现是解析式 `floor((格宽 − 6) / 2.6)`，两个问题 ——
 *   ① 常数 2.6 是拍出来的，没有跟字体/字距（`letter-spacing: -0.08em`）挂钩，实测「22:00」约 2.27em；
 *   ② 上限写死 16px，即使格子很宽也不放大 → 用户看到的就是「时间列字体太小」（20px 表头旁的 15px）。
 * 现在：量出**活单元格**里最宽那个时段标签的「文字宽 ÷ 当前字号」得到 em 比，
 * 再用「格宽 − 2×净空」除它。em 比与字号无关，所以一次即可收敛。
 * 上限 = `--detail-font-size`（**单一真值源**，按 tier 变）——即「空间够时，时段表头跟正文/表头同号」。
 */
function resolveTimeColumnFontSize(wrapper: HTMLElement, cellWidth: number): number {
  const container = dashboardContainerRef.value
  const capFromCss = container
    ? Number.parseFloat(getComputedStyle(container).getPropertyValue('--detail-font-size'))
    : Number.NaN
  const cap = Number.isFinite(capFromCss) && capFromCss > 0 ? Math.max(TIME_CELL_FONT_MIN, capFromCss) : 16
  const limit = Math.max(TIME_CELL_FONT_MIN, cellWidth - TIME_CELL_FONT_GUTTER * 2)

  let emRatio = 0
  /* 复用同一个 Range（时段列最多 ~110 个，逐个 new 没必要）。 */
  const range = document.createRange()
  const canvasScale = resolveCanvasScale()
  const headers = wrapper.querySelectorAll('thead th')
  for (const header of headers) {
    if (!/^\d{1,2}:\d{2}$/.test(header.textContent?.trim() ?? '')) continue
    const applied = Number.parseFloat(getComputedStyle(header).fontSize)
    if (!Number.isFinite(applied) || applied <= 0) continue
    range.selectNodeContents(header)
    /* ⚠️ 除掉画布 scale：否则拿到的 em 比是「屏幕 px ÷ 设计 px 字号」（见 `resolveCanvasScale`）。 */
    const textWidth = range.getBoundingClientRect().width / canvasScale
    if (textWidth > 0) emRatio = Math.max(emRatio, textWidth / applied)
  }

  // 量不到（表头未渲染 / 空数据）时退回保守估值 2.6em —— 与 R65 的老口径一致，不会比以前更差。
  const ratio = emRatio > 0 ? emRatio : 2.6
  return Math.max(TIME_CELL_FONT_MIN, Math.min(cap, Math.floor(limit / ratio)))
}

/** 明细表 tbody 最多同时可见的数据行数；超出在 table-wrapper 内纵向滚动。 */
const DETAIL_VISIBLE_BODY_ROWS: Record<DetailTableKind, number> = {
  beat: 4,
  dt: 4,
  defect: 4,
}

const beatTableDisplayRows = computed(() => visibleBeatAchievementData.value)
const dtTableDisplayRows = computed(() => visibleDtWorkOrderData.value)
const defectTableDisplayRows = computed(() => visibleFirstPassDefectData.value)

function getDetailTableBodyRowCount(kind: DetailTableKind): number {
  switch (kind) {
    case 'beat':
      return beatTableDisplayRows.value.length
    case 'dt':
      return dtTableDisplayRows.value.length
    case 'defect':
      return defectTableDisplayRows.value.length
    default:
      return 0
  }
}

/**
 * 明细表不足 4 行时需要补的空白行数。
 *
 * 空白行是真实的 `<tr class="detail-table-pad-row"><td>`，不是透明占位：
 * 行高沿用 `--detail-row-height`，边框沿用 `.section-2 .tech-table td` 的右/下网格线，
 * 底色也沿用数据行同一套规则（含冻结列的 sticky 背景），因此
 * 「3 行数据 + 1 行空白」与「刚好 4 行数据」的表格总高、网格线位置逐像素一致。
 * 空白行同时被行吸附选择器排除（见 useDetailTableRowSnap 的 DEFAULT_ROW_SELECTOR）。
 */
function detailPadRowCount(kind: DetailTableKind): number {
  return Math.max(0, DETAIL_VISIBLE_BODY_ROWS[kind] - getDetailTableBodyRowCount(kind))
}

/** 明细表列数：前置冻结业务列（beat/dt 4 列、defect 3 列）+ 当前时段列。 */
function detailTableColumnCount(kind: DetailTableKind): number {
  const frozenColumnCount = kind === 'defect' ? 3 : 4
  return frozenColumnCount + displayTableTimeSlots.value.length
}

const DETAIL_TABLE_TOTAL_ROW_SLOTS =
  DETAIL_VISIBLE_BODY_ROWS.beat + 1
  + DETAIL_VISIBLE_BODY_ROWS.dt + 1
  + DETAIL_VISIBLE_BODY_ROWS.defect + 1

/** 明细表：前四个业务列保持统一内容测量宽度，时间区按 25 个可视列计算。 */
function detailTableViewportStyle(kind: DetailTableKind) {
  const maxBodyRows = DETAIL_VISIBLE_BODY_ROWS[kind]
  const rowHeight = getTierDetailRowHeight()
  // Three cards share the complete lower pane.  Each card always reserves its
  // header plus four body rows, even when the current route has fewer rows.
  const viewportBodyRows = maxBodyRows
  const wrapperMinHeight = (viewportBodyRows + 1) * rowHeight + DETAIL_TABLE_WRAPPER_VERTICAL_BORDER_PX
  return {
    '--detail-fixed-cols-width': `${detailFixedColsWidth}px`,
    '--detail-visible-body-rows': String(viewportBodyRows),
    '--detail-table-wrapper-min-height': `${wrapperMinHeight}px`,
  }
}

function syncDetailTableLayout(wrapper: HTMLElement | null, kind: DetailTableKind): void {
  if (!wrapper) return
  const table = wrapper.querySelector('table.tech-table')
  if (!(table instanceof HTMLTableElement)) return

  const timeColCount = tableTimeSlots.value.length
  const viewportWidth = wrapper.clientWidth
  const baseFrozenWidth = detailFixedColsWidth
  const availableTimeWidth = Math.max(0, viewportWidth - baseFrozenWidth)
  // 0929 G3：时段格调成正方形（宽 = 行高）。不足一格的余量（半格）并入「工序名称」列，
  // 避免最右出现半格；超出可视区的真实时段仍通过横向滚动浏览。
  const cellSize = sharedDetailRowHeight.value
    || getTierDetailRowHeight()
    || detailTimeColumnWidth
  const timeColWidth = cellSize
  const wholeCellsFit = Math.floor(availableTimeWidth / cellSize)
  const visibleCells = Math.min(timeColCount, Math.max(1, wholeCellsFit))
  /*
   * 「半格」只允许把**不足一格**的余量并入「工序名称」列；
   * 时段数少于可视格数（如后端只回少量 bucket）时，多余空间不得整段塞给首列，
   * 否则工序名列会爆宽（0929 G3 审计 FAIL）—— 上限一个格宽，其余留白。
   */
  const remainder = wholeCellsFit > 0
    ? Math.min(cellSize, Math.max(0, availableTimeWidth - visibleCells * cellSize))
    : 0
  /*
   * R65「零缺陷看板」#3：正方形格后，「不足一格的余量」全部并入「工序名称」列，
   * 实测该列因此到 164–188px 宽（内容只要 ~90px）—— 看上去就是**表格左边一大块空白**。
   * 改成：宁可**多显示一格时段**，再从「工序名称」列里借回「一格 − 余量」的差额。
   * 借完的总宽恰好等于可视宽度（`首列 + 其余冻结列 + 可见格数 × 格宽 = wrapper 宽`），
   * 既没有半格、也没有留给首列的白。
   * ⚠️ 只有借完仍不窄于**实测内容宽**时才借（`detailFrozenCol1Content`，由 DOM/文本两处量得），
   *    否则退回原逻辑 —— 超长工序名（客户实际数据里存在）不能为了填白而被截断。
   */
  let extraCol1 = remainder
  if (remainder > 0 && visibleCells < timeColCount) {
    const deficit = cellSize - remainder
    const borrowedCol1 = Math.floor(detailFrozenCol1Base - deficit)
    if (borrowedCol1 >= detailFrozenCol1Content) {
      extraCol1 = -deficit
    }
  }

  const effectiveFrozenWidth = baseFrozenWidth + extraCol1
  const tableWidth = effectiveFrozenWidth + timeColCount * timeColWidth
  /*
   * 时段列表头是 HH:MM（5 字符），正方形格宽变窄必须同步收缩字号 —— 否则会越过格子。
   * R68：改成实测自适应（见 `resolveTimeColumnFontSize`）：上限 = `--detail-font-size`（空间够就与表头同号），
   *      下限 9px，且保证「文字宽 + 2px × 2 净空 ≤ 格宽」。
   */
  const timeCellFontSize = resolveTimeColumnFontSize(wrapper, timeColWidth)

  const root = dashboardContainerRef.value
  if (root) {
    root.style.setProperty('--detail-frozen-col-1-width', `${detailFrozenCol1Base + extraCol1}px`)
  }

  wrapper.style.setProperty('--time-column-width', `${timeColWidth}px`)
  wrapper.style.setProperty('--time-column-font-size', `${timeCellFontSize}px`)
  wrapper.style.setProperty('--detail-table-width', `${tableWidth}px`)
  table.style.width = `${tableWidth}px`
  table.style.minWidth = `${tableWidth}px`
  table.style.maxWidth = 'none'
}

let detailLayoutSignature = ''

function buildDetailLayoutSignature(): string {
  const section2Height = section2Ref.value?.clientHeight ?? 0
  return [
    layoutTier.value,
    taktMinutes.value,
    tableTimeSlots.value.length,
    tableTimeSlots.value[0] ?? '',
    tableTimeSlots.value[tableTimeSlots.value.length - 1] ?? '',
    resolveSharedDetailRowHeight(),
    section2Height,
    buildDetailColumnContentFingerprint(),
    getDetailTableBodyRowCount('beat'),
    getDetailTableBodyRowCount('dt'),
    getDetailTableBodyRowCount('defect'),
  ].join('|')
}

function syncAllDetailTableLayouts(force = false): void {
  const signature = buildDetailLayoutSignature()
  if (!force && signature === detailLayoutSignature && detailLayoutSignature !== '') return
  detailLayoutSignature = signature

  applySharedDetailRowHeight()
  applyDetailColumnLayout()
  syncDetailTableLayout(beatTableWrapper.value, 'beat')
  syncDetailTableLayout(dtTableWrapper.value, 'dt')
  syncDetailTableLayout(defectTableWrapper.value, 'defect')
  nextTick(() => {
    refineDetailColumnLayoutFromDom()
    // 先按实测卡片高度定出行高，再用最终行高把时段格量成正方形（G3）。
    fitDetailTablesToSection2()
    syncDetailTableLayout(beatTableWrapper.value, 'beat')
    syncDetailTableLayout(dtTableWrapper.value, 'dt')
    syncDetailTableLayout(defectTableWrapper.value, 'defect')
    requestAnimationFrame(() => {
      fitDetailTablesToSection2()
      syncDetailTableLayout(beatTableWrapper.value, 'beat')
      syncDetailTableLayout(dtTableWrapper.value, 'dt')
      syncDetailTableLayout(defectTableWrapper.value, 'defect')
    })
  })
}

let detailTableLayoutTimer: ReturnType<typeof setTimeout> | undefined

function scheduleDetailTableLayoutSync(force = false): void {
  if (detailTableLayoutTimer !== undefined) {
    clearTimeout(detailTableLayoutTimer)
  }
  detailTableLayoutTimer = setTimeout(() => {
    detailTableLayoutTimer = undefined
    nextTick(() => {
      syncAllDetailTableLayouts(force)
    })
  }, 80)
}

const ttTableBucketLabels = ref<string[]>([])

const parseTimeToMinutes = (value?: string): number => {
  const rangeStart = value?.match(/^(\d{1,2}:\d{2})-\d{1,2}:\d{2}$/)?.[1]
  const hourly = value?.match(/^(\d{1,2})-(\d{1,2})$/)
  if (hourly) return Number(hourly[1]) * 60
  const clock = (rangeStart ?? value)?.match(/^(\d{1,2}):(\d{2})$/)
  if (clock) return Number(clock[1]) * 60 + Number(clock[2])
  return 8 * 60
}

const formatTimeSlot = (totalMinutes: number): string => {
  const normalizedMinutes = ((totalMinutes % (24 * 60)) + 24 * 60) % (24 * 60)
  const hours = Math.floor(normalizedMinutes / 60)
  const minutes = normalizedMinutes % 60
  return `${hours}:${String(minutes).padStart(2, '0')}`
}

const tableTimeSlots = computed(() => {
  const dataLengths = [
    ...visibleBeatAchievementData.value.map((item) => resolveBeatGoodQuantitySeries(item)?.length ?? item.rates.length),
    ...visibleDtWorkOrderData.value.map((item) => item.counts.length),
    ...visibleFirstPassDefectData.value.map((item) => item.counts.length),
  ]
  const seriesLength = dataLengths.length > 0 ? Math.max(...dataLengths) : 0

  if (apiMode && ttTableBucketLabels.value.length > 0) {
    const labelCount = ttTableBucketLabels.value.length
    const slotCount = seriesLength > 0 ? Math.min(labelCount, seriesLength) : labelCount
    const labels = ttTableBucketLabels.value.slice(0, slotCount)
    while (labels.length < slotCount) {
      labels.push(`#${labels.length + 1}`)
    }
    return labels
  }

  const takt = resolvePortalTaktMinutes()
  const resampledLabels = resampleDemoTableLabels(takt)
  const slotCount = seriesLength > 0 ? Math.min(resampledLabels.length, seriesLength) : resampledLabels.length
  return resampledLabels.slice(0, slotCount)
})

/** 明细表时段列：最新时间在左，向左滚动查看更早时段。 */
const displayTableTimeSlots = computed(() => [...tableTimeSlots.value].reverse())

function toTimeSeriesSourceIndex(displayIndex: number): number {
  const count = tableTimeSlots.value.length
  return count > 0 ? count - 1 - displayIndex : displayIndex
}

/**
 * 0929 G1：三张明细表的汇总达成率（节拍达成率 / DT% / FTY）三档配色。
 * 0 → 浅灰；0 < 值 < 50 → 深灰；值 >= 50 → 绿。
 */
const getZeroDefectRateTone = (value: number | null | undefined): string => {
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric <= 0) return 'trio-light-gray'
  if (numeric < 50) return 'trio-dark-gray'
  return 'trio-green'
}

/**
 * 0929 G1（用户裁定「本意是 1-DT%」）：DT%（停机率）**越低越好**，
 * 直接用数值套三档会把语义做反 → 用其可用率 1−DT% 判色。
 * `dtRate` 以百分数计（如 23.96 = 23.96%），故此处用 100 − dtRate；
 * **显示值仍保持 DT% 原值**，只换判色基准。
 */
const getDtAvailabilityTone = (value: number | null | undefined): string => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'trio-light-gray'
  return getZeroDefectRateTone(100 - value)
}

const getCountClass = (count: number): string => {
  if (count <= 2) return 'count-good'
  if (count <= 5) return 'count-warning'
  return 'count-bad'
}

const toFiniteNumber = (value: NumericCellValue): number | undefined => {
  if (value === undefined || value === null || value === '') return undefined
  const numericValue = Number(value)
  return Number.isFinite(numericValue) ? numericValue : undefined
}

const isEmptyCellValue = (value: NumericCellValue): boolean => toFiniteNumber(value) === undefined

const getSeriesValue = (series: NumericSeries | NumericCellValue | undefined, index: number): number | undefined => {
  const value = Array.isArray(series) ? series[index] : series
  return toFiniteNumber(value)
}

const isMaintenanceTime = (item: ThresholdFields, index: number): boolean =>
  isZeroDefectMaintenanceTime(item.maintenanceTimes ?? item.maintainTimes ?? item.maintenanceTime, index)

/**
 * 业务：`sum(良品数量)=0` → 深灰 rgb(171,171,171)（该工序**整行**时段之和为 0）。
 * 逐字对齐蓝图 `hasZeroGoodQuantityTotal(item)`（读 `item.goodQuantities` 整行序列）。
 */
const hasZeroGoodQuantityTotal = (item: ThresholdFields & { rates?: NumericSeries }): boolean => {
  const series = resolveBeatGoodQuantitySeries(item)
  if (!Array.isArray(series) || series.length === 0) return false
  const values = series
    .map((value) => toFiniteNumber(value))
    .filter((value): value is number => value !== undefined)
  return values.length > 0 && values.reduce((total, value) => total + value, 0) === 0
}

/** 同一时段所有展示的节拍工序值均为 0 才标浅灰，DT / 一次不良独立判色。 */
const zeroColumnIndexes = computed(() =>
  collectZeroDefectBeatZeroColumns(visibleBeatAchievementData.value.map(resolveBeatGoodQuantitySeries)),
)

const isMaintenanceCell = (item: ThresholdFields, index: number): boolean => isMaintenanceTime(item, index)

const getThresholdValue = (
  item: ThresholdFields,
  kind: keyof ZeroDefectThresholds,
  field: keyof ThresholdConfig,
): number | undefined => {
  const itemValue = item[field]
  const numericItemValue = toFiniteNumber(itemValue as NumericCellValue)
  if (numericItemValue !== undefined) return numericItemValue
  return zeroDefectThresholds.value[kind][field]
}

const resolveBeatGoodQuantitySeries = (item: ThresholdFields & { rates?: NumericSeries }): NumericSeries | undefined => {
  if (Array.isArray(item.goodQuantities)) return item.goodQuantities
  if (Array.isArray(item.goodQuantity)) return item.goodQuantity
  return undefined
}

const resolveBeatPassNumSeries = (item: BeatAchievementItem): NumericSeries => {
  if (Array.isArray(item.counts)) return item.counts
  if (Array.isArray(item.rates)) return item.rates
  return []
}

const getGoodQuantity = (item: ThresholdFields & { rates?: NumericSeries }, index: number): number | undefined =>
  getSeriesValue(resolveBeatGoodQuantitySeries(item), index)

const formatBeatGoodQtyCell = (item: BeatAchievementItem, sourceIndex: number): string => {
  const qty = getGoodQuantity(item, sourceIndex)
  return qty === undefined ? '—' : String(qty)
}

const getBeatThresholds = () => {
  const beat = zeroDefectThresholds.value.beat
  return {
    min: beat.min ?? beat.lowerLimit ?? 0,
    max: beat.max ?? beat.upperLimit ?? 0,
    large: beat.large ?? beat.highestUpperLimit ?? 0,
  }
}

const getBeatGoodQtyThresholds = (
  item?: ThresholdFields,
): { lowerLimit: number; upperLimit: number } => {
  // 蓝图口径：行内字段优先，其次全局（全局来自快照 `ttMetrics.thresholds` 的 min/max）。
  const rowLower = toFiniteNumber(item?.lowerLimit)
  const rowUpper = toFiniteNumber(item?.upperLimit)
  if (rowLower !== undefined && rowUpper !== undefined) {
    return { lowerLimit: rowLower, upperLimit: rowUpper }
  }
  const beat = zeroDefectThresholds.value.beat
  const { offline, online } = metricsData.value
  if (offline > 0 || online > 0) {
    return { lowerLimit: offline, upperLimit: online }
  }
  return {
    lowerLimit: beat.min ?? beat.lowerLimit ?? 0,
    upperLimit: beat.max ?? beat.upperLimit ?? 0,
  }
}

const getDefectQtyThresholds = (item?: ThresholdFields) => ({
  lowerLimit: toFiniteNumber(item?.lowerLimit) ?? zeroDefectThresholds.value.defect.lowerLimit ?? 0,
  upperLimit: toFiniteNumber(item?.upperLimit) ?? zeroDefectThresholds.value.defect.upperLimit ?? 0,
  highestUpperLimit:
    toFiniteNumber(item?.highestUpperLimit) ??
    zeroDefectThresholds.value.defect.highestUpperLimit ??
    0,
})

const getBeatCellClass = (item: BeatAchievementItem, index: number): string => {
  return mapZeroDefectThresholdCellToneToClass(
    classifyZeroDefectBeatGoodQtyCellTone(
      getGoodQuantity(item, index),
      isMaintenanceCell(item, index),
      getBeatGoodQtyThresholds(item),
      { rowTotalIsZero: hasZeroGoodQuantityTotal(item), columnAllZero: zeroColumnIndexes.value.has(index) },
    ),
  )
}

const getDtCellClass = (item: DtWorkOrderItem, index: number): string => {
  const raw = item.counts[index]
  return mapZeroDefectThresholdCellToneToClass(
    classifyZeroDefectDtCellTone(toFiniteNumber(raw), isMaintenanceCell(item, index)),
  )
}

const getDefectCellClass = (item: FirstPassDefectItem, index: number): string => {
  const raw = item.counts[index]
  return mapZeroDefectThresholdCellToneToClass(
    classifyZeroDefectDefectCellTone(
      toFiniteNumber(raw),
      isEmptyCellValue(raw),
      isMaintenanceCell(item, index),
      getDefectQtyThresholds(item),
    ),
  )
}

const getBeatAchievementRate = (item: BeatAchievementItem): number => {
  if (item.achievementRate !== undefined) return item.achievementRate
  const passNums = resolveBeatPassNumSeries(item)
    .map((rate) => toFiniteNumber(rate))
    .filter((value): value is number => value !== undefined)
  return computeZeroDefectBeatRowStatsCSharp(passNums, getBeatThresholds()).achievementRate
}

const getRedLightCount = (item: BeatAchievementItem): number => {
  if (item.redLightCount !== undefined) return item.redLightCount
  const passNums = resolveBeatPassNumSeries(item)
    .map((rate) => toFiniteNumber(rate))
    .filter((value): value is number => value !== undefined)
  return computeZeroDefectBeatRowStatsCSharp(passNums, getBeatThresholds()).redCount
}

const getGreenLightCount = (item: BeatAchievementItem): number => {
  if (item.greenLightCount !== undefined) return item.greenLightCount
  const passNums = resolveBeatPassNumSeries(item)
    .map((rate) => toFiniteNumber(rate))
    .filter((value): value is number => value !== undefined)
  return computeZeroDefectBeatRowStatsCSharp(passNums, getBeatThresholds()).greenCount
}

const getLossCount = (item: DtWorkOrderItem): number =>
  item.lossCount ?? item.counts.reduce<number>((total, count) => total + (toFiniteNumber(count) ?? 0), 0)

const formatPercentage = (value?: number | null): string => (value == null ? '—' : `${value.toFixed(2)}%`)

let detailMeasureContext: CanvasRenderingContext2D | null = null

function getDetailMeasureFont(): string {
  const sample = beatTableWrapper.value?.querySelector('.tech-table tbody td')
    ?? dtTableWrapper.value?.querySelector('.tech-table tbody td')
    ?? defectTableWrapper.value?.querySelector('.tech-table tbody td')
    ?? beatTableWrapper.value?.querySelector('.tech-table thead th')
  if (sample instanceof HTMLElement) {
    const style = getComputedStyle(sample)
    return `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  }
  const size = layoutTier.value === 'tight' ? 16 : layoutTier.value === 'spacious' ? 19 : 18
  return `600 ${size}px sans-serif`
}

function measureDetailText(text: string): number {
  const content = text.trim()
  if (!content) return 0
  if (!detailMeasureContext) {
    const canvas = document.createElement('canvas')
    detailMeasureContext = canvas.getContext('2d')
  }
  if (!detailMeasureContext) return 0
  detailMeasureContext.font = getDetailMeasureFont()
  return Math.ceil(detailMeasureContext.measureText(content).width) + DETAIL_CELL_HORIZONTAL_PAD
}

function maxDetailTextWidth(texts: Array<string | number | undefined | null>): number {
  let max = 0
  for (const raw of texts) {
    if (raw === undefined || raw === null) continue
    max = Math.max(max, measureDetailText(String(raw)))
  }
  return max
}

function buildDetailColumnContentFingerprint(): string {
  const parts = [
    ...visibleBeatAchievementData.value.map((row) => [
      row.station,
      getRedLightCount(row),
      getGreenLightCount(row),
      formatPercentage(getBeatAchievementRate(row)),
    ].join(':')),
    ...visibleDtWorkOrderData.value.map((row) => [
      row.station,
      row.monitoringEquipment ?? '',
      getLossCount(row),
      formatPercentage(row.dtRate),
    ].join(':')),
    ...visibleFirstPassDefectData.value.map((row) => [
      row.station,
      row.defectCount ?? '',
      formatPercentage(row.fty),
    ].join(':')),
  ]
  return parts.join('|')
}

function resolveDetailFrozenColumnWidths(): [number, number, number, number] {
  const col1 = maxDetailTextWidth([
    '工序名称',
    ...visibleBeatAchievementData.value.map((row) => row.station),
    ...visibleDtWorkOrderData.value.map((row) => row.station),
    ...visibleFirstPassDefectData.value.map((row) => row.station),
  ])
  const col2 = maxDetailTextWidth([
    '红灯次数',
    '监控设备',
    '不良数',
    ...visibleBeatAchievementData.value.map((row) => getRedLightCount(row)),
    ...visibleDtWorkOrderData.value.map((row) => row.monitoringEquipment ?? '—'),
    ...visibleFirstPassDefectData.value.map((row) => row.defectCount),
  ])
  const col3 = maxDetailTextWidth([
    '绿灯次数',
    '损失数',
    'FTY',
    ...visibleBeatAchievementData.value.map((row) => getGreenLightCount(row)),
    ...visibleDtWorkOrderData.value.map((row) => getLossCount(row)),
    ...visibleFirstPassDefectData.value.map((row) => formatPercentage(row.fty)),
  ])
  const col4 = maxDetailTextWidth([
    '节拍达成率',
    'DT%',
    ...visibleBeatAchievementData.value.map((row) => formatPercentage(getBeatAchievementRate(row))),
    ...visibleDtWorkOrderData.value.map((row) => formatPercentage(row.dtRate)),
  ])

  detailFrozenCol1Content = col1
  return [
    Math.max(DETAIL_FROZEN_COL_MIN[0], col1),
    Math.max(DETAIL_FROZEN_COL_MIN[1], col2),
    Math.max(DETAIL_FROZEN_COL_MIN[2], col3),
    Math.max(DETAIL_FROZEN_COL_MIN[3], col4),
  ]
}

function resolveDetailTimeColumnWidth(): number {
  const minWidth = getDetailTimeColMinPx(taktMinutes.value)
  const timeValues: Array<string | number> = []
  for (const row of visibleBeatAchievementData.value) {
    for (const value of row.rates) {
      timeValues.push(value ?? '—')
    }
  }
  for (const row of visibleDtWorkOrderData.value) {
    for (const value of row.counts) {
      timeValues.push(value ?? '—')
    }
  }
  for (const row of visibleFirstPassDefectData.value) {
    for (const value of row.counts) {
      timeValues.push(value ?? '—')
    }
  }
  const measured = maxDetailTextWidth([...tableTimeSlots.value, ...timeValues])
  return Math.max(minWidth, measured)
}

/**
 * 单元格「自然内容宽」= 实测文字宽 + 左右内边距 + 额外留白。
 *
 * 🔴 R68（用户第四轮：「文字前后的空白一致」）—— 旧实现的问题：
 * 把单元格 `cloneNode` 后挂到 **`document.body`** 上再量，克隆体**脱离了 `.dashboard-container` 的 CSS 变量上下文**
 * （`--detail-font-size` / `--zd-*` / 表格选择器全部失效），量到的是浏览器默认字号的宽度，比现场**偏小**：
 * 实测「节拍达成率」现场文字 103.5px、克隆量到约 83px → 冻结列就停在 `DETAIL_FROZEN_COL_MIN` 上，
 * 表头文字两侧只剩 2.25px（而「红灯次数」是 4.6px）—— 看上去就是「留白不一致」。
 * 改为直接量**活单元格**里的文字（`Range`）：字号、字体、字距、CSS 变量全是现场值。
 */
function measureCellNaturalWidth(cell: HTMLElement): number {
  const style = getComputedStyle(cell)
  const padding =
    (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0)
  const range = document.createRange()
  range.selectNodeContents(cell)
  /* ⚠️ 同样要除掉画布 scale：返回值会写进 CSS 变量（设计 px），不换算的话 fhd/wxga/hd 会偏小 25%/57%。 */
  const textWidth = range.getBoundingClientRect().width / resolveCanvasScale()
  return Math.ceil(textWidth + padding) + DETAIL_CELL_HORIZONTAL_PAD
}

function measureUnifiedFrozenColumnWidthsFromDom(): [number, number, number, number] | null {
  const tables = [
    beatTableWrapper.value?.querySelector('table.tech-table'),
    dtTableWrapper.value?.querySelector('table.tech-table'),
    defectTableWrapper.value?.querySelector('table.tech-table'),
  ].filter((table): table is HTMLTableElement => table instanceof HTMLTableElement)

  if (tables.length === 0) return null

  const maxCols = [0, 0, 0, 0]
  for (const table of tables) {
    const frozenColCount = Math.min(4, table.querySelectorAll('thead th').length)
    for (let col = 1; col <= frozenColCount; col += 1) {
      const cells = table.querySelectorAll(`thead th:nth-child(${col}), tbody td:nth-child(${col})`)
      cells.forEach((cell) => {
        if (!(cell instanceof HTMLElement)) return
        maxCols[col - 1] = Math.max(maxCols[col - 1], measureCellNaturalWidth(cell))
      })
    }
  }

  detailFrozenCol1Content = maxCols[0]
  return [
    Math.max(DETAIL_FROZEN_COL_MIN[0], maxCols[0]),
    Math.max(DETAIL_FROZEN_COL_MIN[1], maxCols[1]),
    Math.max(DETAIL_FROZEN_COL_MIN[2], maxCols[2]),
    Math.max(DETAIL_FROZEN_COL_MIN[3], maxCols[3]),
  ]
}

function measureDetailTimeColumnWidthFromDom(): number | null {
  const entries: Array<[HTMLTableElement | null | undefined, number]> = [
    [beatTableWrapper.value?.querySelector('table.tech-table'), 4],
    [dtTableWrapper.value?.querySelector('table.tech-table'), 4],
    [defectTableWrapper.value?.querySelector('table.tech-table'), 3],
  ]

  let maxWidth = getDetailTimeColMinPx(taktMinutes.value)
  let measured = false
  for (const [table, frozenColCount] of entries) {
    if (!(table instanceof HTMLTableElement)) continue
    measured = true
    const cells = table.querySelectorAll(`thead th:nth-child(n + ${frozenColCount + 1}), tbody td:nth-child(n + ${frozenColCount + 1})`)
    cells.forEach((cell) => {
      if (!(cell instanceof HTMLElement)) return
      maxWidth = Math.max(maxWidth, measureCellNaturalWidth(cell))
    })
  }
  return measured ? maxWidth : null
}

function applyDetailColumnWidths(
  frozenWidths: [number, number, number, number],
  timeWidth: number,
): void {
  const [col1, col2, col3, col4] = frozenWidths
  detailFixedColsWidth = col1 + col2 + col3 + col4
  detailFrozenCol1Base = col1
  detailTimeColumnWidth = timeWidth

  const root = dashboardContainerRef.value
  if (!root) return

  root.style.setProperty('--detail-frozen-col-1-width', `${col1}px`)
  root.style.setProperty('--detail-frozen-col-2-width', `${col2}px`)
  root.style.setProperty('--detail-frozen-col-3-width', `${col3}px`)
  root.style.setProperty('--detail-frozen-col-4-width', `${col4}px`)
  root.style.setProperty('--detail-frozen-col-3-defect-width', `${col3 + col4}px`)
  root.style.setProperty('--time-column-width', `${timeWidth}px`)
}

function applyDetailColumnLayout(
  domFrozenWidths?: [number, number, number, number],
  domTimeWidth?: number | null,
): void {
  const textFrozen = resolveDetailFrozenColumnWidths()
  const frozenWidths: [number, number, number, number] = domFrozenWidths
    ? [
      Math.max(textFrozen[0], domFrozenWidths[0]),
      Math.max(textFrozen[1], domFrozenWidths[1]),
      Math.max(textFrozen[2], domFrozenWidths[2]),
      Math.max(textFrozen[3], domFrozenWidths[3]),
    ]
    : textFrozen
  const timeWidth = Math.max(
    resolveDetailTimeColumnWidth(),
    domTimeWidth ?? 0,
  )
  applyDetailColumnWidths(frozenWidths, timeWidth)
}

function refineDetailColumnLayoutFromDom(): void {
  const domFrozen = measureUnifiedFrozenColumnWidthsFromDom()
  const domTime = measureDetailTimeColumnWidthFromDom()
  if (!domFrozen && domTime === null) return
  applyDetailColumnLayout(domFrozen ?? undefined, domTime)
}

const DETAIL_ROW_HEIGHT_MIN: Record<LayoutTier, number> = { tight: 24, normal: 28, spacious: 30 }
/*
 * R66-2：行高上限。本段带按蓝图变矮（204 → 168）后省下的高度全部转给下方 3 张表，
 * 于是把 spacious 档的上限从 44 提到 48 —— 实际取值由「可用高度 ÷ 15 个行槽」算出（实测 46），
 * 上限只是兜底，避免大屏上把行撑得过分夸张。同时行高 = 时段格边长（正方形格口径），
 * 行变高 → 格变宽 → 时段字体也随之上调（见 `timeCellFontSize`）。
 */
const DETAIL_ROW_HEIGHT_MAX: Record<LayoutTier, number> = { tight: 36, normal: 44, spacious: 52 }
const DETAIL_CARD_CHROME_PX = 42
/** table-wrapper 自身的上下 1px 边框不属于表格内容区。 */
const DETAIL_TABLE_WRAPPER_VERTICAL_BORDER_PX = 2

const sharedDetailRowHeight = ref(DETAIL_ROW_HEIGHT_MIN.normal)

function getTableWrapperHeight(kind: DetailTableKind, rowHeight: number): number {
  const rowSlots = DETAIL_VISIBLE_BODY_ROWS[kind] + 1
  return rowSlots * rowHeight + DETAIL_TABLE_WRAPPER_VERTICAL_BORDER_PX
}

function getTierDetailRowHeightMin(): number {
  return DETAIL_ROW_HEIGHT_MIN[layoutTier.value]
}

function getTierDetailRowHeight(): number {
  const min = getTierDetailRowHeightMin()
  const max = DETAIL_ROW_HEIGHT_MAX[layoutTier.value]
  const resolved = resolveSharedDetailRowHeight()
  return Math.max(min, Math.min(max, resolved))
}

function getTableWrapperMinHeight(kind: DetailTableKind, rowHeight: number): number {
  return getTableWrapperHeight(kind, rowHeight)
}

function resolveDetailLayoutMetrics(): { rowHeight: number; gap: number } | null {
  const section2 = section2Ref.value
  if (!section2 || section2.clientHeight <= 0) return null

  const gap = Number.parseFloat(getComputedStyle(section2).gap) || 8
  const chromeTotal = DETAIL_CARD_CHROME_PX * 3 + gap * 2
  const rowBudget = section2.clientHeight - chromeTotal
  if (rowBudget <= 0) return null

  return {
    rowHeight: Math.max(18, Math.floor(rowBudget / DETAIL_TABLE_TOTAL_ROW_SLOTS)),
    gap,
  }
}

/**
 * The lower pane is a three-row grid. Measure its actual card space rather
 * than estimating card chrome, so all three tables have the same viewport and
 * exactly four complete body rows at every display size.
 */
function getDetailTableAvailableHeight(wrapper: HTMLElement): number | null {
  const card = wrapper.closest('.tech-card')
  if (!(card instanceof HTMLElement) || card.clientHeight <= 0) return null

  const cardStyle = getComputedStyle(card)
  const title = card.querySelector(':scope > .section-title')
  const titleStyle = title instanceof HTMLElement ? getComputedStyle(title) : null
  const paddingTop = Number.parseFloat(cardStyle.paddingTop) || 0
  const paddingBottom = Number.parseFloat(cardStyle.paddingBottom) || 0
  const titleHeight = title instanceof HTMLElement ? title.offsetHeight : 0
  const titleMarginTop = titleStyle ? Number.parseFloat(titleStyle.marginTop) || 0 : 0
  const titleMarginBottom = titleStyle ? Number.parseFloat(titleStyle.marginBottom) || 0 : 0
  // The section title is a real part of every card, not a table row. Explicitly
  // remove its measured block from the row budget so the table cannot overlap
  // the title above or the next card below.
  const available = card.clientHeight
    - paddingTop
    - paddingBottom
    - titleHeight
    - titleMarginTop
    - titleMarginBottom
  return available > DETAIL_TABLE_WRAPPER_VERTICAL_BORDER_PX ? available : null
}

function resolveExactDetailRowHeight(): number | null {
  const wrappers = [beatTableWrapper.value, dtTableWrapper.value, defectTableWrapper.value]
  const availableHeights = wrappers.flatMap((wrapper) => {
    if (!wrapper) return []
    const available = getDetailTableAvailableHeight(wrapper)
    return available === null ? [] : [available]
  })
  if (availableHeights.length !== 3) return null

  const sharedViewport = Math.min(...availableHeights)
  // Use a whole-pixel row height.  Fractional table rows can expose a clipped
  // sliver of the fifth record at the viewport edge on scaled displays.
  const rowHeight = Math.floor(
    (sharedViewport - DETAIL_TABLE_WRAPPER_VERTICAL_BORDER_PX) / (DETAIL_VISIBLE_BODY_ROWS.beat + 1),
  )
  return rowHeight > 0 ? rowHeight : null
}

function applyDetailTableWrapperHeight(
  wrapper: HTMLElement,
  kind: DetailTableKind,
  rowHeightPx: number,
): void {
  const maxBodyRows = DETAIL_VISIBLE_BODY_ROWS[kind]
  const bodyRows = getDetailTableBodyRowCount(kind)
  const viewportBodyRows = maxBodyRows
  const availableHeight = getDetailTableAvailableHeight(wrapper)
  const maximumRowHeight = availableHeight === null
    ? rowHeightPx
    : Math.floor((availableHeight - DETAIL_TABLE_WRAPPER_VERTICAL_BORDER_PX) / (viewportBodyRows + 1))
  // The card boundary is authoritative. Even during the first Portal scale
  // pass, a stale large row height must never overflow into the next card.
  const appliedRowHeight = Math.max(1, Math.min(rowHeightPx, maximumRowHeight))
  const wrapperHeight = (viewportBodyRows + 1) * appliedRowHeight + DETAIL_TABLE_WRAPPER_VERTICAL_BORDER_PX
  const needsVerticalScroll = bodyRows > maxBodyRows

  wrapper.style.height = `${wrapperHeight}px`
  wrapper.style.minHeight = `${wrapperHeight}px`
  wrapper.style.maxHeight = `${wrapperHeight}px`
  wrapper.style.flex = '0 0 auto'
  wrapper.style.flexShrink = '0'
  wrapper.style.overflowX = 'auto'
  wrapper.style.overflowY = needsVerticalScroll ? 'auto' : 'hidden'
  wrapper.style.setProperty('--detail-row-height', `${appliedRowHeight}px`)
  // Sticky header occupies one row. Scroll snapping starts each data row below
  // it so the viewport never settles on a clipped row.
  wrapper.style.setProperty('--detail-table-scroll-padding-top', `${appliedRowHeight}px`)
  wrapper.style.setProperty('--detail-visible-body-rows', String(viewportBodyRows))
  wrapper.style.setProperty('--detail-table-wrapper-min-height', `${wrapperHeight}px`)

  const card = wrapper.closest('.tech-card')
  if (card instanceof HTMLElement) {
    card.style.minHeight = '0'
  }
}

function fitDetailTablesToSection2(): void {
  const rowHeightPx = resolveExactDetailRowHeight() ?? getTierDetailRowHeight()
  const availableHeights = [beatTableWrapper.value, dtTableWrapper.value, defectTableWrapper.value]
    .flatMap((wrapper) => wrapper ? [getDetailTableAvailableHeight(wrapper)] : [])
    .filter((height): height is number => height !== null)
  const cappedRowHeight = availableHeights.length === 0
    ? rowHeightPx
    : Math.max(1, Math.min(
      rowHeightPx,
      Math.floor((Math.min(...availableHeights) - DETAIL_TABLE_WRAPPER_VERTICAL_BORDER_PX) / 5),
    ))
  sharedDetailRowHeight.value = cappedRowHeight
  dashboardContainerRef.value?.style.setProperty('--detail-row-height', `${cappedRowHeight}px`)
  section2Ref.value?.style.setProperty('--detail-row-height', `${cappedRowHeight}px`)

  for (const [wrapper, kind] of [
    [beatTableWrapper.value, 'beat'],
    [dtTableWrapper.value, 'dt'],
    [defectTableWrapper.value, 'defect'],
  ] as Array<[HTMLElement | null, DetailTableKind]>) {
    if (!wrapper) continue
    applyDetailTableWrapperHeight(wrapper, kind, cappedRowHeight)
  }
}

function getSection2MinBlockHeight(rowHeight: number): number {
  const gap = 8
  return (
    2 * (DETAIL_CARD_CHROME_PX + getTableWrapperMinHeight('beat', rowHeight))
    + (DETAIL_CARD_CHROME_PX + getTableWrapperMinHeight('defect', rowHeight))
    + gap * 2
  )
}

/** 明细表行高：初始估算值；最终行高在 fitDetailTablesToSection2 中按 flex 实测高度写入。 */
function resolveSharedDetailRowHeight(): number {
  const metrics = resolveDetailLayoutMetrics()
  return metrics?.rowHeight ?? DETAIL_ROW_HEIGHT_MIN[layoutTier.value]
}

function applySharedDetailRowHeight(): void {
  const rowHeight = getTierDetailRowHeight()
  sharedDetailRowHeight.value = rowHeight
  const minBlock = getSection2MinBlockHeight(rowHeight)
  dashboardContainerRef.value?.style.setProperty('--detail-row-height', `${rowHeight}px`)
  dashboardContainerRef.value?.style.setProperty('--section-2-min-block', `${minBlock}px`)
  section2Ref.value?.style.setProperty('--detail-row-height', `${rowHeight}px`)
}

let detailTableScrollTimer: ReturnType<typeof setTimeout> | undefined
let hasInitializedDetailTableScroll = false
let detailSectionResizeObserver: ResizeObserver | undefined

/** 首次进入时定位到首行；后续刷新必须保留用户的滚动位置。 */
function initializeDetailTablesAtTop(): void {
  if (hasInitializedDetailTableScroll) return
  if (detailTableScrollTimer !== undefined) {
    clearTimeout(detailTableScrollTimer)
  }
  nextTick(() => {
    detailTableScrollTimer = setTimeout(() => {
      detailTableScrollTimer = undefined
      if (hasInitializedDetailTableScroll) return
      for (const el of [beatTableWrapper.value, dtTableWrapper.value, defectTableWrapper.value]) {
        if (!el) continue
        el.scrollTop = 0
        el.scrollLeft = 0
      }
      hasInitializedDetailTableScroll = true
    }, 500)
  })
}

const handleDataUpdate = (data: any) => {
  const pickText = (...values: unknown[]): string => {
    for (const value of values) {
      const trimmed = String(value ?? '').trim()
      if (trimmed) return trimmed
    }
    return ''
  }

  if (data.topInfo) {
    const incomingTopInfo = data.topInfo
    topInfo.value = {
      model: pickText(incomingTopInfo.model, incomingTopInfo.modelNo),
      materialNo: pickText(incomingTopInfo.materialNo, incomingTopInfo.material),
      workOrderNo: pickText(incomingTopInfo.workOrderNo, incomingTopInfo.workOrder),
      line: pickText(incomingTopInfo.line, incomingTopInfo.lineName, incomingTopInfo.sz, selectedLine.value),
    }
  }
  if (data.bubbleMetrics) bubbleMetrics.value = data.bubbleMetrics
  if (data.statisticsData) statisticsData.value = data.statisticsData
  if (data.inputOutputData) {
    inputOutputData.value = data.inputOutputData
    inputOutputSeriesBaseline = {
      input: [...inputOutputData.value.input],
      output: [...inputOutputData.value.output],
    }
  }
  if (data.metricsData) {
    metricsData.value = { ...metricsData.value, ...data.metricsData }
  }
  if (Array.isArray(data.tableBucketLabels)) {
    ttTableBucketLabels.value = data.tableBucketLabels.map((label: unknown) => String(label ?? '')).filter(Boolean)
  }
  const incomingThresholds = data.thresholds ?? data.zeroDefectThresholds
  if (incomingThresholds && typeof incomingThresholds === 'object') {
    const beatThresholds = incomingThresholds.beat ?? incomingThresholds.beatAchievement
    const dtThresholds = incomingThresholds.dt ?? incomingThresholds.dtWorkOrder
    const defectThresholds = incomingThresholds.defect ?? incomingThresholds.firstPassDefect
    zeroDefectThresholds.value = {
      beat: { ...zeroDefectThresholds.value.beat, ...(beatThresholds ?? {}) },
      dt: { ...zeroDefectThresholds.value.dt, ...(dtThresholds ?? {}) },
      defect: { ...zeroDefectThresholds.value.defect, ...(defectThresholds ?? {}) },
    }
  }
  if (data.beatAchievementData) beatAchievementData.value = normalizeArrayPayload(data.beatAchievementData)
  if (data.dtWorkOrderData) dtWorkOrderData.value = normalizeArrayPayload(data.dtWorkOrderData)
  if (data.firstPassDefectData) firstPassDefectData.value = normalizeArrayPayload(data.firstPassDefectData)
  applyPortalScopeToTopInfo()
  applyDashboardSourceUpdatedAt(
    dataLoadedAt,
    typeof data?.sourceUpdatedAt === 'string' ? data.sourceUpdatedAt : undefined,
  )
}

function normalizeArrayPayload<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[]
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    if (Array.isArray(record.data)) return record.data as T[]
    if (Array.isArray(record.items)) return record.items as T[]
  }
  return []
}

watch(tableTimeSlots, () => {
  scheduleDetailTableLayoutSync()
})

watch(taktMinutes, (next, prev) => {
  if (apiMode && next !== prev && canLoadZeroDefectSnapshot.value) {
    void apiSnapshot.refresh()
  }
  scheduleDetailTableLayoutSync()
})

watch(
  [
    () => beatTableDisplayRows.value.length,
    () => dtTableDisplayRows.value.length,
    () => defectTableDisplayRows.value.length,
    layoutTier,
  ],
  () => {
    scheduleDetailTableLayoutSync()
  },
)

watch(apiSnapshot.data, (data) => {
  if (!data) return
  applyDashboardSourceUpdatedAt(dataLoadedAt, data.sourceUpdatedAt)
  handleDataUpdate(data)
})

function resetApiDashboardState(): void {
  if (!apiMode) return
  topInfo.value = { ...EMPTY_TOP_INFO, line: selectedLine.value }
  bubbleMetrics.value = { ...EMPTY_BUBBLE_METRICS }
  statisticsData.value = { ...EMPTY_STATISTICS_DATA }
  inputOutputData.value = { ...EMPTY_INPUT_OUTPUT_DATA }
  inputOutputSeriesBaseline = { input: [], output: [] }
  metricsData.value = { ...EMPTY_METRICS_DATA }
  beatAchievementData.value = []
  dtWorkOrderData.value = []
  firstPassDefectData.value = []
  ttTableBucketLabels.value = []
  dataLoadedAt.value = null
}

watch(snapshotScopeKey, () => {
  resetApiDashboardState()
  detailLayoutSignature = ''
  scheduleDetailTableLayoutSync(true)
}, { flush: 'sync' })

watch(selectedLine, () => {
  applyPortalScopeToTopInfo()
}, { immediate: true })

onMounted(() => {
  nextTick(() => {
    updateLayoutTier()
    if (dashboardContainerRef.value && 'ResizeObserver' in window) {
      layoutResizeObserver = new ResizeObserver(() => updateLayoutTier())
      layoutResizeObserver.observe(dashboardContainerRef.value)
    }
    if (section2Ref.value && 'ResizeObserver' in window) {
      // The portal scale wrapper can finalize this grid after the first table
      // layout pass. Refit from the settled card height so four rows fit.
      detailSectionResizeObserver = new ResizeObserver(() => scheduleDetailTableLayoutSync(true))
      detailSectionResizeObserver.observe(section2Ref.value)
    }
    scheduleDetailTableLayoutSync(true)
    initializeDetailTablesAtTop()
  })

  if (!apiMode) {
    globalWSManager.subscribe('dashboard:zero_defect:data', handleDataUpdate)
    globalWSManager.send({
      type: 'subscribe',
      subscriptionKeys: ['dashboard:zero_defect:data'],
    })
  }
})

onActivated(() => {
  detailLayoutSignature = ''
  scheduleDetailTableLayoutSync(true)
})

onUnmounted(() => {
  if (detailTableLayoutTimer !== undefined) {
    clearTimeout(detailTableLayoutTimer)
    detailTableLayoutTimer = undefined
  }
  layoutResizeObserver?.disconnect()
  layoutResizeObserver = undefined
  detailSectionResizeObserver?.disconnect()
  detailSectionResizeObserver = undefined

  if (detailTableScrollTimer !== undefined) {
    clearTimeout(detailTableScrollTimer)
    detailTableScrollTimer = undefined
  }
  if (!apiMode) {
    globalWSManager.unsubscribe('dashboard:zero_defect:data', handleDataUpdate)
  }
})
</script>

<template>
  <div class="tech-dashboard dashboard-bg" data-ui-version="industrial-v2" data-dashboard="zero-defect">
    <DashboardSwitcher active-route-name="zero-defect" :preview-query="props.previewQuery" />
    <div
      ref="dashboardContainerRef"
      class="dashboard-container"
      :data-layout-tier="layoutTier"
      :data-takt-minutes="taktMinutes"
    >
      <TechHeader height="88px" right-width="320px" tech-title="零缺陷看板" reference-contract>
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

      <DashboardSnapshotStatusBanner
        v-if="apiDisplay.showBanner.value"
        :status="apiDisplay.status.value"
        :refresh-count="apiSnapshot.refreshCount.value"
        :warming-retry-count="apiSnapshot.warmingRetryCount.value"
        :last-updated-at="apiSnapshot.lastUpdatedAt.value"
        @retry="apiDisplay.retryLoading" @cancel="apiDisplay.cancelLoading" @close="apiDisplay.closeLoading"
      />

      <div class="main-content" data-dashboard-visual="operations-v2">
        <div class="main-content-upper">
        <div class="main-content-meta" data-visual-region="zero-defect-workorder-context">
          <div class="workorder-info" aria-label="当前工单信息">
            <span class="info-label">机型：</span>
            <span class="info-value" :title="topInfo.model">{{ topInfo.model }}</span>
            <span class="info-divider"></span>
            <span class="info-label">料号：</span>
            <span class="info-value">{{ topInfo.materialNo }}</span>
            <span class="info-divider"></span>
            <span class="info-label">工单号：</span>
            <span class="info-value">{{ topInfo.workOrderNo }}</span>
            <span class="info-divider"></span>
            <span class="info-label">线体：</span>
            <span class="info-value">{{ topInfo.line }}</span>
          </div>
        </div>
        <div class="section-1-chart-row">
          <div class="section-1 section-1--stacked">
            <div class="overview-metrics-panel tech-card" data-surface="overview" data-visual-region="zero-defect-overview">
              <div class="overview-metrics-grid" aria-label="生产基础指标">
                <article v-for="metric in overviewMetrics" :key="metric.key" :class="['overview-metric-card', `is-${metric.tone}`]">
                  <span class="overview-metric-card__label">{{ metric.label }}</span>
                  <span class="overview-metric-card__metric">
                    <strong class="overview-metric-card__value">{{ metric.value }}</strong>
                    <span class="overview-metric-card__unit">{{ metric.unit }}</span>
                  </span>
                </article>
              </div>
            </div>

            <div class="statistics-table tech-card" data-surface="overview" data-visual-region="zero-defect-statistics">
              <div class="kpi-grid" aria-label="投入产出统计数据">
                <DashboardMetricCell
                  v-for="item in statisticsMetrics"
                  :key="item.key"
                  :label="item.label"
                  :value="item.value"
                  :unit="item.unit"
                  align="center"
                >
                  <!--
                    R65「零缺陷看板」#2：上方 KPI 格（除「节拍/标准人力/UPH/标准工时」四张概览卡外）
                    统一补 icon。用 `DashboardMetricCell` 自带的 `leading` 插槽 ——
                    该组件在已过审闭包 144 文件内，**不能改**，而插槽是它已有的公开扩展点。
                  -->
                  <template #leading>
                    <IndustrialIcon :name="item.icon" :size="18" tone="info" decorative />
                  </template>
                </DashboardMetricCell>
              </div>
            </div>

            <div class="section-1-bottom tech-card" data-surface="overview" data-visual-region="zero-defect-shift-metrics">
              <div class="shift-metrics-grid" aria-label="本段关键指标">
                <article
                  v-for="item in shiftMetrics"
                  :key="item.key"
                  class="shift-metric-cell"
                  :class="[item.span, item.size]"
                >
                  <span class="shift-metric-cell__label">{{ item.label }}</span>
                  <span class="shift-metric-cell__value">
                    <strong>{{ item.value }}</strong>
                    <small v-if="item.unit">{{ item.unit }}</small>
                  </span>
                </article>
              </div>
            </div>
          </div>

          <div class="section-chart" data-visual-region="zero-defect-input-output-chart">
            <div class="input-output-chart tech-card" data-surface="analysis">
              <DashboardChartFrame title="投入产出达成情况">
                <template #icon><IndustrialIcon name="trend" :size="14" decorative /></template>
                <template #summary>
                  <span class="input-output-chart__uph-summary" aria-label="小时标准产能">
                    <span>标准</span>
                    <strong>{{ chartStandardLine }}</strong>
                    <small>件/H</small>
                  </span>
                </template>
                <BaseChart
                  visual-preset="business-dark"
                  :option="inputOutputChartOption"
                  :style="{ width: '100%', height: '100%' }"
                />
              </DashboardChartFrame>
            </div>
          </div>
        </div>
        </div>

        <div ref="section2Ref" class="section-2" data-visual-region="zero-defect-detail-tables">
          <div
            class="beat-table tech-card"
            data-surface="table"
            :style="detailTableViewportStyle('beat')"
          >
            <div class="section-title">
              <IndustrialIcon name="gauge" :size="17" decorative /><span>节拍达成数({{ taktMinutes }}min)</span>
            </div>
            <div
              ref="beatTableWrapper"
              class="table-wrapper detail-table-scroll"
              data-detail-row-snap="managed"
              data-visual-scroll-container="zero-defect-beat-table-scroll"
            >
              <table class="tech-table">
                <thead>
                  <tr>
                    <th>工序名称</th>
                    <th>红灯次数</th>
                    <th>绿灯次数</th>
                    <th>节拍达成率</th>
                    <th v-for="(time, idx) in displayTableTimeSlots" :key="`beat-time-${idx}-${time}`">
                      {{ time }}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(item, rowIndex) in beatTableDisplayRows"
                    :key="item.station || `beat-${rowIndex}`"
                  >
                    <td>{{ item.station }}</td>
                    <td class="rate-bad">{{ getRedLightCount(item) }}</td>
                    <td class="rate-warning">{{ getGreenLightCount(item) }}</td>
                    <!--  :class="getZeroDefectRateTone(getBeatAchievementRate(item))" -->
                    <td>
                      {{ formatPercentage(getBeatAchievementRate(item)) }}
                    </td>
                    <!-- 最新的时间不需要填充背景色 这个判断不准去掉 -->
                    <td
                      v-for="(_, displayIdx) in displayTableTimeSlots"
                      :key="`beat-cell-${displayIdx}`"
                      :class="displayIdx?getBeatCellClass(item, toTimeSeriesSourceIndex(displayIdx)):''"
                    >
                      {{ formatBeatGoodQtyCell(item, toTimeSeriesSourceIndex(displayIdx)) }}
                    </td>
                  </tr>
                  <tr
                    v-for="padIndex in detailPadRowCount('beat')"
                    :key="`beat-pad-${padIndex}`"
                    class="detail-table-pad-row"
                    aria-hidden="true"
                  >
                    <td
                      v-for="columnIndex in detailTableColumnCount('beat')"
                      :key="`beat-pad-cell-${columnIndex}`"
                    ></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div
            class="dt-table tech-card"
            data-surface="table"
            :style="detailTableViewportStyle('dt')"
          >
            <div class="section-title">
              <IndustrialIcon name="schedule" :size="17" decorative /><span>DT损失数</span>
            </div>
            <div
              ref="dtTableWrapper"
              class="table-wrapper detail-table-scroll"
              data-detail-row-snap="managed"
              data-visual-scroll-container="zero-defect-dt-table-scroll"
            >
              <table class="tech-table">
                <thead>
                  <tr>
                    <th>工序名称</th>
                    <th>监控设备</th>
                    <th>损失数</th>
                    <th>DT%</th>
                    <th v-for="(time, idx) in displayTableTimeSlots" :key="`dt-time-${idx}-${time}`">
                      {{ time }}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(item, rowIndex) in dtTableDisplayRows"
                    :key="item.station || `dt-${rowIndex}`"
                  >
                    <td>{{ item.station }}</td>
                    <td>{{ item.monitoringEquipment ?? '—' }}</td>
                    <td class="count-bad">{{ getLossCount(item) }}</td>
                    <!-- :class="getDtAvailabilityTone(item.dtRate)" -->
                    <td>
                      {{ formatPercentage(item.dtRate) }}
                    </td>
                    <!-- 最新的时间不需要填充背景色 这个判断不准去掉 -->
                    <td
                      v-for="(_, displayIdx) in displayTableTimeSlots"
                      :key="`dt-cell-${displayIdx}`"
                      :class="displayIdx?getDtCellClass(item, toTimeSeriesSourceIndex(displayIdx)):''"
                    >
                      {{ item.counts[toTimeSeriesSourceIndex(displayIdx)] ?? '—' }}
                    </td>
                  </tr>
                  <tr
                    v-for="padIndex in detailPadRowCount('dt')"
                    :key="`dt-pad-${padIndex}`"
                    class="detail-table-pad-row"
                    aria-hidden="true"
                  >
                    <td
                      v-for="columnIndex in detailTableColumnCount('dt')"
                      :key="`dt-pad-cell-${columnIndex}`"
                    ></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div
            class="defect-table tech-card"
            data-surface="table"
            :style="detailTableViewportStyle('defect')"
          >
            <div class="section-title">
              <IndustrialIcon name="failure" :size="17" decorative /><span>一次不良数</span>
            </div>
            <div
              ref="defectTableWrapper"
              class="table-wrapper detail-table-scroll"
              data-detail-row-snap="managed"
              data-visual-scroll-container="zero-defect-defect-table-scroll"
            >
              <table class="tech-table">
                <thead>
                  <tr>
                    <th>工序名称</th>
                    <th>不良数</th>
                    <th>FTY</th>
                    <th v-for="(time, idx) in displayTableTimeSlots" :key="`defect-time-${idx}-${time}`">
                      {{ time }}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(item, rowIndex) in defectTableDisplayRows"
                    :key="item.station || `defect-${rowIndex}`"
                  >
                    <td>{{ item.station }}</td>
                    <td :class="item.defectCount === undefined ? '' : getCountClass(item.defectCount)">
                      {{ item.defectCount ?? '—' }}
                    </td>
                    <!-- :class="getZeroDefectRateTone(item.fty)" -->
                    <td>
                      {{ formatPercentage(item.fty) }}
                    </td>
                    <!-- 最新的时间不需要填充背景色 这个判断不准去掉 -->
                    <td
                      v-for="(_, displayIdx) in displayTableTimeSlots"
                      :key="`defect-cell-${displayIdx}`"
                      :class="displayIdx?getDefectCellClass(item, toTimeSeriesSourceIndex(displayIdx)):''"
                    >
                      {{ item.counts[toTimeSeriesSourceIndex(displayIdx)] ?? '—' }}
                    </td>
                  </tr>
                  <tr
                    v-for="padIndex in detailPadRowCount('defect')"
                    :key="`defect-pad-${padIndex}`"
                    class="detail-table-pad-row"
                    aria-hidden="true"
                  >
                    <td
                      v-for="columnIndex in detailTableColumnCount('defect')"
                      :key="`defect-pad-cell-${columnIndex}`"
                    ></td>
                  </tr>
                </tbody>
              </table>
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
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.dashboard-container {
  width: 100%;
  height: 100%;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-sizing: border-box;
  min-width: 0;
  min-height: 0;
}

.update-time {
  font-size: 14px;
  color: var(--accent-cyan);
  font-weight: 500;
  letter-spacing: 0.5px;
}

:deep(.tech-title) {
  flex: 2;
  text-align: center;
  font-size: 24px;
  color: var(--text-primary);
  letter-spacing: 3px;
  margin: 0;
  font-weight: 600;
}

.header-right {
  flex: 1;
  display: flex;
  justify-content: flex-end;
}

.workorder-info {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  white-space: nowrap;
}

.info-label {
  color: var(--text-secondary);
  font-weight: 500;
}

.info-value {
  color: var(--accent-cyan);
  font-weight: 600;
  letter-spacing: 0.25px;
}

.info-divider {
  width: 1px;
  height: 16px;
  background: linear-gradient(180deg, transparent, rgba(0, 216, 243, 0.42), transparent);
  margin: 0 4px;
}

.main-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  min-width: 0;
}

.main-content-meta {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  min-width: 0;
  padding: 0 12px 2px;
}

.main-content-meta .workorder-info {
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
  font-size: var(--zd-upper-overview-label-size, 22px);
  line-height: 1.15;
}

.main-content-meta .info-label {
  color: var(--text-secondary);
  font-size: inherit;
  font-weight: 600;
}

.main-content-meta .info-value {
  color: var(--accent-cyan);
  font-size: inherit;
  font-weight: 600;
  letter-spacing: 0.25px;
}

.main-content-meta .info-divider {
  height: calc(var(--zd-upper-overview-label-size, 22px) * 0.82);
  margin-inline: 2px;
}

.main-content-upper {
  /*
   * R66（对齐原型）：取值 = 蓝图 `realtime-dashboard(蓝图)/src/views/dashboard/ZeroDefectDashboard.vue`
   * 的 Industrial v2 **终值 × 1.55**（本仓画布 2560×1440 ÷ 蓝图画布 1652×840）。
   * 原型与当前实现最大的差别就在这几个字号上：
   *   · 上方 8 个 KPI 格的**标签是小字（9→14px）**、数值是大字（16→25px）—— 现在是标签 22px，比原型大一倍；
   *   · 本段带第 1 行（primary）是小值（11→17px）、第 2 行（secondary）是大值（16→25px）——
   *     现在两行同号，原型里两行明显一大一小。
   *
   * R66-3（用户第三轮）：「在空间允许的情况下尽可能加大字体、也一定程度加粗、减少留白」——
   * 上一轮为了「对齐原型」把标签压到 14px，用户反馈偏小；本轮按**可用空间**上调（不再按蓝图比例死算）：
   * 同时把面板内边距 19 → 12px、网格间距同步收紧（见下方各处），多出来的高度全部换成字号。
   */
  --zd-upper-overview-label-size: 21px;
  --zd-upper-overview-value-size: 30px;
  --zd-upper-overview-unit-size: 16px;
  --zd-upper-stat-label-size: 16px;
  --zd-upper-stat-value-size: 30px;
  --zd-upper-stat-unit-size: 15px;
  --zd-upper-shift-label-size: 20px;
  --zd-upper-shift-value-size: 30px;
  --zd-upper-shift-unit-size: 16px;
  /* 上段与中部（本段带）之间的行距：用户要求「上方大容器与中间小容器的间距缩小」。 */
  --zd-upper-band-gap: 4px;
}

.section-1-chart-row {
  flex: 1 1 0;
  display: grid;
  /* R66：对齐蓝图 `.section-1-top` 的 0.85 / 1.5 / 1.1（概览卡 / 8 个 KPI 格 / 投入产出图）。
     改前是 1 / 2 / 2（20% / 40% / 40%）—— 右侧图表比原型宽、中间 8 格比原型窄。 */
  grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.5fr) minmax(0, 1.1fr);
  grid-template-rows: minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

.section-1 {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  min-width: 0;
  overflow: visible;
}

.section-1--stacked {
  display: contents;
}

.section-1-chart-row .overview-metrics-panel {
  grid-column: 1;
  grid-row: 1;
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: 100%;
  flex: none;
  align-self: stretch;
  justify-self: stretch;
  /* R66：蓝图 padding 12px（×1.55 曾取 19px）；R66-3 用户要「减少留白」→ 回到蓝图原值 12px。 */
  padding: 12px;
  overflow: hidden;
}

.section-1-chart-row .statistics-table {
  grid-column: 2;
  grid-row: 1;
  width: 100%;
  height: 100%;
  max-height: 100%;
  display: flex;
  flex-direction: column;
  /* R66：蓝图 padding 12px；R66-3 减少留白 → 回到 12px。 */
  padding: 12px;
  flex: none;
  align-self: stretch;
  justify-self: stretch;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

.section-1-chart-row .section-1-bottom {
  grid-column: 1 / -1;
  grid-row: 2;
  width: 100%;
  height: 100%;
  max-height: none;
  flex: none;
  align-self: stretch;
  /* R66-3：留白收紧（原 12px 19px）—— 本段带高度固定 168px，省下的都变成字号。 */
  padding: 8px 12px;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

.section-1-chart-row .shift-metrics-grid {
  /*
   * R66-2：本段带高度由 `.section-1-chart-row` 的第 2 行令牌（168px）决定，
   * 网格只负责**两行均分铺满**（蓝图 `.metrics-grid { grid-template-rows: repeat(2, minmax(0,1fr)) }`）。
   * ⚠️ 必须把基类的 `min-height: var(--zd-shift-metrics-height, 112px)` 压成 0：
   *    本段带内高 = 168 − 上下内边距 14 = 154 < 168，否则网格会比带子高、溢出 14px。
   */
  min-height: 0;
  height: 100%;
  gap: 6px;
  grid-template-rows: repeat(2, minmax(0, 1fr));
}

.section-1-chart-row .shift-metric-cell {
  min-height: 0;
  /*
   * R66：本段带改成原型那种**行内「标签： 值」**（蓝图 `.metrics-grid :deep(.dashboard-metric-cell__content)`
   * 是 `flex-wrap: nowrap; align-items: baseline; justify-content: space-between`），
   * 而改前是上下两行、居中堆叠。
   * ⚠️ 用 **grid** 而不是 flex：flex 单行的 `align-content` 不生效（内容会贴顶边、下面空一大块），
   *    grid 下 `align-content: center` 才能真正把这一行垂直居中，同时 `align-items: baseline` 保留字号不同时的基线对齐。
   */
  display: grid;
  /*
   * ⚠️ 用 **grid** 而不是 flex：flex 单行的 `align-content` 不生效（内容会贴顶边、下面空一大块），
   *    grid 下 `align-content: center` 才能真正把这一行垂直居中，同时 `align-items: baseline` 保留字号不同时的基线对齐。
   * ⚠️ 列宽用 `minmax(0, 1fr) auto`（标签占剩余空间、值靠右），**不能**用 `auto auto` ——
   *    后者在空间不够时会把 auto 轨道压到 min-content，标签会被截成「本段节拍平…」（实测踩过）。
   */
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: baseline;
  align-content: center;
  /* 基类 `.shift-metric-cell` 有 `justify-items: center`（两行堆叠时用），行内布局下要拉平，
     否则标签会在 1fr 轨道里居中、数值紧跟在标签后面而不是贴单元格右边。 */
  justify-items: stretch;
  column-gap: 6px;
  /* R66-3：留白收紧（原 9px 12px）。 */
  padding: 6px 12px;
}

.section-1-chart-row .shift-metric-cell__label {
  width: auto;
  max-width: 100%;
  font-size: var(--zd-upper-shift-label-size, 18px);
  line-height: 1.2;
  /* R66-3：加粗。 */
  font-weight: 600;
  text-align: left;
  -webkit-line-clamp: 1;
}

/* R66：蓝图 `.metrics-grid :deep(.dashboard-metric-cell__label)::after { content: ':' }` —— 原型确实是「本段 CQY：」。 */
.section-1-chart-row .shift-metric-cell__label::after {
  content: '：';
}

.section-1-chart-row .shift-metric-cell__value {
  justify-content: flex-end;
}

.section-1-chart-row .shift-metric-cell__value strong {
  font-size: var(--zd-upper-shift-value-size, 24px);
  line-height: 1.15;
}

.section-1-chart-row .shift-metric-cell__value small {
  font-size: var(--zd-upper-shift-unit-size, 14px);
}

/*
 * R68（用户第四轮）：「这个区域（`.section-1-bottom`）**标签和标签字体大小统一，数值跟数值字体大小统一**，
 * 这里是上方 KPI 图的数值，字体太小了」——
 * 废止 R66 引入的「第 1 行小值 / 第 2 行大值」（primary 20 / secondary 30）两档模型：
 * 那两档是蓝图口径，但用户在现场看就是不统一、且小值偏小。现在**全部本段数值同一个号**，
 * 取原第二大档 30px（`--zd-upper-shift-value-size`）。
 * ⚠️ `primary / secondary` 类名仍然保留 —— 它同时承载 12 列网格的 `span-1 / span-2` 行内位置语义，
 *    只是不再参与字号决策。实测（2k/fhd/wxga/hd 四档）：14 个数值均为 30px、14 个标签均为 20px。
 */
.section-1-chart-row .shift-metric-cell.primary .shift-metric-cell__value strong,
.section-1-chart-row .shift-metric-cell.secondary .shift-metric-cell__value strong {
  font-size: var(--zd-upper-shift-value-size, 30px);
}

/*
 * R66-2（用户口径「同样类型的字体应该统一」）：标签一律同号。
 * 改前这里把 secondary 的**标签**也放大到 25px，与 primary 的标签不一致。
 */
.section-1-chart-row .shift-metric-cell.primary .shift-metric-cell__label,
.section-1-chart-row .shift-metric-cell.secondary .shift-metric-cell__label {
  font-size: var(--zd-upper-shift-label-size, 20px);
}

.section-1-chart-row .statistics-table .kpi-grid {
  flex: 1 1 auto;
  height: 100%;
  min-height: 0;
  align-content: stretch;
}

.section-1-chart-row .kpi-grid {
  grid-template-columns: repeat(4, minmax(0, 1fr));
  grid-template-rows: repeat(2, minmax(0, 1fr));
  /* R66：蓝图 8px；R66-3 减少留白 → 8px（原 12px）。 */
  gap: 8px;
}

/*
 * R66-3（用户第三轮）：「上方有 icon 的 KPI 指标，将 icon 放到标签名前」。
 * 插槽 `#leading` 在 DOM 上是 `__content` 的**兄弟**，而标签在 `__content` 内部 ——
 * 只靠 flex 没法把 icon 排到标签左边。这里用 `display: contents` 把 `__content` 拆开，
 * 让 [图标][标签][数值] 都成为单元格的 grid 项，再排成两行：
 *   第 1 行 = 数值（跨两列、居中）；第 2 行 = 图标 + 标签（作为一组居中）。
 * `display: contents` 是 Chrome 65+（现场 Chrome 70 ✓）。
 */
.section-1-chart-row .kpi-grid :deep(.dashboard-metric-cell) {
  display: grid;
  grid-template-columns: auto auto;
  grid-template-rows: auto auto;
  align-content: center;
  align-items: center;
  justify-content: center;
  column-gap: 5px;
  row-gap: 2px;
  width: 100%;
  height: 100%;
  min-height: 0;
  /* R66：蓝图 padding 5px 6px；R66-3 收紧留白 → 6px 8px。 */
  padding: 6px 8px;
}

.section-1-chart-row .kpi-grid :deep(.dashboard-metric-cell__content) {
  display: contents;
}

/* R66-3：图标固定在第 2 行第 1 列 —— 即「标签名前」。 */
.section-1-chart-row .kpi-grid :deep(.dashboard-metric-cell__leading) {
  grid-row: 2;
  grid-column: 1;
}

.section-1-chart-row .kpi-grid :deep(.dashboard-metric-cell.is-start),
.section-1-chart-row .kpi-grid :deep(.dashboard-metric-cell.is-center),
.section-1-chart-row .kpi-grid :deep(.dashboard-metric-cell.is-end) {
  justify-content: center;
  align-items: center;
  text-align: center;
}

.section-1-chart-row .kpi-grid :deep(.dashboard-metric-cell__label) {
  /* R66-3：标签排在第 2 行、图标右侧（图标是同一个 grid 容器的第 1 列）。 */
  grid-row: 2;
  grid-column: 2;
  width: auto;
  max-width: 100%;
  font-size: var(--zd-upper-stat-label-size, 19px);
  line-height: 1.15;
  /* R66-3：用户要求「一定程度加粗」。 */
  font-weight: 600;
  text-align: left;
  /* R66：蓝图标签是 `-webkit-line-clamp: 2` 的两行小字（超长标签不截成省略号）。 */
  display: -webkit-box;
  overflow: hidden;
  white-space: normal;
  text-overflow: clip;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.section-1-chart-row .kpi-grid :deep(.dashboard-metric-cell__metric) {
  /* R66-3：数值在第 1 行、横跨两列（图标 + 标签在同一行的下方）。 */
  grid-row: 1;
  grid-column: 1 / -1;
  display: inline-flex;
  width: auto;
  max-width: 100%;
  align-items: baseline;
  justify-content: center;
  justify-self: center;
}

.section-1-chart-row .kpi-grid :deep(.dashboard-metric-cell__metric strong) {
  font-size: var(--zd-upper-stat-value-size, 22px);
  line-height: 1.1;
  font-weight: 800;
  text-align: center;
}

.section-1-chart-row .kpi-grid :deep(.dashboard-metric-cell__unit) {
  font-size: var(--zd-upper-stat-unit-size, 14px);
}

.section-1-chart-row .overview-metrics-grid {
  /* R66：蓝图 10px；R66-3 减少留白 → 回到 10px（原 15px）。 */
  gap: 10px;
}

.section-1-chart-row .overview-metric-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  /*
   * R66：原型卡是**两行**——标签在第 1 行、数值在第 2 行且靠左，单位靠右下
   * （蓝图 `.overview-metric-card { grid-template-rows: auto 1fr }`）；
   * 改前是单行「标签 | 数值+单位」。
   */
  grid-template-rows: auto minmax(0, 1fr);
  align-items: center;
  column-gap: 8px;
  min-height: 0;
  /*
   * R65：左侧色块 9px + 8px 间距（令牌在 `.overview-metric-card` 上）——
   * 原来这里只有 `padding-left: 4px`，比色块还窄，文字被盖住。
   * R66：其余三边按蓝图 `10px 12px 18px` → 15px 19px 28px。
   */
  /* R66-3：留白收紧（原 15px 19px 28px）—— 高度换算成字号。 */
  padding: 12px 16px 16px calc(var(--zd-overview-bar-width, 9px) + var(--zd-overview-bar-gap, 8px));
}

.section-1-chart-row .overview-metric-card__label {
  grid-row: 1;
  /* R66：标签横跨整行（原型标签在上、数值在下，不左右分栏）。 */
  grid-column: 1 / -1;
  min-width: 0;
  color: #b9cfe2;
  font-size: var(--zd-upper-overview-label-size, 19px);
  line-height: 1.15;
  /* R66-3：加粗。 */
  font-weight: 600;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.section-1-chart-row .overview-metric-card__metric {
  grid-row: 2;
  grid-column: 1 / -1;
  display: inline-flex;
  flex-shrink: 0;
  align-items: baseline;
  /* R66：数值靠左、单位靠右（原型：大数值在左下，单位在右下）。 */
  justify-content: space-between;
  gap: 2px;
  width: 100%;
}

.section-1-chart-row .overview-metric-card__value {
  font-size: var(--zd-upper-overview-value-size, 22px);
  line-height: 1.05;
  /* R66-3：加粗（数值本来就 700，这里提到 800 与新字号匹配）。 */
  font-weight: 800;
  /* R66：蓝图 `text-align: left`（改前靠右）。 */
  text-align: left;
  white-space: nowrap;
}

.section-1-chart-row .overview-metric-card__unit {
  font-size: var(--zd-upper-overview-unit-size, 14px);
  white-space: nowrap;
}

.section-1--stacked .shift-metrics-grid {
  min-height: 0;
  gap: 4px;
  grid-template-rows: repeat(2, minmax(0, 1fr));
}

.section-1--stacked .shift-metric-cell {
  min-height: 0;
  padding: 4px 5px;
}

.section-chart {
  grid-column: 3;
  grid-row: 1;
  flex: 0 0 auto;
  width: 100%;
  height: 100%;
  max-height: 100%;
  min-height: 0;
  min-width: 0;
  align-self: stretch;
  justify-self: stretch;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.section-chart .input-output-chart {
  flex: 1 1 auto;
  min-height: 0;
  height: 100%;
  padding: 8px 10px 10px;
}

.section-chart .input-output-chart :deep(.dashboard-chart-frame__title) {
  /* 0929 G4：投入产出标题放大。 */
  font-size: 18px;
}

.section-chart .input-output-chart :deep(.dashboard-chart-frame__meta) {
  font-size: 11px;
}

.section-chart .input-output-chart :deep(.dashboard-chart-frame__icon) {
  flex-basis: 16px;
  width: 16px;
  height: 16px;
}

.section-chart .input-output-chart :deep(.dashboard-chart-frame__icon svg) {
  width: 16px;
  height: 16px;
}

.section-chart .input-output-chart .input-output-chart__uph-summary {
  font-size: 11px;
}

.section-chart .input-output-chart .input-output-chart__uph-summary strong {
  font-size: 15px;
}

.section-chart .input-output-chart .input-output-chart__uph-summary small {
  font-size: 10px;
}

.section-1-bottom {
  flex: 0 0 auto;
  min-height: 0;
  overflow: hidden;
}

.section-1-bottom.tech-card {
  padding: 6px 10px 8px;
  cursor: default;
}

.shift-metrics-grid {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  grid-template-rows: repeat(2, minmax(54px, auto));
  gap: 6px;
  width: 100%;
  min-height: var(--zd-shift-metrics-height, 112px);
}

.shift-metric-cell {
  display: grid;
  grid-template-rows: minmax(0, auto) minmax(0, auto);
  align-content: center;
  justify-items: center;
  row-gap: 5px;
  min-width: 0;
  min-height: 54px;
  padding: 6px 8px;
  overflow: hidden;
  border: 1px solid rgba(17, 119, 190, 0.76);
  border-radius: 3px;
  background: rgba(5, 28, 55, 0.98);
  box-shadow: inset 0 1px 0 rgba(0, 216, 243, 0.1);
  box-sizing: border-box;
}

.shift-metric-cell.span-2 {
  grid-column: span 2;
}

.shift-metric-cell.span-1 {
  grid-column: span 1;
}

.shift-metric-cell__label {
  width: 100%;
  min-width: 0;
  overflow: hidden;
  color: #b9cfe2;
  font-size: var(--zd-shift-label-size, 13px);
  line-height: 1.25;
  font-weight: 500;
  text-align: center;
  text-overflow: ellipsis;
  display: -webkit-box;
  white-space: normal;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.shift-metric-cell__value {
  display: inline-flex;
  max-width: 100%;
  min-width: 0;
  align-items: baseline;
  justify-content: center;
  gap: 2px;
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}

.shift-metric-cell__value strong {
  min-width: 0;
  overflow: hidden;
  font-size: var(--zd-shift-value-size, 20px);
  line-height: 1.2;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shift-metric-cell__value small {
  flex-shrink: 0;
  color: var(--text-muted);
  font-size: var(--zd-shift-unit-size, 11px);
  line-height: 1.15;
  font-weight: 600;
}

.shift-metric-cell.span-1 .shift-metric-cell__value strong {
  font-size: var(--zd-shift-value-size-narrow, 17px);
}

.shift-metric-cell.span-1 .shift-metric-cell__label {
  -webkit-line-clamp: 1;
}

.section-2 {
  flex: 0 0 auto;
  min-height: 0;
  min-width: 0;
}

.tech-card {
  padding: 10px;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  background: var(--card-bg) !important;
  border: 1px solid var(--border-color);
  box-shadow: var(--shadow-card);
  transition: all 0.3s ease;
  cursor: pointer;
  min-width: 0;
  min-height: 0;
}

.tech-card:hover {
  border-color: var(--border-hover);
  box-shadow: var(--shadow-card-hover);
}

.section-title {
  flex: 0 0 auto;
  font-size: 14px;
  font-weight: 700;
  color: var(--text-primary);
  padding-bottom: 6px;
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

.chart-container {
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 0;
  height: auto;
}

.stats-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  min-width: 0;
}

.stat-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 10px 8px;
  background: linear-gradient(135deg, rgba(5, 31, 63, 0.72), rgba(2, 13, 30, 0.82));
  border: 1px solid rgba(6, 103, 159, 0.48);
  border-radius: 6px;
  transition: all 0.3s ease;
}

.stat-item:hover {
  background: linear-gradient(135deg, rgba(8, 125, 240, 0.2), rgba(0, 216, 243, 0.08));
  border-color: #087df0;
  transform: translateY(-2px);
}

.stat-label {
  font-size: 11px;
  color: var(--text-secondary);
  font-weight: 500;
  text-align: center;
  min-width: 0;
  overflow-wrap: anywhere;
  word-break: break-word;
  line-height: 1.3;
}

.stat-value {
  font-size: 16px;
  font-weight: 700;
  color: var(--text-primary);
  text-shadow: 0 0 10px rgba(0, 216, 243, 0.24);
}

.metrics-grid {
  display: grid;
  grid-template-columns: repeat(14, minmax(0, 1fr));
  gap: 10px;
  min-width: 0;
}

.metric-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: 8px 6px;
  background: linear-gradient(135deg, rgba(5, 31, 63, 0.72), rgba(2, 13, 30, 0.82));
  border: 1px solid rgba(6, 103, 159, 0.48);
  border-radius: 6px;
  transition: all 0.3s ease;
}

.metric-item:hover {
  background: linear-gradient(135deg, rgba(8, 125, 240, 0.2), rgba(0, 216, 243, 0.08));
  border-color: #087df0;
  transform: translateY(-2px);
}

.metric-label {
  font-size: 10px;
  color: var(--text-secondary);
  font-weight: 500;
  text-align: center;
  line-height: 1.3;
  min-width: 0;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.metric-value {
  font-size: 15px;
  font-weight: 700;
  color: var(--text-primary);
  text-shadow: 0 0 8px rgba(0, 216, 243, 0.18);
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.table-wrapper {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  border-radius: 4px;
}

.tech-table {
  font-size: 12px;
  width: 100%;
  min-width: 800px;
  border-collapse: separate;
  border-spacing: 0;
}

.tech-table th,
.tech-table td {
  padding: 8px 10px;
  text-align: center;
  border-bottom: 1px solid rgba(18, 92, 141, 0.36);
}

.tech-table td:first-child {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tech-table th {
  position: sticky;
  top: 0;
  background: linear-gradient(180deg, rgba(5, 31, 63, 0.96), rgba(2, 13, 30, 0.98));
  z-index: 2;
  white-space: nowrap;
  font-weight: 600;
  color: var(--text-secondary);
  letter-spacing: 0.5px;
  border-bottom: 2px solid rgba(8, 125, 240, 0.52);
}

.tech-table tbody tr {
  transition: background 0.2s ease;
}

.tech-table tbody tr:hover {
  background: rgba(0, 216, 243, 0.07);
}

.rate-good,
.count-good {
  color: var(--accent-green) !important;
  font-weight: 600;
}

.rate-warning,
.count-warning {
  color: var(--accent-orange) !important;
  font-weight: 600;
}

.rate-bad,
.count-bad {
  color: var(--accent-red) !important;
  font-weight: 600;
}

.text-success {
  color: var(--accent-green) !important;
  font-weight: 600;
}

.text-warning {
  color: var(--accent-orange) !important;
  font-weight: 600;
}

.text-danger {
  color: var(--accent-red) !important;
  font-weight: 600;
}

.table-wrapper::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

.table-wrapper::-webkit-scrollbar-track {
  background: rgba(3, 20, 43, 0.72);
  border-radius: 3px;
}

.table-wrapper::-webkit-scrollbar-thumb {
  background: rgba(8, 125, 240, 0.48);
  border-radius: 3px;
}

.table-wrapper::-webkit-scrollbar-thumb:hover {
  background: rgba(0, 216, 243, 0.58);
}

/* Industrial v2: make the production-to-quality story scan from headline metrics to exception tables. */
.dashboard-container {
  padding: 8px;
  gap: 8px;
}

.main-content,
.section-1,
.section-1-chart-row,
.section-chart,
.section-2 {
  gap: 8px;
}

.tech-card {
  padding: 0 14px 12px;
  border-radius: var(--refresh-radius);
  background: var(--ui-surface-2) !important;
  border-color: var(--ui-card-border);
  box-shadow: var(--ui-panel-shadow);
}

.section-title {
  min-height: 34px;
  margin-bottom: 8px;
  padding: 0;
  border-bottom-color: rgba(18, 92, 141, 0.42);
  color: var(--text-primary);
  font-size: 14px;
  letter-spacing: 0.04em;
}

.section-title::before {
  width: 5px;
  height: 15px;
  background: var(--accent-cyan);
  box-shadow: 0 0 8px rgba(0, 216, 243, 0.24);
}

.stat-item,
.metric-item {
  border-color: rgba(6, 103, 159, 0.48);
  background: rgba(5, 31, 63, 0.56);
}

.stat-item:hover,
.metric-item:hover {
  border-color: var(--ui-card-border-hover);
  background: rgba(0, 216, 243, 0.07);
}

.tech-table th,
.tech-table td {
  height: 30px;
  padding: 0 10px;
  border-bottom-color: rgba(18, 92, 141, 0.36);
}

.tech-table th {
  color: var(--text-muted);
  font-size: 10px;
  letter-spacing: 0.04em;
}

.tech-table tbody tr:nth-child(even) td {
  background: rgba(5, 31, 63, 0.42);
}

.tech-table tbody tr:hover td {
  background: rgba(0, 216, 243, 0.07);
}

.main-content[data-dashboard-visual='operations-v2'] {
  display: grid;
  /*
   * R66-2（用户口径）：「本段带按蓝图高度变窄，把省下的高度留给下方 3 个表格」。
   * 改前是 `2fr 3fr` —— 上段高度与内容无关，本段带想变矮也只能让 KPI 带变高。
   * 现在上段 = **内容高**（KPI 带 `--zd-section1-top-max` + 本段带 `--zd-shift-metrics-height`），
   * 表格区 = 剩余全部（`1fr`），本段带省下多少、表格就长多少。
   * ⚠️ 必须 `align-content: start`：grid 默认 `normal` 会把剩余空间**摊给 auto 行**，
   *    结果上段被拉伸、省下的高度根本没落到表格上（实测上段 535 而不是内容高 506）。
   */
  grid-template-rows: auto minmax(0, 1fr);
  align-content: start;
  flex: 1 1 0;
  min-height: 0;
  height: 100%;
  overflow: hidden;
  container-type: size;
  container-name: zd-main;
}

.main-content[data-dashboard-visual='operations-v2'] > .main-content-upper {
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow: hidden;
}

.main-content[data-dashboard-visual='operations-v2'] > .main-content-upper > .main-content-meta {
  flex: 0 0 auto;
  min-height: 0;
  font-size: var(--zd-upper-overview-label-size, 22px);
}

.main-content[data-dashboard-visual='operations-v2'] > .main-content-upper > .section-1-chart-row {
  flex: 1 1 0;
  min-height: 0;
}

.main-content[data-dashboard-visual='operations-v2'] > .section-2 {
  min-height: 0;
  height: 100%;
  overflow: hidden;
}

.section-1 {
  flex: 0 0 auto;
  min-height: 0;
  max-height: none;
  overflow: visible;
}

.section-1-bottom {
  flex: 0 0 auto;
  min-height: 0;
  max-height: none;
  overflow: hidden;
  padding: 6px 10px 8px;
}

.section-2 {
  min-height: 0;
  min-width: 0;
  width: 100%;
  display: grid;
  /* Explicitly prevent implicit columns: every detail card occupies the full pane width. */
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: repeat(3, minmax(0, 1fr));
  gap: var(--space-md);
  overflow: hidden;
}

.tech-card {
  cursor: default;
}

.tech-card:hover {
  border-color: var(--ui-card-border);
  box-shadow: var(--ui-panel-shadow);
}

.section-title {
  min-height: 32px;
  padding: 0;
}

.section-title::before {
  display: none;
}

.section-title :deep(svg) {
  color: var(--accent-cyan);
}

.bubble-chart,
.input-output-chart {
  padding: 10px 12px 12px;
}

.bubble-chart .chart-container {
  min-height: 0;
}

.statistics-table {
  gap: 8px;
  padding: 10px 12px 12px;
}

.statistics-table :deep(.dashboard-insight-strip__list) {
  min-height: 92px;
}

.statistics-table :deep(.dashboard-insight) {
  padding: 8px;
}

.statistics-table :deep(.dashboard-insight__copy) {
  grid-template-columns: 1fr;
}

.statistics-table :deep(.dashboard-insight__metric strong) {
  font-size: 18px;
}

.stats-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.stats-grid :deep(.dashboard-metric-cell) {
  min-height: 44px;
  padding: 4px 8px;
  border: 1px solid rgba(6, 103, 159, 0.46);
  border-radius: 4px;
  background: rgba(5, 31, 63, 0.42);
}

.metrics-grid {
  gap: 1px;
  overflow: hidden;
  border: 1px solid rgba(6, 103, 159, 0.52);
  border-radius: 5px;
  background: rgba(0, 216, 243, 0.08);
}

.metrics-grid :deep(.dashboard-metric-cell) {
  min-width: 0;
  min-height: 0;
  padding: 4px 5px;
  overflow: hidden;
  background: rgba(5, 28, 55, 0.98);
}

.metrics-grid :deep(.dashboard-metric-cell__label) {
  font-size: 10px;
}

.metrics-grid :deep(.dashboard-metric-cell__metric strong) {
  font-size: 14px;
}

.chart-container {
  height: auto;
}

.defect-content {
  display: flex;
  flex: 1;
  gap: 10px;
  min-width: 0;
  min-height: 0;
}

.defect-ranking {
  flex: 0 0 285px;
  min-width: 0;
  min-height: 0;
  border-right: 1px solid rgba(6, 103, 159, 0.46);
  padding-right: 10px;
}

.defect-content .table-wrapper {
  flex: 1 1 auto;
}

.defect-content .tech-table {
  min-width: 720px;
}

/* 客户原看板以明细表为主：概览紧凑，节拍、DT 与一次不良默认完整可读。 */
.dashboard-container,
.main-content,
.section-1,
.section-1-chart-row {
  gap: var(--space-md);
}

.section-1 {
  flex: 0 0 auto;
  max-height: none;
  min-height: 0;
  overflow: visible;
}

.section-1-bottom {
  flex-basis: auto;
  min-height: 0;
  max-height: none;
  padding: 6px 10px 8px;
}

.bubble-chart {
  padding: var(--space-md);
}

.chart-fill {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}

.chart-fill > :deep(*) {
  min-width: 0;
  min-height: 0;
}

.input-output-chart :deep(.dashboard-chart-frame__caption) {
  padding-bottom: var(--space-xs);
}

.input-output-chart :deep(.dashboard-chart-frame__body) {
  padding-top: var(--space-md);
}

.input-output-chart__uph-summary {
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
  white-space: nowrap;
  color: var(--text-secondary);
  font-size: 10px;
  line-height: 1;
}

.input-output-chart__uph-summary strong {
  color: var(--accent-cyan);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.input-output-chart__uph-summary small {
  color: var(--text-muted);
  font-size: 9px;
}

.statistics-table {
  padding: var(--space-sm) var(--space-md) var(--space-md);
  min-height: 0;
  overflow: hidden;
}

.stats-grid {
  grid-template-columns: repeat(4, minmax(0, 1fr));
  grid-template-rows: repeat(2, minmax(0, 1fr));
  flex: 1 1 auto;
  gap: var(--space-sm);
}

/* kpi-grid / metrics-grid 样式见下方统一定义。 */


.section-1-bottom {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

/* section-2 网格行高见文件末尾「明细表布局」块，避免固定 px 裁切整行。 */
.section-2 {
  gap: var(--space-md);
}

.section-2 .tech-card {
  padding: 0 var(--space-md) var(--space-xs);
}

.tech-dashboard[data-dashboard='zero-defect'] .section-2 .section-title {
  /* Override the global compact-title rule for the three detail-table titles. */
  min-height: 28px;
  margin-bottom: 2px;
  color: var(--text-primary);
  font-size: 20px;
}

.section-2 .tech-table th {
  position: sticky;
  top: 0;
  z-index: 5;
}

/*
 * R66（对齐原型）：原型三张表**没有内层包裹框**（蓝图 `.section-2 .table-wrapper` 只有
 * `overflow: auto; border-radius: 4px`），而改前给它加了 1px 边框 + 底色，看上去多了一个盒子。
 */
.section-2 .table-wrapper {
  overflow: auto;
  border: 0;
  border-radius: 0;
  background: transparent;
}

/* 明细表时段列宽由 syncDetailTableLayout 写入 --detail-table-width，禁止百分比挤压缩小。 */
.section-2 .beat-table .tech-table,
.section-2 .dt-table .tech-table,
.section-2 .defect-table .tech-table {
  width: var(--detail-table-width, max-content) !important;
  min-width: var(--detail-table-width, max-content) !important;
  max-width: none !important;
  table-layout: fixed;
}

.section-2 .tech-table th,
.section-2 .tech-table td {
  padding-inline: 2px;
}

.section-2 .tech-table th:first-child,
.section-2 .tech-table td:first-child {
  width: var(--detail-frozen-col-1-width);
  min-width: var(--detail-frozen-col-1-width);
  max-width: none;
  overflow: visible;
  text-overflow: clip;
  white-space: nowrap;
}

/* 三张明细表的工序名称数据统一左对齐；表头仍居中以保持列头一致。 */
/* .section-2 .tech-table tbody td:first-child {
  text-align: left;
} */

.section-2 .beat-table .tech-table th:nth-child(2),
.section-2 .beat-table .tech-table td:nth-child(2),
.section-2 .dt-table .tech-table th:nth-child(2),
.section-2 .dt-table .tech-table td:nth-child(2),
.section-2 .defect-table .tech-table th:nth-child(2),
.section-2 .defect-table .tech-table td:nth-child(2) {
  width: var(--detail-frozen-col-2-width);
  min-width: var(--detail-frozen-col-2-width);
}

.section-2 .beat-table .tech-table th:nth-child(3),
.section-2 .beat-table .tech-table td:nth-child(3),
.section-2 .dt-table .tech-table th:nth-child(3),
.section-2 .dt-table .tech-table td:nth-child(3) {
  width: var(--detail-frozen-col-3-width);
  min-width: var(--detail-frozen-col-3-width);
}

.section-2 .beat-table .tech-table th:nth-child(4),
.section-2 .beat-table .tech-table td:nth-child(4),
.section-2 .dt-table .tech-table th:nth-child(4),
.section-2 .dt-table .tech-table td:nth-child(4) {
  width: var(--detail-frozen-col-4-width);
  min-width: var(--detail-frozen-col-4-width);
}

.section-2 .defect-table .tech-table th:nth-child(3),
.section-2 .defect-table .tech-table td:nth-child(3) {
  width: var(--detail-frozen-col-3-defect-width);
  min-width: var(--detail-frozen-col-3-defect-width);
  box-sizing: border-box;
}

.section-2 .tech-table th:nth-child(n + 5),
.section-2 .tech-table td:nth-child(n + 5) {
  width: var(--time-column-width);
  min-width: var(--time-column-width);
  max-width: var(--time-column-width);
  box-sizing: border-box;
}

.section-2 .defect-table .tech-table th:nth-child(n + 4),
.section-2 .defect-table .tech-table td:nth-child(n + 4) {
  width: var(--time-column-width);
  min-width: var(--time-column-width);
  max-width: var(--time-column-width);
  box-sizing: border-box;
}

.section-2 .tech-table th:nth-child(n + 5),
.section-2 .defect-table .tech-table th:nth-child(n + 4),
.section-2 .tech-table td:nth-child(n + 5),
.section-2 .defect-table .tech-table td:nth-child(n + 4) {
  white-space: nowrap;
  overflow: visible;
  text-align: center;
}

/* Only the 25-slot time axis compacts; the four frozen business columns remain untouched. */
/*
 * 时段表头（HH:MM）的**唯一**字号来源 = `--time-column-font-size`（下方那条规则 + `syncDetailTableLayout` 实测写入）。
 *
 * 🔴 R68（用户第四轮）删除的旧规则（溢出根因，留档以免后人再加回来）：
 *
 *   .dashboard-container[data-takt-minutes='5'] .section-2 .tech-table th:nth-child(n + 5),
 *   .dashboard-container[data-takt-minutes='5'] .section-2 .defect-table .tech-table th:nth-child(n + 4) {
 *     font-size: calc(var(--detail-font-size) - 1px);   /!* = 20 − 1 = 19px，**与格宽无关** *!/
 *     letter-spacing: -0.02em;
 *   }
 *
 * 它比下面那条通用规则的**权重高**（多一个 `.dashboard-container[data-takt-minutes='5']` 限定），
 * 所以在「节拍切 5」时把按格宽算出的自适应字号整个抢掉：
 *   格子 46px（= 行高，正方形格）→ 19px 字号的「22:05」实测文字宽 **48.9px > 46px** → **文字越出格子**。
 * 当时写成「正文 − 1px」是因为早期时段列比行高宽；0929 G3 把格改成正方形后它就只剩副作用（R65/R66-2
 * 四档门禁里 takt 一直是 10，没踩到；用户切到 5 才暴露）。
 * 现在 takt=5 / takt=10 走**同一条**实测自适应路径（见 `resolveTimeColumnFontSize`）。
 */

/* Only the 25-slot time axis compacts; the four frozen business columns remain untouched. */
/*
 * R66-2（用户口径「同样类型的字体应该统一」）：
 * 时段**表头**（HH:MM）必须在正方形格宽里放下 5 个字符，字号由格宽算出 → `--time-column-font-size`；
 * 时段**数据格**是普通数值，跟其它正文一样用 `--detail-font-size`（改前两者同用一个 14px 的小字号）。
 */
.section-2 .beat-table .tech-table th:nth-child(n + 5),
.section-2 .dt-table .tech-table th:nth-child(n + 5),
.section-2 .defect-table .tech-table th:nth-child(n + 4) {
  /*
   * 🔴 R72（用户的 portal 一切就“不一样”的真根因）—— **选择器特异性必须三表拉平**。
   *
   * 背景：`src/styles/dashboard-refresh.css` 里有一条全局规则
   *   `html [data-ui-version='industrial-v2'] table:not(.summary-table):not(.reference-table) :is(th, td) { height: 30px; padding: 0 10px; … }`
   * 构建时（lightningcss 为 Chrome 70 兼容）`:is()` 会被降级成 **`:-webkit-any()`**，而后者被当作**一个类**计入特异性：
   *   dev 环境：`:is(th, td)` 算元素 → 该规则 = **(0,3,2)**
   *   构建产物：`:-webkit-any(th, td)` 算类 → 该规则 = **(0,4,2)**
   * 于是：
   *   · 旧写法 `.section-2 .tech-table th:nth-child(n + 5)`（节拍/DT）= **(0,4,1)** → **构建里被压住**（padding 变 10px，
   *     左对齐的 HH:MM 在 46px 格里放不下 → 你看到的「挤到一起 / 只有一次不良数表看着合理」）；
   *   · `.section-2 .defect-table .tech-table th:nth-child(n + 4)`（一次不良数）= **(0,5,1)** → 反而赢。
   * 修法：三张表都显式写上表类名（`.beat-table` / `.dt-table` / `.defect-table`）→ 均为 **(0,5,1)**，
   * 在 dev 与构建里行为一致。以后在本文件写「只给时段列」的样式，也请沿用这个写法。
   * 实例教训：R68–R71 四轮门禁全跑在 **dev server** 上，而用户看的是 `node server.cjs` 服侍的 **构建产物** ——
   * 已补 `--server=dist` 门禁模式（见 `scripts/acceptance/r66-zero-defect-typography.mjs`），
   * 以后改本看板样式后要**两种模式都跑**。
   *
   * ⚠️ 回退值写死 15px（**不是** `--detail-font-size`）：R68 门禁意外证实过这条路径 ——
   * 编辑源码触发 HMR 会把 `syncDetailTableLayout` 打断，此时 `--time-column-font-size` 没写成，
   * 回退成正文号 20px → 46px 方格里「22:00」45.5px **已经越出格子**。
   * 15px 是「任何 tier 的时段格都不会被撑破」的安全值（设计像素），有 JS 时永远用不到它。
   * 不用 `min()` 是因为现场是 **Chrome 70**（`min()/max()/clamp()` 要 79+）。
   */
  font-size: var(--time-column-font-size, 15px);
  /*
   * R70 → R71（用户反馈「标题文字挤到一起了、字体跟其他数字不一致」）：
   * 字距 `-0.15em` → **`-0.02em`（与时段数据格同口径）**。
   *
   * 🔴 实测证据（2k，同一张表内三种口径）：
   *   冻结表头 20px / +0.7px 字距 → 每字符 20.7px
   *   时段表头 18px / **-2.7px 字距** → 每字符 **6.93px**（正常的 60% —— 就是「挤」和「像另一种字体」的根源）
   *   时段数据格 20px / -0.4px 字距 → 每字符 11.6px
   * 结论：`-0.15em` 是拿**字形间距**去换空白，视觉代价太大（用户否）。
   * 现在不做人为压缩，字距与表内数字一致；字号由 `resolveTimeColumnFontSize` 按格宽自适应。
   *
   */
  letter-spacing: -0.02em;
  /* 用户 2026-10-13：时间表头居中，保留两侧净空以完整显示 HH:MM。 */
  text-align: center;
  padding-left: 0px!important;
  padding-right: 0px!important;
}

.section-2 .tech-table td:nth-child(n + 5),
.section-2 .defect-table .tech-table td:nth-child(n + 4) {
  font-size: var(--detail-font-size);
  letter-spacing: -0.02em;
}

/* 零缺陷看板 KPI：保持 MIOC 深蓝底、清晰边界和高对比数值，不使用气泡或异形卡片。 */
.overview-metrics-panel {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  height: 100%;
  padding: 8px 10px 10px;
  background: rgba(3, 20, 40, 0.96) !important;
  border-color: rgba(20, 143, 225, 0.78);
}

.overview-metrics-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: repeat(2, minmax(0, 1fr));
  gap: 8px;
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  min-height: 0;
  height: 100%;
}

.overview-metric-card {
  /*
   * R65「零缺陷看板」#1：左侧色块加宽到 9px 后，原来的 `padding-left: 8px`（section-1 分支只有 4px）
   * 比色块还窄 —— 标签文字的前几个字直接被色块盖住（实测：卡左沿 15、色块 15–24、标签从 20 开始）。
   * 现在把「色块宽 + 色块与文字间距」做成**唯一真值令牌**，padding 由它算出来，两边分支共用。
   */
  --zd-overview-bar-width: 9px;
  --zd-overview-bar-gap: 8px;
  position: relative;
  display: grid;
  min-width: 0;
  min-height: 52px;
  height: 100%;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-rows: minmax(0, 1fr);
  align-items: center;
  column-gap: 8px;
  padding: 6px 8px 6px calc(var(--zd-overview-bar-width) + var(--zd-overview-bar-gap));
  overflow: hidden;
  border: 1px solid rgba(17, 119, 190, 0.76);
  border-radius: 3px;
  background: rgba(5, 28, 55, 0.98);
  box-shadow: inset 0 1px 0 rgba(0, 216, 243, 0.12);
}

.overview-metric-card::before {
  position: absolute;
  /* 原为 `inset: 0 auto 0 0` —— 简写需 Chrome 87，故改长写 */
  top: 0;
  right: auto;
  bottom: 0;
  left: 0;
  /* 0929「零缺陷看板」#2：节拍 / 标准人力 / UPH / 标准工时 四张概览卡的左侧竖线加宽三倍
     （用户给定口径，3px × 3 = 9px）。四张卡是唯一使用 .overview-metric-card 的区域。
     R65：宽度进令牌，`padding-left` 按它算（见 `.overview-metric-card`）。 */
  width: var(--zd-overview-bar-width, 9px);
  background: var(--accent-cyan);
  content: '';
}

.overview-metric-card.is-blue::before {
  background: var(--accent-blue);
}

.overview-metric-card__label {
  grid-row: 1;
  grid-column: 1;
  min-width: 0;
  overflow: hidden;
  color: #b9cfe2;
  font-size: var(--zd-overview-label-size, 13px);
  line-height: 1.2;
  font-weight: 500;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.overview-metric-card__metric {
  grid-row: 1;
  grid-column: 2;
  display: inline-flex;
  min-width: 0;
  max-width: 100%;
  align-items: baseline;
  justify-content: flex-end;
  gap: 3px;
}

.overview-metric-card__value {
  min-width: 0;
  overflow: hidden;
  color: var(--text-primary);
  font-size: var(--zd-overview-value-size, 18px);
  line-height: 1.15;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  text-align: right;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-shadow: 0 0 10px rgba(0, 216, 243, 0.18);
}

.overview-metric-card__unit {
  flex-shrink: 0;
  color: var(--text-muted);
  font-size: var(--zd-overview-unit-size, 10px);
  line-height: 1.15;
  font-weight: 600;
  white-space: nowrap;
}

.overview-metric-card.is-cyan .overview-metric-card__value {
  color: var(--accent-cyan);
}

.overview-metric-card.is-blue .overview-metric-card__value {
  color: var(--accent-blue);
}

.statistics-table {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  height: 100%;
  padding: 8px 10px 10px;
  background: rgba(3, 20, 40, 0.96) !important;
  border-color: rgba(20, 143, 225, 0.78);
}

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  grid-template-rows: repeat(2, minmax(0, 1fr));
  gap: 6px;
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  min-height: 0;
  height: 100%;
}

.kpi-grid :deep(.dashboard-metric-cell) {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 52px;
  padding: 6px 8px;
  overflow: hidden;
  border: 1px solid rgba(17, 119, 190, 0.76);
  border-radius: 3px;
  background: rgba(5, 28, 55, 0.98);
  box-shadow: inset 0 1px 0 rgba(0, 216, 243, 0.1);
}

.kpi-grid :deep(.dashboard-metric-cell.is-center),
.kpi-grid :deep(.dashboard-metric-cell.is-start) {
  justify-content: space-between;
}

.kpi-grid :deep(.dashboard-metric-cell__content) {
  display: flex;
  flex-flow: row nowrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-width: 0;
}

.kpi-grid :deep(.dashboard-metric-cell__label) {
  flex: 1 1 auto;
  order: 1;
  min-width: 0;
  max-width: 62%;
  color: #b9cfe2;
  overflow: hidden;
  font-size: var(--zd-kpi-label-size, 13px);
  line-height: 1.2;
  font-weight: 500;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kpi-grid :deep(.dashboard-metric-cell__metric) {
  order: 2;
  display: inline-flex;
  flex: 0 0 auto;
  max-width: 38%;
  min-width: 0;
  align-items: baseline;
  justify-content: flex-end;
  gap: 3px;
}

.kpi-grid :deep(.dashboard-metric-cell__metric strong) {
  min-width: 0;
  overflow: hidden;
  font-size: var(--zd-kpi-value-size, 18px);
  line-height: 1.15;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kpi-grid :deep(.dashboard-metric-cell__unit) {
  flex-shrink: 0;
  font-size: var(--zd-kpi-unit-size, 11px);
  line-height: 1.15;
  font-weight: 600;
}

.input-output-chart {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 6px 8px 8px;
}

.input-output-chart :deep(.dashboard-chart-frame) {
  flex: 1 1 auto;
  min-height: 0;
}

.input-output-chart :deep(.dashboard-chart-frame__caption) {
  align-items: center;
  gap: var(--space-sm);
  min-height: auto;
  padding-bottom: 2px;
  border-bottom: none;
}

.input-output-chart :deep(.dashboard-chart-frame__identity) {
  align-items: center;
  gap: 6px;
}

.input-output-chart :deep(.dashboard-chart-frame__icon) {
  flex-basis: 14px;
  width: 14px;
  height: 14px;
}

.input-output-chart :deep(.dashboard-chart-frame__icon svg) {
  width: 14px;
  height: 14px;
}

.input-output-chart :deep(.dashboard-chart-frame__title) {
  font-size: 11px;
  font-weight: 600;
  line-height: 1.2;
}

.input-output-chart :deep(.dashboard-chart-frame__meta) {
  gap: var(--space-sm);
  font-size: 10px;
}

.input-output-chart :deep(.dashboard-chart-frame__body) {
  flex: 1 1 auto;
  min-height: 0;
  padding-top: 2px;
  overflow: hidden;
}

.input-output-chart :deep(.dashboard-chart-frame__summary) {
  max-width: 42%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.input-output-chart :deep(.dashboard-chart-frame__body) {
  min-height: 0;
  overflow: hidden;
}

.kpi-grid :deep(.dashboard-metric-cell.is-normal) {
  border-color: rgba(17, 119, 190, 0.76);
  background: rgba(5, 28, 55, 0.98);
}

.kpi-grid :deep(.dashboard-metric-cell.is-warning) {
  border-color: rgba(17, 119, 190, 0.76);
  background: rgba(5, 28, 55, 0.98);
}

.kpi-grid :deep(.dashboard-metric-cell.is-abnormal) {
  border-color: rgba(17, 119, 190, 0.76);
  background: rgba(5, 28, 55, 0.98);
}

.metrics-grid {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  grid-template-rows: repeat(2, minmax(44px, 1fr));
  gap: 5px;
  overflow: hidden;
  border: 0;
  border-radius: 0;
  background: transparent;
}

.metrics-grid :deep(.dashboard-metric-cell) {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: center;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 44px;
  padding: 4px 5px;
  overflow: hidden;
  border: 1px solid rgba(17, 119, 190, 0.76);
  border-radius: 3px;
  background: rgba(5, 28, 55, 0.98);
  box-shadow: inset 0 1px 0 rgba(0, 216, 243, 0.1);
}

.metrics-grid :deep(.dashboard-metric-cell.is-center) {
  justify-content: center;
}

.metrics-grid :deep(.dashboard-metric-cell__content) {
  display: flex;
  flex-flow: column nowrap;
  align-items: center;
  justify-content: center;
  gap: 3px;
  width: 100%;
  min-width: 0;
}

.metrics-grid :deep(.dashboard-metric-cell__label) {
  flex: 0 0 auto !important;
  order: 1;
  width: 100%;
  max-height: 2.3em;
  min-width: 0;
  overflow: hidden;
  text-align: center;
  font-size: var(--zd-metric-label-size, 11px);
  line-height: 1.15;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: normal;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.metrics-grid :deep(.dashboard-metric-cell__label)::after {
  content: none;
}

.metrics-grid :deep(.dashboard-metric-cell__metric) {
  order: 2;
  display: inline-flex;
  flex: 0 0 auto;
  max-width: 100%;
  min-width: 0;
  align-items: baseline;
  justify-content: center;
  gap: 2px;
  overflow: hidden;
}

.metrics-grid :deep(.dashboard-metric-cell__metric strong) {
  min-width: 0;
  overflow: hidden;
  font-size: var(--zd-metric-value-size, 14px);
  font-weight: 700;
  line-height: 1.15;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.metrics-grid :deep(.dashboard-metric-cell__unit) {
  flex-shrink: 0;
  font-size: var(--zd-metric-unit-size, 10px);
  font-weight: 600;
  line-height: 1.15;
}

.metrics-grid :deep(.metric-secondary-split .dashboard-metric-cell__metric strong) {
  font-size: var(--zd-metric-value-size-split, 13px);
}

.metrics-grid :deep(.dashboard-metric-cell.is-normal) {
  border-color: rgba(17, 119, 190, 0.76);
  background: rgba(5, 28, 55, 0.98);
}

.metrics-grid :deep(.dashboard-metric-cell.is-warning) {
  border-color: rgba(17, 119, 190, 0.76);
  background: rgba(5, 28, 55, 0.98);
}

.metrics-grid :deep(.dashboard-metric-cell.is-abnormal) {
  border-color: rgba(17, 119, 190, 0.76);
  background: rgba(5, 28, 55, 0.98);
}

.metrics-grid :deep(.metric-primary),
.metrics-grid :deep(.metric-secondary-wide) {
  grid-column: span 2;
}

.metrics-grid :deep(.metric-secondary-split) {
  grid-column: span 1;
}

.section-2 .table-wrapper {
  overflow: auto;
  border: 1px solid rgba(6, 103, 159, 0.7);
  border-radius: var(--radius-control);
  background: rgba(2, 13, 30, 0.7);
}

.section-2 .tech-table {
  border: 0;
  border-collapse: separate;
  border-spacing: 0;
}

.section-2 .tech-table th,
.section-2 .tech-table td {
  border-right: 1px solid rgba(6, 103, 159, 0.56);
  border-bottom: 1px solid rgba(6, 103, 159, 0.56);
  box-sizing: border-box;
}

.section-2 .tech-table th:last-child,
.section-2 .tech-table td:last-child {
  border-right: 0;
}

.section-2 .tech-table tbody tr:last-child td {
  border-bottom: 0;
}

/*
 * 明细表不足 4 行时补的空白行（detailPadRowCount）。
 * 它们必须是**真实 <tr>/<td>**：空单元格照样撑满 --detail-row-height 并画出列/行网格线，
 * 这样「3 行数据 + 1 行空白」的表格总高与「刚好 4 行数据」逐像素相同。
 * 这里显式复述行高与边框（与上面 .section-2 .tech-table td 同值），
 * 避免以后有人把它改成 color: transparent 的透明占位而丢掉网格线。
 */
.section-2 .tech-table tbody tr.detail-table-pad-row td {
  height: var(--detail-row-height);
  min-height: var(--detail-row-height);
  max-height: var(--detail-row-height);
  padding-block: 0;
  box-sizing: border-box;
  border-right: 1px solid rgba(6, 103, 159, 0.56);
  border-bottom: 1px solid rgba(6, 103, 159, 0.56);
  user-select: none;
}

.section-2 .tech-table tbody tr.detail-table-pad-row td:last-child {
  border-right: 0;
}

.section-2 .tech-table tbody td.rate-good,
.section-2 .tech-table tbody td.count-good {
  color: #f1fff6 !important;
  background: color-mix(in srgb, var(--accent-green) 72%, rgba(2, 13, 30, 0.82));
}

.section-2 .tech-table tbody td.rate-warning,
.section-2 .tech-table tbody td.count-warning {
  color: #fff9df !important;
  background: color-mix(in srgb, var(--accent-orange) 72%, rgba(2, 13, 30, 0.82));
}

.section-2 .tech-table tbody td.rate-bad,
.section-2 .tech-table tbody td.count-bad {
  color: #fff1f1 !important;
  background: color-mix(in srgb, var(--accent-red) 72%, rgba(2, 13, 30, 0.82));
}

.section-2 .tech-table tbody td:not(.rate-good):not(.rate-warning):not(.rate-bad):not(.count-good):not(.count-warning):not(.count-bad):not([class*='threshold-cell-']) {
  background: rgba(5, 31, 63, 0.42);
}

/* 三张明细表均最多可见 4 行；超过可视行时仅在表体纵向滚动。 */
.section-2 {
  min-height: 0;
  min-width: 0;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: var(--space-md);
  overflow: hidden;
}

.section-2 > .beat-table {
  height: 100%;
  min-height: 0;
}

.section-2 > .dt-table {
  height: 100%;
  min-height: 0;
}

.section-2 > .defect-table {
  height: 100%;
  min-height: 0;
}

.section-2 > .tech-card {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.tech-dashboard[data-dashboard='zero-defect'] .section-2 .section-title {
  flex: 0 0 auto;
  min-height: 28px;
  margin-bottom: 2px;
  font-size: 20px;
}

.section-2 .tech-table {
  font-size: var(--detail-font-size);
  height: 100%;
}

.section-2 .tech-table th {
  font-size: var(--detail-font-size);
  height: var(--detail-row-height);
  min-height: var(--detail-row-height);
  max-height: var(--detail-row-height);
  line-height: calc(var(--detail-row-height) - 2px);
}

/*
 * R66-2（用户口径「同样类型的字体应该统一 + 空间允许时尽可能大」）：
 * 改前正文比表头大 2px（表头 17 / 正文 19），同一张表里两种「同类文本」不一致。
 * 现在**表头与正文同号**（`--detail-font-size`）；只有时段列表头例外 —— 它必须在
 * 正方形的格宽里放下 5 个字符「16:50」，字号由 `syncDetailTableLayout` 按格宽算出（`--time-column-font-size`）。
 */
.section-2 .tech-table tbody td {
  font-size: var(--detail-font-size);
  /* R66-3：表内正文加粗（表头本来就 600）。 */
  font-weight: 600;
}

.section-2 .table-wrapper {
  flex: 0 0 auto;
  flex-shrink: 0;
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  overflow-x: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
}

.section-2 .tech-table thead tr,
.section-2 .tech-table tbody tr {
  height: var(--detail-row-height);
  max-height: var(--detail-row-height);
}

.section-2 .beat-table .tech-table,
.section-2 .dt-table .tech-table,
.section-2 .defect-table .tech-table {
  border-collapse: separate;
  border-spacing: 0;
}

.section-2 .defect-table {
  min-height: 0;
}

.section-2 .tech-table th,
.section-2 .tech-table td {
  height: var(--detail-row-height);
  max-height: var(--detail-row-height);
  min-height: var(--detail-row-height);
  line-height: calc(var(--detail-row-height) - 2px);
  padding-block: 0;
  vertical-align: middle;
  box-sizing: border-box;
}

/* 左侧工序/汇总信息区使用统一提亮底色，状态色只保留给时段明细格。 */
.section-2 .beat-table .tech-table tbody td:nth-child(-n + 4),
.section-2 .dt-table .tech-table tbody td:nth-child(-n + 4),
.section-2 .defect-table .tech-table tbody td:nth-child(-n + 3) {
  color: var(--text-primary) !important;
  background: linear-gradient(180deg, rgba(11, 53, 88, 0.98), rgba(6, 37, 68, 0.98)) !important;
}

.section-2 .beat-table .tech-table thead th:nth-child(-n + 4),
.section-2 .dt-table .tech-table thead th:nth-child(-n + 4),
.section-2 .defect-table .tech-table thead th:nth-child(-n + 3) {
  background: linear-gradient(180deg, rgba(14, 61, 99, 0.98), rgba(7, 42, 74, 0.98));
}

/* 固定工序与汇总列，时间列单独承担横向浏览，避免长时间轴遮住左侧关键信息。 */

.section-2 .beat-table .tech-table th:nth-child(-n + 4),
.section-2 .beat-table .tech-table td:nth-child(-n + 4),
.section-2 .dt-table .tech-table th:nth-child(-n + 4),
.section-2 .dt-table .tech-table td:nth-child(-n + 4),
.section-2 .defect-table .tech-table th:nth-child(-n + 3),
.section-2 .defect-table .tech-table td:nth-child(-n + 3) {
  position: sticky;
  white-space: nowrap;
}

.section-2 .beat-table .tech-table th:nth-child(-n + 4),
.section-2 .dt-table .tech-table th:nth-child(-n + 4),
.section-2 .defect-table .tech-table th:nth-child(-n + 3) {
  z-index: 6;
}

.section-2 .beat-table .tech-table td:nth-child(-n + 4),
.section-2 .dt-table .tech-table td:nth-child(-n + 4),
.section-2 .defect-table .tech-table td:nth-child(-n + 3) {
  z-index: 4;
}

.section-2 .beat-table .tech-table th:nth-child(1),
.section-2 .beat-table .tech-table td:nth-child(1),
.section-2 .dt-table .tech-table th:nth-child(1),
.section-2 .dt-table .tech-table td:nth-child(1),
.section-2 .defect-table .tech-table th:nth-child(1),
.section-2 .defect-table .tech-table td:nth-child(1) {
  left: var(--detail-frozen-col-1-left);
}

.section-2 .beat-table .tech-table th:nth-child(2),
.section-2 .beat-table .tech-table td:nth-child(2),
.section-2 .dt-table .tech-table th:nth-child(2),
.section-2 .dt-table .tech-table td:nth-child(2),
.section-2 .defect-table .tech-table th:nth-child(2),
.section-2 .defect-table .tech-table td:nth-child(2) {
  left: var(--detail-frozen-col-2-left);
}

.section-2 .beat-table .tech-table th:nth-child(3),
.section-2 .beat-table .tech-table td:nth-child(3),
.section-2 .dt-table .tech-table th:nth-child(3),
.section-2 .dt-table .tech-table td:nth-child(3),
.section-2 .defect-table .tech-table th:nth-child(3),
.section-2 .defect-table .tech-table td:nth-child(3) {
  left: var(--detail-frozen-col-3-left);
}

.section-2 .beat-table .tech-table th:nth-child(4),
.section-2 .beat-table .tech-table td:nth-child(4),
.section-2 .dt-table .tech-table th:nth-child(4),
.section-2 .dt-table .tech-table td:nth-child(4) {
  left: var(--detail-frozen-col-4-left);
}

.section-2 .defect-table .tech-table td:nth-child(2) {
  z-index: 5;
}

.section-2 .defect-table .tech-table td:nth-child(3) {
  z-index: 6;
}

.section-2 .defect-table .tech-table thead th:nth-child(2) {
  z-index: 7;
}

.section-2 .defect-table .tech-table thead th:nth-child(3) {
  z-index: 8;
}

.section-2 .beat-table .tech-table th:nth-child(4),
.section-2 .beat-table .tech-table td:nth-child(4),
.section-2 .dt-table .tech-table th:nth-child(4),
.section-2 .dt-table .tech-table td:nth-child(4),
.section-2 .defect-table .tech-table th:nth-child(3),
.section-2 .defect-table .tech-table td:nth-child(3) {
  box-shadow: 3px 0 6px rgba(1, 10, 25, 0.56);
}

/* 零缺陷阈值颜色：颜色值与惠州/南昌业务规则保持一致。 */
.section-2 .tech-table tbody td.threshold-cell-red,
.section-2 .tech-table tbody td.threshold-cell-orange,
.section-2 .tech-table tbody td.threshold-cell-dark-red,
.section-2 .tech-table tbody td.threshold-cell-dark-green {
  color: #ffffff !important;
}

.section-2 .tech-table tbody td.threshold-cell-red {
  background-color: rgb(254 0 0) !important;
}

.section-2 .tech-table tbody td.threshold-cell-dark-red {
  background-color: rgb(178 53 49) !important;
}

.section-2 .tech-table tbody td.threshold-cell-orange {
  background-color: rgb(255 165 0) !important;
}

.section-2 .beat-table .tech-table tbody td.threshold-cell-dark-gray,
.section-2 .dt-table .tech-table tbody td.threshold-cell-dark-gray {
  color: #ffffff !important;
  background-color: rgb(171 171 171) !important;
}

/* 同一时段所有展示工序良品数为 0 → 灰；整行合计为 0 使用上方深灰。 */
.section-2 .tech-table tbody td.threshold-cell-gray {
  color: #ffffff !important;
  background-color: rgb(217 217 217) !important;
}

.section-2 .tech-table tbody td.threshold-cell-dark-green {
  color: #ffffff !important;
  background-color: rgb(35 148 92) !important;
}

.section-2 .tech-table tbody td.threshold-cell-green {
  color: #ffffff !important;
  background-color: rgb(0 174 96) !important;
}

.section-2 .tech-table tbody td.threshold-cell-transparent {
  color: var(--text-primary) !important;
  background: transparent !important;
}

/* 0929 G1：三张明细表的汇总达成率（节拍达成率 / DT% / FTY）三档底色。
   选择器特异性对齐上方 nth-child 冻结列规则 (0,4,2)，且声明在其后，故能覆盖渐变底。 */
.section-2 .beat-table .tech-table tbody td.trio-light-gray,
.section-2 .dt-table .tech-table tbody td.trio-light-gray,
.section-2 .defect-table .tech-table tbody td.trio-light-gray {
  color: #1e293b !important;
  /* 用 background 简写而不是 background-color：冻结列规则用的是
     `background: linear-gradient(...) !important`（background-image），
     只改 background-color 压不住渐变，三档底色会不可见（0929 G1 审计 FAIL）。 */
  background: #BFC3C9 !important;
}

.section-2 .beat-table .tech-table tbody td.trio-dark-gray,
.section-2 .dt-table .tech-table tbody td.trio-dark-gray,
.section-2 .defect-table .tech-table tbody td.trio-dark-gray {
  color: #ffffff !important;
  background: rgb(171 171 171) !important;
}

.section-2 .beat-table .tech-table tbody td.trio-green,
.section-2 .dt-table .tech-table tbody td.trio-green,
.section-2 .defect-table .tech-table tbody td.trio-green {
  color: #ffffff !important;
  background: rgb(0 174 96) !important;
}

/* 2K 画布（2560×1440）固定布局 token；缩放由 Portal/ScreenLayout 统一处理。 */
.dashboard-container {
  --detail-frozen-col-1-width: 144px;
  --detail-frozen-col-2-width: 92px;
  --detail-frozen-col-3-width: 92px;
  --detail-frozen-col-4-width: 108px;
  --detail-frozen-col-3-defect-width: calc(var(--detail-frozen-col-3-width) + var(--detail-frozen-col-4-width));
  --detail-frozen-col-1-left: 0px;
  --detail-frozen-col-2-left: var(--detail-frozen-col-1-width);
  --detail-frozen-col-3-left: calc(var(--detail-frozen-col-1-width) + var(--detail-frozen-col-2-width));
  --detail-frozen-col-4-left: calc(var(--detail-frozen-col-3-left) + var(--detail-frozen-col-3-width));
  --detail-frozen-cols-width: calc(
    var(--detail-frozen-col-1-width) +
    var(--detail-frozen-col-2-width) +
    var(--detail-frozen-col-3-width) +
    var(--detail-frozen-col-4-width)
  );
  --zd-upper-pane-ratio: 50%;
  --zd-detail-pane-ratio: 50%;
  --zd-section1-top-max: 228px;
  --zd-shift-metrics-height: 128px;
  --zd-detail-card-chrome: 42px;
  --section-2-min-block: calc(
    (var(--zd-detail-card-chrome) + var(--detail-row-height) * 5) * 3 +
    var(--space-md) * 2
  );
  --detail-row-height: 28px;
  --detail-font-size: 16px;
  --time-column-width: 56px;
  --zd-kpi-label-size: 15px;
  --zd-kpi-value-size: 21px;
  --zd-kpi-unit-size: 13px;
  --zd-shift-label-size: 15px;
  --zd-shift-value-size: 23px;
  --zd-shift-value-size-narrow: 19px;
  --zd-shift-unit-size: 13px;
  --zd-overview-label-size: 15px;
  --zd-overview-value-size: 21px;
  --zd-overview-unit-size: 12px;
  --zd-metric-label-size: 11px;
  --zd-metric-value-size: 14px;
  --zd-metric-unit-size: 10px;
  --zd-metric-value-size-split: 13px;
}

.dashboard-container[data-layout-tier='tight'] {
  --zd-section1-top-max: 160px;
  --zd-shift-metrics-height: 104px;
  --detail-row-height: 24px;
  --detail-font-size: 14px;
  --time-column-width: 54px;
  --zd-kpi-label-size: 14px;
  --zd-kpi-value-size: 19px;
  --zd-kpi-unit-size: 12px;
  --zd-shift-label-size: 14px;
  --zd-shift-value-size: 20px;
  --zd-shift-value-size-narrow: 17px;
  --zd-shift-unit-size: 12px;
  --zd-overview-label-size: 14px;
  --zd-overview-value-size: 19px;
  --zd-overview-unit-size: 11px;
}

.dashboard-container[data-layout-tier='tight'] .shift-metrics-grid {
  grid-template-rows: repeat(2, minmax(44px, auto));
  gap: 4px;
  min-height: 84px;
}

.dashboard-container[data-layout-tier='tight'] .shift-metric-cell {
  min-height: 44px;
  padding: 4px 5px;
  row-gap: 4px;
}

.dashboard-container[data-layout-tier='tight'] .shift-metric-cell__label {
  -webkit-line-clamp: 2;
  line-height: 1.1;
}

.dashboard-container[data-layout-tier='tight'] .kpi-grid {
  grid-template-rows: repeat(2, minmax(0, 1fr));
  gap: 4px;
}

.dashboard-container[data-layout-tier='tight'] .kpi-grid :deep(.dashboard-metric-cell) {
  min-height: 46px;
  padding: 4px 6px;
}

.dashboard-container[data-layout-tier='tight'] .kpi-grid :deep(.dashboard-metric-cell__content) {
  gap: 6px;
}

.dashboard-container[data-layout-tier='tight'] .kpi-grid :deep(.dashboard-metric-cell__label) {
  max-width: 58%;
  line-height: 1.15;
}

.dashboard-container[data-layout-tier='tight'] .overview-metrics-grid {
  grid-template-rows: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.dashboard-container[data-layout-tier='tight'] .overview-metric-card {
  min-height: 46px;
  column-gap: 4px;
  padding: 5px 7px;
}

.dashboard-container[data-layout-tier='spacious'] {
  --zd-section1-top-max: 300px;
  --zd-shift-metrics-height: 168px;
  --zd-shift-label-size: 16px;
  --zd-shift-value-size: 25px;
  --zd-shift-value-size-narrow: 21px;
  --zd-shift-unit-size: 14px;
  --zd-kpi-label-size: 16px;
  --zd-kpi-value-size: 23px;
  --zd-kpi-unit-size: 14px;
  --zd-overview-label-size: 16px;
  --zd-overview-value-size: 23px;
  --zd-overview-unit-size: 13px;
  --detail-row-height: 30px;
  /*
   * R66-2（用户口径「同类型字体统一 + 空间允许时尽可能大」）：
   * 改前表头 17 / 正文 19，同类文本两个号 —— 统一到较大的那一档。
   * R66-3：用户要求「下方 3 个表格也加大加粗，但要保证完整显示」→ 19 → 20px，
   * 并给正文加 600 字重（见 `.section-2 .tech-table tbody td`）。
   * ⚠️ 再往上加（21px+）在「工序名称」列与时段格里会开始贴边，故停在 20px。
   */
  --detail-font-size: 20px;
}

.dashboard-container .input-output-chart,
.dashboard-container .overview-metrics-panel,
.dashboard-container .statistics-table {
  min-height: 0;
}

.dashboard-container .main-content {
  flex: 1 1 0 !important;
  min-height: 0 !important;
  height: 100% !important;
  display: grid !important;
  /*
   * R66-2：上段 = 内容高（KPI 带令牌 + 本段带令牌），表格区 = 剩余全部。
   * ⚠️ 本板**真正生效**的是这一层（带 `!important`）；前面同名规则改了不生效（本次踩过第二次）。
   * ⚠️ 必须 `align-content: start`：否则 grid 会把剩余空间摊给 auto 行，上段被拉伸、
   *    本段带省下的高度落不到表格上（实测上段 535 而不是内容高 506）。
   */
  grid-template-rows: auto minmax(0, 1fr) !important;
  align-content: start !important;
  overflow: hidden !important;
  container-type: size !important;
  container-name: zd-main !important;
}

.dashboard-container .main-content-upper {
  min-height: 0 !important;
  overflow: hidden !important;
  display: flex !important;
  flex-direction: column !important;
  gap: 8px !important;
}

.dashboard-container .main-content-upper > .section-1-chart-row {
  /*
   * R66-2：KPI 带 + 本段带的高度由两个既有令牌定死（300 / 168，本段带 = 蓝图 `.section-1-bottom`
   * 的 104px × 1.55），上段因此是**内容高**，省下的高度全部落到下方 3 张表。
   * ⚠️ 改前是 `flex: 1 1 0`（撑满上段）—— 上段又是 `auto` 行时会互相拉扯，
   *    实测上段被撑到 535（内容只有 508），本段带省下的 27px 落不到表格上。
   */
  flex: 0 0 auto !important;
  height: calc(
    var(--zd-section1-top-max, 300px) + var(--zd-shift-metrics-height, 168px) + var(--space-md, 8px)
  ) !important;
  min-height: 0 !important;
  overflow: hidden !important;
}

.dashboard-container .section-1--stacked {
  display: contents !important;
}

.dashboard-container .section-1-chart-row {
  display: grid !important;
  /*
   * R66（对齐原型）：列比例 = 蓝图 `.section-1-top` 的 0.85 / 1.5 / 1.1；
   * 行比例 = 原型「KPI 带 : 本段带 ≈ 258 : 180」→ 1.43 : 1。
   * ⚠️ 这里带 `!important`，是本板**真正生效**的一层（前面的同名规则都会被它压住），
   *    改比例必须改这里。
   */
  grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.5fr) minmax(0, 1.1fr) !important;
  /*
   * R66-2：高度改由既有令牌给出（spacious 档 `--zd-section1-top-max: 300px` /
   * `--zd-shift-metrics-height: 168px`，后者 = 蓝图 `.section-1-bottom { flex: 0 0 104px }` × 1.55）。
   * 改前是 `1.43fr : 1fr`（实测 291 : 204）—— 本段带比原型高 43px。
   * `minmax(0, …)` 保证窄屏时能往下压；`align-content: start` 让两个轨道不拉伸。
   */
  grid-template-rows:
    minmax(0, var(--zd-section1-top-max, 300px))
    minmax(0, var(--zd-shift-metrics-height, 168px)) !important;
  align-content: start !important;
  /* R66-3：上段与中部（本段带）的行距收紧（原 8px）。 */
  row-gap: var(--zd-upper-band-gap, 4px) !important;
}

.dashboard-container .section-1-chart-row .overview-metrics-panel {
  width: 100% !important;
  height: 100% !important;
  max-width: none !important;
  max-height: 100% !important;
  flex: none !important;
  justify-self: stretch !important;
}

.dashboard-container .section-1-chart-row .statistics-table {
  width: 100% !important;
  height: 100% !important;
  max-width: none !important;
  max-height: 100% !important;
  flex: none !important;
}

.dashboard-container .section-1-chart-row .section-1-bottom {
  grid-column: 1 / -1 !important;
  width: 100% !important;
  height: 100% !important;
  max-height: none !important;
  flex: none !important;
  min-height: 0 !important;
  overflow: hidden !important;
}

.dashboard-container .section-chart {
  grid-column: 3 !important;
  grid-row: 1 !important;
  flex: 0 0 auto !important;
  width: 100% !important;
  min-height: 0 !important;
  height: 100% !important;
  max-height: 100% !important;
  align-self: stretch !important;
  overflow: hidden !important;
}

.dashboard-container .section-chart .input-output-chart {
  flex: 1 1 auto !important;
  min-height: 0 !important;
  max-height: none !important;
  overflow: hidden !important;
}

.dashboard-container .section-chart .input-output-chart :deep(.dashboard-chart-frame),
.dashboard-container .section-chart .input-output-chart :deep(.dashboard-chart-frame__body) {
  max-height: none !important;
}

.dashboard-container .section-1-bottom {
  flex: 1 1 0 !important;
  min-height: 0 !important;
}

.dashboard-container .section-2 {
  min-height: 0 !important;
  height: 100% !important;
  max-height: none !important;
  overflow: hidden !important;
  display: grid !important;
  grid-template-columns: minmax(0, 1fr) !important;
  grid-template-rows: repeat(3, minmax(0, 1fr)) !important;
  align-items: stretch !important;
}

.dashboard-container .section-2 > .beat-table {
  height: auto !important;
  min-height: 0 !important;
  overflow: hidden !important;
  align-self: stretch !important;
}

.dashboard-container .section-2 > .dt-table {
  height: auto !important;
  min-height: 0 !important;
  overflow: hidden !important;
  align-self: stretch !important;
}

.dashboard-container .section-2 > .defect-table {
  height: auto !important;
  min-height: 0 !important;
  overflow: hidden !important;
  align-self: stretch !important;
}

.dashboard-container .section-2 > .tech-card {
  display: flex !important;
  flex-direction: column !important;
  height: auto !important;
  min-height: 0 !important;
  overflow: hidden !important;
  align-self: stretch !important;
}

.dashboard-container .section-2 > .tech-card .table-wrapper[data-detail-row-snap='managed'] {
  flex: 0 0 auto !important;
  flex-shrink: 0 !important;
  width: 100% !important;
  min-height: 0 !important;
  overflow-x: auto !important;
  scroll-snap-type: y mandatory !important;
  scroll-padding-top: var(--detail-table-scroll-padding-top, var(--detail-row-height)) !important;
}

.dashboard-container .section-2 > .tech-card .table-wrapper[data-detail-row-snap='managed'] tbody tr {
  scroll-snap-align: start !important;
  scroll-snap-stop: always;
}

</style>
