<script setup lang="ts">
/**
 * Feeder 保养预警看板
 *
 * 依据原型恢复状态、线体汇总、规格、预警和超期明细的字段与数据呈现。
 * WebSocket topic 和刷新方式保持不变，并兼容旧接口字段名。
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import TechHeader from '@/components/common/TechHeader.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import IndustrialIcon from '@/components/dashboard/IndustrialIcon.vue'
import { globalWSManager } from '@/websocket/globalManager'
import { isDashboardApiMode } from '@/api/dashboardMode'
import { fetchFeederMaintenanceSnapshot } from '@/api/legacyDashboardSnapshots'
import { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'
import { useDashboardSnapshotDisplay } from '@/composables/useDashboardSnapshotDisplay'
import DashboardSnapshotStatusBanner from '@/components/dashboard/DashboardSnapshotStatusBanner.vue'
import { buildDashboardQuery } from '@/api/dashboardQuery'
import { applyDashboardSourceUpdatedAt, useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'
import {
  buildDashboardSnapshotScopeKey,
  dashboardSnapshotAuthScopeFrom,
  SNAPSHOT_SCOPE_DASHBOARD_CODES,
} from '@/api/dashboardSnapshotScope'
import { getActiveScope } from '@/security/scope'
import { DASHBOARD_SNAPSHOT_REFRESH_MS } from '@/config/dashboardRefresh'
import { useFeederDetailTableRowSnap, FEEDER_DETAIL_TABLE_ROWS_PER_PAGE, FEEDER_DETAIL_TABLE_RELEASED_ROWS } from '@/composables/useFeederDetailTableRowSnap'
import { useFeederDetailTableColumnSync } from '@/composables/useFeederDetailTableColumnSync'
import { useFeederTablePagination } from '@/composables/useFeederTablePagination'
import FeederDetailTablePagination from '@/components/dashboard/FeederDetailTablePagination.vue'

interface LineStatistic {
  line: string
  total: number
  warning: number
  overdue: number
}

interface SpecStatistic {
  spec: string
  total: number
  offline: number
  online: number
  warning: number
  pending: number
}

interface FeederRecord {
  feederCode: string
  area: string
  station: string
  maintenanceTime: string
  maintainer: string
  remainingCount: number
  remainingDays: number
}

type WarningItem = FeederRecord
type OverdueItem = FeederRecord

const dataLoadedAt = ref<string | null>(null)

const statusOverview = ref({ normal: 2439, warning: 71, overdue: 108, online: 2618, offline: 0 })

const lineStatistics = ref<LineStatistic[]>([
  { line: '汇总', total: 2618, warning: 71, overdue: 108 },
  { line: '34S02', total: 573, warning: 17, overdue: 7 },
  { line: '34S03', total: 356, warning: 8, overdue: 10 },
  { line: '34S05', total: 280, warning: 9, overdue: 9 },
  { line: '34S01', total: 264, warning: 12, overdue: 10 },
  { line: '34S04', total: 228, warning: 3, overdue: 13 },
  { line: '34S06', total: 90, warning: 0, overdue: 6 },
  { line: '34S08', total: 27, warning: 2, overdue: 6 },
  { line: '34S07', total: 15, warning: 0, overdue: 15 },
  { line: '34S09', total: 3, warning: 0, overdue: 3 },
  { line: '34S10', total: 118, warning: 4, overdue: 5 },
  { line: '34S11', total: 96, warning: 3, overdue: 2 },
  { line: '34S12', total: 84, warning: 2, overdue: 4 },
  { line: '34S13', total: 72, warning: 1, overdue: 3 },
  { line: '34S14', total: 65, warning: 2, overdue: 2 },
  { line: '34S15', total: 58, warning: 1, overdue: 2 },
  { line: '34S16', total: 51, warning: 0, overdue: 2 },
  { line: '34S17', total: 46, warning: 2, overdue: 1 },
  { line: '34S18', total: 39, warning: 1, overdue: 3 },
  { line: '34S19', total: 33, warning: 0, overdue: 2 },
  { line: '34S20', total: 29, warning: 1, overdue: 1 },
  { line: '34S21', total: 24, warning: 0, overdue: 1 },
  { line: '34S22', total: 21, warning: 1, overdue: 0 },
  { line: '34S23', total: 18, warning: 0, overdue: 1 },
  { line: '34S24', total: 16, warning: 0, overdue: 0 },
  { line: '34S25', total: 12, warning: 1, overdue: 0 },
])

const specStatistics = ref<SpecStatistic[]>([
  { spec: 'PCB1', total: 1, offline: 0, online: 1, warning: 0, pending: 0 },
  { spec: 'PCB2', total: 3, offline: 0, online: 3, warning: 0, pending: 2 },
  { spec: 'PCB3', total: 1, offline: 0, online: 1, warning: 0, pending: 0 },
  { spec: 'PCB4', total: 1, offline: 0, online: 1, warning: 0, pending: 0 },
  { spec: 'PCB5', total: 2, offline: 0, online: 2, warning: 0, pending: 1 },
  { spec: 'PCB6', total: 3, offline: 0, online: 3, warning: 0, pending: 2 },
  { spec: '8MM', total: 1535, offline: 0, online: 1535, warning: 43, pending: 46 },
  { spec: 'PCB8', total: 1, offline: 0, online: 1, warning: 0, pending: 0 },
  { spec: '12MM', total: 148, offline: 0, online: 148, warning: 3, pending: 7 },
  { spec: '16MM', total: 50, offline: 0, online: 50, warning: 2, pending: 4 },
  { spec: '24MM', total: 59, offline: 0, online: 59, warning: 2, pending: 10 },
  { spec: '32MM', total: 9, offline: 0, online: 9, warning: 0, pending: 2 },
  { spec: '44MM', total: 10, offline: 0, online: 10, warning: 0, pending: 0 },
  { spec: '56MM', total: 10, offline: 0, online: 10, warning: 0, pending: 5 },
  { spec: '72MM', total: 3, offline: 0, online: 3, warning: 1, pending: 0 },
])

const warningList = ref<WarningItem[]>([
  {
    feederCode: 'KT8FL J78687', area: '34S01', station: '4-14', maintenanceTime: '2025-11-06', maintainer: '李勇', remainingCount: 3998609, remainingDays: 1,
  },
  {
    feederCode: 'KT8FL F67618', area: '34S01', station: '3-17', maintenanceTime: '2025-11-06', maintainer: '李勇', remainingCount: 4441129, remainingDays: 1,
  },
  {
    feederCode: 'KT8FL L95608', area: '34S02', station: '4-7', maintenanceTime: '2025-11-06', maintainer: '李勇', remainingCount: 4648340, remainingDays: 1,
  },
  {
    feederCode: 'KT8FL J72324', area: '34S08', station: '14-11', maintenanceTime: '2025-11-06', maintainer: '李勇', remainingCount: 1577305, remainingDays: 1,
  },
  {
    feederCode: 'KT8FL J72347', area: '34S01', station: '20-14', maintenanceTime: '2025-11-07', maintainer: '李勇', remainingCount: 4101591, remainingDays: 2,
  },
  {
    feederCode: 'KT8FL J72330', area: '34S01', station: '19-10', maintenanceTime: '2025-11-07', maintainer: '李勇', remainingCount: 3904098, remainingDays: 2,
  },
  {
    feederCode: 'KT16F 111752', area: '34S01', station: '27-24', maintenanceTime: '2025-11-07', maintainer: '李勇', remainingCount: 4665494, remainingDays: 2,
  },
  {
    feederCode: 'KT8FL J72398', area: '34S01', station: '2-15', maintenanceTime: '2025-11-08', maintainer: '李勇', remainingCount: 4441920, remainingDays: 3,
  },
  { feederCode: 'KT8FL L65706', area: '34S05', station: '1-11', maintenanceTime: '2025-11-09', maintainer: '李勇', remainingCount: 1161659, remainingDays: 4 },
  { feederCode: 'KT8FL J72256', area: '34S01', station: '20-6', maintenanceTime: '2025-11-10', maintainer: '李勇', remainingCount: 3059578, remainingDays: 5 },
  { feederCode: 'KT8FL J93182', area: '34S01', station: '20-16', maintenanceTime: '2025-11-10', maintainer: '李勇', remainingCount: 3596904, remainingDays: 5 },
  { feederCode: 'KT8FL J93290', area: '34S01', station: '1-10', maintenanceTime: '2025-11-11', maintainer: '李勇', remainingCount: 4118028, remainingDays: 6 },
  { feederCode: 'KT12F 209946', area: '34S04', station: '', maintenanceTime: '2025-11-11', maintainer: '李勇', remainingCount: 4766414, remainingDays: 6 },
])

const overdueList = ref<OverdueItem[]>([
  { feederCode: 'KT8FL 613517', area: '34S02', station: '', maintenanceTime: '2025-01-04', maintainer: 'NA', remainingCount: 5000000, remainingDays: -305 },
  { feederCode: 'PCB6', area: '34S06', station: '', maintenanceTime: '2025-01-07', maintainer: 'NA', remainingCount: 5000000, remainingDays: -302 },
  { feederCode: 'PCB2', area: '34S02', station: '', maintenanceTime: '2025-02-06', maintainer: 'NA', remainingCount: 5000000, remainingDays: -272 },
  { feederCode: 'KT8FL 417836', area: '34S04', station: '', maintenanceTime: '2025-02-08', maintainer: '李勇', remainingCount: 4555883, remainingDays: -270 },
  { feederCode: 'KT8FL J87072', area: '34S07', station: '', maintenanceTime: '2025-02-10', maintainer: 'NA', remainingCount: 4852330, remainingDays: -268 },
  { feederCode: 'KT56L 030911', area: '34S02', station: '', maintenanceTime: '2025-03-01', maintainer: 'NA', remainingCount: 4997500, remainingDays: -249 },
  { feederCode: 'KT8FL G03699', area: '34S02', station: '14-16', maintenanceTime: '2025-03-07', maintainer: 'NA', remainingCount: 5000000, remainingDays: -243 },
  { feederCode: 'KT8FL 729120', area: '34S04', station: '', maintenanceTime: '2025-03-15', maintainer: 'NA', remainingCount: 4324515, remainingDays: -235 },
  { feederCode: 'KT8FL 663568', area: '34S08', station: '', maintenanceTime: '2025-03-16', maintainer: 'NA', remainingCount: 4739553, remainingDays: -234 },
  { feederCode: 'KT8FL 897440', area: '34S04', station: '', maintenanceTime: '2025-03-18', maintainer: '李勇', remainingCount: 3960249, remainingDays: -232 },
  { feederCode: 'KT16F 111817', area: '34S04', station: '', maintenanceTime: '2025-03-25', maintainer: '李勇', remainingCount: 4975552, remainingDays: -225 },
  { feederCode: 'KT8FL 511972', area: '34S06', station: '', maintenanceTime: '2025-03-26', maintainer: '李勇', remainingCount: 4984000, remainingDays: -224 },
  { feederCode: 'KT8FL 158648', area: '34S07', station: '', maintenanceTime: '2025-03-27', maintainer: '李勇', remainingCount: 5000000, remainingDays: -223 },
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

const apiMode = isDashboardApiMode()
const dashboardQuery = computed(() => buildDashboardQuery(route.query, props.previewQuery))
// Mock data is a fixed visual baseline. Keep it unchanged while the Portal
// gains the missing filter fields; apply line-level filtering only to real
// snapshots that contain the corresponding line dimension.
const selectedLine = computed(() => apiMode ? String(dashboardQuery.value.line ?? '').trim() : '')
const selectedLines = computed(() => new Set(
  selectedLine.value.split(',').map((line) => line.trim().toLowerCase()).filter(Boolean),
))
const snapshotScopeKey = computed(() => buildDashboardSnapshotScopeKey({
  dashboardCode: SNAPSHOT_SCOPE_DASHBOARD_CODES.feederMaintenanceWarning,
  routeId: String(dashboardQuery.value.routeId ?? '').trim(),
  query: dashboardQuery.value,
  authScope: dashboardSnapshotAuthScopeFrom(getActiveScope(), props.previewScope),
}))
const apiSnapshot = useDashboardSnapshot(
  (refreshOptions) => fetchFeederMaintenanceSnapshot(buildDashboardQuery(route.query, props.previewQuery), refreshOptions),
  {
    enabled: apiMode,
    scopeKey: snapshotScopeKey,
    refreshMs: DASHBOARD_SNAPSHOT_REFRESH_MS,
    getSourceUpdatedAt: (data) => data.sourceUpdatedAt,
  },
)
const apiDisplay = useDashboardSnapshotDisplay(apiSnapshot, {
  enabled: apiMode,
  hasRows: () => apiSnapshot.data.value !== null,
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

if (apiMode) {
  statusOverview.value = { normal: 0, warning: 0, overdue: 0, online: 0, offline: 0 }
  lineStatistics.value = []
  specStatistics.value = []
  warningList.value = []
  overdueList.value = []
}

const specTableShellRef = ref<HTMLElement | null>(null)
const warningTableShellRef = ref<HTMLElement | null>(null)
const overdueTableShellRef = ref<HTMLElement | null>(null)

const specTableSnap = useFeederDetailTableRowSnap(specTableShellRef)
const warningTableSnap = useFeederDetailTableRowSnap(warningTableShellRef)
const overdueTableSnap = useFeederDetailTableRowSnap(overdueTableShellRef)

const feederPageSize = ref(FEEDER_DETAIL_TABLE_ROWS_PER_PAGE)

const specTableColumns = useFeederDetailTableColumnSync(specTableShellRef)
const warningTableColumns = useFeederDetailTableColumnSync(warningTableShellRef)
const overdueTableColumns = useFeederDetailTableColumnSync(overdueTableShellRef)

let detailLayoutTimer: ReturnType<typeof window.setTimeout> | undefined

function refreshDetailTableLayouts() {
  if (detailLayoutTimer) window.clearTimeout(detailLayoutTimer)
  detailLayoutTimer = window.setTimeout(() => {
    specTableColumns.refreshColumnSync()
    warningTableColumns.refreshColumnSync()
    overdueTableColumns.refreshColumnSync()
    specTableSnap.refreshLayout()
    warningTableSnap.refreshLayout()
    overdueTableSnap.refreshLayout()
  }, 180)
}

watch(apiSnapshot.data, (data) => {
  if (!data) return
  applyDashboardSourceUpdatedAt(dataLoadedAt, data.sourceUpdatedAt)
  statusOverview.value = data.statusOverview
  lineStatistics.value = data.lineStatistics
  specStatistics.value = data.specStatistics
  // 快照行是响应式对象；逐字段读取，避免部分设备展开复制时丢失文字列。
  warningList.value = data.warningList.map((item) => ({
    feederCode: item.feederCode,
    area: item.area,
    station: item.station,
    maintenanceTime: item.maintenanceTime,
    maintainer: item.maintainer,
    remainingCount: item.remainingCount ?? 0,
    remainingDays: item.remainingDays ?? 0,
  }))
  overdueList.value = data.overdueList.map((item) => ({
    feederCode: item.feederCode,
    area: item.area,
    station: item.station,
    maintenanceTime: item.maintenanceTime,
    maintainer: item.maintainer,
    remainingCount: item.remainingCount ?? 0,
    remainingDays: item.remainingDays ?? 0,
  }))
  refreshDetailTableLayouts()
})

function matchesSelectedLine(line: string): boolean {
  if (selectedLines.value.size === 0) return true
  return selectedLines.value.has(line.trim().toLowerCase())
}

function hasLineActivity(item: LineStatistic): boolean {
  return item.total !== 0 || item.warning !== 0 || item.overdue !== 0
}

const visibleLineStatistics = computed(() =>
  lineStatistics.value.filter((item) => matchesSelectedLine(item.line)),
)

const lineDetailColumns = computed(() =>
  visibleLineStatistics.value.filter(
    (item) => item.line !== '汇总' && hasLineActivity(item),
  ),
)

const LINE_SUMMARY_VISIBLE_LINE_COLS = 10
// 22px 表头字体下，SMT-12 等完整线体名称至少需要 100px；留出内边距避免截断。
const LINE_SUMMARY_LINE_COL_WIDTH_PX = 108

const lineDetailSummary = computed(() => {
  const rows = lineDetailColumns.value
  return {
    line: '统计',
    total: rows.reduce((sum, item) => sum + item.total, 0),
    warning: rows.reduce((sum, item) => sum + item.warning, 0),
    overdue: rows.reduce((sum, item) => sum + item.overdue, 0),
  }
})

const lineSummaryFitsColumns = computed(() =>
  lineDetailColumns.value.length <= LINE_SUMMARY_VISIBLE_LINE_COLS,
)

const lineSummaryScrollTableStyle = computed(() => {
  const count = lineDetailColumns.value.length
  if (count <= LINE_SUMMARY_VISIBLE_LINE_COLS) return undefined
  const tableWidth = count * LINE_SUMMARY_LINE_COL_WIDTH_PX
  return {
    width: `${tableWidth}px`,
    minWidth: `${tableWidth}px`,
  }
})

const visibleWarningList = computed(() =>
  warningList.value.filter((item) => matchesSelectedLine(item.area)),
)

const visibleOverdueList = computed(() =>
  overdueList.value.filter((item) => matchesSelectedLine(item.area)),
)

const sortedVisibleWarningList = computed(() =>
  [...visibleWarningList.value].sort((left, right) => left.remainingDays - right.remainingDays),
)

const sortedVisibleOverdueList = computed(() =>
  [...visibleOverdueList.value].sort((left, right) => left.remainingDays - right.remainingDays),
)

const {
  currentPage: specCurrentPage,
  pageInput: specPageInput,
  totalPages: specTotalPages,
  paginatedItems: paginatedSpecList,
  commitPageInput: commitSpecPageInput,
  handleFirstPage: handleSpecFirstPage,
  handlePreviousPage: handleSpecPreviousPage,
  handleNextPage: handleSpecNextPage,
  handleLastPage: handleSpecLastPage,
  resetPage: resetSpecPage,
} = useFeederTablePagination(specStatistics, feederPageSize)

const {
  currentPage: warningCurrentPage,
  pageInput: warningPageInput,
  totalPages: warningTotalPages,
  paginatedItems: paginatedWarningList,
  commitPageInput: commitWarningPageInput,
  handleFirstPage: handleWarningFirstPage,
  handlePreviousPage: handleWarningPreviousPage,
  handleNextPage: handleWarningNextPage,
  handleLastPage: handleWarningLastPage,
  resetPage: resetWarningPage,
} = useFeederTablePagination(sortedVisibleWarningList, feederPageSize)

const {
  currentPage: overdueCurrentPage,
  pageInput: overduePageInput,
  totalPages: overdueTotalPages,
  paginatedItems: paginatedOverdueList,
  commitPageInput: commitOverduePageInput,
  handleFirstPage: handleOverdueFirstPage,
  handlePreviousPage: handleOverduePreviousPage,
  handleNextPage: handleOverdueNextPage,
  handleLastPage: handleOverdueLastPage,
  resetPage: resetOverduePage,
} = useFeederTablePagination(sortedVisibleOverdueList, feederPageSize)

function detailPadRowCount(length: number): number {
  // 空态也要补满整页：空列表只渲染 1 行「暂无…数据」，而表体高度是按
  // feederPageSize（18）行吸附死的 —— 若这里返回 0，表内会留下 ~17 行的无网格留白。
  const renderedRows = Math.max(1, length)
  return Math.max(0, feederPageSize.value - renderedRows)
}

const specPadRowCount = computed(() => detailPadRowCount(paginatedSpecList.value.length))
const warningPadRowCount = computed(() => detailPadRowCount(paginatedWarningList.value.length))
const overduePadRowCount = computed(() => detailPadRowCount(paginatedOverdueList.value.length))

watch(selectedLine, () => {
  resetSpecPage()
  resetWarningPage()
  resetOverduePage()
  refreshDetailTableLayouts()
})

watch([specCurrentPage, warningCurrentPage, overdueCurrentPage], () => {
  refreshDetailTableLayouts()
})

const visibleStatusOverview = computed(() => {
  if (selectedLines.value.size === 0) return statusOverview.value

  const rows = visibleLineStatistics.value
  const warning = rows.reduce((sum, item) => sum + item.warning, 0)
  const overdue = rows.reduce((sum, item) => sum + item.overdue, 0)
  const total = rows.reduce((sum, item) => sum + item.total, 0)
  return {
    normal: Math.max(total - warning - overdue, 0),
    warning,
    overdue,
    online: total,
    offline: 0,
  }
})
const handleDataUpdate = (data: {
  statusOverview?: typeof statusOverview.value
  lineStatistics?: LineStatistic[]
  specStatistics?: SpecStatistic[]
  warningList?: Array<Partial<FeederRecord> & { feederNo?: string; line?: string; position?: string; overdueDays?: number }>
  overdueList?: Array<Partial<FeederRecord> & { feederNo?: string; line?: string; position?: string; overdueDays?: number }>
  sourceUpdatedAt?: string
}) => {
  const normalizeRecord = (
    item: Partial<FeederRecord> & { feederNo?: string; line?: string; position?: string; overdueDays?: number },
    isOverdue = false,
  ): FeederRecord => ({
    feederCode: item.feederCode ?? item.feederNo ?? '',
    area: item.area ?? item.line ?? '',
    station: item.station ?? item.position ?? '',
    maintenanceTime: item.maintenanceTime ?? '',
    maintainer: item.maintainer ?? '',
    remainingCount: item.remainingCount ?? 0,
    remainingDays: item.remainingDays ?? (isOverdue ? item.overdueDays ?? 0 : 0),
  })

  if (data.statusOverview) statusOverview.value = data.statusOverview
  if (data.lineStatistics) lineStatistics.value = data.lineStatistics
  if (data.specStatistics) specStatistics.value = data.specStatistics
  if (data.warningList) warningList.value = data.warningList.map((item) => normalizeRecord(item))
  if (data.overdueList) overdueList.value = data.overdueList.map((item) => normalizeRecord(item, true))
  applyDashboardSourceUpdatedAt(
    dataLoadedAt,
    typeof data.sourceUpdatedAt === 'string' ? data.sourceUpdatedAt : undefined,
  )
  refreshDetailTableLayouts()
}

onMounted(() => {
  if (!apiMode) {
    applyDashboardSourceUpdatedAt(dataLoadedAt)
    globalWSManager.subscribe('dashboard:feeder_maintenance:data', handleDataUpdate)
    globalWSManager.send({
      type: 'subscribe',
      subscriptionKeys: ['dashboard:feeder_maintenance:data'],
    })
    refreshDetailTableLayouts()
  }
})

onUnmounted(() => {
  if (!apiMode) globalWSManager.unsubscribe('dashboard:feeder_maintenance:data', handleDataUpdate)
})
</script>

<template>
  <div class="tech-dashboard dashboard-bg" data-ui-version="industrial-v2" data-dashboard-visual="operations-v2" data-dashboard="feeder-maintenance">
    <div class="dashboard-container">
      <TechHeader height="88px" side-width="320px" right-width="260px" tech-title="Feeder保养预警看板" reference-contract>
        <!-- <h1 class="tech-title">Feeder保养预警看板</h1> -->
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
        <section class="dashboard-surface status-panel" data-surface="overview" data-visual-region="feeder-status-overview" aria-label="Feeder状态">
          <div class="status-cards">
            <article class="status-card is-normal">
              <h2>正常</h2>
              <strong>{{ visibleStatusOverview.normal.toLocaleString() }}</strong>
              <div><span>线上</span><b>{{ visibleStatusOverview.normal.toLocaleString() }}</b></div>
              <div><span>线下</span><b>0</b></div>
            </article>
            <article class="status-card is-warning">
              <h2>预警</h2>
              <strong>{{ visibleStatusOverview.warning.toLocaleString() }}</strong>
              <div><span>线上</span><b>{{ visibleStatusOverview.warning.toLocaleString() }}</b></div>
              <div><span>线下</span><b>0</b></div>
            </article>
            <article class="status-card is-danger">
              <h2>超期</h2>
              <strong>{{ visibleStatusOverview.overdue.toLocaleString() }}</strong>
              <div><span>线上</span><b>{{ visibleStatusOverview.overdue.toLocaleString() }}</b></div>
              <div><span>线下</span><b>0</b></div>
            </article>
          </div>
        </section>

        <section class="dashboard-surface line-risk-panel" data-surface="analysis" data-visual-region="feeder-line-summary" aria-label="线体汇总">
          <div class="table-shell line-summary-shell">
            <div class="line-summary-frame">
              <div class="line-summary-pin">
                <table class="operations-table line-summary-table line-summary-table--pin">
                  <thead>
                    <tr>
                      <th scope="col">线体</th>
                      <th scope="col" class="summary-col">统计</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">总数</th>
                      <td class="summary-col">{{ lineDetailSummary.total.toLocaleString() }}</td>
                    </tr>
                    <tr>
                      <th scope="row" class="warning-text">预警总数</th>
                      <td class="summary-col warning-text">{{ lineDetailSummary.warning }}</td>
                    </tr>
                    <tr>
                      <th scope="row" class="danger-text">超期总数</th>
                      <td class="summary-col danger-text">{{ lineDetailSummary.overdue }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div
                class="line-summary-scroll"
                :class="lineSummaryFitsColumns ? 'is-fit-columns' : 'is-scroll-columns'"
                data-visual-scroll-container="feeder-line-summary-scroll"
              >
                <table
                  class="operations-table line-summary-table line-summary-table--scroll"
                  :class="lineSummaryFitsColumns ? 'is-fit-columns' : 'is-scroll-columns'"
                  :style="lineSummaryScrollTableStyle"
                >
                  <thead>
                    <tr>
                      <th v-for="item in lineDetailColumns" :key="item.line" scope="col">{{ item.line }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td v-for="item in lineDetailColumns" :key="`${item.line}-total`">{{ item.total.toLocaleString() }}</td>
                    </tr>
                    <tr>
                      <td v-for="item in lineDetailColumns" :key="`${item.line}-warning`" class="warning-text">{{ item.warning }}</td>
                    </tr>
                    <tr>
                      <td v-for="item in lineDetailColumns" :key="`${item.line}-overdue`" class="danger-text">{{ item.overdue }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>

        <section class="dashboard-surface spec-panel detail-table-panel" data-surface="table" data-visual-region="feeder-spec-table" aria-label="规格">
          <header class="panel-heading">
            <span class="panel-heading__identity">
              <IndustrialIcon name="package" tone="primary" decorative />
              <h2>规格</h2>
            </span>
          </header>

          <div class="detail-table-panel__body">
            <div ref="specTableShellRef" class="table-shell feeder-detail-table-shell">
              <table class="operations-table detail-table spec-table">
                <thead>
                  <tr>
                    <th>规格型号</th>
                    <th>总数</th>
                    <th>线下数量</th>
                    <th>线上数量</th>
                    <th>预警数量</th>
                    <th>待保养数量</th>
                  </tr>
                </thead>
                <tbody>
                  <template v-if="paginatedSpecList.length === 0">
                    <tr>
                      <td colspan="6">暂无规格数据</td>
                    </tr>
                  </template>
                  <template v-else>
                    <tr v-for="item in paginatedSpecList" :key="item.spec">
                      <td class="key-cell">{{ item.spec }}</td>
                      <td>{{ item.total.toLocaleString() }}</td>
                      <td>{{ item.offline }}</td>
                      <td class="success-text">{{ item.online }}</td>
                      <td class="warning-text">{{ item.warning }}</td>
                      <td class="warning-text">{{ item.pending }}</td>
                    </tr>
                  </template>
                  <!-- 空白行必须留在 v-if/v-else 之外：空态也补满整页，否则固定高度的表体会留白。 -->
                  <tr
                    v-for="index in specPadRowCount"
                    :key="`spec-pad-${index}`"
                    class="detail-table-pad-row"
                    aria-hidden="true"
                  >
                    <td colspan="6">&nbsp;</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <FeederDetailTablePagination
              :current-page="specCurrentPage"
              :total-pages="specTotalPages"
              :page-input="specPageInput"
              label="规格列表分页"
              @update:page-input="specPageInput = $event"
              @first="handleSpecFirstPage"
              @previous="handleSpecPreviousPage"
              @next="handleSpecNextPage"
              @last="handleSpecLastPage"
              @commit="commitSpecPageInput"
            />
          </div>
        </section>

        <section class="dashboard-surface warning-panel detail-table-panel" data-surface="analysis" data-visual-region="feeder-warning-table" aria-label="预警">
          <header class="panel-heading">
            <span class="panel-heading__identity">
              <IndustrialIcon name="warning" tone="warning" decorative />
              <h2>预警</h2>
            </span>
          </header>

          <div class="detail-table-panel__body">
            <div ref="warningTableShellRef" class="table-shell feeder-detail-table-shell">
              <table class="operations-table detail-table">
                <thead>
                  <tr>
                    <th>飞达代码</th>
                    <th>区域</th>
                    <th>站位</th>
                    <th>保养时间</th>
                    <th>保养人</th>
                    <th>剩余次数</th>
                    <th>剩余天数</th>
                  </tr>
                </thead>
                <tbody>
                  <template v-if="paginatedWarningList.length === 0">
                    <tr>
                      <td colspan="7">暂无预警数据</td>
                    </tr>
                  </template>
                  <template v-else>
                    <tr v-for="(item, index) in paginatedWarningList" :key="`${item.feederCode}-${item.area}-${item.station}-${index}`">
                      <td class="key-cell">{{ item.feederCode }}</td>
                      <td>{{ item.area }}</td>
                      <td>{{ item.station }}</td>
                      <td>{{ item.maintenanceTime }}</td>
                      <td>{{ item.maintainer }}</td>
                      <td class="warning-text">{{ item.remainingCount.toLocaleString() }}</td>
                      <td class="warning-text">{{ item.remainingDays }}</td>
                    </tr>
                  </template>
                  <!-- 空白行必须留在 v-if/v-else 之外：空态也补满整页，否则固定高度的表体会留白。 -->
                  <tr
                    v-for="index in warningPadRowCount"
                    :key="`warning-pad-${index}`"
                    class="detail-table-pad-row"
                    aria-hidden="true"
                  >
                    <td colspan="7">&nbsp;</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <FeederDetailTablePagination
              :current-page="warningCurrentPage"
              :total-pages="warningTotalPages"
              :page-input="warningPageInput"
              label="预警列表分页"
              @update:page-input="warningPageInput = $event"
              @first="handleWarningFirstPage"
              @previous="handleWarningPreviousPage"
              @next="handleWarningNextPage"
              @last="handleWarningLastPage"
              @commit="commitWarningPageInput"
            />
          </div>
        </section>

        <section class="dashboard-surface overdue-panel detail-table-panel" data-surface="critical" data-visual-region="feeder-overdue-table" aria-label="超期">
          <header class="panel-heading">
            <span class="panel-heading__identity">
              <IndustrialIcon name="exception" tone="danger" decorative />
              <h2>超期</h2>
            </span>
          </header>

          <div class="detail-table-panel__body">
            <div ref="overdueTableShellRef" class="table-shell feeder-detail-table-shell">
              <table class="operations-table detail-table">
                <thead>
                  <tr>
                    <th>飞达代码</th>
                    <th>区域</th>
                    <th>站位</th>
                    <th>保养时间</th>
                    <th>保养人</th>
                    <th>剩余次数</th>
                    <th>剩余天数</th>
                  </tr>
                </thead>
                <tbody>
                  <template v-if="paginatedOverdueList.length === 0">
                    <tr>
                      <td colspan="7">暂无超期数据</td>
                    </tr>
                  </template>
                  <template v-else>
                    <tr v-for="(item, index) in paginatedOverdueList" :key="`${item.feederCode}-${item.area}-${item.station}-${index}`">
                      <td class="key-cell">{{ item.feederCode }}</td>
                      <td>{{ item.area }}</td>
                      <td>{{ item.station }}</td>
                      <td>{{ item.maintenanceTime }}</td>
                      <td>{{ item.maintainer }}</td>
                      <td>{{ item.remainingCount.toLocaleString() }}</td>
                      <td class="danger-text">{{ item.remainingDays }}</td>
                    </tr>
                  </template>
                  <!-- 空白行必须留在 v-if/v-else 之外：空态也补满整页，否则固定高度的表体会留白。 -->
                  <tr
                    v-for="index in overduePadRowCount"
                    :key="`overdue-pad-${index}`"
                    class="detail-table-pad-row"
                    aria-hidden="true"
                  >
                    <td colspan="7">&nbsp;</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <FeederDetailTablePagination
              :current-page="overdueCurrentPage"
              :total-pages="overdueTotalPages"
              :page-input="overduePageInput"
              label="超期列表分页"
              @update:page-input="overduePageInput = $event"
              @first="handleOverdueFirstPage"
              @previous="handleOverduePreviousPage"
              @next="handleOverdueNextPage"
              @last="handleOverdueLastPage"
              @commit="commitOverduePageInput"
            />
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
  --dash-font-table-body: 18px;
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  --feeder-detail-released-rows: v-bind('String(FEEDER_DETAIL_TABLE_RELEASED_ROWS)');
  --feeder-detail-layout-row-height: 43px;
  --line-summary-col-width: 108px;
  --line-summary-label-col-width: 118px;
  --line-summary-stat-col-width: 92px;
  --line-summary-pin-width: calc(var(--line-summary-label-col-width) + var(--line-summary-stat-col-width));
  --line-summary-visible-line-cols: 10;
  --line-summary-scroll-viewport-width: calc(var(--line-summary-col-width) * var(--line-summary-visible-line-cols));
}

.tech-dashboard :deep(.tech-title) {
  font-size: var(--dash-font-title) !important;
}

:global([data-ui-version='industrial-v2'] .tech-dashboard .tech-title) {
  font-size: var(--dash-font-title) !important;
}

.dashboard-container {
  display: flex;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  box-sizing: border-box;
}

:deep(.tech-header-brand) {
  align-self: center;
}

.tech-title {
  flex: 2;
  margin: 0;
  text-align: center;
  font-size: var(--dash-font-title);
  letter-spacing: 0.04em;
  line-height: 1.2;
}

.main-content {
  display: grid;
  flex: 1 1 0;
  height: 100%;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  grid-template-rows:
    minmax(
      calc(148px + var(--feeder-detail-released-rows) * var(--feeder-detail-layout-row-height)),
      4.4fr
    )
    minmax(0, 18fr);
  gap: 10px;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.dashboard-surface {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  padding: 12px;
  overflow: hidden;
  border: 1px solid var(--refresh-line);
  border-radius: var(--refresh-radius);
  background: var(--refresh-surface-raised);
  box-shadow: var(--ui-panel-shadow);
}

.status-panel {
  grid-column: 1;
  grid-row: 1;
  align-self: stretch;
  padding-block: 8px;
}

.line-risk-panel {
  grid-column: 2 / 4;
  grid-row: 1;
  align-self: stretch;
  height: 100%;
  padding-block: 8px;
  overflow: hidden;
}

.spec-panel {
  grid-column: 1;
  grid-row: 2;
}

.warning-panel {
  grid-column: 2;
  grid-row: 2;
}

.overdue-panel {
  grid-column: 3;
  grid-row: 2;
  background: var(--refresh-surface-raised) !important;
}

.detail-table-panel {
  height: 100%;
  max-height: 100%;
  overflow: hidden;
}

.panel-heading {
  display: flex;
  flex: 0 0 42px;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--refresh-divider);
}

.panel-heading__identity {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
}

.panel-heading__identity > span {
  display: grid;
  min-width: 0;
  gap: 1px;
}

.panel-heading h2 {
  margin: 0;
  overflow: hidden;
  color: var(--text-primary);
  font-size: 20px;
  line-height: 1.25;
  font-weight: 800;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.panel-heading small {
  overflow: hidden;
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.panel-count {
  flex: 0 0 auto;
  padding: 3px 7px;
  border: 1px solid rgba(6, 103, 159, 0.72);
  border-radius: 999px;
  color: var(--text-secondary);
  background: color-mix(in srgb, var(--refresh-blue) 10%, var(--refresh-surface-raised));
  font-size: 11px;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

.panel-count.is-warning {
  border-color: color-mix(in srgb, var(--accent-orange) 42%, transparent);
  color: var(--accent-orange);
}

.panel-count.is-danger {
  border-color: color-mix(in srgb, var(--accent-red) 48%, transparent);
  color: var(--accent-red);
}

.status-cards {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  min-width: 0;
  min-height: 0;
}

.status-card {
  display: grid;
  grid-template-columns: 1fr 1fr;
  grid-template-rows: auto auto minmax(0, 1fr);
  align-content: start;
  min-width: 0;
  padding: 10px 12px 12px;
  border-right: 1px solid var(--refresh-divider);
  background: color-mix(in srgb, var(--refresh-blue) 11%, var(--refresh-surface-raised));
  text-align: center;
}

.status-card:last-child {
  border-right: 0;
}

.status-card h2 {
  grid-column: 1 / -1;
  margin: 0;
  color: var(--text-primary);
  font-size: 22px;
  line-height: 1.15;
  font-weight: 800;
  letter-spacing: 0.04em;
}

.status-card > strong {
  grid-column: 1 / -1;
  padding: 6px 0 10px;
  color: var(--text-primary);
  font-size: 40px;
  line-height: 1;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}

.status-card > div {
  display: grid;
  gap: 4px;
  align-content: center;
  min-width: 0;
  color: var(--text-muted);
  font-size: 14px;
  line-height: 1.2;
}

.status-card > div span {
  display: block;
  color: #f5fbff;
  font-size: 18px;
  font-weight: 700;
  letter-spacing: 0.04em;
}

.status-card > div + div {
  border-left: 1px solid rgba(18, 92, 141, 0.4);
}

.status-card b {
  display: block;
  color: var(--text-primary);
  font-size: 22px;
  line-height: 1.1;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}

.status-card.is-normal h2,
.status-card.is-normal b {
  color: var(--accent-green);
}

.status-card.is-warning h2,
.status-card.is-warning b {
  color: var(--accent-orange);
}

.status-card.is-danger h2,
.status-card.is-danger b {
  color: var(--accent-red);
}

.detail-table-panel__body {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  justify-content: flex-start;
  overflow: hidden;
}

.detail-table-panel .table-shell {
  flex: 1 1 auto;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: hidden;
  scroll-snap-type: none;
}

/*
 * 行高契约必须 `!important`：
 *   主题的 `html [data-ui-version='industrial-v2'] table:not(.summary-table):not(.reference-table)
 *   :is(th, td) { height: 30px }`（`src/styles/dashboard-refresh.css`）在**压缩构建**里会多出一条
 *   `:-webkit-any(th, td)` 变体（lightningcss 为 Chrome 70 降级 `:is()`），而 `:-webkit-any()` 被计为
 *   一个额外类级特异性 → 该规则 (0,4,3) 反超本规则 (0,3,3) → 本表 18 行被压成 30px（表 570px），
 *   而表体高度仍是按 18 行吸附的 966px → **数据行与翻页按钮之间留白 400px**。
 *   dev（`:is()`，与本规则 (0,3,3) 打平、靠源码顺序取胜）看不到，只在用户环境复现。
 *   与 `dashboard-refresh.css` 里 `--repair-table-row-height` 的写法保持一致。
 *   只钉行高，不动主题给的 border / padding / white-space —— 已审外观保持不变。
 */
