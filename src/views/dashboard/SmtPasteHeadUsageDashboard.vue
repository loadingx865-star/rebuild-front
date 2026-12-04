<script setup lang="ts">
/**
 * SMT贴片头使用看板
 *
 * 独立保留吸嘴使用看板的完整展示逻辑，以便后续单独调整而不影响 SMT 吸嘴使用看板。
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
import { fetchPasteHeadUsageSnapshot } from '@/api/legacyDashboardSnapshots'
import { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'
import { useDashboardSnapshotDisplay } from '@/composables/useDashboardSnapshotDisplay'
import type { DashboardSnapshotPhase } from '@/utils/dashboardSnapshotStatus'
import DashboardSnapshotStatusBanner from '@/components/dashboard/DashboardSnapshotStatusBanner.vue'
import { buildDashboardQuery } from '@/api/dashboardQuery'
import { KBN10_SNAPSHOT_REFRESH_MS, compactOnlineLineSlots, computeMatrixPageOffsets } from '@/api/kbn10UsageMapping'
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

interface NozzleSpecSummaryRow {
  model: string
  total: number
  online: number
  offline: number
  warning: number
  overdue: number
}

interface OnlineNozzleLine {
  line: string
  slots: Partial<Record<number, Exclude<NozzleStatus, 'empty'>>>
  slotLabels?: Partial<Record<number, string>>
}

interface NozzleUsageDetailItem {
  line: string
  module: string
  model: string
  headCode: string
  maintenanceDate: string
  maintainer: string
  nextMaintenanceDate: string
  remainingDays: number | null
}

const dataLoadedAt = ref<string | null>(null)
const statusSummary = ref<NozzleStatusSummary>({ normal: 255, warning: 0, overdue: 0 })
const nozzleSpecSummary = ref<NozzleSpecSummaryRow[]>([
  { model: 'H02F', total: 23, online: 13, offline: 10, warning: 0, overdue: 0 },
  { model: 'H04SF', total: 46, online: 34, offline: 12, warning: 0, overdue: 0 },
  { model: 'H12HS', total: 10, online: 9, offline: 1, warning: 0, overdue: 0 },
  { model: 'H24s', total: 11, online: 11, offline: 0, warning: 0, overdue: 0 },
  { model: 'H24S', total: 182, online: 133, offline: 49, warning: 0, overdue: 0 },
  { model: 'H24G', total: 69, online: 54, offline: 15, warning: 0, overdue: 0 },
  { model: 'G04', total: 5, online: 0, offline: 5, warning: 0, overdue: 0 },
  { model: 'H08', total: 32, online: 16, offline: 16, warning: 0, overdue: 0 },
  { model: 'V12', total: 38, online: 23, offline: 15, warning: 0, overdue: 0 },
])

const MAX_NOZZLE_SLOTS = 34
const MAX_VISIBLE_LINES = 8
const USAGE_DETAIL_VISIBLE_ROWS = 18

/** 状态分布与 KPI 共用的高对比度色板，便于区分占比 */
const STATUS_VISUAL_COLORS = {
  normal: '#2EE676',
  warning: '#FFD400',
  overdue: '#FF453A',
} as const

