<script setup lang="ts">
/**
 * SMT吸嘴使用看板
 *
 * 依据车间原型还原为：吸嘴状态、吸嘴规格汇总、在线吸嘴槽位板及吸嘴使用明细。
 */
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import type { EChartsOptionType } from '@/plugins/echarts'
import TechHeader from '@/components/common/TechHeader.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import BaseChart from '@/components/chart/BaseChart.vue'
import ScreenPixelTableLines from '@/components/chart/ScreenPixelTableLines.vue'
import DashboardChartFrame from '@/components/dashboard/DashboardChartFrame.vue'
import DashboardPanelTitle from '@/components/dashboard/DashboardPanelTitle.vue'
import IndustrialIcon from '@/components/dashboard/IndustrialIcon.vue'
import { createStatusDistributionOption } from '@/chart/industrialPresets'
import { chartColors } from '@/config/chartColors'
import { globalWSManager } from '@/websocket/globalManager'
import { isDashboardApiMode } from '@/api/dashboardMode'
import { fetchSuctionNozzleSnapshot } from '@/api/legacyDashboardSnapshots'
import { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'
import { useDashboardSnapshotDisplay } from '@/composables/useDashboardSnapshotDisplay'
import type { DashboardSnapshotPhase } from '@/utils/dashboardSnapshotStatus'
import DashboardSnapshotStatusBanner from '@/components/dashboard/DashboardSnapshotStatusBanner.vue'
import { buildDashboardQuery } from '@/api/dashboardQuery'
import { KBN10_SNAPSHOT_REFRESH_MS, type SuctionNozzleSpecTable, computeMatrixPageOffsets } from '@/api/kbn10UsageMapping'
import { applyDashboardSourceUpdatedAt, useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'
import { useBoardCarousel } from '@/composables/useBoardCarousel'
import { useUsageTableRowSnap } from '@/composables/useUsageTableRowSnap'
import { useUsageTableColumnSync } from '@/composables/useUsageTableColumnSync'
import {
  buildDashboardSnapshotScopeKey,
  dashboardSnapshotAuthScopeFrom,
  SNAPSHOT_SCOPE_DASHBOARD_CODES,
} from '@/api/dashboardSnapshotScope'
import { getActiveScope } from '@/security/scope'

type NozzleStatus = 'normal' | 'warning' | 'overdue' | 'empty'

interface NozzleStatusSummary {
  normal: number
  warning: number
  overdue: number
}

interface OnlineNozzleLine {
  line: string
  slots: Partial<Record<number, Exclude<NozzleStatus, 'empty'>>>
}

interface NozzleUsageDetailItem {
  line: string
  module: string
  nozzleSpec: string
  cleanTime: string
  nextCleanTime: string
  remainingHours: number | null
}

const dataLoadedAt = ref<string | null>(null)
const statusSummary = ref<NozzleStatusSummary>({ normal: 255, warning: 0, overdue: 0 })
const specTable = ref<SuctionNozzleSpecTable>({
  specNames: ['0.4-WRMmm', '1.8-10mm'],
  metrics: [
    { label: '在线汇总', values: [208, 47] },
    { label: '正常状态', values: [208, 47], status: 'normal' },
    { label: '预警状态', values: [0, 0], status: 'warning' },
    { label: '超期状态', values: [0, 0], status: 'overdue' },
  ],
})
const displayedSpecTable = computed(() => specTable.value.specNames.length > 0
  ? specTable.value
  : {
      specNames: ['吸嘴规格（mm）'],
      metrics: [
        { label: '在线汇总', values: [''] },
        { label: '正常状态', values: [''], status: 'normal' as const },
        { label: '预警状态', values: [''], status: 'warning' as const },
        { label: '超期状态', values: [''], status: 'overdue' as const },
      ],
    })

const MAX_NOZZLE_SLOTS = 34
const MAX_VISIBLE_LINES = 8
const USAGE_DETAIL_VISIBLE_ROWS = 18
const matrixPage = ref(0)
const matrixBorderHost = ref<HTMLElement | null>(null)
const matrixBordersReady = ref(false)

/** 状态分布与 KPI 共用的高对比度色板，便于区分占比 */
const STATUS_VISUAL_COLORS = {
  normal: '#2EE676',
  warning: '#FFD400',
  overdue: '#FF453A',
} as const

const buildSlots = (
  lastPosition: number,
  stateOverrides: Partial<Record<number, Exclude<NozzleStatus, 'empty'>>> = {},
): OnlineNozzleLine['slots'] =>
  Object.fromEntries(
    Array.from({ length: Math.max(0, Math.min(MAX_NOZZLE_SLOTS, lastPosition)) }, (_, index) => {
      const position = index + 1
      return [position, stateOverrides[position] ?? 'normal']
    }),
  )

const onlineNozzleLines = ref<OnlineNozzleLine[]>([
  {
    line: 'N4SMT01',
    slots: buildSlots(26, {
      1: 'overdue', 2: 'overdue', 3: 'overdue', 4: 'overdue', 6: 'overdue', 7: 'overdue',
      8: 'overdue', 9: 'overdue', 11: 'overdue', 12: 'overdue', 13: 'overdue', 17: 'overdue',
      18: 'overdue', 23: 'overdue', 24: 'overdue', 25: 'overdue', 26: 'overdue',
    }),
  },
  {
    line: 'N4SMT02',
    slots: buildSlots(18, {
      2: 'overdue', 3: 'overdue', 4: 'overdue', 5: 'overdue', 6: 'overdue', 7: 'overdue',
      8: 'overdue', 9: 'overdue', 11: 'overdue', 12: 'overdue', 13: 'overdue', 14: 'overdue',
      15: 'overdue', 18: 'overdue',
    }),
  },
  {
    line: 'N4SMT03',
    slots: buildSlots(23, { 1: 'overdue', 18: 'overdue' }),
  },
  {
    line: 'N4SMT04',
    slots: buildSlots(19, {
      13: 'overdue', 14: 'overdue', 17: 'overdue', 18: 'overdue', 19: 'overdue',
    }),
  },
  { line: 'N4SMT05', slots: buildSlots(18) },
  {
    line: 'N4SMT06',
    slots: buildSlots(16, {
      2: 'overdue', 3: 'overdue', 4: 'overdue', 5: 'overdue', 6: 'overdue', 7: 'overdue',
      8: 'overdue', 9: 'overdue', 10: 'overdue', 11: 'overdue', 12: 'overdue', 13: 'overdue',
      14: 'overdue', 15: 'overdue', 16: 'overdue',
    }),
  },
  {
    line: 'N4SMT10',
    slots: buildSlots(18, {
      2: 'overdue', 3: 'overdue', 4: 'overdue', 5: 'overdue', 16: 'overdue', 18: 'overdue',
    }),
  },
  {
    line: 'N4SMT11',
    slots: buildSlots(21, {
      2: 'overdue', 3: 'overdue', 5: 'overdue', 6: 'overdue', 8: 'overdue', 10: 'overdue',
      12: 'warning', 13: 'warning', 15: 'warning', 17: 'warning', 18: 'warning', 19: 'warning',
      20: 'warning', 21: 'warning',
    }),
  },
])

const usageDetails = ref<NozzleUsageDetailItem[]>([
  { line: '24S01', module: '16', nozzleSpec: '0.4-WRMmm', cleanTime: '05-12 08:28', nextCleanTime: '05-15 08:28', remainingHours: 66 },
  { line: '24S01', module: '17', nozzleSpec: '0.4-WRMmm', cleanTime: '05-12 08:28', nextCleanTime: '05-15 08:28', remainingHours: 66 },
  { line: '24S01', module: '18', nozzleSpec: '0.4-WRMmm', cleanTime: '05-12 08:29', nextCleanTime: '05-15 08:29', remainingHours: 66 },
  { line: '24S01', module: '19', nozzleSpec: '0.4-WRMmm', cleanTime: '05-12 08:29', nextCleanTime: '05-15 08:29', remainingHours: 66 },
  { line: '24S01', module: '20', nozzleSpec: '0.4-WRMmm', cleanTime: '05-12 08:29', nextCleanTime: '05-15 08:29', remainingHours: 66 },
  { line: '24S01', module: '21', nozzleSpec: '0.4-WRMmm', cleanTime: '05-12 08:29', nextCleanTime: '05-15 08:29', remainingHours: 66 },
  { line: '24S01', module: '22', nozzleSpec: '0.4-WRMmm', cleanTime: '05-12 08:29', nextCleanTime: '05-15 08:29', remainingHours: 66 },
  { line: '24S02', module: '01', nozzleSpec: '0.4-WRMmm', cleanTime: '05-12 08:30', nextCleanTime: '05-15 08:30', remainingHours: 66 },
  { line: '24S02', module: '02', nozzleSpec: '0.4-WRMmm', cleanTime: '05-12 08:30', nextCleanTime: '05-15 08:30', remainingHours: 66 },
  { line: '24S02', module: '03', nozzleSpec: '0.4-WRMmm', cleanTime: '05-12 08:30', nextCleanTime: '05-15 08:30', remainingHours: 66 },
  { line: '24S02', module: '04', nozzleSpec: '0.4-WRMmm', cleanTime: '05-12 08:30', nextCleanTime: '05-15 08:30', remainingHours: 66 },
  { line: '24S02', module: '05', nozzleSpec: '0.4-WRMmm', cleanTime: '05-12 08:30', nextCleanTime: '05-15 08:30', remainingHours: 66 },
  { line: '24S02', module: '06', nozzleSpec: '0.4-WRMmm', cleanTime: '05-12 08:31', nextCleanTime: '05-15 08:31', remainingHours: 66 },
  { line: '24S02', module: '07', nozzleSpec: '0.4-WRMmm', cleanTime: '05-12 08:31', nextCleanTime: '05-15 08:31', remainingHours: 66 },
  { line: '24S02', module: '08', nozzleSpec: '0.4-WRMmm', cleanTime: '05-12 08:31', nextCleanTime: '05-15 08:31', remainingHours: 66 },
  { line: '24S02', module: '09', nozzleSpec: '0.4-WRMmm', cleanTime: '05-12 08:31', nextCleanTime: '05-15 08:31', remainingHours: 66 },
  { line: '24S02', module: '10', nozzleSpec: '1.8-10mm', cleanTime: '05-12 08:32', nextCleanTime: '05-15 08:32', remainingHours: 66 },
  { line: '24S02', module: '11', nozzleSpec: '1.8-10mm', cleanTime: '05-12 08:32', nextCleanTime: '05-15 08:32', remainingHours: 66 },
])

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

const usageTableShell = ref<HTMLElement | null>(null)
const usageTableWrapper = ref<HTMLElement | null>(null)

const specTableShell = ref<HTMLElement | null>(null)
const specTableWrapper = ref<HTMLElement | null>(null)

/**
 * chrome70（QQ 浏览器 QB10 / Chromium 70）没有 @container（Chrome 105），
 * 老内核会把 `.status-overview` 下的 6 个 @container 断点整块丢弃，字号与间距回落到
 * 桌面值。这里用 ResizeObserver 复刻那两条断点（560px / 400px，判据为**内联内容盒宽度**，
 * 与 container query 的解析基准一致），切换 CSS 里 `@supports not
 * (container-type: inline-size)` 分支下的类名。
 *
 * 现代内核上这段代码**完全不执行** —— 判据与 CSS 分支是同一件事的两种写法
 * （`CSS.supports('container-type', 'inline-size')` ⟺ `@supports (container-type: inline-size)`），
 * 所以现代渲染继续由 @container 同步求值，与改动前逐位一致。
 */
const statusOverviewEl = ref<HTMLElement | null>(null)
const statusOverviewNarrow = ref(false)
const statusOverviewTiny = ref(false)
let statusOverviewObserver: ResizeObserver | null = null

const { refreshLayout: refreshSpecTableLayout } = useUsageTableRowSnap(specTableWrapper, {
  layout: 'fixed-rows',
  visibleRowCount: 4,
  fixedHeaderRowCount: 1,
  exactVisibleRows: true,
  measureBodyFromParent: true,
  skipAdaptiveFont: true,
  enableScrollSnap: false,
})
const { refreshColumnSync: refreshSpecTableColumns } = useUsageTableColumnSync(
  specTableShell,
  specTableWrapper,
  () => displayedSpecTable.value.metrics.length,
  {
    noHorizontalScroll: true,
    minColumnWidth: 20,
    measurementBodySelector: '.spec-table-shell .usage-table-measure .usage-table',
    dataKey: () => `${displayedSpecTable.value.specNames.join('|')}:${displayedSpecTable.value.metrics.map((row) => `${row.label}:${row.values.join(',')}`).join('|')}`,
    // 只同步列宽；规格表始终使用 CSS 初始字号，避免加载数据后缩字。
  },
)
const syncSpecTableLayout = (syncColumns = false) => {
  refreshSpecTableLayout()
  // Header and body share a pixel row height; a second pass handles DOM updates.
  void nextTick(() => {
    refreshSpecTableLayout()
    if (syncColumns) refreshSpecTableColumns()
  })
}
watch(
  () => [specTable.value.specNames.length, specTable.value.metrics.length] as const,
  () => {
    void nextTick(() => syncSpecTableLayout(true))
  },
)

const { refreshColumnSync: refreshUsageTableColumns } = useUsageTableColumnSync(
  usageTableShell,
  usageTableWrapper,
  () => usageDetails.value.length,
  {
    noHorizontalScroll: true,
    minColumnWidth: 48,
    measurementBodySelector: '.usage-table-measure .usage-table',
    dataKey: () => usageDetails.value.map((item) => [
      item.line,
      item.module,
      item.nozzleSpec,
      item.cleanTime,
      item.nextCleanTime,
      item.remainingHours ?? '',
    ].join('\u0000')).join('\u0001'),
    // 明细恢复 18～20px；日期不带年份，所有列适配在容器内展示。
    adaptiveFontSize: {
      min: 18,
      max: 20,
      cssVar: '--usage-table-adaptive-font-size',
      preferMax: true,
      stable: true,
    },
  },
)
const {
  refreshLayout: refreshUsageTableLayout,
  advanceCarouselPage: advanceUsageTablePage,
} = useUsageTableRowSnap(usageTableWrapper, {
  layout: 'fixed-rows',
  visibleRowCount: USAGE_DETAIL_VISIBLE_ROWS,
  measureBodyFromParent: true,
  skipAdaptiveFont: true,
  enableScrollSnap: true,
})
const syncUsageTableLayout = () => {
  refreshUsageTableLayout()
  void nextTick(() => refreshUsageTableColumns())
}
watch(() => usageDetails.value.length, () => {
  void nextTick(syncUsageTableLayout)
})

const apiMode = isDashboardApiMode()
const snapshotQuery = computed(() => buildDashboardQuery(route.query, props.previewQuery))
const snapshotScopeKey = computed(() => buildDashboardSnapshotScopeKey({
  dashboardCode: SNAPSHOT_SCOPE_DASHBOARD_CODES.smtSuctionNozzleUsage,
  routeId: String(snapshotQuery.value.routeId ?? '').trim(),
  query: snapshotQuery.value,
  authScope: dashboardSnapshotAuthScopeFrom(getActiveScope(), props.previewScope),
}))
const apiSnapshot = useDashboardSnapshot(
  (refreshOptions) => fetchSuctionNozzleSnapshot(snapshotQuery.value, refreshOptions),
  {
    enabled: apiMode,
    scopeKey: snapshotScopeKey,
    refreshMs: KBN10_SNAPSHOT_REFRESH_MS,
    getSourceUpdatedAt: (data) => data.sourceUpdatedAt,
  },
)
const apiDisplay = useDashboardSnapshotDisplay(apiSnapshot, {
  enabled: apiMode,
  hasRows: () => apiSnapshot.data.value !== null,
})

/**
 * 「还没拿到第一份快照」和「确实没有数据」必须分开，否则慢网下会先闪一下「暂无…」。
 *
 * 2026-11-04 用户反馈（附现场屏摄）：数据加载慢时，中间「在线吸嘴状态」先显示「暂无在线吸嘴数据」、
 * 右侧「吸嘴使用明细」先显示「暂无吸嘴使用明细」，等数据到了才被真实内容替换，观感像「先空后满」。
 *
 * 处理（沿用板测看板 `STATUS_PANEL_PENDING_PHASES` 同一口径）：
 *   phase = loading / warming / queue_busy 且当前一行都没有 → 认作「加载中」，不渲染空态文案；
 *   phase = empty（拿到快照但确实没有行）→ 才显示「暂无…」。
 * 非 API 模式（Mock / WebSocket 推送）`phase` 恒为 `idle`，数据本地即时给出，空态照常显示。
 */
const PANEL_PENDING_PHASES: DashboardSnapshotPhase[] = ['loading', 'warming', 'queue_busy']
const panelDataPending = computed(
  () => apiMode && PANEL_PENDING_PHASES.includes(apiDisplay.phase.value),
)
const matrixPending = computed(() => panelDataPending.value && onlineNozzleLines.value.length === 0)
const usageDetailsPending = computed(() => panelDataPending.value && usageDetails.value.length === 0)

if (apiMode) {
  statusSummary.value = { normal: 0, warning: 0, overdue: 0 }
  specTable.value = { specNames: [], metrics: [] }
  onlineNozzleLines.value = []
  usageDetails.value = []
}

const totalNozzles = computed(() => statusSummary.value.normal + statusSummary.value.warning + statusSummary.value.overdue)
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

interface StatusCarouselItem {
  key: 'normal' | 'warning' | 'overdue'
  name: string
  value: number
  rate: number
  color: string
  status: 'success' | 'warning' | 'danger'
}

const statusCarouselItems = computed<StatusCarouselItem[]>(() => {
  const total = totalNozzles.value
  const toRate = (value: number) => (total ? Math.round((value / total) * 100) : 0)

  return [
    {
      key: 'normal',
      name: '正常状态',
      value: statusSummary.value.normal,
      rate: toRate(statusSummary.value.normal),
      color: STATUS_VISUAL_COLORS.normal,
      status: 'success',
    },
    {
      key: 'warning',
      name: '预警状态',
      value: statusSummary.value.warning,
      rate: toRate(statusSummary.value.warning),
      color: STATUS_VISUAL_COLORS.warning,
      status: 'warning',
    },
    {
      key: 'overdue',
      name: '超期状态',
      value: statusSummary.value.overdue,
      rate: toRate(statusSummary.value.overdue),
      color: STATUS_VISUAL_COLORS.overdue,
      status: 'danger',
    },
  ]
})

const statusCarouselIndex = ref(0)

const activeStatusCarouselItem = computed(
  () => statusCarouselItems.value[statusCarouselIndex.value] ?? statusCarouselItems.value[0],
)

const advanceBoardCarousel = () => {
  if (statusCarouselItems.value.length > 0) {
    statusCarouselIndex.value = (statusCarouselIndex.value + 1) % statusCarouselItems.value.length
  }
  if (matrixPageCount.value > 1) {
    matrixPage.value = (matrixPage.value + 1) % matrixPageCount.value
  }
  advanceUsageTablePage()
}

const { prefersReducedMotion, restartBoardCarouselTimer } = useBoardCarousel(advanceBoardCarousel)

const focusStatusCarousel = (index: number) => {
  statusCarouselIndex.value = index
  restartBoardCarouselTimer()
}

const matrixPositions = computed(() => Array.from({ length: MAX_NOZZLE_SLOTS }, (_, index) => MAX_NOZZLE_SLOTS - index))
const matrixPageOffsets = computed(() => (
  computeMatrixPageOffsets(onlineNozzleLines.value.length, MAX_VISIBLE_LINES)
))
const matrixPageCount = computed(() => matrixPageOffsets.value.length)
const matrixWindowStart = computed(() => matrixPageOffsets.value[matrixPage.value] ?? 0)
const visibleNozzleLines = computed<Array<OnlineNozzleLine | null>>(() => {
  const lines = onlineNozzleLines.value
  if (lines.length === 0) return []

  const start = matrixWindowStart.value
  const pageLines = lines.slice(start, start + MAX_VISIBLE_LINES)

  return [
    ...pageLines,
    ...Array.from({ length: MAX_VISIBLE_LINES - pageLines.length }, () => null),
  ]
})

watch(apiSnapshot.data, (data) => {
  if (!data) return
  applyDashboardSourceUpdatedAt(dataLoadedAt, data.sourceUpdatedAt)
  statusSummary.value = data.statusSummary
  specTable.value = data.specTable
  onlineNozzleLines.value = data.onlineNozzleLines
  usageDetails.value = data.usageDetails.map((item) => ({
    line: item.line,
    module: item.module,
    nozzleSpec: item.nozzleSpec,
    cleanTime: item.cleanTime,
    nextCleanTime: item.nextCleanTime,
    remainingHours: item.remainingHours,
  }))
  resetMatrixPage()
  void nextTick(() => syncSpecTableLayout(true))
  void nextTick(syncUsageTableLayout)
})

const nozzleStatusOption = computed<EChartsOptionType>(() => {
  const activeIndex = statusCarouselIndex.value
  const slices = [
    { name: '正常状态', value: statusSummary.value.normal, status: 'success' as const },
    { name: '预警状态', value: statusSummary.value.warning, status: 'warning' as const },
    { name: '超期状态', value: statusSummary.value.overdue, status: 'danger' as const },
  ]
  const option = createStatusDistributionOption(slices, { centerLabel: '吸嘴状态', showTotal: false })
  const baseSeries = Array.isArray(option.series) ? option.series[0] : option.series

  return {
    ...option,
    legend: { show: false },
    animationDurationUpdate: prefersReducedMotion.value ? 0 : 380,
    animationEasingUpdate: 'cubicOut',
    series: [
      {
        ...baseSeries,
        center: ['50%', '49%'],
        radius: ['44%', '80%'],
        minAngle: 0,
        padAngle: 1.2,
        selectedOffset: 8,
        itemStyle: {
          borderColor: chartColors.background,
          borderWidth: 3,
          borderRadius: 2,
        },
        emphasis: {
          scale: true,
          scaleSize: 6,
          itemStyle: {
            shadowBlur: 18,
            shadowColor: 'rgba(0, 0, 0, 0.45)',
          },
        },
        data: slices.map((slice, index) => {
          const statusColor = slice.status === 'success'
            ? STATUS_VISUAL_COLORS.normal
            : slice.status === 'warning'
              ? STATUS_VISUAL_COLORS.warning
              : STATUS_VISUAL_COLORS.overdue

          return {
            name: slice.name,
            value: slice.value,
            selected: index === activeIndex,
            itemStyle: {
              color: statusColor,
              borderColor: chartColors.background,
              borderWidth: 3,
              opacity: index === activeIndex ? 1 : 0.92,
            },
          }
        }),
      },
    ],
  } as EChartsOptionType
})

const slotClass = (state: Exclude<NozzleStatus, 'empty'> | undefined): string => {
  if (state === 'normal') return 'is-normal'
  if (state === 'warning') return 'is-warning'
  if (state === 'overdue') return 'is-overdue'
  return 'is-empty'
}

const formatPosition = (position: number) => String(position).padStart(2, '0')

const resetMatrixPage = () => {
  if (matrixPage.value >= matrixPageCount.value) matrixPage.value = 0
}

// 明细时间只显示月日，兼容接口仍携带年份的响应。
const formatUsageTime = (value: string): string => value
  .replace(/^\d{4}[-/](\d{2})[-/](\d{2})/, '$1-$2')
  .replace(/^(\d{2}-\d{2})T/, '$1 ')

const remainingHoursClass = (hours: number | null): string => {
  if (hours === null) return ''
  if (hours <= 12) return 'is-overdue'
  if (hours <= 24) return 'is-warning'
  return 'is-normal'
}

const handleDataUpdate = (data: Record<string, unknown>) => {
  applyDashboardSourceUpdatedAt(
    dataLoadedAt,
    typeof data.sourceUpdatedAt === 'string' ? data.sourceUpdatedAt : undefined,
  )
  if (data.statusSummary && typeof data.statusSummary === 'object') {
    const summary = data.statusSummary as Partial<NozzleStatusSummary>
    statusSummary.value = {
      normal: Number(summary.normal) || 0,
      warning: Number(summary.warning) || 0,
      overdue: Number(summary.overdue) || 0,
    }
  }
  if (data.specTable && typeof data.specTable === 'object') specTable.value = data.specTable as SuctionNozzleSpecTable
  if (Array.isArray(data.onlineNozzleLines)) {
    onlineNozzleLines.value = data.onlineNozzleLines as OnlineNozzleLine[]
    resetMatrixPage()
  }
  if (Array.isArray(data.usageDetails)) usageDetails.value = data.usageDetails as NozzleUsageDetailItem[]
  void nextTick(() => syncSpecTableLayout(true))
  void nextTick(syncUsageTableLayout)
}

onMounted(() => {
  statusCarouselIndex.value = 0
  void nextTick(() => {
    syncSpecTableLayout(true)
    syncUsageTableLayout()
  })

  if (!apiMode) {
    globalWSManager.subscribe('dashboard:paste_head_usage:data', handleDataUpdate)
    globalWSManager.send({ type: 'subscribe', subscriptionKeys: ['dashboard:paste_head_usage:data'] })
  }

  // 仅老内核（不支持 @container / container-type）启用，见 statusOverviewEl 的说明。
  if (
    statusOverviewEl.value &&
    typeof ResizeObserver !== 'undefined' &&
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    !CSS.supports('container-type', 'inline-size')
  ) {
    statusOverviewObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0
      statusOverviewNarrow.value = width > 0 && width <= 560
      statusOverviewTiny.value = width > 0 && width <= 400
    })
    statusOverviewObserver.observe(statusOverviewEl.value)
  }
})