.feeder-detail-table-shell .detail-table tbody tr td,
.feeder-detail-table-shell .detail-table-pad-row td {
  height: var(--feeder-detail-row-height, 43px) !important;
  min-height: var(--feeder-detail-row-height, 43px) !important;
  max-height: var(--feeder-detail-row-height, 43px) !important;
  padding-top: 2px;
  padding-bottom: 2px;
  box-sizing: border-box;
  vertical-align: middle;
}

.table-shell {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
}

.feeder-detail-table-shell {
  overscroll-behavior: contain;
  overflow-x: hidden;
  overflow-y: hidden;
}

.feeder-detail-table-shell .operations-table th,
.feeder-detail-table-shell .operations-table td,
.feeder-detail-table-shell .detail-table th,
.feeder-detail-table-shell .detail-table td {
  overflow: hidden;
  text-overflow: clip;
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: break-word;
  hyphens: auto;
}

.operations-table {
  width: 100%;
  table-layout: fixed;
  border-collapse: separate;
  border-spacing: 0;
  color: var(--text-primary);
  font-size: 16px;
  font-variant-numeric: tabular-nums;
}

.operations-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  height: 38px;
  min-height: 38px;
  padding: 0 8px;
  color: var(--text-secondary);
  background: color-mix(in srgb, var(--refresh-blue) 14%, var(--refresh-surface-raised));
  border-bottom: 1px solid var(--refresh-divider);
  font-size: 15px;
  font-weight: 600;
  text-align: center;
  white-space: nowrap;
}