const matrixPage = ref(0)
const matrixBorderHost = ref<HTMLElement | null>(null)
const matrixBordersReady = ref(false)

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
  { line: '24S01', module: '02', model: 'H24S', headCode: 'HE2C2 050943', maintenanceDate: '02-23', maintainer: '冯显培', nextMaintenanceDate: '05-24', remainingDays: 11 },
  { line: '24S01', module: '03', model: 'H24S', headCode: 'HE2C2 038277', maintenanceDate: '02-23', maintainer: '冯显培', nextMaintenanceDate: '05-24', remainingDays: 11 },
  { line: '24S01', module: '04', model: 'H24S', headCode: 'HE2C2 038267', maintenanceDate: '02-23', maintainer: '冯显培', nextMaintenanceDate: '05-24', remainingDays: 11 },
  { line: '24S01', module: '05', model: 'H24S', headCode: 'HE2C2 044476', maintenanceDate: '02-23', maintainer: '冯显培', nextMaintenanceDate: '05-24', remainingDays: 11 },
  { line: '24S01', module: '06', model: 'H24S', headCode: 'HE2C2 038357', maintenanceDate: '02-23', maintainer: '冯显培', nextMaintenanceDate: '05-24', remainingDays: 11 },
  { line: '24S01', module: '07', model: 'H24S', headCode: 'HE2C2 038896', maintenanceDate: '02-23', maintainer: '冯显培', nextMaintenanceDate: '05-24', remainingDays: 11 },
  { line: '24S01', module: '08', model: 'H24S', headCode: 'HE2C2 017080', maintenanceDate: '02-23', maintainer: '冯显培', nextMaintenanceDate: '05-24', remainingDays: 11 },
  { line: '24S01', module: '09', model: 'H24S', headCode: 'HE2C2 038281', maintenanceDate: '02-23', maintainer: '冯显培', nextMaintenanceDate: '05-24', remainingDays: 11 },
  { line: '24S01', module: '10', model: 'H24S', headCode: 'HE2C2 038272', maintenanceDate: '02-23', maintainer: '冯显培', nextMaintenanceDate: '05-24', remainingDays: 11 },
  { line: '24S01', module: '11', model: 'H24S', headCode: 'HE2C2 040144', maintenanceDate: '02-23', maintainer: '冯显培', nextMaintenanceDate: '05-24', remainingDays: 11 },
  { line: '24S01', module: '12', model: 'H24G', headCode: 'HE2C2 011178', maintenanceDate: '02-23', maintainer: '冯显培', nextMaintenanceDate: '05-24', remainingDays: 11 },
  { line: '24S01', module: '13', model: 'H24S', headCode: 'HE2C2 015898', maintenanceDate: '02-23', maintainer: '冯显培', nextMaintenanceDate: '05-24', remainingDays: 11 },
  { line: '24S01', module: '14', model: 'H24S', headCode: 'HE2C2 050507', maintenanceDate: '02-23', maintainer: '冯显培', nextMaintenanceDate: '05-24', remainingDays: 11 },
  { line: '24S01', module: '15', model: 'H24S', headCode: 'HE2C2 044474', maintenanceDate: '02-23', maintainer: '冯显培', nextMaintenanceDate: '05-24', remainingDays: 11 },
  { line: '24S01', module: '16', model: 'H24S', headCode: 'HE2C2 038269', maintenanceDate: '02-23', maintainer: '冯显培', nextMaintenanceDate: '05-24', remainingDays: 11 },
  { line: '24S02', module: '01', model: 'H24S', headCode: 'HE2C2 052126', maintenanceDate: '02-24', maintainer: '冯显培', nextMaintenanceDate: '05-25', remainingDays: 12 },
  { line: '24S02', module: '02', model: 'H24G', headCode: 'HE2C2 020312', maintenanceDate: '02-24', maintainer: '冯显培', nextMaintenanceDate: '05-25', remainingDays: 12 },
  { line: '24S02', module: '03', model: 'H24S', headCode: 'HE2C2 034826', maintenanceDate: '02-24', maintainer: '冯显培', nextMaintenanceDate: '05-25', remainingDays: 12 },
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

const specTableShell = ref<HTMLElement | null>(null)
const specTableWrapper = ref<HTMLElement | null>(null)

const { refreshLayout: refreshSpecTableLayout } = useUsageTableRowSnap(specTableWrapper, {
  layout: 'fill',
  measureBodyFromParent: true,
  skipAdaptiveFont: true,
  enableScrollSnap: false,
})
const { refreshColumnSync: refreshSpecTableColumns } = useUsageTableColumnSync(
  specTableShell,
  specTableWrapper,
  () => nozzleSpecSummary.value.length,
  {
    noHorizontalScroll: true,
    minColumnWidth: 48,
    measurementBodySelector: '.usage-table-measure .usage-table',
    dataKey: () => nozzleSpecSummary.value.map((row) => [
      row.model,
      row.total,
      row.online,
      row.offline,
      row.warning,
      row.overdue,
    ].join('\u0000')).join('\u0001'),
    // 只同步列宽；规格表始终使用 CSS 初始字号，避免加载数据后缩字。
  },
)
const syncSpecTableLayout = (syncColumns = false) => {
  refreshSpecTableLayout()
  if (syncColumns) {
    void nextTick(() => refreshSpecTableColumns())
  }
}
watch(() => nozzleSpecSummary.value.length, () => {
  void nextTick(() => syncSpecTableLayout(true))
})