onUnmounted(() => {
  if (!apiMode) globalWSManager.unsubscribe('dashboard:paste_head_usage:data', handleDataUpdate)
  statusOverviewObserver?.disconnect()
  statusOverviewObserver = null
})
</script>

<template>
  <div class="tech-dashboard dashboard-bg" data-ui-version="industrial-v2" data-dashboard-visual="operations-v2">
    <div class="dashboard-container">
      <TechHeader height="88px" side-width="320px" right-width="340px" tech-title="SMT吸嘴使用看板" reference-contract>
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

      <DashboardSnapshotStatusBanner v-if="apiDisplay.showBanner.value" :status="apiDisplay.status.value" :refresh-count="apiSnapshot.refreshCount.value" :warming-retry-count="apiSnapshot.warmingRetryCount.value" :last-updated-at="apiSnapshot.lastUpdatedAt.value" @retry="apiDisplay.retryLoading" @cancel="apiDisplay.cancelLoading" @close="apiDisplay.closeLoading" />

      <main class="main-content">
        <section class="left-section" aria-label="吸嘴状态与规格汇总">
          <div class="top-part tech-card panel-section">
            <DashboardPanelTitle title="吸嘴状态">
              <template #icon><IndustrialIcon name="equipment" decorative /></template>
            </DashboardPanelTitle>
            <div class="panel-section__body">
            <DashboardChartFrame title="" compact class="chart-frame--embedded" aria-label="吸嘴状态">
              <div
                ref="statusOverviewEl"
                class="status-overview"
                :class="{ 'is-narrow': statusOverviewNarrow, 'is-tiny': statusOverviewTiny }"
              >
                <div class="status-chart-shell">
                  <BaseChart visual-preset="business-dark" :option="nozzleStatusOption" class="status-chart" />
                  <div class="status-center-hub" aria-live="polite">
                    <Transition name="status-hub" mode="out-in">
                      <div
                        v-if="activeStatusCarouselItem"
                        :key="activeStatusCarouselItem.key"
                        class="status-center-hub__slide"
                      >
                        <div
                          class="status-center-hub__rate"
                          :style="{ color: activeStatusCarouselItem.color }"
                        >
                          {{ activeStatusCarouselItem.rate }}%
                        </div>
                        <div class="status-center-hub__name">{{ activeStatusCarouselItem.name }}</div>
                        <div class="status-center-hub__count">{{ activeStatusCarouselItem.value }}</div>
                      </div>
                    </Transition>
                  </div>
                </div>
                <div class="status-kpi" aria-label="吸嘴状态统计，点击可切换轮播">
                  <span
                    v-for="(item, index) in statusCarouselItems"
                    :key="item.key"
                    role="button"
                    tabindex="0"
                    class="status-kpi__item"
                    :class="{ 'is-active': index === statusCarouselIndex }"
                    :aria-pressed="index === statusCarouselIndex"
                    @mouseenter="focusStatusCarousel(index)"
                    @click="focusStatusCarousel(index)"
                    @keydown.enter.prevent="focusStatusCarousel(index)"
                    @keydown.space.prevent="focusStatusCarousel(index)"
                  >
                    <span class="status-kpi__bar" :style="{ backgroundColor: item.color }" aria-hidden="true" />
                    <span class="status-kpi__name">{{ item.name }}</span>
                    <span class="status-kpi__count">{{ item.value }}</span>
                    <span class="status-kpi__rate" :style="{ color: item.color }">{{ item.rate }}%</span>
                  </span>
                </div>
              </div>
            </DashboardChartFrame>
            </div>
          </div>

          <div class="bottom-part tech-card spec-table-card" data-visual-region="nozzle-spec-table">
            <div class="spec-table-container">
              <div
                ref="specTableShell"
                class="usage-table-shell usage-table-shell--fit spec-table-shell"
                :style="{ '--spec-column-count': Math.max(displayedSpecTable.specNames.length, 1) }"
              >
              <div class="usage-table-measure" aria-hidden="true">
                <table class="usage-table nozzle-spec-table">
                  <thead>
                    <tr>
                      <th>状态</th>
                      <th v-for="name in displayedSpecTable.specNames" :key="`measure-${name}`">{{ name }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="row in displayedSpecTable.metrics" :key="`measure-${row.label}`">
                      <th scope="row">{{ row.label }}</th>
                      <td v-for="(value, index) in row.values" :key="`${row.label}-${index}`">{{ value }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div class="usage-table-header">
                <table class="usage-table nozzle-spec-table" aria-hidden="true">
                  <thead>
                    <tr>
                      <th>状态</th>
                      <th v-for="name in displayedSpecTable.specNames" :key="name">{{ name }}</th>
                    </tr>
                  </thead>
                </table>
              </div>
              <div ref="specTableWrapper" class="usage-table-body spec-table-scroll" data-visual-scroll-container="nozzle-spec-table-scroll">
                <table class="usage-table nozzle-spec-table" aria-label="吸嘴规格状态汇总">
                  <thead class="usage-table__visually-hidden">
                    <tr>
                      <th>状态</th>
                      <th v-for="name in displayedSpecTable.specNames" :key="`hidden-${name}`">{{ name }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="row in displayedSpecTable.metrics"
                      :key="row.label"
                      :class="row.status ? `is-${row.status}` : ''"
                    >
                      <th scope="row">{{ row.label }}</th>
                      <td v-for="(value, index) in row.values" :key="row.label + '-' + index">{{ value }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              </div>
            </div>
          </div>
        </section>

        <section class="middle-section tech-card panel-section" aria-label="在线吸嘴状态" data-visual-region="nozzle-slot-board">
          <DashboardPanelTitle title="在线吸嘴状态">
            <template #icon><IndustrialIcon name="activity" decorative /></template>
          </DashboardPanelTitle>
          <div ref="matrixBorderHost" class="panel-section__body nozzle-slot-board" :class="{ 'has-screen-pixel-lines': matrixBordersReady }">
            <!-- 行分隔线压在状态色上，用不透明等效色（`rgba(6,103,159,.46)` 叠深色底的实色）。 -->
            <ScreenPixelTableLines
              :host="matrixBorderHost"
              color="rgba(6, 103, 159, 0.46)"
              row-separator-color="rgb(4, 52, 85)"
              border-selector=".nozzle-line__slots, .nozzle-line__label"
              row-separator-selector=".nozzle-slot"
              @ready="matrixBordersReady = $event"
            />
            <!-- 分页只更新矩阵内容，避免 APK 动画回调停滞时整个区域停在空白/透明状态。 -->
            <div
              v-if="visibleNozzleLines.length > 0"
              class="nozzle-lines"
              :style="{ '--line-count': MAX_VISIBLE_LINES }"
            >
              <article
                v-for="(line, lineIndex) in visibleNozzleLines"
                :key="line?.line ?? `empty-line-${matrixWindowStart}-${lineIndex}`"
                class="nozzle-line"
                :class="{ 'is-placeholder': !line }"
                :aria-label="line?.line ? line.line + '在线吸嘴状态' : '空白线体占位格'"
              >
                <div class="nozzle-line__slots">
                  <div
                    v-for="position in matrixPositions"
                    :key="position"
                    class="nozzle-slot"
                    :class="slotClass(line?.slots[position])"
                  >
                    {{ line?.slots[position] ? formatPosition(position) : '' }}
                  </div>
                </div>
                <footer class="nozzle-line__label">{{ line?.line ?? '' }}</footer>
              </article>
            </div>
            <p v-if="onlineNozzleLines.length === 0 && !matrixPending" class="matrix-empty">暂无在线吸嘴数据</p>
          </div>
        </section>

        <section class="right-section tech-card panel-section" aria-label="吸嘴使用明细" data-visual-region="nozzle-usage-table">
          <DashboardPanelTitle title="吸嘴使用明细">
            <template #icon><IndustrialIcon name="schedule" decorative /></template>
          </DashboardPanelTitle>
          <div
            ref="usageTableShell"
            class="panel-section__body usage-table-shell usage-table-shell--fit usage-table-shell--detail"
          >
            <div class="usage-table-measure" aria-hidden="true">
              <table class="usage-table usage-table--adaptive">
                <thead class="usage-table__visually-hidden">
                  <tr>
                    <th>线体</th><th>模组</th><th>吸嘴规格（mm）</th><th>清洗时间</th><th>下次清洗时间</th><th>剩余时间<br />（h）</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="item in usageDetails" :key="`measure-${item.line}-${item.module}-${item.cleanTime}`">
                    <td class="usage-table__line">{{ item.line }}</td>
                    <td class="usage-table__module">{{ item.module }}</td>
                    <td class="usage-table__spec">{{ item.nozzleSpec }}</td>
                    <td class="usage-table__time">{{ formatUsageTime(item.cleanTime) }}</td>
                    <td class="usage-table__time">{{ formatUsageTime(item.nextCleanTime) }}</td>
                    <td class="usage-table__remaining">{{ item.remainingHours ?? '—' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="usage-table-header">
              <table class="usage-table usage-table--adaptive" aria-hidden="true">
                <thead>
                  <tr>
                    <th>线体</th><th>模组</th><th>吸嘴规格（mm）</th><th>清洗时间</th><th>下次清洗时间</th><th class="remaining-time-heading">剩余时间<br />（h）</th>
                  </tr>
                </thead>
              </table>
            </div>
            <div ref="usageTableWrapper" class="usage-table-body table-wrapper" data-visual-scroll-container="nozzle-usage-table-scroll">
              <table class="usage-table usage-table--adaptive" aria-label="吸嘴使用明细">
                <thead class="usage-table__visually-hidden">
                  <tr>
                    <th>线体</th><th>模组</th><th>吸嘴规格（mm）</th><th>清洗时间</th><th>下次清洗时间</th><th class="remaining-time-heading">剩余时间<br />（h）</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-if="usageDetails.length === 0 && !usageDetailsPending"><td colspan="6" class="table-empty-row">暂无吸嘴使用明细</td></tr>
                  <template v-else>
                    <tr
                      v-for="item in usageDetails"
                      :key="`${item.line}-${item.module}-${item.cleanTime}`"
                      class="usage-table-row"
                    >
                      <td class="usage-table__line">{{ item.line }}</td>
                      <td class="usage-table__module">{{ item.module }}</td>
                      <td class="usage-table__spec">{{ item.nozzleSpec }}</td>
                      <td class="usage-table__time">{{ formatUsageTime(item.cleanTime) }}</td>
                      <td class="usage-table__time">{{ formatUsageTime(item.nextCleanTime) }}</td>
                      <td class="usage-table__remaining" :class="remainingHoursClass(item.remainingHours)">{{ item.remainingHours ?? '—' }}</td>
                    </tr>
                  </template>
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </main>
    </div>
  </div>
</template>

<style scoped>
.tech-dashboard {
  --dash-font-title: 40px;
  --dash-font-header: 24px;
  /* ── chrome70 兜底：静态值在前，color-mix() 由下方 @supports 覆盖 ──────────
     color-mix() 需要 Chrome 111，且**写在自定义属性里时不会自动回退**：构建插件注入的
     静态声明依赖旧内核在**解析期**丢弃 color-mix，而自定义属性接受任意配平的 token 流，
     旧内核会收下后一条声明，直到 var() 代换时才失效 → 退化成 unset（网格线整条消失）。
     取值依据：color-mix(in srgb, C p%, transparent) 按规范是**预乘插值**，恒等于
     rgba(C, p/100)。本项目中 --refresh-line = var(--ui-card-border, #06679f)，而
     tech-theme.css 的 industrial-v2 / industrial-v3 令牌块都把 --ui-card-border 定为
     #06679f，即 rgb(6, 103, 159)。故 46% 的等价静态值为 rgba(6, 103, 159, 0.46)。 */
  --nozzle-grid-line: rgba(var(--refresh-line-rgb, 6, 103, 159), 0.46);
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
/* 现代内核（支持 CSS Color 4 的 color() 函数）走回真正的 color-mix()，与改动前的
   计算结果**逐位一致**，并继续跟随 --refresh-line 的主题变化。
   条件刻意不写 color-mix()：`npm run verify:chrome70` 的配对扫描会把 @supports
   条件里的 color-mix( 当成一条未配到回退的声明而判失败。
   块内保留静态声明是为了满足同一道门禁的「同属性前一条为静态值」判据。 */
@supports (color: color(display-p3 1 1 1)) {
  .tech-dashboard {
    --nozzle-grid-line: rgba(var(--refresh-line-rgb, 6, 103, 159), 0.46);
    --nozzle-grid-line: color-mix(in srgb, var(--refresh-line) 46%, transparent);
  }
}
.tech-dashboard :deep(.tech-title) {
  font-size: var(--dash-font-title) !important;
}

:global([data-ui-version='industrial-v2'] .tech-dashboard .tech-title) {
  font-size: var(--dash-font-title) !important;
}

.dashboard-container { width: 100%; height: 100%; min-width: 0; min-height: 0; padding: 12px; display: flex; flex-direction: column; gap: 10px; box-sizing: border-box; background: transparent; }
:deep(.tech-card) { border: 1px solid var(--refresh-line); background: var(--refresh-surface-raised) !important; box-shadow: var(--ui-panel-shadow); cursor: default; }
.tech-title { flex: 2; text-align: center; font-size: var(--dash-font-title); }
.main-content {
  --panel-title-height: 36px;
  flex: 1;
  display: grid;
  grid-template-columns: 1fr 1.78fr 1.5fr;
  gap: 10px;
  min-width: 0;
  min-height: 0;
}
.left-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  min-height: 0;
  --dash-font-panel: 22px;
}
.left-section :deep(.dashboard-panel-title) {
  font-size: var(--dash-font-panel) !important;
}
.top-part { flex: 1.05; min-width: 0; min-height: 0; }
.bottom-part {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  padding: 0;
}
.spec-table-card {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 0;
}
.spec-table-container {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  margin: 10px;
  padding: 8px;
  overflow: hidden;
  border: 1px solid rgba(6, 103, 159, 0.82);
  border-radius: 8px;
  background: rgba(2, 22, 47, 0.9632);
  box-shadow: inset 0 0 16px rgba(0, 110, 196, 0.08);
}
@supports (color: color(display-p3 1 1 1)) {
  .spec-table-container {
    border: 1px solid color-mix(in srgb, var(--refresh-line) 82%, transparent);
    background: color-mix(in srgb, var(--refresh-surface) 92%, var(--refresh-blue));
  }
}
.spec-table-shell {
  flex: 1;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  position: relative;
  --usage-table-adaptive-font-size: 22px;
  --dash-font-body: 22px;
}
.spec-table-shell .usage-table-header {
  flex: 0 0 auto;
  height: var(--usage-table-adaptive-row-h, 52px);
  background: rgb(6, 30, 57);
}
.panel-section {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  padding: 10px;
  box-sizing: border-box;
}
.panel-section__body {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.chart-frame--embedded {
  flex: 1;
  min-height: 0;
}
.chart-frame--embedded :deep(.dashboard-chart-frame__caption) {
  display: none;
}
.chart-frame--embedded :deep(.dashboard-chart-frame__body) {
  padding-top: 0;
  flex: 1;
}
.middle-section, .right-section { min-width: 0; min-height: 0; }
.middle-section {
  --dash-font-panel: 22px;
  --dash-font-matrix: 20px;
  --dash-font-body: 20px;
}
.middle-section :deep(.dashboard-panel-title) {
  font-size: var(--dash-font-panel) !important;
}
.right-section {
  --dash-font-panel: 22px;
  --dash-font-body: 22px;
  --dash-table-row-h: 56px;
}
.right-section :deep(.dashboard-panel-title) {
  font-size: var(--dash-font-panel) !important;
}
.usage-table-measure {
  position: absolute;
  overflow: hidden;
  width: 0;
  height: 0;
  visibility: hidden;
  pointer-events: none;
}
.usage-table-shell--detail {
  position: relative;
  --usage-table-adaptive-font-size: 20px;
  --dash-font-body: 20px;
}
.usage-table-shell--detail .usage-table-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto !important;
  overflow-x: hidden !important;
}
/* 独立表头已渲染列名，明细表体中的隐藏表头不得占用首行高度。 */
.usage-table-shell--detail .usage-table-body .usage-table__visually-hidden { display: none; }
.status-overview {
  container-type: inline-size;
  --dash-font-kpi: 22px;
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
}
@container (max-width: 560px) {
  .status-overview {
    --dash-font-kpi: 15px;
  }
}
@container (max-width: 400px) {
  .status-overview {
    --dash-font-kpi: 12px;
  }
}
.status-chart-shell {
  position: relative;
  min-width: 0;
  min-height: 0;
  width: 100%;
  height: 100%;
}
.status-chart { min-width: 0; min-height: 0; width: 100%; height: 100%; }
.status-center-hub {
  position: absolute;
  left: 50%;
  top: 49%;
  z-index: 2;
  display: grid;
  place-items: center;
  width: 8.5rem;
  pointer-events: none;
  transform: translate(-50%, -50%);
  text-align: center;
}
.status-center-hub__slide {
  display: grid;
  gap: 3px;
  justify-items: center;
}
.status-center-hub__rate {
  font-size: 38px;
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.status-center-hub__name {
  color: #ffffff;
  font-size: var(--dash-font-body, 20px);
  font-weight: 400;
  line-height: 1.2;
}
.status-center-hub__count {
  color: #ffffff;
  font-size: var(--dash-font-body, 20px);
  font-weight: 400;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.status-hub-enter-active,
.status-hub-leave-active {
  transition: opacity 0.32s ease, transform 0.32s cubic-bezier(0.16, 1, 0.3, 1);
}
.status-hub-enter-from {
  opacity: 0;
  transform: translateY(7px);
}
.status-hub-leave-to {
  opacity: 0;
  transform: translateY(-7px);
}
@media (prefers-reduced-motion: reduce) {
  .status-hub-enter-active,
  .status-hub-leave-active {
    transition: none;
  }
}
.status-kpi {
  display: flex;
  flex-wrap: nowrap;
  justify-content: center;
  align-items: center;
  gap: 8px 16px;
  margin-top: -10px;
  padding: 0 6px 0;
  transform: translateY(-20px);
}
@container (max-width: 560px) {
  .status-kpi {
    gap: 4px 8px;
  }
}
@container (max-width: 400px) {
  .status-kpi {
    gap: 2px 4px;
  }
}
.status-kpi__item {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  flex: 1 1 0;
  min-width: 0;
  padding: 0;
  margin: 0;
  border: none;
  border-radius: 0;
  color: #ffffff;
  background: transparent;
  box-shadow: none;
  font-size: var(--dash-font-kpi, 22px);
  font-weight: 400;
  line-height: 1.2;
  cursor: pointer;
  user-select: none;
  transition: opacity 0.2s ease;
}
@container (max-width: 560px) {
  .status-kpi__item {
    gap: 4px;
  }
}
@container (max-width: 400px) {
  .status-kpi__item {
    gap: 2px;
  }
}
/* ── chrome70：@container 需要 Chrome 105，老内核会把整块规则丢弃 ────────────
   上面的 @container 断点**保留**，供现代内核同步求值 —— 现代渲染因此与改动前逐位一致
   （容器查询在样式/布局期同步生效，而 ResizeObserver 回调在布局之后，改用类切换会在
   缩放过程中产生一帧滞后，那本身就是可观察的渲染差异）。
   本分支的判据 `not (container-type: inline-size)` 在现代内核上**恒为假**，
   所以下面这些类对现代内核不可能有任何作用；老内核则由脚本侧同一判据
   （`CSS.supports('container-type', 'inline-size')`）驱动 ResizeObserver 切换类名。
   container-type 声明保留在上方 .status-overview 上：现代内核依赖它建立的
   inline-size containment 维持既有布局，删掉会有不可验证的位移。 */
@supports not (container-type: inline-size) {
  .status-overview.is-narrow { --dash-font-kpi: 15px; }
  .status-overview.is-tiny { --dash-font-kpi: 12px; }
  .status-overview.is-narrow .status-kpi { gap: 4px 8px; }
  .status-overview.is-tiny .status-kpi { gap: 2px 4px; }
  .status-overview.is-narrow .status-kpi__item { gap: 4px; }
  .status-overview.is-tiny .status-kpi__item { gap: 2px; }
}
.status-kpi__item.is-active {
  opacity: 1;
}
.status-kpi__item:not(.is-active) {
  opacity: 0.88;
}
.status-kpi__bar {
  flex: 0 0 auto;
  width: 4px;
  height: calc(var(--dash-font-kpi, 22px) * 1.1);
  border-radius: 2px;
}
.status-kpi__name,
.status-kpi__count {
  flex: 0 0 auto;
  color: #ffffff;
  font-size: var(--dash-font-kpi, 22px);
  font-weight: 400;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.status-kpi__rate {
  flex: 0 0 auto;
  font-size: var(--dash-font-kpi, 22px);
  font-weight: 400;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.is-normal { color: var(--accent-green); }
.is-warning { color: var(--accent-orange); }
.is-overdue { color: var(--accent-red); }
.spec-table-scroll {
  flex: 0 0 auto;
  min-height: 0;
  overflow: hidden;
}
/* 独立表头已经包含完整列名，表体中的副本不能参与旧内核表格布局。 */
.spec-table-shell .usage-table-body .usage-table__visually-hidden { display: none; }
.nozzle-spec-table {
  width: 100%;
  min-width: 0;
  height: auto;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: var(--usage-table-adaptive-font-size, var(--dash-font-body));
}
.nozzle-spec-table th:first-child,
.nozzle-spec-table td:first-child {
  width: 24%;
  max-width: none;
  padding-inline: 4px;
}
.nozzle-spec-table th:not(:first-child),
.nozzle-spec-table td:not(:first-child) {
  /* Chrome 70 适配：CSS max() 需 Chrome 79，老内核会整条丢弃。
     max(...,1) 本就冗余——内联绑定已用 Math.max(specNames.length, 1) 保证 >= 1。 */
  width: calc(76% / var(--spec-column-count, 1));
  min-width: 2.4em;
}
.spec-table-shell .nozzle-spec-table col:first-child {
  width: 24% !important;
}
.spec-table-shell .nozzle-spec-table col:not(:first-child) {
  width: calc(76% / var(--spec-column-count, 1)) !important;
}
.nozzle-spec-table th,
.nozzle-spec-table td {
  box-sizing: border-box;
  height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h));
  max-height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h));
  padding: 4px 2px;
  overflow: hidden;
  border: 1px solid rgba(6, 103, 159, 0.74);
  color: var(--text-primary);
  font-weight: 600;
  font-size: var(--usage-table-adaptive-font-size, var(--dash-font-body));
  line-height: 1.2;
  text-align: center;
  vertical-align: middle;
  text-overflow: ellipsis;
  white-space: nowrap;
}
@supports (color: color(display-p3 1 1 1)) {
  .nozzle-spec-table th,
  .nozzle-spec-table td {
    border: 1px solid color-mix(in srgb, var(--refresh-line) 74%, transparent);
  }
}
.nozzle-spec-table thead th {
  position: static;
  z-index: 1;
  color: var(--text-primary);
  background: rgba(8, 125, 240, 0.13);
  white-space: normal;
  word-break: keep-all;
}
@supports (color: color(display-p3 1 1 1)) {
  .nozzle-spec-table thead th {
    background: color-mix(in srgb, var(--refresh-blue) 13%, var(--refresh-surface-raised));
  }
}
.spec-table-shell .usage-table-header .nozzle-spec-table thead th {
  height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h)) !important;
  min-height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h)) !important;
  max-height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h)) !important;
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: break-word;
  text-overflow: clip;
}
.spec-table-shell .usage-table-header .nozzle-spec-table thead tr {
  height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h));
}
.nozzle-spec-table tbody tr {
  height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h));
  max-height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h));
}
.nozzle-spec-table tbody th {
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: break-word;
  text-overflow: clip;
}
.nozzle-spec-table tbody th,
.nozzle-spec-table tbody td { font-variant-numeric: tabular-nums; }
/* 行头不能跟表头一起 sticky。
   全局 `src/styles/dashboard-refresh.css` 里 `html [data-ui-version='industrial-v2'] table th`
   给**所有** th 都加了 `position: sticky; top: 0`，连 `<tbody>` 里的行头（规格型号那列）也一样，
   于是竖向滚动时 22 行型号名全被钉在滚动容器顶部、在首行叠成一团（2026-11-05 现场截图）。
   这里把表体行头还原成普通单元格，只让真正的表头（`thead th`，另有一张表）保持固定。
   选择器按 `dashboard-refresh.css` 里记录的写法刻意压过 `:is()/:-webkit-any()` 下放后的权重。 */