.operations-table td {
  height: 43px;
  padding: 4px 8px;
  overflow: hidden;
  border-bottom: 1px solid rgba(18, 92, 141, 0.42);
  color: var(--text-primary);
  font-size: 16px;
  line-height: 1.25;
  text-overflow: ellipsis;
  text-align: center;
  white-space: nowrap;
}

.operations-table tbody tr:nth-child(even) td {
  background: color-mix(in srgb, var(--refresh-blue) 4%, var(--refresh-surface));
}

.operations-table tbody tr:last-child td {
  border-bottom-color: transparent;
}

.operations-table tbody tr:hover td {
  background: rgba(0, 216, 243, 0.06);
}

.operations-table .key-cell {
  color: var(--text-primary);
  font-weight: 700;
}

.detail-table {
  width: 100%;
  table-layout: fixed;
}

.detail-table th {
  height: auto;
  min-height: 38px;
  padding: 6px 6px;
  overflow: hidden;
  white-space: nowrap;
  font-size: 15px;
  line-height: 1.25;
  vertical-align: middle;
}

.feeder-detail-table-shell .operations-table th,
.feeder-detail-table-shell .detail-table th {
  height: auto;
  min-height: 46px;
  padding: 8px 8px;
  color: #f5fbff;
  font-size: 22px;
  line-height: 1.15;
  font-weight: 700;
  letter-spacing: 0.02em;
}