const usageTableShell = ref<HTMLElement | null>(null)
const usageTableWrapper = ref<HTMLElement | null>(null)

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
      item.model,
      item.headCode,
      item.maintenanceDate,
      item.maintainer,
      item.nextMaintenanceDate,
      item.remainingDays ?? '',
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
  dashboardCode: SNAPSHOT_SCOPE_DASHBOARD_CODES.smtPasteHeadUsage,
  routeId: String(snapshotQuery.value.routeId ?? '').trim(),
  query: snapshotQuery.value,
  authScope: dashboardSnapshotAuthScopeFrom(getActiveScope(), props.previewScope),
}))
const apiSnapshot = useDashboardSnapshot(
  (refreshOptions) => fetchPasteHeadUsageSnapshot(snapshotQuery.value, refreshOptions),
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
 * 2026-11-04 用户反馈（附现场屏摄，吸嘴看板同款问题）：数据加载慢时，
 * 「在线贴片头状态」先显示「暂无在线贴片头数据」、「贴片头使用明细」先显示「暂无贴片头使用明细」、
 * 左侧规格汇总先显示「暂无规格汇总」，数据到了才被真实内容替换，观感像「先空后满」。
 *
 * 处理（与吸嘴看板、板测看板 `STATUS_PANEL_PENDING_PHASES` 同一口径）：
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
const specSummaryPending = computed(() => panelDataPending.value && nozzleSpecSummary.value.length === 0)

if (apiMode) {
  statusSummary.value = { normal: 0, warning: 0, overdue: 0 }
  nozzleSpecSummary.value = []
  onlineNozzleLines.value = []
  usageDetails.value = []
}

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

const totalNozzles = computed(() => statusSummary.value.normal + statusSummary.value.warning + statusSummary.value.overdue)

interface StatusCarouselItem {
  key: 'normal' | 'warning' | 'overdue'
  name: string
  value: number
  rate: number
  color: string
  status: 'success' | 'warning' | 'danger'
  legendClass: string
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
      legendClass: 'is-normal',
    },
    {
      key: 'warning',
      name: '预警状态',
      value: statusSummary.value.warning,
      rate: toRate(statusSummary.value.warning),
      color: STATUS_VISUAL_COLORS.warning,
      status: 'warning',
      legendClass: 'is-warning',
    },
    {
      key: 'overdue',
      name: '超期状态',
      value: statusSummary.value.overdue,
      rate: toRate(statusSummary.value.overdue),
      color: STATUS_VISUAL_COLORS.overdue,
      status: 'danger',
      legendClass: 'is-overdue',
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

watch(apiSnapshot.data, (data) => {
  if (!data) return
  applyDashboardSourceUpdatedAt(dataLoadedAt, data.sourceUpdatedAt)
  statusSummary.value = data.statusSummary
  nozzleSpecSummary.value = data.nozzleSpecSummary
  onlineNozzleLines.value = data.onlineNozzleLines
  usageDetails.value = data.usageDetails.map((item) => ({
    line: item.line,
    module: item.module,
    model: item.model,
    headCode: item.headCode,
    maintenanceDate: item.maintenanceDate,
    maintainer: item.maintainer,
    nextMaintenanceDate: item.nextMaintenanceDate,
    remainingDays: item.remainingDays,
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
  const option = createStatusDistributionOption(slices, { centerLabel: '贴片头状态', showTotal: false })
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

const compactedLineSlots = (line: OnlineNozzleLine | null | undefined) => (
  compactOnlineLineSlots(
    line ? { slots: line.slots, slotLabels: line.slotLabels ?? {} } : line,
    MAX_NOZZLE_SLOTS,
  )
)

const resetMatrixPage = () => {
  if (matrixPage.value >= matrixPageCount.value) matrixPage.value = 0
}

// 明细日期只显示月日，兼容接口仍携带年份的响应。
const formatUsageDate = (value: string): string => value.replace(/^\d{4}[-/](\d{2})[-/](\d{2})/, '$1-$2')

const remainingDaysClass = (days: number | null): string => {
  if (days === null) return ''
  if (days <= 7) return 'is-overdue'
  if (days <= 14) return 'is-warning'
  return 'is-normal'
}

const specCountClass = (value: number, kind: 'warning' | 'overdue'): string => {
  if (kind === 'overdue' && value >= 1) return 'is-overdue'
  if (kind === 'warning' && value >= 1) return 'is-warning'
  return ''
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
  if (Array.isArray(data.nozzleSpecSummary)) {
    nozzleSpecSummary.value = data.nozzleSpecSummary as NozzleSpecSummaryRow[]
  }
  if (Array.isArray(data.onlineNozzleLines)) {
    onlineNozzleLines.value = data.onlineNozzleLines as OnlineNozzleLine[]
    resetMatrixPage()
  }
  if (Array.isArray(data.usageDetails)) usageDetails.value = data.usageDetails as NozzleUsageDetailItem[]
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
})

onUnmounted(() => {
  if (!apiMode) globalWSManager.unsubscribe('dashboard:paste_head_usage:data', handleDataUpdate)
})
</script>

<template>
  <div class="tech-dashboard dashboard-bg" data-ui-version="industrial-v2" data-dashboard-visual="operations-v2">
    <div class="dashboard-container">
      <TechHeader height="88px" side-width="320px" right-width="340px" tech-title="SMT贴片头使用看板" reference-contract>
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
        @retry="apiDisplay.retryLoading"
        @cancel="apiDisplay.cancelLoading"
        @close="apiDisplay.closeLoading"
      />

      <main class="main-content">
        <section class="left-section" aria-label="贴片头状态与规格汇总">
          <div class="top-part tech-card panel-section">
            <DashboardPanelTitle title="贴片头状态">
              <template #icon><IndustrialIcon name="equipment" decorative /></template>
            </DashboardPanelTitle>
            <div class="panel-section__body">
              <DashboardChartFrame title="" compact class="chart-frame--embedded" aria-label="贴片头状态">
                <div class="status-overview">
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
                  <div class="status-kpi" aria-label="贴片头状态统计，点击可切换轮播">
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

          <div class="bottom-part tech-card spec-table-card" data-visual-region="paste-head-spec-table">
            <div ref="specTableShell" class="usage-table-shell usage-table-shell--fit spec-table-shell">
              <div class="usage-table-measure" aria-hidden="true">
                <table class="usage-table nozzle-spec-table">
                  <thead class="usage-table__visually-hidden">
                    <tr>
                      <th>规格型号</th><th>总数</th><th>线上数量</th><th>线下数量</th><th>预警数量</th><th>超期数量</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="row in nozzleSpecSummary" :key="`measure-${row.model}`">
                      <th scope="row" class="nozzle-spec-table__model">{{ row.model }}</th>
                      <td>{{ row.total }}</td>
                      <td>{{ row.online }}</td>
                      <td>{{ row.offline }}</td>
                      <td>{{ row.warning }}</td>
                      <td>{{ row.overdue }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div class="usage-table-header">
                <table class="usage-table nozzle-spec-table" aria-hidden="true">
                  <thead>
                    <tr>
                      <th>规格型号</th><th>总数</th><th>线上数量</th><th>线下数量</th><th>预警数量</th><th>超期数量</th>
                    </tr>
                  </thead>
                </table>
              </div>
              <div ref="specTableWrapper" class="usage-table-body table-wrapper" data-visual-scroll-container="paste-head-spec-table-scroll">
                <table class="usage-table nozzle-spec-table" aria-label="贴片头规格汇总">
                  <thead class="usage-table__visually-hidden">
                    <tr>
                      <th>规格型号</th><th>总数</th><th>线上数量</th><th>线下数量</th><th>预警数量</th><th>超期数量</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-if="nozzleSpecSummary.length === 0 && !specSummaryPending">
                      <td colspan="6" class="table-empty-row">暂无规格汇总</td>
                    </tr>
                    <tr
                      v-for="row in nozzleSpecSummary"
                      :key="row.model"
                      class="spec-table-row"
                    >
                      <th scope="row" class="nozzle-spec-table__model" :title="row.model">{{ row.model }}</th>
                      <td>{{ row.total }}</td>
                      <td>{{ row.online }}</td>
                      <td>{{ row.offline }}</td>
                      <td :class="specCountClass(row.warning, 'warning')">{{ row.warning }}</td>
                      <td :class="specCountClass(row.overdue, 'overdue')">{{ row.overdue }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>

        <section class="middle-section tech-card panel-section" aria-label="在线贴片头状态" data-visual-region="paste-head-slot-board">
          <DashboardPanelTitle title="在线贴片头状态">
            <template #icon><IndustrialIcon name="activity" decorative /></template>
          </DashboardPanelTitle>
          <div ref="matrixBorderHost" class="panel-section__body nozzle-slot-board" :class="{ 'has-screen-pixel-lines': matrixBordersReady }">
            <!--
              行分隔线的颜色必须不透明：描线生效后格子之间的 CSS 间隙已归零，行线直接压在状态色上，
              半透明蓝压在绿/橙/红上亮度会跟着格子变，看起来就是「粗细不统一」。`rgb(4, 52, 85)`
              即原来的 `rgba(6, 103, 159, 0.46)` 叠在面板深色底上的等效实色。
            -->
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
                :aria-label="line?.line ? line.line + '在线贴片头状态' : '空白线体占位格'"
              >
                <div class="nozzle-line__slots">
                  <div
                    v-for="(cell, rowIndex) in compactedLineSlots(line)"
                    :key="rowIndex"
                    class="nozzle-slot"
                    :class="slotClass(cell?.state)"
                  >
                    {{ cell?.label ?? '' }}
                  </div>
                </div>
                <footer class="nozzle-line__label">{{ line?.line ?? '' }}</footer>
              </article>
            </div>
            <p v-if="onlineNozzleLines.length === 0 && !matrixPending" class="matrix-empty">暂无在线贴片头数据</p>
          </div>
        </section>

        <section class="right-section tech-card panel-section" aria-label="贴片头使用明细" data-visual-region="paste-head-usage-table">
          <DashboardPanelTitle title="贴片头使用明细">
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
                    <th>线体</th><th>模组</th><th>规格型号</th><th>贴片头编码</th><th>保养日期</th><th>保养人</th><th>下次保养<br />日期</th><th>剩余天数</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="item in usageDetails" :key="`measure-${item.line}-${item.module}-${item.headCode}`">
                    <td class="usage-table__line">{{ item.line }}</td>
                    <td class="usage-table__module">{{ item.module }}</td>
                    <td class="usage-table__model">{{ item.model }}</td>
                    <td class="usage-table__head-code">{{ item.headCode }}</td>
                    <td class="usage-table__date">{{ formatUsageDate(item.maintenanceDate) }}</td>
                    <td class="usage-table__maintainer">{{ item.maintainer }}</td>
                    <td class="usage-table__date">{{ formatUsageDate(item.nextMaintenanceDate) }}</td>
                    <td class="usage-table__remaining">{{ item.remainingDays ?? '—' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="usage-table-header">
              <table class="usage-table usage-table--adaptive" aria-hidden="true">
                <thead>
                  <tr>
                    <th>线体</th><th>模组</th><th>规格型号</th><th>贴片头编码</th><th>保养日期</th><th>保养人</th><th>下次保养<br />日期</th><th class="remaining-time-heading">剩余天数</th>
                  </tr>
                </thead>
              </table>
            </div>
            <div ref="usageTableWrapper" class="usage-table-body table-wrapper" data-visual-scroll-container="paste-head-usage-table-scroll">
              <table class="usage-table usage-table--adaptive" aria-label="贴片头使用明细">
                <thead class="usage-table__visually-hidden">
                  <tr>
                    <th>线体</th><th>模组</th><th>规格型号</th><th>贴片头编码</th><th>保养日期</th><th>保养人</th><th>下次保养<br />日期</th><th class="remaining-time-heading">剩余天数</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-if="usageDetails.length === 0 && !usageDetailsPending"><td colspan="8" class="table-empty-row">暂无贴片头使用明细</td></tr>
                  <template v-else>
                    <tr
                      v-for="item in usageDetails"
                      :key="`${item.line}-${item.module}-${item.headCode}`"
                      class="usage-table-row"
                    >
                      <td class="usage-table__line">{{ item.line }}</td>
                      <td class="usage-table__module">{{ item.module }}</td>
                      <td class="usage-table__model">{{ item.model }}</td>
                      <td class="usage-table__head-code">{{ item.headCode }}</td>
                      <td class="usage-table__date">{{ formatUsageDate(item.maintenanceDate) }}</td>
                      <td class="usage-table__maintainer">{{ item.maintainer }}</td>
                      <td class="usage-table__date">{{ formatUsageDate(item.nextMaintenanceDate) }}</td>
                      <td class="usage-table__remaining" :class="remainingDaysClass(item.remainingDays)">{{ item.remainingDays ?? '—' }}</td>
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
  --dash-font-panel: 22px;
  --dash-font-body: 20px;
  --dash-font-table: 18px;
  --dash-font-kpi: 18px;
  --dash-font-header: 24px;
  --dash-font-matrix: 20px;
  --dash-table-row-h: 52px;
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
  font-size: var(--dash-font-body);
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

.tech-dashboard :deep(.dashboard-panel-title) {
  font-size: var(--dash-font-panel) !important;
  height: var(--panel-title-height, 46px);
  min-height: var(--panel-title-height, 46px);
}
.dashboard-container { width: 100%; height: 100%; min-width: 0; min-height: 0; padding: 12px; display: flex; flex-direction: column; gap: 10px; box-sizing: border-box; background: transparent; }
:deep(.tech-card) { border: 1px solid var(--refresh-line); background: var(--refresh-surface-raised) !important; box-shadow: var(--ui-panel-shadow); cursor: default; }
:deep(.tech-title) { flex: 2; text-align: center; font-size: var(--dash-font-title); }
.main-content {
  --panel-title-height: 46px;
  flex: 1;
  display: grid;
  grid-template-columns: 1fr 1.78fr 1.5fr;
  gap: 10px;
  min-width: 0;
  min-height: 0;
}
.left-section { display: flex; flex-direction: column; gap: 10px; min-width: 0; min-height: 0; }
.top-part { flex: 1.05; min-width: 0; min-height: 0; }
.bottom-part { flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
.spec-table-card {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 0;
  /* 用户 2026-11-03：左下规格表卡片字号 22px（只改这一块，其余不动）。 */
  font-size: 22px;
}
.spec-table-shell {
  flex: 1;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  position: relative;
  /* 用户 2026-11-03：左下规格表（`.bottom-part.tech-card.spec-table-card`）字号 22px，
     只改这一块字号，列宽/表头/明细表/矩阵均不动。 */
  --usage-table-adaptive-font-size: 22px;
  --dash-font-body: 22px;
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
.usage-table-measure {
  position: absolute;
  overflow: hidden;
  width: 0;
  height: 0;
  visibility: hidden;
  pointer-events: none;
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
.right-section {
  --dash-font-body: 22px;
  --dash-table-row-h: 56px;
}
.status-overview {
  --dash-font-kpi: 22px;
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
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
  font-size: var(--dash-font-body);
  font-weight: 400;
  line-height: 1.2;
}
.status-center-hub__count {
  color: #ffffff;
  font-size: var(--dash-font-body);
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
  gap: 12px;
  margin-top: -10px;
  padding: 0 6px 0;
  transform: translateY(-20px);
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
.nozzle-spec-table { width: 100%; min-width: 0; height: 100%; border-collapse: collapse; table-layout: fixed; font-size: var(--usage-table-adaptive-font-size, var(--dash-font-body)); }
.nozzle-spec-table tbody th,
.nozzle-spec-table tbody td {
  box-sizing: border-box;
  height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h));
  max-height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h));
  padding: 4px 2px;
  overflow: hidden;
  border: 1px solid rgba(6, 103, 159, 0.74);
  color: var(--text-primary);
  font-weight: 400;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--usage-table-adaptive-font-size, var(--dash-font-body));
  line-height: 1.2;
}
@supports (color: color(display-p3 1 1 1)) {
  .nozzle-spec-table tbody th,
  .nozzle-spec-table tbody td {
    border: 1px solid color-mix(in srgb, var(--refresh-line) 74%, transparent);
  }
}
.nozzle-spec-table thead th {
  box-sizing: border-box;
  padding: 4px 2px;
  border: 1px solid rgba(6, 103, 159, 0.74);
  text-align: center;
  color: var(--text-primary);
  background: rgba(8, 125, 240, 0.13);
  font-size: var(--usage-table-adaptive-font-size, var(--dash-font-body));
  font-weight: 400;
  line-height: 1.2;
  white-space: normal;
  overflow: visible;
  text-overflow: clip;
  word-break: keep-all;
}
@supports (color: color(display-p3 1 1 1)) {
  .nozzle-spec-table thead th {
    border: 1px solid color-mix(in srgb, var(--refresh-line) 74%, transparent);
    background: color-mix(in srgb, var(--refresh-blue) 13%, var(--refresh-surface-raised));
  }
}
.nozzle-spec-table tbody tr { height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h)); max-height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h)); }
.spec-table-shell .usage-table-header .nozzle-spec-table thead th {
  /* 与吸嘴入口一致，避免全局 30px 行高造成表头、表体错位。 */
  height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h)) !important;
  min-height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h)) !important;
  max-height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h)) !important;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  /*
   * 2026-11-04 用户反馈（南昌基地）：「打开看板左侧表格列名文字显示不全」。
   * 南昌的规格型号是长型号（如 `H24 Type2CZ049882`），自适应字号 22px 时型号列要 200px，
   * 「线上数量/线下数量/预警数量/超期数量」只剩 84px，4 个字需要 95px → 全被省略号截断。
   *
   * 这里把表头字号缩到 0.70 档（22px → 15.4px，4 个字约 68px）：
   * `useUsageTableColumnSync` 正是拿 `.usage-table-header` 这份可见表头做列宽测量
   * （`measureColumnWidths(headerTable, measureBodyTable)`），所以在客户端按真实字体度量重新算过，
   * 各平台（含 Chrome 70 / Windows）都会重新测量，列名不会再被截断；
   * 表体字号完全不动（数字仍是 22px，不缩）。
   */
  font-size: calc(var(--usage-table-adaptive-font-size, var(--dash-font-body)) * 0.70);
  font-weight: 400;
  color: var(--text-primary);
}
.spec-table-shell .usage-table-header .nozzle-spec-table thead tr {
  height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h));
}
/* 表头单独渲染，表体中的隐藏表头不得再占一行。 */
.spec-table-shell .usage-table-body .usage-table__visually-hidden { display: none; }
.spec-table-shell .usage-table-body,
.right-section .usage-table-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
}
.spec-table-shell .usage-table-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  -webkit-overflow-scrolling: touch;
}
.spec-table-row.is-placeholder th,
.spec-table-row.is-placeholder td {
  color: transparent;
  user-select: none;
}
.nozzle-spec-table tbody th,
.nozzle-spec-table tbody td {
  font-variant-numeric: tabular-nums;
}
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
.nozzle-spec-table tbody td.is-warning { color: var(--accent-orange); }
.nozzle-spec-table tbody td.is-overdue { color: var(--accent-red); }
.usage-table-shell--scrollable .usage-table-header { overflow-x: hidden; }
.usage-table-shell--scrollable .usage-table-body { overflow-x: auto; overflow-y: auto; }
.usage-table-shell--scrollable .usage-table { width: max-content; min-width: 100%; max-width: none; }
.nozzle-spec-table tbody tr:nth-child(even) td,
.nozzle-spec-table tbody tr:nth-child(even) th { background: rgba(2, 18, 39, 0.9616); }
@supports (color: color(display-p3 1 1 1)) {
  .nozzle-spec-table tbody tr:nth-child(even) td,
  .nozzle-spec-table tbody tr:nth-child(even) th { background: color-mix(in srgb, var(--refresh-blue) 4%, var(--refresh-surface)); }
}
.nozzle-slot-board { position: relative; flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
.nozzle-lines { display: grid; grid-template-columns: repeat(var(--line-count), minmax(0, 1fr)); align-items: stretch; gap: 6px; width: 100%; height: 100%; min-height: 0; }
.nozzle-line { display: grid; grid-template-rows: minmax(0, 1fr) 24px; min-width: 0; min-height: 0; }
.nozzle-line__slots { display: grid; grid-template-rows: repeat(34, minmax(0, 1fr)); gap: 1px; min-height: 0; padding: 1px; overflow: hidden; border: 1px solid var(--nozzle-grid-line); background: var(--nozzle-grid-line); box-sizing: border-box; }
.nozzle-slot { display: grid; min-height: 0; place-items: center; color: transparent; font-size: var(--dash-font-matrix); font-weight: 700; line-height: 1; }
/* Keep CSS geometry as fallback; screen-level strokes survive fractional scaling. */
.has-screen-pixel-lines .nozzle-line__slots {
  background: transparent;
  border-color: transparent;
  /*
   * 2026-11-04 用户反馈「数据分隔线宽粗细不统一（版本兼容性）」：
   * 描线层生效后，行分隔线只允许由 `ScreenPixelTableLines` 画，**必须**把 1px 的 CSS 间隙归零。
   * 否则缩放画布（2560 画布缩到 1920/1366 屏）下这条 1 画布像素的透明间隙只有 0.75~0.5 个设备像素，
   * 它的亚像素落点逐行漂移，与对齐到设备像素中心的 SVG 线叠在一起后，同一列里就会出现
   * 「有的行 1 像素、有的行 2 像素」的粗细差（非整数 devicePixelRatio，如 Windows 125%/150%、
   * 浏览器非 100% 缩放时最明显 —— 用户所说的“版本兼容性”就是这个）。
   * 间隙归零后相邻格共边，行分隔线只由 SVG 用 1 个设备像素画，任何缩放/DPR 下粗细一致；
   * 描线层未就绪时本类名不生效，仍保留上面的 1px 间隙 + 网格底色作兜底。
   */
  gap: 0;
}
.has-screen-pixel-lines .nozzle-line__label { border-color: transparent; }
/* Chrome 70 cannot parse color-mix(). Keep the rendered industrial-v2 colors as
   plain fallbacks, then restore the theme-aware mix only on modern engines. */
.nozzle-slot.is-empty { background: rgb(2, 22, 48); }
.nozzle-slot.is-normal { background: rgb(46, 159, 87); color: var(--text-primary); }
.middle-section .nozzle-slot.is-warning { background: rgb(201, 143, 27); color: var(--text-primary); }
.nozzle-slot.is-overdue { background: rgb(201, 55, 49); color: var(--text-primary); }
.nozzle-line__label { display: grid; place-items: center; border: 1px solid var(--nozzle-grid-line); border-top: 0; color: var(--text-primary); background: rgba(8, 125, 240, 0.12); font-size: var(--dash-font-body); font-weight: 700; }
@supports (color: color(display-p3 1 1 1)) {
  .nozzle-slot.is-empty { background: color-mix(in srgb, var(--refresh-blue) 7%, var(--refresh-surface)); }
  .nozzle-slot.is-normal { background: color-mix(in srgb, var(--accent-green) 68%, var(--refresh-surface)); }
  .middle-section .nozzle-slot.is-warning { background: color-mix(in srgb, var(--accent-orange) 78%, var(--refresh-surface)); }
  .nozzle-slot.is-overdue { background: color-mix(in srgb, var(--accent-red) 78%, var(--refresh-surface)); }
  .nozzle-line__label { background: color-mix(in srgb, var(--refresh-blue) 12%, var(--refresh-surface-raised)); }
}
.matrix-empty { margin: 0; color: var(--text-muted); font-size: var(--dash-font-body); }
.table-wrapper { flex: 1; min-width: 0; min-height: 0; overflow: auto; }
.usage-table-shell { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.usage-table-header { flex: 0 0 auto; min-width: 0; overflow: hidden; }
.usage-table-body { flex: 0 0 auto; min-width: 0; overflow-x: hidden; overflow-y: auto; }
.usage-table { width: 100%; min-width: 0; border-collapse: collapse; table-layout: fixed; font-size: var(--dash-font-body); }
.usage-table th, .usage-table td { box-sizing: border-box; height: var(--dash-table-row-h); max-height: var(--dash-table-row-h); padding: 4px 2px; overflow: hidden; border: 1px solid rgba(6, 103, 159, 0.74); color: var(--text-primary); text-align: center; text-overflow: ellipsis; white-space: nowrap; font-weight: 400; }
@supports (color: color(display-p3 1 1 1)) {
  .usage-table th, .usage-table td { border: 1px solid color-mix(in srgb, var(--refresh-line) 74%, transparent); }
}
.usage-table tbody tr { height: var(--dash-table-row-h); max-height: var(--dash-table-row-h); }
.usage-table th { background: rgba(8, 125, 240, 0.13); font-size: var(--dash-font-body); }
@supports (color: color(display-p3 1 1 1)) {
  .usage-table th { background: color-mix(in srgb, var(--refresh-blue) 13%, var(--refresh-surface-raised)); }
}
.usage-table__visually-hidden tr { height: 0; line-height: 0; }
.usage-table__visually-hidden th { height: 0; padding: 0; border: none; visibility: hidden; overflow: hidden; }
.usage-table tbody tr:nth-child(even) td { background: rgba(2, 18, 39, 0.9616); }
@supports (color: color(display-p3 1 1 1)) {
  .usage-table tbody tr:nth-child(even) td { background: color-mix(in srgb, var(--refresh-blue) 4%, var(--refresh-surface)); }
}
.usage-table-shell--fit .usage-table-header { overflow-x: hidden; }
.usage-table-shell--fit .usage-table-body { overflow-x: hidden; overflow-y: auto; }
.usage-table-shell--fit .usage-table { width: 100%; max-width: 100%; }
.usage-table-shell--detail .usage-table-header .usage-table th,
.usage-table-shell--detail .usage-table th,
.usage-table-shell--detail .usage-table td {
  overflow: hidden;
  text-overflow: clip;
  white-space: nowrap;
  height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h));
  max-height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h));
  font-size: var(--usage-table-adaptive-font-size, var(--dash-font-body));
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
/* 八列合计 100%，无年份日期列收窄，给线体、模组及编码保留空间。 */
.usage-table-shell--detail .usage-table :deep(col:nth-child(1)) { width: 15% !important; }
.usage-table-shell--detail .usage-table :deep(col:nth-child(2)) { width: 15% !important; }
.usage-table-shell--detail .usage-table :deep(col:nth-child(3)) { width: 10% !important; }
.usage-table-shell--detail .usage-table :deep(col:nth-child(4)) { width: 16% !important; }
.usage-table-shell--detail .usage-table :deep(col:nth-child(5)) { width: 10% !important; }
.usage-table-shell--detail .usage-table :deep(col:nth-child(6)) { width: 12% !important; }
.usage-table-shell--detail .usage-table :deep(col:nth-child(7)) { width: 12% !important; }
.usage-table-shell--detail .usage-table :deep(col:nth-child(8)) { width: 10% !important; }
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
  height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h));
  max-height: var(--usage-table-adaptive-row-h, var(--dash-table-row-h));
}
.usage-table-shell--detail .usage-table th.remaining-time-heading {
  line-height: 1.2;
  white-space: normal !important;
}
.usage-table .is-normal { color: var(--text-primary); }.usage-table .is-warning { color: var(--accent-orange); }.usage-table .is-overdue { color: var(--accent-red); }
.table-empty-row { padding: 18px 8px !important; color: var(--text-muted) !important; }
.table-wrapper::-webkit-scrollbar { width: 6px; height: 6px; }.table-wrapper::-webkit-scrollbar-track { background: var(--refresh-surface); }.table-wrapper::-webkit-scrollbar-thumb { background: rgba(8, 125, 240, 0.58); }
@supports (color: color(display-p3 1 1 1)) {
  .table-wrapper::-webkit-scrollbar-thumb { background: color-mix(in srgb, var(--refresh-blue) 58%, transparent); }
}
.dashboard-data-error, .dashboard-data-loading { display: flex; align-items: center; justify-content: center; gap: 12px; min-height: 34px; padding: 7px 12px; border: 1px solid color-mix(in srgb, var(--accent-orange) 65%, transparent); color: var(--accent-orange); background: color-mix(in srgb, var(--accent-orange) 10%, var(--refresh-surface-raised)); font-size: var(--dash-font-body); }
.dashboard-data-error button { padding: 3px 10px; border: 1px solid currentColor; border-radius: 3px; color: inherit; background: transparent; cursor: pointer; font: inherit; }
.dashboard-data-error button:hover { background: color-mix(in srgb, currentColor 12%, transparent); }
</style>