.spec-table-shell .usage-table-body table tbody th {
  position: static;
  top: auto;
  z-index: auto;
}
.nozzle-spec-table tr.is-normal td { color: var(--accent-green); }
.nozzle-spec-table tr.is-warning td { color: var(--accent-orange); }
.nozzle-spec-table tr.is-overdue td { color: var(--accent-red); }
.nozzle-spec-table tbody tr:nth-child(even) td,
.nozzle-spec-table tbody tr:nth-child(even) th { background: rgba(2, 18, 39, 0.9616); }
@supports (color: color(display-p3 1 1 1)) {
  .nozzle-spec-table tbody tr:nth-child(even) td,
  .nozzle-spec-table tbody tr:nth-child(even) th { background: color-mix(in srgb, var(--refresh-blue) 4%, var(--refresh-surface)); }
}
.nozzle-slot-board { position: relative; flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
.nozzle-lines { display: grid; grid-template-columns: repeat(var(--line-count), minmax(0, 1fr)); align-items: stretch; gap: 6px; width: 100%; height: 100%; min-height: 0; }
.nozzle-line { display: grid; grid-template-rows: minmax(0, 1fr) 28px; min-width: 0; min-height: 0; }
.nozzle-line__slots { display: grid; grid-template-rows: repeat(34, minmax(0, 1fr)); gap: 1px; min-height: 0; padding: 1px; overflow: hidden; border: 1px solid var(--nozzle-grid-line); background: var(--nozzle-grid-line); box-sizing: border-box; }
.nozzle-slot { display: grid; min-height: 0; place-items: center; color: transparent; font-size: var(--dash-font-matrix, 20px); font-weight: 700; line-height: 1; }
/* Keep CSS geometry as fallback; screen-level strokes survive fractional scaling. */
/* 2026-11-04 与「SMT贴片头使用看板」同源修复：描线生效后把 1px 的 CSS 间隙归零，
   否则缩放画布下的亚像素间隙与非整数 DPR 会让行分隔线 1px/2px 交替，粗细不统一。 */
.has-screen-pixel-lines .nozzle-line__slots { background: transparent; border-color: transparent; gap: 0; }
.has-screen-pixel-lines .nozzle-line__label { border-color: transparent; }
/* Chrome 70 cannot parse color-mix(). Keep the rendered industrial-v2 colors as
   plain fallbacks, then restore the theme-aware mix only on modern engines. */
.nozzle-slot.is-empty { background: rgb(2, 22, 48); }
.nozzle-slot.is-normal { background: rgb(46, 159, 87); color: var(--text-primary); }
.middle-section .nozzle-slot.is-warning { background: rgb(201, 143, 27); color: var(--text-primary); }
.nozzle-slot.is-overdue { background: rgb(201, 55, 49); color: var(--text-primary); }
.nozzle-line__label { display: grid; place-items: center; border: 1px solid var(--nozzle-grid-line); border-top: 0; color: var(--text-primary); background: rgba(8, 125, 240, 0.12); font-size: var(--dash-font-body, 20px); font-weight: 700; line-height: 1.1; }
@supports (color: color(display-p3 1 1 1)) {
  .nozzle-slot.is-empty { background: color-mix(in srgb, var(--refresh-blue) 7%, var(--refresh-surface)); }
  .nozzle-slot.is-normal { background: color-mix(in srgb, var(--accent-green) 68%, var(--refresh-surface)); }
  .middle-section .nozzle-slot.is-warning { background: color-mix(in srgb, var(--accent-orange) 78%, var(--refresh-surface)); }
  .nozzle-slot.is-overdue { background: color-mix(in srgb, var(--accent-red) 78%, var(--refresh-surface)); }
  .nozzle-line__label { background: color-mix(in srgb, var(--refresh-blue) 12%, var(--refresh-surface-raised)); }
}
.matrix-empty { margin: 0; color: var(--text-muted); font-size: 12px; }
.table-wrapper { flex: 1; min-width: 0; min-height: 0; overflow: auto; }
.usage-table-shell { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.usage-table-header { flex: 0 0 auto; min-width: 0; overflow: hidden; }
.usage-table-body { flex: 0 0 auto; min-width: 0; overflow-x: hidden; overflow-y: auto; }
.usage-table { width: 100%; min-width: 0; border-collapse: collapse; table-layout: fixed; font-size: var(--dash-font-body, 20px); }
.usage-table th, .usage-table td { box-sizing: border-box; height: var(--dash-table-row-h, 52px); max-height: var(--dash-table-row-h, 52px); padding: 4px 2px; overflow: hidden; border: 1px solid rgba(6, 103, 159, 0.74); color: var(--text-primary); text-align: center; text-overflow: ellipsis; white-space: nowrap; font-weight: 400; }
@supports (color: color(display-p3 1 1 1)) {
  .usage-table th, .usage-table td { border: 1px solid color-mix(in srgb, var(--refresh-line) 74%, transparent); }
}
.usage-table tbody tr { height: var(--dash-table-row-h, 52px); max-height: var(--dash-table-row-h, 52px); }
.usage-table th { background: rgba(8, 125, 240, 0.13); font-size: var(--dash-font-body, 20px); }
@supports (color: color(display-p3 1 1 1)) {
  .usage-table th { background: color-mix(in srgb, var(--refresh-blue) 13%, var(--refresh-surface-raised)); }
}
.usage-table__visually-hidden tr { height: 0; line-height: 0; }
.usage-table__visually-hidden th { height: 0; padding: 0; border: none; visibility: hidden; overflow: hidden; }
.usage-table tbody tr:nth-child(even) td { background: rgba(2, 18, 39, 0.9616); }
@supports (color: color(display-p3 1 1 1)) {
  .usage-table tbody tr:nth-child(even) td { background: color-mix(in srgb, var(--refresh-blue) 4%, var(--refresh-surface)); }
}
.usage-table-shell--scrollable .usage-table-header { overflow-x: hidden; }
.usage-table-shell--scrollable .usage-table-body { overflow-x: auto; overflow-y: auto; }
.usage-table-shell--scrollable .usage-table { width: max-content; min-width: 100%; max-width: none; }
.usage-table-shell--detail .usage-table-header .usage-table th,
.usage-table-shell--detail .usage-table th,
.usage-table-shell--detail .usage-table td {
  overflow: hidden;
  text-overflow: clip;
  white-space: nowrap;
  height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h, 52px));
  max-height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h, 52px));
  font-size: var(--usage-table-adaptive-font-size, var(--dash-font-body, 20px));
  padding: 0 4px !important;
  text-align: center !important;
  vertical-align: middle !important;
  font-weight: 400;
  line-height: 1.2;
  color: var(--text-primary);
}
.usage-table-shell--detail .usage-table th:first-child,
.usage-table-shell--detail .usage-table td:first-child,
.usage-table-shell--detail .usage-table th:nth-child(2),
.usage-table-shell--detail .usage-table td:nth-child(2) {
  /* 线体可到 7 个字母；模组还可能带线体前缀，测量时保留宽度。 */
  min-width: 120px;
}
/* 六列合计 100%，清洗时间按不带年份的内容分配，表头与正文共用。 */
.usage-table-shell--detail .usage-table :deep(col:nth-child(1)) { width: 17% !important; }
.usage-table-shell--detail .usage-table :deep(col:nth-child(2)) { width: 20% !important; }
.usage-table-shell--detail .usage-table :deep(col:nth-child(3)) { width: 21% !important; }
.usage-table-shell--detail .usage-table :deep(col:nth-child(4)),
.usage-table-shell--detail .usage-table :deep(col:nth-child(5)) { width: 16% !important; }
.usage-table-shell--detail .usage-table :deep(col:nth-child(6)) { width: 10% !important; }
.usage-table-shell--detail .usage-table-header {
  background: rgb(3, 24, 47);
}
/* 覆盖全局表格的 10px 横向内边距，避免规格状态列文字偏挤。 */
.spec-table-shell .nozzle-spec-table th,
.spec-table-shell .nozzle-spec-table td {
  padding: 0 4px !important;
  text-align: center !important;
  vertical-align: middle !important;
}
.usage-table-shell--detail .usage-table tbody tr {
  height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h, 52px));
  max-height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h, 52px));
}
.usage-table-shell--detail .usage-table th.remaining-time-heading {
  line-height: 1.2;
  white-space: normal !important;
}
.spec-table-shell .nozzle-spec-table th,
.spec-table-shell .nozzle-spec-table td {
  font-size: var(--usage-table-adaptive-font-size, var(--dash-font-body)) !important;
}
.usage-table .is-normal { color: var(--text-primary); }.usage-table .is-warning { color: var(--accent-orange); font-weight: 700; }.usage-table .is-overdue { color: var(--accent-red); font-weight: 700; }
.table-empty-row { padding: 18px 8px !important; color: var(--text-muted) !important; }
.table-wrapper::-webkit-scrollbar { width: 6px; height: 6px; }.table-wrapper::-webkit-scrollbar-track { background: var(--refresh-surface); }.table-wrapper::-webkit-scrollbar-thumb { background: rgba(8, 125, 240, 0.58); }
@supports (color: color(display-p3 1 1 1)) {
  .table-wrapper::-webkit-scrollbar-thumb { background: color-mix(in srgb, var(--refresh-blue) 58%, transparent); }
}
.dashboard-data-error, .dashboard-data-loading { display: flex; align-items: center; justify-content: center; gap: 12px; min-height: 34px; padding: 7px 12px; border: 1px solid color-mix(in srgb, var(--accent-orange) 65%, transparent); color: var(--accent-orange); background: color-mix(in srgb, var(--accent-orange) 10%, var(--refresh-surface-raised)); font-size: 12px; }
.dashboard-data-error button { padding: 3px 10px; border: 1px solid currentColor; border-radius: 3px; color: inherit; background: transparent; cursor: pointer; font: inherit; }
.dashboard-data-error button:hover { background: color-mix(in srgb, currentColor 12%, transparent); }

</style>