.feeder-detail-table-shell .operations-table td,
.feeder-detail-table-shell .detail-table td {
  font-size: var(--dash-font-table-body);
  line-height: 1.1;
}

.detail-table td {
  padding: 0 6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: normal;
  overflow-wrap: break-word;
  word-break: normal;
  font-size: 16px;
  line-height: 1.35;
  vertical-align: middle;
}

.spec-table th,
.spec-table td {
  white-space: nowrap;
  overflow-wrap: normal;
  word-break: keep-all;
}

.detail-table-pad-row td {
  color: transparent;
  user-select: none;
  border-bottom-color: transparent;
}

.feeder-detail-table-shell .detail-table tbody tr:not(.detail-table-pad-row):last-child td {
  border-bottom-color: transparent;
}

.detail-table-pad-row:hover td {
  background: inherit;
}

.line-summary-shell {
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  width: 100%;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: hidden;
}

.line-summary-frame {
  display: flex;
  align-items: stretch;
  width: 100%;
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: hidden;
}

.line-summary-pin,
.line-summary-scroll {
  height: 100%;
  min-height: 0;
}

.line-summary-pin {
  position: relative;
  z-index: 2;
  flex: 0 0 var(--line-summary-pin-width);
  width: var(--line-summary-pin-width);
  overflow: hidden;
  box-shadow: 6px 0 12px -8px rgba(0, 0, 0, 0.55);
}

.line-summary-scroll {
  flex: 1 1 0;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: thin;
}

.line-summary-scroll.is-scroll-columns {
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  -webkit-overflow-scrolling: touch;
}

.line-summary-scroll::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

.line-summary-table {
  height: 100%;
  border-collapse: separate;
  border-spacing: 0;
}

.line-summary-table--pin {
  width: var(--line-summary-pin-width);
  min-width: var(--line-summary-pin-width);
  table-layout: fixed;
}

.line-summary-table--pin th:first-child,
.line-summary-table--pin tbody th {
  width: var(--line-summary-label-col-width);
  min-width: var(--line-summary-label-col-width);
  max-width: var(--line-summary-label-col-width);
  padding-inline: 6px;
  box-sizing: border-box;
}

.line-summary-table--pin th.summary-col,
.line-summary-table--pin td.summary-col {
  width: var(--line-summary-stat-col-width);
  min-width: var(--line-summary-stat-col-width);
  max-width: var(--line-summary-stat-col-width);
  padding-inline: 6px;
  box-sizing: border-box;
}

.line-summary-table--scroll.is-fit-columns {
  width: 100%;
  min-width: 100%;
  table-layout: fixed;
}

.line-summary-table--scroll.is-scroll-columns {
  width: max-content;
  min-width: 100%;
  table-layout: fixed;
}

.line-summary-table--scroll.is-scroll-columns th,
.line-summary-table--scroll.is-scroll-columns td {
  width: var(--line-summary-col-width);
  min-width: var(--line-summary-col-width);
  max-width: var(--line-summary-col-width);
}

.line-summary-table--scroll.is-fit-columns th,
.line-summary-table--scroll.is-fit-columns td {
  width: auto;
  min-width: 0;
  max-width: none;
}

.line-summary-table.operations-table th,
.line-summary-table.operations-table td {
  position: static;
  top: auto;
  height: auto;
  min-height: 0;
}

.line-summary-table tr {
  height: 25%;
}

.line-summary-table th,
.line-summary-table td {
  width: var(--line-summary-col-width, 88px);
  min-width: var(--line-summary-col-width, 88px);
  height: auto;
  min-height: 0;
  max-height: none;
  padding: 4px 8px;
  font-size: 22px;
  line-height: 1.2;
  vertical-align: middle;
  text-align: center;
  white-space: nowrap;
  box-sizing: border-box;
}

.line-summary-table th {
  font-size: 22px;
  font-weight: 700;
  color: var(--text-secondary);
  background: color-mix(in srgb, var(--refresh-blue) 14%, var(--refresh-surface-raised));
  border-bottom: 1px solid var(--refresh-divider);
}

.line-summary-table tbody th {
  font-size: 20px;
  font-weight: 700;
  color: var(--text-primary);
  background: var(--refresh-surface-raised);
  border-bottom: 1px solid rgba(18, 92, 141, 0.42);
}

.line-summary-table--pin tbody th {
  font-size: 19px;
}

.line-summary-table td {
  color: var(--text-primary);
  border-bottom: 1px solid rgba(18, 92, 141, 0.42);
}

.line-summary-table tbody tr:nth-child(even) th,
.line-summary-table tbody tr:nth-child(even) td {
  background: color-mix(in srgb, var(--refresh-blue) 4%, var(--refresh-surface));
}

.line-summary-table tbody tr:hover th,
.line-summary-table tbody tr:hover td {
  background: rgba(0, 216, 243, 0.06);
}

.line-summary-table--pin .summary-col {
  background: color-mix(in srgb, var(--refresh-blue) 12%, var(--refresh-surface-raised));
  font-weight: 700;
}

.line-summary-table--pin thead th.summary-col {
  background: color-mix(in srgb, var(--refresh-blue) 18%, var(--refresh-surface-raised));
}

.line-summary-table--pin tbody tr:nth-child(even) td.summary-col {
  background: color-mix(in srgb, var(--refresh-blue) 16%, var(--refresh-surface));
}

.line-summary-table--pin tbody tr:hover td.summary-col {
  background: color-mix(in srgb, var(--accent-cyan) 10%, var(--refresh-surface-raised));
}

.success-text { color: var(--accent-green) !important; }
.warning-text { color: var(--accent-orange) !important; }
.danger-text { color: var(--accent-red) !important; }

.line-summary-table tbody th.warning-text,
.line-summary-table tbody th.danger-text {
  background: inherit;
}

.cell-stack {
  display: grid;
  min-width: 0;
  gap: 2px;
}

.cell-stack strong,
.cell-stack small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cell-stack strong {
  color: var(--text-primary);
  font-size: 15px;
  font-weight: 600;
}

.cell-stack small {
  color: var(--text-muted);
  font-size: 13px;
}
</style>
