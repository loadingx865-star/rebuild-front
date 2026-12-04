<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import BaseChart from '@/components/chart/BaseChart.vue'
import IndustrialIcon from '@/components/dashboard/IndustrialIcon.vue'
import PersonnelPhotoImage from '@/components/dashboard/PersonnelPhotoImage.vue'
import FeederDetailTablePagination from '@/components/dashboard/FeederDetailTablePagination.vue'
import TechHeader from '@/components/common/TechHeader.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import { chartColors, chartRgba } from '@/config/chartColors'
import type { EChartsOptionType } from '@/plugins/echarts'
import { globalWSManager } from '@/websocket/globalManager'
import { isDashboardApiMode } from '@/api/dashboardMode'
import { fetchBoardTestStatusSnapshot } from '@/api/legacyDashboardSnapshots'
import { parseBoardTestStationSelection } from '@/api/kbn15StationFilters'
import { clearDashboardSnapshotCache } from '@/api/dashboardSnapshots'
import { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'
import { useDashboardSnapshotDisplay } from '@/composables/useDashboardSnapshotDisplay'
import DashboardSnapshotStatusBanner from '@/components/dashboard/DashboardSnapshotStatusBanner.vue'
import { buildDashboardQuery } from '@/api/dashboardQuery'
import { applyDashboardSourceUpdatedAt, useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'
import type { DashboardSnapshotPhase } from '@/utils/dashboardSnapshotStatus'
import { getDisplayFullscreenElement, isDisplayFullscreenActive, onDisplayFullscreenChange } from '@/utils/displayFullscreen'
import { attachDetailTableRowSnap, releaseDetailTableRowSnapForElement } from '@/composables/useDetailTableRowSnap'
import { useFeederTablePagination } from '@/composables/useFeederTablePagination'
import { copyRecord } from '@/utils/plainRecord'
import { useMessage } from '@/composables/useMessage'

const props = withDefaults(
  defineProps<{
    previewQuery?: Record<string, string>
    contentHeightScope?: string
  }>(),
  {
    previewQuery: () => ({}),
    contentHeightScope: '',
  },
)

const route = useRoute()
const { showMessage } = useMessage()

const dataLoadedAt = ref<string | null>(null)
interface TestHistoryItem {
  pass: boolean
  sn?: string
  resource?: string
  status?: string
}

interface TestStatusItem {
  bigLine?: string
  workshop?: string
  line?: string
  model: string
  station: number
  testCount: number
  ncTotal: number
  rft: string
  testSuccess: number
  testFail: number
  testHistory: TestHistoryItem[]
  yield: number | null
  defectRate: number | null
  recentTestCount?: number
  recentSuccess?: number
  recentFail?: number
}

type DashboardMode = '简化版' | '明细版'

interface DetailOverview {
  target: number
  totalInput: number
  totalOutput: number
  firstPassYield: number | null
  finalYield: number | null
}

interface DetailWorkOrder {
  baseName?: string
  mfgDeptName?: string
  shopFloorName?: string
  processSectionName?: string
  line?: string
  model?: string
  workingDay?: string
  shiftDescription?: string
  shiftType?: string
  workOrderNo: string
  openedCount: number
  input: number
  output: number
  completed: number
  remaining: number
}

interface DetailStaffMember {
  line?: string
  role: string
  name: string
  phone: string
  photoUrl: string
}

interface DetailPersonnelRow {
  line: string
  leaderName: string
  leaderPhone: string
  leaderPhotoUrl: string
  meName: string
  mePhone: string
  mePhotoUrl: string
  ipqcName: string
  ipqcPhone: string
  ipqcPhotoUrl: string
  peName: string
  pePhone: string
  pePhotoUrl: string
}

interface ProductionSummaryItem {
  line: string
  inputQtyPerHour: number
  outputQtyPerHour: number
  outputTargetPerHour: number
  targetHour: number
  differenceValue: number
  totalPlanHours: number
  avgInputQty: number
  avgOutputQty: number
}

interface YieldRateRow {
  firstPassYieldLabel: string
  finalYieldLabel: string
  baseName: string
  departmentName: string
  workshop: string
  processSection: string
  line: string
  site: string
  customerModel: string
  projectCode: string
  workingDate: string
  shiftDescription: string
  shiftType: string
  firstPassYield: number | null
  firstPassTarget: number | null
  finalYield: number | null
  finalTarget: number | null
}

interface RecentSnDetail {
  bigLine: string
  workshop: string
  line: string
  operation: string
  resource: string
  serialNumber: string
  rn: number | null
  actionResult: number | null
  statusText: string
}

const STAFF_FALLBACK_PHOTOS: Record<string, string> = {
  组长: '/assets/staff/leader.png',
  PE: '/assets/staff/pe.png',
  PFE: '/assets/staff/pe.png',
  ME: '/assets/staff/me.png',
  IPQC: '/assets/staff/ipqc.png',
}

function detailStaffFallbackPhoto(role: string): string {
  return STAFF_FALLBACK_PHOTOS[role.trim()] || '/assets/staff/leader.png'
}

const resolveDashboardMode = (value: unknown): DashboardMode | null =>
  value === '简化版' || value === '明细版' ? value : null

const dashboardMode = computed<DashboardMode>(
  () => resolveDashboardMode(props.previewQuery.mode) ?? resolveDashboardMode(route.query.mode) ?? '明细版',
)
const isDetailMode = computed(() => dashboardMode.value === '明细版')
const dashboardRootRef = ref<HTMLElement | null>(null)
const dashboardContentRef = ref<HTMLElement | null>(null)
const detailOrdersPanelRef = ref<HTMLElement | null>(null)
const statusTableWrapperRef = ref<HTMLElement | null>(null)
const BOARD_TEST_STATUS_VISIBLE_BODY_ROWS = 20
/**
 * 每页条数 = 一屏可见行数（20）：翻一页正好换一屏，不会出现「上一页的半屏 + 下一页的半屏」。
 * 两个数必须同源 —— 页面行数由 `targetBodyRowCount` 决定，分页切片必须跟它一致，
 * 否则第二页的第 1 行会被滚出可视区。
 */
const BOARD_TEST_STATUS_PAGE_SIZE = BOARD_TEST_STATUS_VISIBLE_BODY_ROWS
/** 制程段状态表的列数（空态 colspan 与加载骨架行共用，避免两处各写一个 11）。 */
const BOARD_TEST_STATUS_COLUMN_COUNT = 11
let statusTableRowSnap: ReturnType<typeof attachDetailTableRowSnap> | undefined
let contentHeightFrame: number | undefined
let lastReportedDetailHeight = 0
let detailContentResizeObserver: ResizeObserver | undefined
let contentHeightReporterActive = false

function reportDetailContentHeight(): void {
  if (typeof window === 'undefined' || !contentHeightReporterActive) return
  if (!isDetailMode.value) {
    lastReportedDetailHeight = 1440
    window.dispatchEvent(new CustomEvent('dashboard:content-height', {
      detail: { dashboard: 'board-test-status', mode: dashboardMode.value, scope: props.contentHeightScope, height: 1440 },
    }))
    return
  }

  const root = dashboardRootRef.value
  const content = dashboardContentRef.value
  if (!root || !content) return
  const rootStyle = window.getComputedStyle(root)
  const paddingBottom = Number.parseFloat(rootStyle.paddingBottom) || 0
  const naturalHeight = Math.ceil(content.offsetTop + content.scrollHeight + paddingBottom)
  const height = Math.max(1440, naturalHeight)
  if (height === lastReportedDetailHeight) return
  lastReportedDetailHeight = height
  window.dispatchEvent(new CustomEvent('dashboard:content-height', {
    detail: { dashboard: 'board-test-status', mode: dashboardMode.value, scope: props.contentHeightScope, height },
  }))
}

function scheduleDetailContentHeightReport(): void {
  if (typeof window === 'undefined' || !contentHeightReporterActive) return
  if (contentHeightFrame !== undefined) window.cancelAnimationFrame(contentHeightFrame)
  void nextTick(() => {
    contentHeightFrame = window.requestAnimationFrame(() => {
      contentHeightFrame = undefined
      refreshStatusTableRowLayout()
      syncDetailOrdersHeadGutter()
      reportDetailContentHeight()
    })
  })
}

function handleDetailStaffImageError(event: Event): void {
  if (event.target instanceof HTMLImageElement) event.target.style.visibility = 'hidden'
  scheduleDetailContentHeightReport()
}

function activateDetailContentReporter(): void {
  if (typeof window === 'undefined' || contentHeightReporterActive) return
  contentHeightReporterActive = true
  window.addEventListener('dashboard:scaleChange', scheduleDetailContentHeightReport)
  if ('ResizeObserver' in window && dashboardRootRef.value && dashboardContentRef.value) {
    detailContentResizeObserver = new ResizeObserver(scheduleDetailContentHeightReport)
    detailContentResizeObserver.observe(dashboardRootRef.value)
    detailContentResizeObserver.observe(dashboardContentRef.value)
  }
  scheduleDetailContentHeightReport()
}

function deactivateDetailContentReporter(): void {
  contentHeightReporterActive = false
  if (typeof window !== 'undefined') window.removeEventListener('dashboard:scaleChange', scheduleDetailContentHeightReport)
  if (contentHeightFrame !== undefined && typeof window !== 'undefined') window.cancelAnimationFrame(contentHeightFrame)
  contentHeightFrame = undefined
  detailContentResizeObserver?.disconnect()
  detailContentResizeObserver = undefined
}

function releaseStatusTableRowLayout(): void {
  const wrap = statusTableWrapperRef.value
  if (wrap) releaseDetailTableRowSnapForElement(wrap)
  statusTableRowSnap?.cleanup()
  statusTableRowSnap = undefined
}

function bindStatusTableRowLayout(): void {
  releaseStatusTableRowLayout()
  const wrap = statusTableWrapperRef.value
  if (!wrap) return

  /*
   * 两个模式都必须走 `targetBodyRowCount` 分支（固定 20 行 + 表头）。
   *
   * 真原因（2026-09-28 自查实测）：`useDetailTableRowSnap` 在不传 targetBodyRowCount 时
   * 用 `getBoundingClientRect()` 量表头高 → 在 2K 画布被 transform 缩放的视口上得到的是
   * **视觉像素**（HD 下 30px），但它却用 **布局像素** 写进
   * `--detail-table-scroll-padding-top`。于是浏览器 `scroll-snap-type: y proximity`
   * （全局 dashboard-refresh.css 给 `.table-wrapper` 的）按错误的 scroll-padding 吸附，
   * 把简化版的 `.table-wrapper` 停在 `scrollTop: 29`（实测 HD/WXGA/FHD 分别 29/28/15），
   * **首行被粘性表头盖住一半** —— 正是 0926 第 4 条「首、尾行显示不全」。
   * 明细版因为一直传 targetBodyRowCount（该分支直接把 `headerHeight = rowStride`，
   * 布局像素，是对的）所以不受影响。
   */
  statusTableRowSnap = attachDetailTableRowSnap(wrap, {
    sectionSelector: '.data-panel',
    // 分页器常驻在面板底部：不把它的高度从「可用高度」里扣掉，表体会把它顶出面板（overflow:hidden）。
    excludeSelectors: ['.section-heading', '.data-panel-pagination'],
    resizeHeight: true,
    scrollSnap: true,
    targetBodyRowCount: BOARD_TEST_STATUS_VISIBLE_BODY_ROWS,
    defaultRowHeight: 44,
    defaultHeaderHeight: 44,
    minRowHeight: 42,
    rowHeightCssVar: '--board-test-status-row-height',
    headHeightCssVar: '--board-test-status-head-row-height',
  })
  wrap.dataset.detailRowSnap = 'managed'
}

function refreshStatusTableRowLayout(): void {
  statusTableRowSnap?.refreshLayout()
}

/**
 * 「工单明细」表头/表体是两张表：表体自己带纵向滚动条（`overflow-y: auto`）。
 * 纵向滚动条吃掉的是**表体的可用宽度**，表头没有 → 两张表虽然都是 `width: 100%`，
 * 列宽（当前 `30% + 17.2% + 4×13.2%`）按各自的宽度换算，于是从第 2 列起逐列左移，最右一列
 * 实测偏 13~17px（= 滚动条宽）：表头「剩余数量」压在数据右侧、数字看起来跑到
 * 「完工」下面 —— 用户 2026-09-28 报的「工单明细有一点点小问题」。
 *
 * 这里按仓库既有做法（`useDetailTableRowSnap` 给 `.usage-table-shell` 表头补 padding）
 * 量出滚动条实宽写进 `--detail-orders-head-gutter`，由 CSS 从表头宽度里扣掉。
 * overlay 滚动条（macOS 默认）量到 0 → 与改前逐像素相同（零回归）。
 */
let detailOrdersHeadGutter = -1
let detailOrdersHeadGutterHost: HTMLElement | null = null

function syncDetailOrdersHeadGutter(): void {
  const panel = detailOrdersPanelRef.value
  const bodyScroll = panel?.querySelector<HTMLElement>('.detail-orders-body-scroll')
  if (!panel || !bodyScroll) {
    detailOrdersHeadGutterHost = null
    detailOrdersHeadGutter = -1
    return
  }

  const gutter = Math.max(0, bodyScroll.offsetWidth - bodyScroll.clientWidth)
  // 面板在简化版/明细版切换时会被 v-if 重建，缓存必须跟元素绑定，否则新面板拿不到变量。
  if (panel === detailOrdersHeadGutterHost && gutter === detailOrdersHeadGutter) return
  detailOrdersHeadGutterHost = panel
  detailOrdersHeadGutter = gutter
  panel.style.setProperty('--detail-orders-head-gutter', `${gutter}px`)
}

const detailOverview = ref<DetailOverview>({
  target: 7040,
  totalInput: 1116,
  totalOutput: 464,
  firstPassYield: null,
  finalYield: null,
})

const detailWorkOrders = ref<DetailWorkOrder[]>([
  { workOrderNo: '105THZ3L26511004ZB', openedCount: 585, input: 545, output: 256, completed: 0, remaining: 585 },
  { workOrderNo: '105THZ3L26511005ZB', openedCount: 585, input: 545, output: 545, completed: 0, remaining: 585 },
  { workOrderNo: '105THZ3L26512001ZB', openedCount: 13, input: 13, output: 0, completed: 0, remaining: 13 },
  { workOrderNo: '105THZ3L26512002ZB', openedCount: 13, input: 13, output: 13, completed: 0, remaining: 13 },
  { workOrderNo: '105THZ3L26511008ZB', openedCount: 8000, input: 4, output: 4, completed: 0, remaining: 8000 },
])

const detailStaff = ref<DetailStaffMember[]>([])
const detailPersonnelRows = ref<DetailPersonnelRow[]>([])
const productionSummary = ref<ProductionSummaryItem[]>([])
const yieldRateRows = ref<YieldRateRow[]>([])
const recentSnDetails = ref<RecentSnDetail[]>([])
const recentSnRowKey = (detail: RecentSnDetail, index: number) => [
  detail.line,
  detail.resource,
  detail.operation,
  detail.serialNumber,
  detail.rn ?? '',
  index,
].join('|')

const gaugeDisplayYield = (value: number | null) => (value == null ? 0 : value)

const resolvedFirstPassYield = computed(() => {
  if (detailOverview.value.firstPassYield != null) return detailOverview.value.firstPassYield
  return yieldRateRows.value.find((row) => row.firstPassYield != null)?.firstPassYield ?? null
})

const resolvedFinalYield = computed(() => {
  if (detailOverview.value.finalYield != null) return detailOverview.value.finalYield
  return yieldRateRows.value.find((row) => row.finalYield != null)?.finalYield ?? null
})

const createYieldGaugeOption = (value: number | null, label: string): EChartsOptionType => {
  const displayValue = gaugeDisplayYield(value)
  /*
   * 原型 04「产值分析」良率环：240° 圆环 + 环内「数值 / 名称」两行，无指针。
   * 轴向与内文字位对齐蓝图实现（startAngle 210 → endAngle -30），
   * 只按 2560 画布放大字号与环宽。
   */
  return {
  animation: false,
  series: [
    {
      type: 'gauge',
      startAngle: 210,
      endAngle: -30,
      center: ['50%', '54%'],
      radius: '84%',
      min: 0,
      max: 100,
      pointer: { show: false },
      progress: {
        show: true,
        roundCap: true,
        width: 18,
        itemStyle: { color: chartColors.accent },
      },
      axisLine: {
        roundCap: true,
        lineStyle: {
          width: 18,
          color: [[1, chartRgba.barTrack]],
        },
      },
      axisTick: { show: false },
      splitLine: { show: false },
      axisLabel: { show: false },
      anchor: { show: false },
      title: {
        show: true,
        color: chartColors.accent,
        fontSize: 26,
        fontWeight: 700,
        offsetCenter: [0, '40%'],
      },
      detail: {
        valueAnimation: false,
        color: chartColors.textLight,
        fontSize: 42,
        fontWeight: 700,
        formatter: value == null ? '--' : `${displayValue}%`,
        offsetCenter: [0, '-10%'],
      },
      data: [{ value: displayValue, name: label }],
    },
  ],
}
}

const firstPassYieldOption = computed(() => createYieldGaugeOption(resolvedFirstPassYield.value, '一次良率'))
const finalYieldOption = computed(() => createYieldGaugeOption(resolvedFinalYield.value, '最终良率'))

const testStatusData = ref<TestStatusItem[]>([
  {
    model: 'ST101U_BF_02',
    station: 149,
    testCount: 144,
    ncTotal: 2,
    rft: 'CAL',
    testSuccess: 42,
    testFail: 0,
    testHistory: [
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
    ],
    yield: 47.82,
    defectRate: 7.17,
  },
  {
    model: 'ST101U_CAL02',
    station: 100,
    testCount: 97,
    ncTotal: 3,
    rft: 'RFT',
    testSuccess: 21,
    testFail: 19,
    testHistory: [
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
    ],
    yield: 37.27,
    defectRate: 5.59,
  },
  {
    model: 'ST101U_BF_04',
    station: 95,
    testCount: 134,
    ncTotal: 2,
    rft: 'MBT',
    testSuccess: 28,
    testFail: 37,
    testHistory: [
      { pass: true },
      { pass: false },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: false },
      { pass: true },
    ],
    yield: 30.33,
    defectRate: 3.47,
  },
  {
    model: 'ST101U_BF_05',
    station: 36,
    testCount: 34,
    ncTotal: 2,
    rft: 'BOX',
    testSuccess: 6,
    testFail: 1,
    testHistory: [
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
    ],
    yield: 34.48,
    defectRate: 4.67,
  },
  {
    model: 'ST101U_MBT_01',
    station: 251,
    testCount: 240,
    ncTotal: 1,
    rft: 'CAL',
    testSuccess: 66,
    testFail: 1,
    testHistory: [
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
    ],
    yield: 26.4,
    defectRate: 3.27,
  },
  {
    model: 'ST101U_BF_08',
    station: 92,
    testCount: 91,
    ncTotal: 1,
    rft: 'RFT',
    testSuccess: 25,
    testFail: 28,
    testHistory: [
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
    ],
    yield: 33.7,
    defectRate: 5.67,
  },
  {
    model: 'ST101U_MBT_14',
    station: 160,
    testCount: 157,
    ncTotal: 3,
    rft: 'MBT',
    testSuccess: 55,
    testFail: 53,
    testHistory: [
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
    ],
    yield: 35.3,
    defectRate: 5.2,
  },
  {
    model: 'ST101U_CAL05',
    station: 109,
    testCount: 104,
    ncTotal: 2,
    rft: 'BOX',
    testSuccess: 28,
    testFail: 28,
    testHistory: [
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
    ],
    yield: 48.16,
    defectRate: 6.33,
  },
  {
    model: 'ST101U_BF_03',
    station: 124,
    testCount: 103,
    ncTotal: 1,
    rft: 'CAL',
    testSuccess: 35,
    testFail: 35,
    testHistory: [
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
    ],
    yield: 43.93,
    defectRate: 5.43,
  },
  {
    model: 'ST101U_CAL11',
    station: 90,
    testCount: 88,
    ncTotal: 2,
    rft: 'RFT',
    testSuccess: 22,
    testFail: 22,
    testHistory: [
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
    ],
    yield: 19.92,
    defectRate: 2.48,
  },
  {
    model: 'ST101U_MBT_15',
    station: 198,
    testCount: 198,
    ncTotal: 0,
    rft: 'MBT',
    testSuccess: 56,
    testFail: 56,
    testHistory: [
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: false },
    ],
    yield: 28.27,
    defectRate: 11.27,
  },
  {
    model: 'ST101U_BOX_09',
    station: 370,
    testCount: 321,
    ncTotal: 0,
    rft: 'BOX',
    testSuccess: 215,
    testFail: 215,
    testHistory: [
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
    ],
    yield: 21.24,
    defectRate: 31.9,
  },
  {
    model: 'ST101U_CAL08',
    station: 66,
    testCount: 64,
    ncTotal: 0,
    rft: 'CAL',
    testSuccess: 17,
    testFail: 17,
    testHistory: [
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
    ],
    yield: 30.35,
    defectRate: 4.62,
  },
  {
    model: 'ST101U_CAL02',
    station: 68,
    testCount: 68,
    ncTotal: 0,
    rft: 'RFT',
    testSuccess: 31,
    testFail: 31,
    testHistory: [
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
    ],
    yield: 34.88,
    defectRate: 5.35,
  },
  {
    model: 'ST101U_BF_04',
    station: 118,
    testCount: 118,
    ncTotal: 0,
    rft: 'MBT',
    testSuccess: 31,
    testFail: 31,
    testHistory: [
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
    ],
    yield: 34.35,
    defectRate: 5.7,
  },
  {
    model: 'ST101U_BF_06',
    station: 111,
    testCount: 111,
    ncTotal: 0,
    rft: 'BOX',
    testSuccess: 32,
    testFail: 32,
    testHistory: [
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
    ],
    yield: 40.14,
    defectRate: 6.2,
  },
  {
    model: 'ST101U_BF_10',
    station: 52,
    testCount: 52,
    ncTotal: 0,
    rft: 'CAL',
    testSuccess: 10,
    testFail: 10,
    testHistory: [
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
    ],
    yield: 17.35,
    defectRate: 2.6,
  },
  {
    model: 'ST101U_BF_07',
    station: 104,
    testCount: 104,
    ncTotal: 0,
    rft: 'RFT',
    testSuccess: 33,
    testFail: 33,
    testHistory: [
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: true },
      { pass: false },
      { pass: true },
      { pass: true },
      { pass: true },
    ],
    yield: 35.26,
    defectRate: 5.2,
  },
])

// 以现有演示记录补齐单页可视区域；接入实时数据后仍由订阅数据整体覆盖。
testStatusData.value.push(
  ...testStatusData.value.slice(10, 13).map((item) => ({
    ...copyRecord(item),
    testHistory: item.testHistory.map((test) => copyRecord(test)),
  })),
)

function firstQueryValue(query: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = query[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

function buildBoardTestStatusQuery(): Record<string, unknown> {
  return buildDashboardQuery(route.query, props.previewQuery)
}

const portalFilters = computed(() => buildBoardTestStatusQuery())

const filteredTestStatusData = computed(() => {
  const resources = new Set(parseBoardTestStationSelection(portalFilters.value.positionResource))
  const processes = new Set(parseBoardTestStationSelection(portalFilters.value.process))
  if (!resources.size && !processes.size) return testStatusData.value
  return testStatusData.value.filter((row) => {
    if (resources.size && !resources.has(row.model)) return false
    if (processes.size && !processes.has(row.rft)) return false
    return true
  })
})

const stationStatusFilterActive = computed(() => Boolean(
  parseBoardTestStationSelection(portalFilters.value.positionResource).length
  || parseBoardTestStationSelection(portalFilters.value.process).length,
))

/**
 * 制程段状态表分页（用户 2026-10-23：「制程段状态监控列表增加分页器 20 一页 列表保持一屏最多显示 20 条
 * 每条行高固定 不得因为数据少时调大行高 分页器需始终固定在底部左侧
 * 分页器参考 Feeder 保养预警看板的规格列表的分页器」）。
 *
 * 控件与逻辑照搬飞达看板「规格列表」那一套：`useFeederTablePagination` +
 * `FeederDetailTablePagination`（首页 / 上一页 / 页码输入框 / 总页数 / 下一页 / 末页）。
 * 唯一的差别是 `autoAdvance: false`：飞达看板靠 15s 大屏轮播自动翻页，本看板是值班盯的列表，
 * 自动翻页会把刚找到的岗位资源翻走；要轮播的话删掉这个参数即可（其余行为完全一致）。
 *
 * 分页在**筛选之后**做（`filteredTestStatusData` → 每页切片）：岗位资源/工序筛选改变的是行数，
 * 页码由组合式函数按新的总页数夹紧，不会停在已经不存在的页上。
 */
const statusPageSize = ref(BOARD_TEST_STATUS_PAGE_SIZE)
const {
  currentPage: statusPage,
  pageInput: statusPageInput,
  totalPages: statusPageCount,
  paginatedItems: pagedTestStatusData,
  commitPageInput: commitStatusPageInput,
  handleFirstPage: handleStatusFirstPage,
  handlePreviousPage: handleStatusPreviousPage,
  handleNextPage: handleStatusNextPage,
  handleLastPage: handleStatusLastPage,
} = useFeederTablePagination(filteredTestStatusData, statusPageSize, { autoAdvance: false })

/**
 * 使用率分档（用户 2026-09-28 裁定，恢复 0924 的 98/80 口径）。
 *
 * 口径：射频头 / 顶针使用率 = 最新一次 SQTY ÷ FREQUENCY_STD（后端按当前日期算好），
 * 适配器把 0–1 归一成 0–100 百分比（`legacyDashboardSnapshots.ts` 的 `parsePercent`），
 * 所以这里的阈值就是 0.98 / 0.8。两列共用同一分档：
 *   ≥98        → 红 rgb(234,68,49)（usage-rate-critical）
 *   ≥80 且 <98 → 黄 rgb(232,147,37)（usage-rate-warning）
 *   <80        → 不着色（用户裁定 A）
 * 空值（该治具无射频头/顶针）不着色，仍渲染 `-`（0926 约定）。
 *
 * 历史：2026-09-26 曾按「原型 04 = 帆软看板」截图猜测分档（射频头 ≥40 绿 / ≥30 橙 / <30 红、
 * 顶针 ≥10 红 / ≥5 橙 / <5 绿）；本次按上述口径改回，并移除只服务该猜测的 `usage-rate-good`。
 */
const getUsageRateClass = (value: number | null) => {
  if (value == null || !Number.isFinite(value)) return ''
  if (value >= 98) return 'usage-rate-critical'
  if (value >= 80) return 'usage-rate-warning'
  return ''
}

/**
 * NG次数分档（用户 2026-09-28 裁定）：≥5 红 rgb(234,68,49) / 3–4 黄 rgb(232,147,37) / 其余不着色。
 * 0 另走 `is-zero`（灰色，且不渲染失败图标）。
 */
const getNgCountClass = (value: number) => {
  if (value >= 5) return 'ng-count-critical'
  if (value >= 3) return 'ng-count-warning'
  return ''
}
const formatUsageRate = (value: number | null) =>
  value == null || !Number.isFinite(value) ? '-' : `${value.toFixed(2)}%`

const PROCESS_TAG_CLASS: Record<string, string> = {
  CAL: 'rft-cal',
  RFT: 'rft-rft',
  MBT: 'rft-mbt',
  BOX: 'rft-box',
  PY: 'rft-py',
  ICT: 'rft-ict',
  FCT: 'rft-fct',
}

const processTagClass = (operation: string) => {
  const normalized = operation.trim().toUpperCase()
  if (PROCESS_TAG_CLASS[normalized]) return PROCESS_TAG_CLASS[normalized]
  const paletteIndex = normalized.split('').reduce((sum, char) => sum + char.charCodeAt(0), 0) % 6
  return `rft-tone-${paletteIndex}`
}

/**
 * 板测主表的两列按字符数收缩字号，避免长岗位资源/工序挤压相邻数据。
 * 阈值按明细版固定列宽（岗位资源 386px、工序 119px）确定：短文本保持原字号；
 * 超过 18/24 个字符的岗位资源降至 22/19px，超过 7/9 个字符的工序降至 16/12px。
 * 使用码点长度，中文、字母和数字都按用户可见字符计数。
 */
const visibleCharacterCount = (value: string): number => [...value.trim()].length

const boardTestModelFontClass = (value: string): string => {
  const length = visibleCharacterCount(value)
  if (length > 24) return 'is-extra-long'
  if (length > 18) return 'is-long'
  return ''
}

const boardTestProcessFontClass = (value: string): string => {
  const length = visibleCharacterCount(value)
  if (length > 9) return 'is-extra-long'
  if (length > 7) return 'is-long'
  return ''
}

interface HistoryTooltipState {
  lines: HistoryTooltipLine[]
  left: number
  top: number
  /** 标签列宽档位：历史列标签是 SN/资源/状态（≤2 字），岗位资源是 4 个汉字。 */
  labelWidth: 'normal' | 'wide'
}

const historyTooltip = ref<HistoryTooltipState | null>(null)
const isPortalDisplayFullscreen = ref(false)
const historyTooltipTeleportTarget = ref<string | HTMLElement>('body')
let removeDisplayFullscreenListener: (() => void) | undefined

const syncPortalDisplayFullscreen = () => {
  const portalRoot = document.querySelector('.portal-display-root')
  const fullscreenElement = getDisplayFullscreenElement()
  isPortalDisplayFullscreen.value = isDisplayFullscreenActive()
    || Boolean(portalRoot?.classList.contains('is-fullscreen-display'))
  historyTooltipTeleportTarget.value = fullscreenElement instanceof HTMLElement
    ? fullscreenElement
    : isPortalDisplayFullscreen.value && portalRoot instanceof HTMLElement
      ? portalRoot
      : 'body'
}

interface HistoryTooltipLine {
  label: string
  value: string
}

const historyStatus = (test: TestHistoryItem) => test.status?.trim() || (test.pass ? 'GOOD' : 'NG')

const isCompositeHistoryStatus = (status: string) =>
  /(?:SN|序列号)\s*[:：]/i.test(status) && /(?:资源|resource)\s*[:：]/i.test(status)

const historyTooltipLines = (test: TestHistoryItem, rowModel: string): HistoryTooltipLine[] => {
  const status = historyStatus(test)
  const labeledSn = status.match(/(?:SN|序列号)\s*[:：]\s*([^\s]+)/i)?.[1]
  const labeledResource = status.match(/(?:资源|resource)\s*[:：]\s*([^\s]+)/i)?.[1]
  const labeledResult = status.match(/(?:状态|status|result)\s*[:：]\s*(.+)$/i)?.[1]?.trim()
  const result = labeledResult
    || (isCompositeHistoryStatus(status) ? '' : status)
    || (test.pass ? 'GOOD' : 'NG')

  return [
    { label: 'SN', value: labeledSn || test.sn?.trim() || '暂无序列号' },
    { label: '资源', value: labeledResource || test.resource?.trim() || rowModel },
    { label: '状态', value: result },
  ]
}

const formatHistoryTooltip = (test: TestHistoryItem, rowModel: string) =>
  historyTooltipLines(test, rowModel).map((line) => `${line.label}:${line.value}`).join(' ')

const showHistoryTooltip = (event: MouseEvent | FocusEvent, item: TestStatusItem, test: TestHistoryItem) => {
  const target = event.currentTarget
  if (!(target instanceof HTMLElement)) return

  placeDashboardTooltip(target, historyTooltipLines(test, item.model), 'normal')
}

/** 右键复制「测试状态」格子里的 SN / 资源 / 状态；HTTP 现场优先用 execCommand 兜底。 */
async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // 非安全上下文或权限被拒绝时继续走 execCommand。
  }
  try {
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.setAttribute('readonly', '')
    textarea.style.position = 'fixed'
    textarea.style.top = '-1000px'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    const copied = document.execCommand('copy')
    document.body.removeChild(textarea)
    return copied
  } catch {
    return false
  }
}

async function copyHistorySquare(event: Event, item: TestStatusItem, test: TestHistoryItem | null): Promise<void> {
  event.preventDefault()
  if (!test) return
  const text = formatHistoryTooltip(test, item.model)
  const copied = await copyTextToClipboard(text)
  showMessage(copied ? `已复制：${text}` : '复制失败，请重试', copied ? 'success' : 'error')
}

/**
 * 岗位资源列用与「测试状态(2H内最近20次)」完全相同的浮层（2026-09-28 用户要求），
 * 不再用原生 `title`：格子里的长岗位名被 ellipsis 截断时，浮层给出全称。
 */
const showModelTooltip = (event: MouseEvent, item: TestStatusItem) => {
  const target = event.currentTarget
  if (!(target instanceof HTMLElement)) return

  placeDashboardTooltip(target, [{ label: '岗位资源', value: item.model }], 'wide')
}

function placeDashboardTooltip(
  target: HTMLElement,
  lines: HistoryTooltipLine[],
  labelWidth: HistoryTooltipState['labelWidth'],
): void {
  syncPortalDisplayFullscreen()
  const rect = target.getBoundingClientRect()
  const compact = !isPortalDisplayFullscreen.value
  const tooltipWidth = compact ? 220 : 280
  const lineCount = Math.max(1, lines.length)
  const tooltipHeight = compact ? lineCount * 18 + 12 : lineCount * 22 + 16
  const gap = compact ? 8 : 10
  const maxLeft = Math.max(8, window.innerWidth - tooltipWidth - 8)
  let left = rect.left + rect.width / 2 - tooltipWidth / 2
  let top = rect.top - tooltipHeight - gap

  if (top < 8) top = rect.bottom + gap
  left = Math.min(Math.max(8, left), maxLeft)
  top = Math.min(Math.max(8, top), Math.max(8, window.innerHeight - tooltipHeight - 8))

  historyTooltip.value = { lines, left, top, labelWidth }
}

const hideHistoryTooltip = () => {
  historyTooltip.value = null
}

const resolveHistoryPass = (test: TestHistoryItem) => {
  if (typeof test.pass === 'boolean') return test.pass
  const status = String(test.status || '').trim().toUpperCase()
  if (!status) return false
  if (/^(NG|FAIL|不良|不通过|FAILED)$/.test(status)) return false
  if (/^(GOOD|PASS|通过|OK|SUCCESS|合格)$/.test(status)) return true
  return !/(^|\b)(NG|FAIL|不良)($|\b)/.test(status)
}

const historySquareClass = (test: TestHistoryItem) => (
  resolveHistoryPass(test) ? 'square-pass' : 'square-fail'
)

const HISTORY_SQUARE_COUNT = 20

const layoutHistorySquares = (history: TestHistoryItem[]): Array<TestHistoryItem | null> => {
  /*
   * 方向（用户 2026-09-28 报「SN 顺序不对」后重新核对）：
   *
   * 需求 R24（`docs/issues-20260924.md`）：**20 格状态灯从右到左、最新在最右，左边不足补空格**。
   *
   * 数据链路实测：后端 `details` 按 `rn` **全局倒序**下发（单资源内 rn 20→1），契约文档同样写
   * 「RN 倒序 20 条」；而 `rn` 是「按测试时间倒序」的序号（「最近 N 条」必须内层
   * `ORDER BY 测试时间 DESC` 才能取到最新 N 条）→ **rn=1 = 最新**。
   * 所以后端数组本身就是**从旧到新**（rn 20 … 1），正好是这条轨道要的左→右顺序，
   * **直接铺、不要再 reverse**。
   *
   * 历史：这里曾有一次 `reverse()`，理由是「adapter 给的是最新在前」——那个前提并不成立，
   * 它把最新推到了最左（与 R24 相反）；0924 的「已满足」结论只用一个 `firstFilled=19` 的样本核对，
   * 单条数据看不出方向，所以当时未发现。
   *
   * 不足 20 条时空格补在**左侧**（`firstDataSlot`），最新仍然落在最右。
   */
  const items = history.slice(0, HISTORY_SQUARE_COUNT)
  const slots: Array<TestHistoryItem | null> = Array.from({ length: HISTORY_SQUARE_COUNT }, () => null)
  const firstDataSlot = HISTORY_SQUARE_COUNT - items.length
  items.forEach((test, index) => {
    slots[firstDataSlot + index] = test
  })
  return slots
}

const normalizeHistoryItems = (items: TestStatusItem[]) =>
  items.map((item) => ({
    ...copyRecord(item),
    testHistory: item.testHistory.slice(0, HISTORY_SQUARE_COUNT).map((test) => ({
      ...copyRecord(test),
      pass: resolveHistoryPass(test),
      resource: test.resource?.trim() || item.model,
      status: historyStatus(test),
    })),
  }))

const addDemoHistoryDetails = (items: TestStatusItem[]) =>
  normalizeHistoryItems(items).map((item) => ({
    ...copyRecord(item),
    testHistory: item.testHistory.map((test, index) => ({
      ...copyRecord(test),
      sn: test.sn || `T${item.model}-${String(index + 1).padStart(2, '0')}`,
    })),
  }))

const boardTestSnapshotScopeKey = computed(() => {
  const query = buildBoardTestStatusQuery()
  return [
    firstQueryValue(query, 'routeId'),
    firstQueryValue(query, 'line'),
    firstQueryValue(query, 'workshop'),
    firstQueryValue(query, 'positionResource'),
    firstQueryValue(query, 'process'),
  ].filter(Boolean).join('|')
})

if (isDashboardApiMode()) {
  clearDashboardSnapshotCache('BOARD_TEST_STATUS_MONITOR')
}

const apiMode = isDashboardApiMode()
/*
 * 预热预算必须与界面放弃阈值同值（2026-09-28 定位「等待很久最后提示加载失败」）。
 *
 * 实测（本机真实后端）：
 *   - 后端每个「基地/账套/制造部/车间/线体 + 源系统」组合是**独立预热键**，冷组合首次访问
 *     返回 503 DATA_WARMING_UP（retryAfterMs=2000），实测 32s~90s+ 才出数；
 *     部分组合（如 KBN15_LCT_MES05~23T05）实测 90s+ 仍不预热成功；
 *     冷访问一多，后端返回 429 REFRESH_QUEUE_BUSY（界面显示「排队中」）。
 *   - 本看板原先两项都不传 → 传输层 60 次、**界面阈值 30 次 ≈ 60~72s**，
 *     于是操作员看到「数据准备中」一分钟就变「加载失败」，而后台其实还在继续重试。
 * 与工单族看板取值一致：150 次（AssemblyWorkOrderQueryDashboard / WorkOrderQueryDashboard 同样 150）。
 * 但**不**跟随它们把 `maxRetryElapsedMs` 提到 10 分钟：本看板保留默认 5 分钟预算，
 * 即 150 × 2s ≈ 300s 恰好等于预算——界面不再比后台早放弃，也不会把等待拉到 10 分钟。
 */
const apiSnapshot = useDashboardSnapshot(
  (refreshOptions) => fetchBoardTestStatusSnapshot(buildBoardTestStatusQuery(), refreshOptions),
  {
    enabled: apiMode,
    scopeKey: boardTestSnapshotScopeKey,
    getSourceUpdatedAt: (data) => data.sourceUpdatedAt,
    // 150 次 × 2s ≈ 300s，与 DEFAULT_SNAPSHOT_RETRY_BUDGET_MS(5min) 对齐。
    maxWarmingRetries: 150,
  },
)
const apiDisplay = useDashboardSnapshotDisplay(apiSnapshot, {
  enabled: apiMode,
  hasRows: () => apiSnapshot.data.value !== null,
  // 与 maxWarmingRetries 同值：准备中就一直显示「数据准备中」，不要提前 ~10 倍变「加载失败」。
  warmingGiveUpRetries: 150,
})

/**
 * 制程段状态面板的「加载中」判定（用户 2026-10-23 反馈）。
 *
 * 现象：在「简化版 / 明细版」之间切换时，主表先闪一次「暂无板测状态数据」，然后才出现真实数据，
 * 观感像「没数据 → 突然有数据」。
 *
 * 原因（查证）：Portal 用 `dashboardRenderKey`（含 `mode` 与整包 previewQuery）当组件 key
 * （`Portal.vue` 的 `dashboardRenderKey` / `<component :key>`），切一次模式 = **整个看板重建**：
 * 本组件的 `testStatusData` 从空数组起步、快照 hook 重新拉取，那一个往返里 tbody 就是 0 行
 * → 命中「暂无数据」分支，数据到达后再被真实行替换。
 * 注意 `boardTestSnapshotScopeKey` **不含 mode**，所以后端其实没必要重查，但重建后前端仍需一次 RTT。
 *
 * 处理：把「还没拿到第一份快照」与「确实没有数据」分开：
 *   phase = loading / warming / queue_busy 且当前一行都没有 → 骨架行 + 标题栏加载提示
 *   phase = empty（拿到快照但没有行）/ 有行但被岗位·工序筛选清空 → 才显示「暂无板测状态数据」
 * 非 API 模式（Mock / WebSocket 推送）`apiDisplay.phase` 恒为 `idle`，数据本地即时给出，不受影响。
 * `filteredTestStatusData.length === 0` 是第二道闸：任何时候都不会用骨架盖掉已经拿到的真实行。
 */
const STATUS_PANEL_PENDING_PHASES: DashboardSnapshotPhase[] = ['loading', 'warming', 'queue_busy']
const statusPanelLoading = computed(
  () => apiMode
    && STATUS_PANEL_PENDING_PHASES.includes(apiDisplay.phase.value)
    && filteredTestStatusData.value.length === 0,
)
/** 骨架行数与真实行数保持一致（20 行），加载态与数据态的表格高度逐像素相同，数据到达时不跳动。 */
const statusSkeletonRows = BOARD_TEST_STATUS_VISIBLE_BODY_ROWS

/**
 * 补白行：把表体始终补满一页 20 行（与飞达看板 `specPadRowCount` 同一做法）。
 *
 * 「每条行高固定 不得因为数据少时调大行高」靠两道保险：
 *   ① 行高由 `attachDetailTableRowSnap` 的 `targetBodyRowCount: 20` 算出 ——
 *      `rowStride = floor(可用高度 / (1 + 20))`，**与真实行数无关**，数据再少也不会被拉高；
 *   ② 补白行让表格网格也保持 20 行：末页只剩 5 条时，下面补 15 行空行，
 *      而不是留一片没有网格线的空白（空态那 1 行「暂无板测状态数据」同样补满）。
 * 加载态例外：表体已经铺满 20 行骨架，再补就成 39 行了。
 */
const statusPadRowCount = computed(() => {
  if (statusPanelLoading.value) return 0
  const renderedRows = Math.max(1, pagedTestStatusData.value.length)
  return Math.max(0, BOARD_TEST_STATUS_PAGE_SIZE - renderedRows)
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
  detailOverview.value = { target: 0, totalInput: 0, totalOutput: 0, firstPassYield: null, finalYield: null }
  detailWorkOrders.value = []
  detailStaff.value = []
  detailPersonnelRows.value = []
  productionSummary.value = []
  yieldRateRows.value = []
  recentSnDetails.value = []
  testStatusData.value = []
} else {
  testStatusData.value = addDemoHistoryDetails(testStatusData.value)
}

watch(apiSnapshot.data, (data) => {
  if (!data) return
  applyDashboardSourceUpdatedAt(dataLoadedAt, data.sourceUpdatedAt)
  detailOverview.value = data.detailOverview
  detailWorkOrders.value = data.detailWorkOrders
  detailStaff.value = data.detailStaff
  detailPersonnelRows.value = data.detailPersonnelRows
  productionSummary.value = data.productionSummary
  yieldRateRows.value = data.yieldRateRows
  recentSnDetails.value = data.recentSnDetails
  testStatusData.value = normalizeHistoryItems(data.testStatusData.map((item) => ({
    // 快照行来自响应式对象；先复制为普通记录，避免设备端展开丢字段。
    ...copyRecord(item),
    yield: item.yield ?? null,
    defectRate: item.defectRate ?? null,
  })))
})
watch(
  [
    isDetailMode,
    productionSummary,
    yieldRateRows,
    detailWorkOrders,
    detailStaff,
    detailPersonnelRows,
    filteredTestStatusData,
    recentSnDetails,
  ],
  () => {
    void nextTick(() => {
      bindStatusTableRowLayout()
      refreshStatusTableRowLayout()
      scheduleDetailContentHeightReport()
    })
  },
  { flush: 'post' },
)
watch(() => props.contentHeightScope, () => {
  lastReportedDetailHeight = 0
  scheduleDetailContentHeightReport()
})
interface BoardTestStatusPayload {
  testStatusData?: TestStatusItem[]
  detailOverview?: DetailOverview
  detailWorkOrders?: DetailWorkOrder[]
  detailStaff?: DetailStaffMember[]
  detailPersonnelRows?: DetailPersonnelRow[]
  productionSummary?: ProductionSummaryItem[]
  yieldRateRows?: YieldRateRow[]
  recentSnDetails?: RecentSnDetail[]
  sourceUpdatedAt?: string
}

const handleDataUpdate = (data: BoardTestStatusPayload) => {
  if (Array.isArray(data.testStatusData)) {
    testStatusData.value = normalizeHistoryItems(data.testStatusData)
  }
  if (data.detailOverview) {
    detailOverview.value = data.detailOverview
  }
  if (Array.isArray(data.detailWorkOrders)) {
    detailWorkOrders.value = data.detailWorkOrders
  }
  if (Array.isArray(data.detailStaff)) {
    detailStaff.value = data.detailStaff
  }
  if (Array.isArray(data.detailPersonnelRows)) {
    detailPersonnelRows.value = data.detailPersonnelRows
  }
  if (Array.isArray(data.productionSummary)) {
    productionSummary.value = data.productionSummary
  }
  if (Array.isArray(data.yieldRateRows)) {
    yieldRateRows.value = data.yieldRateRows
  }
  if (Array.isArray(data.recentSnDetails)) {
    recentSnDetails.value = data.recentSnDetails
  }
  applyDashboardSourceUpdatedAt(dataLoadedAt, data.sourceUpdatedAt)
}

onMounted(() => {
  syncPortalDisplayFullscreen()
  removeDisplayFullscreenListener = onDisplayFullscreenChange(syncPortalDisplayFullscreen)
  activateDetailContentReporter()
  void nextTick(bindStatusTableRowLayout)
  if (!apiMode) {
    globalWSManager.subscribe('dashboard:board_test_status:data', handleDataUpdate)
    globalWSManager.send({
      type: 'subscribe',
      subscriptionKeys: ['dashboard:board_test_status:data'],
    })
  }
})

onActivated(activateDetailContentReporter)
onDeactivated(() => {
  deactivateDetailContentReporter()
  releaseStatusTableRowLayout()
})

onUnmounted(() => {
  removeDisplayFullscreenListener?.()
  deactivateDetailContentReporter()
  releaseStatusTableRowLayout()
  if (!apiMode) globalWSManager.unsubscribe('dashboard:board_test_status:data', handleDataUpdate)
})
</script>
<template>
  <div
    ref="dashboardRootRef"
    class="tech-dashboard dashboard-bg"
    data-ui-version="industrial-v2"
    data-dashboard="board-test-status"
    data-dashboard-visual="operations-v2"
    :data-display-mode="dashboardMode"
  >
    <div class="dashboard-container">
      <TechHeader height="88px" side-width="350px" right-width="560px" :show-brand="false" left-slot-position="left" tech-title="板测制程段测试状态监控看板" reference-contract>
        <template #left>
          <img class="brand-logo" src="/brand-mark.svg" alt="MANUFACTURING OPS" />
        </template>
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

      <DashboardSnapshotStatusBanner v-if="apiDisplay.showBanner.value" :status="apiDisplay.status.value" :refresh-count="apiSnapshot.refreshCount.value" :warming-retry-count="apiSnapshot.warmingRetryCount.value" :last-updated-at="apiSnapshot.lastUpdatedAt.value" @retry="() => apiDisplay.retryLoading({ bypassCache: true })" @cancel="apiDisplay.cancelLoading" @close="apiDisplay.closeLoading" />

      <main ref="dashboardContentRef" class="main-content" :class="{ 'is-detail-mode': isDetailMode }">
        <aside v-if="isDetailMode" class="detail-sidebar" aria-label="产值分析与当班人员">
          <section class="detail-panel value-analysis-panel" aria-labelledby="value-analysis-title">
            <header class="detail-panel-heading">
              <IndustrialIcon name="activity" tone="info" decorative />
              <strong id="value-analysis-title">产值分析</strong>
            </header>
            <div class="value-metrics">
              <article class="value-metric">
                <strong>{{ detailOverview.target.toLocaleString() }}</strong>
                <span><IndustrialIcon name="target" :size="22" tone="primary" decorative />目标</span>
              </article>
              <article class="value-metric">
                <strong>{{ detailOverview.totalInput.toLocaleString() }}</strong>
                <span><IndustrialIcon name="production" :size="22" tone="info" decorative />总投入</span>
              </article>
              <article class="value-metric">
                <strong>{{ detailOverview.totalOutput.toLocaleString() }}</strong>
                <span><IndustrialIcon name="assembly" :size="22" tone="success" decorative />总产出</span>
              </article>
            </div>
            <div class="yield-gauge-grid">
              <figure class="yield-gauge-card">
                <BaseChart :option="firstPassYieldOption" visual-preset="business-dark" gauge-fit="contained-semicircle" />
              </figure>
              <figure class="yield-gauge-card">
                <BaseChart :option="finalYieldOption" visual-preset="business-dark" gauge-fit="contained-semicircle" />
              </figure>
            </div>
            <span class="sr-only" data-kbn15-component-state="yieldRate" aria-hidden="true">{{ yieldRateRows.length }}</span>
          </section>

          <section ref="detailOrdersPanelRef" class="detail-panel detail-orders-panel" aria-label="工单明细">
            <div class="detail-orders-table-wrap">
              <div class="detail-orders-table-stack">
                <table class="detail-orders-table detail-orders-head-table">
                  <colgroup>
                    <col class="detail-orders-col-work-order">
                    <col class="detail-orders-col-count detail-orders-col-opened">
                    <col class="detail-orders-col-count">
                    <col class="detail-orders-col-count">
                    <col class="detail-orders-col-count">
                    <col class="detail-orders-col-count detail-orders-col-remaining">
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col">工单</th>
                      <th scope="col">开立数</th>
                      <th scope="col">投入</th>
                      <th scope="col">产出</th>
                      <th scope="col">完工</th>
                      <th scope="col">剩余</th>
                    </tr>
                  </thead>
                </table>
                <div class="detail-orders-body-scroll" data-fixed-body-rows="true" tabindex="0" aria-label="工单明细数据，可上下滚动查看更多">
                  <table class="detail-orders-table detail-orders-body-table">
                    <colgroup>
                      <col class="detail-orders-col-work-order">
                      <col class="detail-orders-col-count detail-orders-col-opened">
                      <col class="detail-orders-col-count">
                      <col class="detail-orders-col-count">
                      <col class="detail-orders-col-count">
                      <col class="detail-orders-col-count detail-orders-col-remaining">
                    </colgroup>
                    <tbody>
                      <tr v-for="workOrder in detailWorkOrders" :key="workOrder.workOrderNo">
                        <td class="work-order-no">{{ workOrder.workOrderNo }}</td>
                        <td>{{ workOrder.openedCount }}</td>
                        <td>{{ workOrder.input }}</td>
                        <td>{{ workOrder.output }}</td>
                        <td>{{ workOrder.completed }}</td>
                        <td>{{ workOrder.remaining }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </section>

          <section class="detail-panel detail-staff-panel" aria-label="当班人员">
            <div class="detail-staff-grid">
              <article
                v-for="staff in detailStaff"
                :key="`${staff.role}-${staff.name || 'empty'}`"
                class="detail-staff-card"
                :class="{ 'is-empty': !staff.name }"
              >
                <div class="detail-staff-copy">
                  <strong>{{ staff.role }}</strong>
                  <span>{{ staff.name || '—' }}</span>
                  <small>{{ staff.phone || '—' }}</small>
                </div>
                <PersonnelPhotoImage
                  :src="staff.photoUrl || ''"
                  :alt="`${staff.role} ${staff.name || ''}`"
                  :fallback-src="detailStaffFallbackPhoto(staff.role)"
                  :fallback-text="staff.name || staff.role"
                  @load="scheduleDetailContentHeightReport"
                  @error="handleDetailStaffImageError"
                />
              </article>
            </div>
            <span class="sr-only" data-kbn15-component-state="personnel" aria-hidden="true">{{ detailPersonnelRows.length }}</span>
          </section>
        </aside>

        <section class="surface-panel data-panel" data-surface="table">
          <header class="section-heading">
            <div class="section-identity">
              <IndustrialIcon name="report" decorative />
              <span>
                <strong>制程段状态监控</strong>
              </span>
            </div>
            <div class="table-legend" aria-label="测试状态图例">
              <!-- 加载提示：屏幕阅读器读一次，肉眼看到的是状态栏里的小转圈（骨架行在表体里）。 -->
              <span v-if="statusPanelLoading" class="panel-loading-hint" role="status" aria-live="polite">
                <i class="panel-loading-hint__spinner" aria-hidden="true" />
                正在获取数据
              </span>
              <span v-if="stationStatusFilterActive" class="filter-hint">已按岗位/工序筛选</span>
              <span><i class="legend-square square-pass" />通过</span>
              <span><i class="legend-square square-fail" />失败</span>
              <span>2H内最近二十次测试</span>
              <span class="copy-hint">右键格子复制</span>
            </div>
          </header>

          <div ref="statusTableWrapperRef" class="table-wrapper" data-detail-row-snap="managed">
            <table class="tech-table board-test-status-table" :aria-busy="statusPanelLoading">
              <caption class="sr-only">
                制程段状态监控
              </caption>
              <colgroup>
                <col class="col-model">
                <col class="col-total-test">
                <col class="col-total-pass">
                <col class="col-total-ng">
                <col class="col-process">
                <col class="col-recent-test">
                <col class="col-recent-pass">
                <col class="col-recent-ng">
                <col class="col-history">
                <col class="col-rf-rate">
                <col class="col-thimble-rate">
              </colgroup>
              <thead>
                <tr>
                  <th scope="col" title="岗位资源">岗位资源</th>
                  <th scope="col" title="测试总数">测试总数</th>
                  <th scope="col" title="通过总数">通过总数</th>
                  <th scope="col" title="NG总数">NG总数</th>
                  <th scope="col">工序</th>
                  <th scope="col" title="测试数量">测试数量</th>
                  <th scope="col" title="通过次数">通过次数</th>
                  <th scope="col" title="NG次数">NG次数</th>
                  <th scope="col" title="测试状态">测试状态</th>
                  <th scope="col" title="射频头使用率">射频头使用率</th>
                  <th scope="col" title="顶针使用率">顶针使用率</th>
                </tr>
              </thead>
              <tbody>
                <!--
                  加载态：铺满 20 行骨架（行高由 `--board-test-status-row-height` 决定，与数据行同高），
                  而不是先渲染「暂无板测状态数据」再被真实数据替换 —— 用户 2026-10-23 的反馈。
                  骨架行对读屏隐藏，状态由上面的 `.panel-loading-hint`（role=status）播报。
                -->
                <template v-if="statusPanelLoading">
                  <tr
                    v-for="rowIndex in statusSkeletonRows"
                    :key="`status-skeleton-${rowIndex}`"
                    class="status-skeleton-row"
                    aria-hidden="true"
                  >
                    <td v-for="columnIndex in BOARD_TEST_STATUS_COLUMN_COUNT" :key="columnIndex">
                      <span class="dashboard-skeleton status-skeleton-cell" />
                    </td>
                  </tr>
                </template>
                <!-- 空态判断用**分页后**的行数：筛选后非空但当前页超出范围时，组件已把页码夹回有效页。 -->
                <tr v-else-if="pagedTestStatusData.length === 0" class="empty-row">
                  <td :colspan="BOARD_TEST_STATUS_COLUMN_COUNT">暂无板测状态数据</td>
                </tr>
                <tr
                  v-for="(item, rowIndex) in pagedTestStatusData"
                  :key="`${item.model}-${item.rft}-${rowIndex}`"
                  :class="{ 'is-alert-row': item.testFail > 0 }"
                >
                  <td
                    class="model-name"
                    :class="boardTestModelFontClass(item.model)"
                    @mouseenter="showModelTooltip($event, item)"
                    @mouseleave="hideHistoryTooltip"
                  >{{ item.model }}</td>
                  <td>{{ item.testCount }}</td>
                  <td class="text-success">{{ item.testSuccess }}</td>
                  <td>{{ item.ncTotal }}</td>
                  <td>
                    <span :class="['rft-tag', processTagClass(item.rft), boardTestProcessFontClass(item.rft)]">{{ item.rft }}</span>
                  </td>
                  <td>{{ item.recentTestCount ?? item.testSuccess + item.testFail }}</td>
                  <td class="text-success">{{ item.recentSuccess ?? item.testSuccess }}</td>
                  <td class="ng-count-cell">
                    <span :class="['failure-value', getNgCountClass(item.recentFail ?? item.testFail), { 'is-zero': (item.recentFail ?? item.testFail) === 0 }]">
                      <IndustrialIcon v-if="(item.recentFail ?? item.testFail) > 0" name="failure" decorative />
                      {{ item.recentFail ?? item.testFail }}
                    </span>
                  </td>
                  <td class="test-history">
                    <div class="history-squares">
                      <span
                        v-for="(test, index) in layoutHistorySquares(item.testHistory)"
                        :key="`${item.model}-${item.rft}-history-${index}`"
                        :class="['square', test ? historySquareClass(test) : 'square-empty']"
                        :role="test ? 'img' : undefined"
                        :tabindex="test ? 0 : undefined"
                        :aria-hidden="test ? undefined : true"
                        :aria-label="test ? formatHistoryTooltip(test, item.model) : undefined"
                        @mouseenter="test && showHistoryTooltip($event, item, test)"
                        @mouseleave="hideHistoryTooltip"
                        @focus="test && showHistoryTooltip($event, item, test)"
                        @blur="hideHistoryTooltip"
                        @contextmenu.prevent="copyHistorySquare($event, item, test)"
                      />
                    </div>
                  </td>
                  <td :class="getUsageRateClass(item.yield)">{{ formatUsageRate(item.yield) }}</td>
                  <td :class="getUsageRateClass(item.defectRate)">{{ formatUsageRate(item.defectRate) }}</td>
                </tr>
                <!-- 补白行：末页/空态也补满一页 20 行，行高与数据行完全一致（对读屏隐藏）。 -->
                <tr
                  v-for="padIndex in statusPadRowCount"
                  :key="`status-pad-${padIndex}`"
                  class="status-pad-row"
                  aria-hidden="true"
                >
                  <td v-for="columnIndex in BOARD_TEST_STATUS_COLUMN_COUNT" :key="columnIndex">&nbsp;</td>
                </tr>
              </tbody>
            </table>
          </div>

          <section v-if="isDetailMode && recentSnDetails.length > 0" class="recent-sn-section" aria-label="最近20条SN明细">
            <header class="recent-sn-heading">
              <strong>最近20条 SN 明细</strong>
              <small>显示 SQL 6 返回的完整字段；按 RN 顺序，无内部滚动。</small>
            </header>
            <div class="recent-sn-table-wrap">
              <table class="recent-sn-table">
                <caption class="sr-only">最近20条SN明细</caption>
                <thead>
                  <tr>
                    <th scope="col">大线</th>
                    <th scope="col">车间</th>
                    <th scope="col">线体</th>
                    <th scope="col">工序</th>
                    <th scope="col">岗位</th>
                    <th scope="col">SN</th>
                    <th scope="col">RN</th>
                    <th scope="col">ACTIONRESULT</th>
                    <th scope="col">状态文本</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(detail, index) in recentSnDetails" :key="recentSnRowKey(detail, index)">
                    <td>{{ detail.bigLine || '—' }}</td>
                    <td>{{ detail.workshop || '—' }}</td>
                    <td>{{ detail.line || '—' }}</td>
                    <td>{{ detail.operation || '—' }}</td>
                    <td>{{ detail.resource || '—' }}</td>
                    <td>{{ detail.serialNumber || '—' }}</td>
                    <td>{{ detail.rn ?? '—' }}</td>
                    <td :class="detail.actionResult === 0 ? 'text-success' : detail.actionResult === 1 ? 'yield-bad' : ''">{{ detail.actionResult ?? '—' }}</td>
                    <td>{{ detail.statusText || '—' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
          <section v-else-if="isDetailMode" class="recent-sn-section sr-only" aria-label="最近20条SN明细" data-kbn15-component-state="details" aria-hidden="true" />

          <!--
            分页器常驻面板底部左侧（用户 2026-10-23：「分页器需始终固定在底部左侧」）。
            规格照搬飞达保养预警看板「规格列表」：`useFeederTablePagination` + `FeederDetailTablePagination`；
            本文件只做两件事：`justify-content: flex-start` 改成左对齐、字号跟本看板放大（见下方 CSS）。

            这条弹性空档负责「贴底」：表体高度 = floor(可用高度 / 21) × 21，取整会剩 0~20px，
            由它吃掉、把分页器压到面板底边。**不能**改用 `margin-top: auto`：`useDetailTableRowSnap`
            的 `blockHeight()` 会把解析后的 auto 外边距算进「被排除高度」，于是可用高度变小、
            余量变 0、下次刷新又变回来，分页器会在两次刷新之间上下跳 0~20px。
          -->
          <div class="data-panel-pagination-spacer" aria-hidden="true" />
          <FeederDetailTablePagination
            class="data-panel-pagination"
            :current-page="statusPage"
            :total-pages="statusPageCount"
            :page-input="statusPageInput"
            label="制程段状态列表分页"
            :disabled="statusPanelLoading"
            @update:page-input="statusPageInput = $event"
            @first="handleStatusFirstPage"
            @previous="handleStatusPreviousPage"
            @next="handleStatusNextPage"
            @last="handleStatusLastPage"
            @commit="commitStatusPageInput"
          />
        </section>
      </main>
    </div>

    <Teleport :to="historyTooltipTeleportTarget">
      <div
        v-if="historyTooltip"
        class="history-tooltip"
        :class="{
          'is-compact': !isPortalDisplayFullscreen,
          'is-wide-label': historyTooltip.labelWidth === 'wide',
        }"
        role="tooltip"
        :style="{ left: `${historyTooltip.left}px`, top: `${historyTooltip.top}px` }"
      >
        <div
          v-for="line in historyTooltip.lines"
          :key="line.label"
          class="history-tooltip-line"
        >
          <span class="history-tooltip-label">{{ line.label }}</span>
          <span class="history-tooltip-value">{{ line.value }}</span>
        </div>
      </div>
    </Teleport>
  </div>
</template>
<style scoped>
.tech-dashboard {
  /*
   * 该看板沿用线体看板的深蓝色盘；局部覆盖 industrial-v2 的近黑表格层，
   * 保持状态色和现有数据呈现逻辑不变。
   */
  --dash-font-title: 40px;
  --dash-font-header: 24px;
  --primary-bg: var(--line-body-primary-bg);
  --secondary-bg: var(--line-body-secondary-bg);
  --tertiary-bg: var(--line-body-tertiary-bg);
  --card-bg: var(--line-body-card-bg);
  --card-bg-solid: var(--line-body-card-bg-solid);
  --border-color: var(--line-body-border-color);
  --border-hover: var(--line-body-border-hover);
  --text-primary: var(--line-body-text-primary);
  --text-secondary: var(--line-body-text-secondary);
  --text-muted: var(--line-body-text-muted);
  --accent-blue: var(--line-body-accent-blue);
  --accent-cyan: var(--line-body-accent-cyan);
  --accent-green: var(--line-body-accent-green);
  --accent-orange: var(--line-body-accent-orange);
  --accent-red: var(--line-body-accent-red);
  --ui-surface-0: var(--line-body-primary-bg);
  --ui-surface-1: var(--line-body-card-bg-solid);
  --ui-surface-2: var(--line-body-card-bg);
  --ui-card-surface: var(--line-body-card-bg);
  --ui-card-border: var(--line-body-border-color);
  --ui-card-border-hover: var(--line-body-border-hover);
  --ui-divider: var(--line-body-border-color);
  --refresh-bg: var(--line-body-primary-bg);
  --refresh-surface: var(--line-body-card-bg-solid);
  --refresh-surface-raised: var(--line-body-card-bg);
  --refresh-line: var(--line-body-border-color);
  --refresh-line-strong: var(--line-body-border-hover);
  --refresh-divider: var(--line-body-border-color);
  --refresh-ink: var(--line-body-text-primary);
  --refresh-copy: var(--line-body-text-secondary);
  --refresh-muted: var(--line-body-text-muted);
  --refresh-blue: var(--line-body-accent-blue);
  --refresh-cyan: var(--line-body-accent-cyan);
  --refresh-success: var(--line-body-accent-green);
  --refresh-warning: var(--line-body-accent-orange);
  --refresh-danger: var(--line-body-accent-red);
  position: relative;
  width: 100%;
  min-height: 100%;
  overflow: visible;
}

.tech-dashboard.dashboard-bg {
  background:
    radial-gradient(circle at 20% 30%, color-mix(in srgb, var(--line-body-accent-blue) 10%, transparent) 0%, transparent 50%),
    radial-gradient(circle at 80% 70%, color-mix(in srgb, var(--line-body-accent-cyan) 8%, transparent) 0%, transparent 50%),
    linear-gradient(135deg, var(--line-body-primary-bg) 0%, var(--line-body-secondary-bg) 50%, var(--line-body-tertiary-bg) 100%) !important;
}

.dashboard-container {
  width: 100%;
  min-height: 100%;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow: visible;
}

.header-right-content {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  white-space: nowrap;
}

.brand-logo {
  /* #7：尺寸取自全局 LOGO 令牌。原先只限制 `max-height`，宽度随原图（285px）
     → 与其他看板不一致，现改为显式宽高。 */
  width: var(--brand-logo-width, 192px);
  height: var(--brand-logo-height, 38.4px);
  object-fit: contain;
  object-position: left center;
  transform: translateY(20%);
}

.tech-dashboard :deep(.tech-title) {
  font-size: var(--dash-font-title) !important;
}


:global([data-ui-version='industrial-v2'] .tech-dashboard .tech-title) {
  font-size: var(--dash-font-title) !important;
}

:deep(.tech-title) {
  flex: 2;
  min-width: 0;
  overflow: hidden;
  text-align: center;
  font-size: var(--dash-font-title);
  line-height: 1.2;
  letter-spacing: 3px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

:deep(.tech-header-wrapper .header-right) {
  overflow: visible;
}

:deep(.header-right-actions) {
  flex-shrink: 0;
}

:deep(.header-time__date),
:deep(.header-time__load) {
  overflow: visible;
  text-overflow: clip;
}

/* 对齐贴片头看板：标题 40px，日期与数据加载时间 24px */
:global(html [data-dashboard='board-test-status'] .tech-title) {
  font-size: 40px !important;
  font-weight: 700 !important;
  line-height: 1.2 !important;
  letter-spacing: 3px !important;
}

:global(html [data-dashboard='board-test-status'] .tech-header-wrapper.header-reference-contract .header-right) {
  color: #d4e3f2;
  font-size: 24px !important;
  line-height: 1.35;
  overflow: visible;
}

:global(
  html [data-dashboard='board-test-status']
    .tech-header-wrapper.header-reference-contract
    .header-right
    .header-time__date,
  html [data-dashboard='board-test-status']
    .tech-header-wrapper.header-reference-contract
    .header-right
    .header-time__load time
) {
  font-size: 1em !important;
  font-weight: 600;
}

:global(
  html [data-dashboard='board-test-status']
    .tech-header-wrapper.header-reference-contract
    .header-right
    .header-time__label
) {
  font-size: 0.8125em !important;
  font-weight: 500;
}

.main-content {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow: hidden;
}

.main-content.is-detail-mode {
  display: grid;
  /*
   * 侧栏 : 主表 ≈ 1 : 3.6：原型明细版实测左侧面板 541px、主板面 1974px（2560 画布）。
   * 26px 字级下 11 列内容约 1939px，主表留够宽度才不会出现内部横向滚动条。
   */
  grid-template-columns: minmax(280px, 1fr) minmax(0, 3.6fr);
  grid-template-rows: minmax(0, 1fr);
  gap: 8px;
  min-height: 0;
  overflow: hidden;
}

.detail-sidebar {
  --detail-orders-head-row-height: 30px;
  /* Long work-order numbers wrap to two lines in the Portal preview. */
  --detail-orders-body-row-height: 60px;
  /*
   * 2026-09-28 用户裁定：工单明细要**完整看到 5 行**（含 18 位工单号折两行的情况），
   * 下方头像区域把空间让给它。
   *
   * ⚠️ 行高必须按 **layout 像素** 算，别看 `getBoundingClientRect()`：
   * Portal 在 `.scale-wrapper` 上加了分数缩放（实测 0.888），行高在那里是 53.29 **视觉像素**，
   * 但 layout 高度是 **60px**（= 本行的 `--detail-orders-body-row-height`，`offsetHeight` 也是 60）。
   * 曾据此误写成 267px → 第 5 行被硬切 33px（用户 2026-09-28 报「表格第5行没有完整展示」）。
   *
   * 所以：5 × 60 = **300px**，再 +2px 防分数缩放/亚像素取整把最后一行切掉，
   * 多出的 2px 只会露出下一行 2px 边缘。剩余高度自然全给下方头像区。
   */
  --detail-orders-visible-body-rows: 5;
  /* Keep this explicit: CSS calc multiplication is not supported by every Portal browser. */
  --detail-orders-body-viewport-height: 302px;
  --detail-orders-table-viewport-height: 332px;
  /* Portal preview applies fractional scaling; keep its clip edge outside the scroll viewport. */
  --detail-orders-clip-guard: 4px;
  --detail-orders-panel-height: calc(
    2px + 16px + var(--detail-orders-head-row-height)
    + var(--detail-orders-body-viewport-height) + var(--detail-orders-clip-guard)
  );
  min-width: 0;
  min-height: 0;
  display: grid;
  /*
   * 明细版三块的高度分配（2026-09-28 用户裁定）：
   * 「工单明细」要固定能看到 **5 行**，空间由**下方头像区**让出，
   * 所以产值分析**定住不缩**，剩下的全给当班人员 —— 不能用 2fr:3fr，否则产值分析也跟着缩。
   * 430px 是改前实测的产值分析自然高度（2560 画布）。
   */
  --detail-value-panel-height: 430px;
  grid-template-rows: minmax(0, var(--detail-value-panel-height)) var(--detail-orders-panel-height) minmax(0, 1fr);
  gap: 8px;
  overflow: hidden;
}

.detail-panel {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--card-bg-solid);
  display: flex;
  flex-direction: column;
}

.detail-panel-heading {
  height: 26px;
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--accent-cyan);
}

.detail-panel-heading strong {
  color: var(--text-primary);
  font-size: 24px;
  font-weight: 700;
  line-height: 1.2;
}

.detail-panel-heading > span {
  margin-left: auto;
  color: var(--text-muted);
  font-size: 11px;
}

.value-analysis-panel {
  padding: 9px 10px 8px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.value-metrics {
  flex: 0 0 auto;
  min-height: 108px;
  margin-top: 6px;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border: 1px solid var(--border-color);
  border-radius: var(--radius-group);
  background: color-mix(in srgb, var(--tertiary-bg) 56%, transparent);
}

.value-metric {
  min-width: 0;
  padding: 10px 5px 8px;
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 10px;
  text-align: center;
}

.value-metric + .value-metric {
  border-left: 1px solid var(--border-color);
}

.value-metric > strong {
  overflow: hidden;
  color: var(--text-primary);
  font-size: 40px;
  font-weight: 700;
  line-height: 1;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.value-metric > span {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  color: var(--accent-cyan);
  font-size: 20px;
  line-height: 1;
  white-space: nowrap;
}

.yield-gauge-grid {
  /*
   * 原型 04 明细版良率环：外径约 245px（3332 截图）= 190px（2560 画布），
   * 名称与数值都在环内，环下不再另起标签。
   */
  --board-test-yield-gauge-height: 232px;
  flex: 1 1 auto;
  min-height: var(--board-test-yield-gauge-height);
  margin-top: 2px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  align-items: center;
  justify-items: stretch;
  align-content: center;
  justify-content: center;
}

.yield-gauge-card {
  width: 100%;
  min-width: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0;
}

.yield-gauge-card :deep(.base-chart) {
  width: 100%;
  height: var(--board-test-yield-gauge-height);
  min-height: var(--board-test-yield-gauge-height);
  flex: 0 0 var(--board-test-yield-gauge-height);
}

.yield-gauge-card figcaption {
  flex: 0 0 auto;
  margin: 0;
  color: var(--accent-cyan);
  font-size: 24px;
  font-weight: 700;
  line-height: 1.1;
  text-align: center;
  white-space: nowrap;
}

.detail-orders-panel,
.detail-staff-panel {
  min-height: 0;
  padding: 8px 9px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.detail-orders-panel {
  box-sizing: border-box;
  height: var(--detail-orders-panel-height);
  min-height: 0;
}

.detail-staff-panel {
  align-self: stretch;
  flex: 1 1 auto !important;
  height: auto !important;
  max-height: none !important;
  overflow: hidden;
}

.detail-orders-table-wrap {
  flex: 0 0 var(--detail-orders-table-viewport-height);
  height: var(--detail-orders-table-viewport-height);
  min-width: 0;
  min-height: 0;
  overflow-x: auto;
  overflow-y: hidden;
}

.detail-orders-table-stack {
  min-width: 520px;
}

.detail-orders-table {
  width: 100%;
  min-width: 520px;
  border-collapse: separate;
  border-spacing: 0;
  table-layout: fixed;
  color: var(--text-primary);
}

.detail-orders-col-work-order {
  width: 150px;
}

.detail-orders-col-count {
  width: 72px;
}

.detail-orders-table th,
.detail-orders-table td {
  box-sizing: border-box;
  border-bottom: 1px solid var(--border-color);
  text-align: center;
}

.detail-orders-table th {
  padding: 2px 3px;
  color: var(--text-primary);
  background: var(--tertiary-bg);
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
  vertical-align: middle;
  overflow: visible;
  text-overflow: clip;
  height: var(--detail-orders-head-row-height);
}

.detail-orders-body-scroll {
  height: var(--detail-orders-body-viewport-height);
  min-height: var(--detail-orders-body-viewport-height);
  overflow-y: auto;
  overflow-x: hidden;
  /* This tbody-only viewport owns its three-row geometry; generic table snapping must not rewrite scrollTop. */
  scroll-snap-type: y mandatory;
  overscroll-behavior-y: contain;
  scrollbar-gutter: stable;
}

.detail-orders-head-table,
.detail-orders-body-table {
  min-width: 100%;
}

/*
 * 表头扣掉表体纵向滚动条的占位（`--detail-orders-head-gutter` 由
 * `syncDetailOrdersHeadGutter()` 实测写入，overlay 滚动条下为 0px）。
 * 不扣就会出现「表头列与数据列逐列错位」，最右列偏一个滚动条宽。
 *
 * ⚠️ 选择器不能只写 `.detail-orders-head-table`：全局
 * `html [data-ui-version='industrial-v2'] :is(.dashboard-table, .tech-table, table){width:100%}`
 * 特异性是 (0,2,1)，会压过 `.detail-orders-head-table[data-v]` (0,2,0)，
 * 只改 min-width 的话表宽会被顶回整条 stack 宽（实测 514.56 → 529.56，修复失效）。
 */
.tech-dashboard[data-dashboard='board-test-status'] .detail-orders-table.detail-orders-head-table {
  width: calc(100% - var(--detail-orders-head-gutter, 0px));
  /* 基线 `.detail-orders-head-table` 那条 min-width: 100% 也要一起扣（否则表宽被顶回整条 stack 宽）。 */
  min-width: calc(100% - var(--detail-orders-head-gutter, 0px));
}

.detail-orders-table td {
  padding: 4px 3px;
  line-height: 1.25;
  overflow-wrap: anywhere;
  word-break: break-word;
  white-space: normal;
  vertical-align: middle;
  text-align: center;
  height: var(--detail-orders-body-row-height);
}

.detail-orders-table tbody tr {
  height: var(--detail-orders-body-row-height);
  scroll-snap-align: start;
  scroll-snap-stop: always;
}

.detail-orders-table .work-order-no {
  color: var(--text-primary);
  font-weight: 600;
  text-align: center;
  word-break: break-word;
}

.detail-orders-table tbody tr:hover {
  background: color-mix(in srgb, var(--accent-blue) 8%, transparent);
}

.detail-staff-grid {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.detail-staff-card {
  min-width: 0;
  min-height: 0;
  /*
   * 原型 04 明细版：卡片横向——左“组长/姓名/电话”、右人像（原型照片框 140×335/3332 截图
   * → 108×259/2560 画布）。这里取 128px 宽以尽量放大头像，同时给左侧三行文字留够宽度。
   */
  display: grid;
  grid-template-columns: minmax(0, 1fr) 128px;
  align-items: stretch;
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  background: color-mix(in srgb, var(--tertiary-bg) 48%, transparent);
}

.detail-staff-copy {
  flex: 0 0 auto;
  min-width: 0;
  padding: 8px 4px 8px 8px;
  display: grid;
  justify-items: start;
  align-content: center;
  gap: 3px;
  border-top: 0;
  text-align: left;
}

.detail-staff-copy strong {
  color: var(--text-primary);
  font-size: 20px;
  font-weight: 700;
  line-height: 1.2;
  overflow-wrap: anywhere;
}

.detail-staff-copy span {
  color: var(--text-secondary);
  font-size: 22px;
  font-weight: 600;
  line-height: 1.2;
  overflow-wrap: anywhere;
  white-space: normal;
}

.detail-staff-copy small {
  color: var(--text-muted);
  font-size: 18px;
  line-height: 1.2;
  overflow-wrap: anywhere;
  white-space: normal;
}

/*
 * 0926 第 4 条「照片显示不全」：
 * 头像源图是 55×71 的竖版；卡片照片栏是竖长条，`cover` 会把下巴/肩部裁掉。
 * 改用 `object-fit: contain` + `height: auto`：图片按自身比例完整渲染、卡片内垂直居中，
 * 既保整图可见，也不会在照片外留出大块空白。
 */
.detail-staff-card img {
  width: 128px;
  height: auto;
  max-height: 100%;
  min-width: 0;
  align-self: center;
  object-fit: contain;
  object-position: center center;
  background: var(--secondary-bg);
}

/* 无照片时的占位块（无内在比例，铺满照片栏）。 */
.detail-staff-card .personnel-photo-fallback {
  width: 128px;
  height: 100%;
  min-width: 0;
  min-height: 0;
  align-self: stretch;
  background: var(--secondary-bg);
  color: var(--text-muted);
  font-size: 18px;
}

.main-content .data-panel {
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  flex: 1;
}

.main-content .table-wrapper {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.main-content.is-detail-mode .recent-sn-section {
  display: none;
}

.main-content .board-test-status-table {
  /*
   * 行高不在这里声明：`attachDetailTableRowSnap` 会把实测行高写成外层
   * `.table-wrapper` 的行内变量，表格若自己声明同名变量，行内值会被自身
   * 声明覆盖，行高永远停在 44px——20 行契约失效，可视区末尾还会切掉半行。
   * 这里只保留 fallback，让变量按继承生效。
   */
  /*
   * 列宽 = 「表头文字实测宽度（26px 粗体）+ 单元格水平内边距」的最小可行集，
   * 合计恰好 1952px（2560 画布下明细版主表可用宽度），见 2026-09-28 原型对齐说明。
   * 原型截图里「测试数量(2H) 通过次数(2H) NG次数(2H)」三个表头被相邻列**裁掉**，
   * 0926 已把「字段重叠」列为缺陷，因此这里必须留足够宽度，不复刻原型的裁切。
   *
   * 2026-09-28（用户要求）：三个 2H 列适当变窄，空间给「岗位资源」。
   * 依据：0926 把这三列给到 163/163/149，是因为当时表头**带「(2H)」后缀**（更长）；
   * 本次已从表头去掉「(2H)」→ 它们的表头宽度与「测试总数/通过总数/NG总数」**完全一致**
   * （实测需宽 108 / 108 / 95.2px），所以直接对齐到同类列的最小宽度。
   * 腾出的 51+51+50 = **152px 全部给 `--col-model`（234 → 386）**，列宽合计不变（1952px）。
   */
  --history-square-size: 22px;
  --history-square-gap: 3px;
  --history-square-track-width: 497px;
  --col-model: 386px;
  --col-total-test: 112px;
  --col-total-pass: 112px;
  --col-total-ng: 99px;
  --col-process: 119px;
  --col-recent-test: 112px;
  --col-recent-pass: 112px;
  --col-recent-ng: 99px;
  --col-rf-rate: 162px;
  --col-thimble-rate: 137px;
  /*
   * `width:100%` + `table-layout:fixed`：浏览器按各列声明宽度**等比**分配剩余空间，
   * 表面宽度永远等于容器宽度。原先按 max-content 计算表宽，在 2560 画布下算出 1989px
   * 大于容器 1952px，最右侧「顶针使用率」被裁掉（实测 2026-09-28）。
   */
  width: 100%;
  min-width: 0;
  table-layout: fixed;
}

.main-content .board-test-status-table col.col-model { width: var(--col-model); }
.main-content .board-test-status-table col.col-total-test { width: var(--col-total-test); }
.main-content .board-test-status-table col.col-total-pass { width: var(--col-total-pass); }
.main-content .board-test-status-table col.col-total-ng { width: var(--col-total-ng); }
.main-content .board-test-status-table col.col-process { width: var(--col-process); }
.main-content .board-test-status-table col.col-recent-test { width: var(--col-recent-test); }
.main-content .board-test-status-table col.col-recent-pass { width: var(--col-recent-pass); }
.main-content .board-test-status-table col.col-recent-ng { width: var(--col-recent-ng); }
.main-content .board-test-status-table col.col-history { width: var(--history-square-track-width); }
.main-content .board-test-status-table col.col-rf-rate { width: var(--col-rf-rate); }
.main-content .board-test-status-table col.col-thimble-rate { width: var(--col-thimble-rate); }

.main-content .board-test-status-table th {
  padding-inline: 5px;
  height: var(--board-test-status-head-row-height, var(--board-test-status-row-height, 59px));
  min-height: var(--board-test-status-head-row-height, var(--board-test-status-row-height, 59px));
  max-height: var(--board-test-status-head-row-height, var(--board-test-status-row-height, 59px));
}

.main-content.is-detail-mode .tech-table:not(.board-test-status-table) {
  width: max-content;
  min-width: 100%;
  table-layout: auto;
}

.main-content.is-detail-mode .tech-table tbody tr,
.main-content.is-detail-mode .tech-table tbody tr.is-alert-row {
  background: color-mix(in srgb, var(--secondary-bg) 28%, transparent);
}

.main-content.is-detail-mode .tech-table tbody tr:hover,
.main-content.is-detail-mode .tech-table tbody tr.is-alert-row:hover {
  background: color-mix(in srgb, var(--accent-blue) 8%, transparent);
}

.main-content.is-detail-mode .tech-table tbody tr:hover td,
.main-content.is-detail-mode .tech-table tbody tr.is-alert-row:hover td {
  background: transparent;
}

.main-content.is-detail-mode .tech-table th {
  line-height: 1;
  white-space: nowrap;
  vertical-align: middle;
  padding: 2px 4px;
  overflow: visible;
  text-overflow: clip;
}

.main-content.is-detail-mode .tech-table th,
.main-content.is-detail-mode .tech-table td {
  height: auto;
  padding: 2px 4px;
}

.main-content.is-detail-mode .tech-table:not(.board-test-status-table) td {
  min-height: 40px;
  white-space: normal;
  vertical-align: middle;
  text-align: center;
  line-height: 1.2;
  overflow: visible;
}

.main-content .board-test-status-table :is(th, td) {
  height: var(--board-test-status-row-height, 59px);
  min-height: var(--board-test-status-row-height, 59px);
  max-height: var(--board-test-status-row-height, 59px);
  box-sizing: border-box;
  vertical-align: middle;
  text-align: center;
  line-height: 1.2;
  white-space: nowrap;
  overflow: visible;
  text-overflow: clip;
  overflow-wrap: normal;
  word-break: normal;
}

.main-content .board-test-status-table tbody tr {
  height: var(--board-test-status-row-height, 59px);
  min-height: var(--board-test-status-row-height, 59px);
}

.main-content .board-test-status-table td.model-name {
  min-width: var(--col-model);
  max-width: var(--col-model);
  white-space: nowrap !important;
  word-break: normal;
  overflow: visible;
  text-overflow: clip;
}

.main-content .board-test-status-table .ng-count-cell .failure-value {
  white-space: nowrap;
}

.main-content .test-history {
  width: var(--history-square-track-width);
  min-width: var(--history-square-track-width);
  max-width: var(--history-square-track-width);
  padding-inline: 2px;
  box-sizing: border-box;
  text-align: center;
}

.main-content .history-squares {
  width: var(--history-square-track-width);
  min-width: var(--history-square-track-width);
  min-height: var(--history-square-size);
  display: grid;
  grid-template-columns: repeat(20, var(--history-square-size));
  gap: var(--history-square-gap);
  align-items: center;
  justify-content: center;
  margin-inline: auto;
}

.main-content .board-test-status-table .square-empty {
  opacity: 1;
  background: color-mix(in srgb, var(--text-muted) 18%, transparent);
  border-color: color-mix(in srgb, var(--text-muted) 52%, transparent);
  pointer-events: none;
}

/*
 * 简化版没有左侧产值/工单/人员栏，主表占满 2560 画布；原型简化版的测试状态色块
 * 明显大于明细版（实测色块 39px、间距 44.4px，3332 截图 → 30px/34px 画布）。
 * 明细版色块 28.5px/节距 34px → 23px/26px 画布（见下方 --history-* 默认值）。
 */
.main-content:not(.is-detail-mode) .board-test-status-table {
  --history-square-size: 30px;
  --history-square-gap: 4px;
  --history-square-track-width: 676px;
}
.main-content .board-test-status-table .square {
  width: var(--history-square-size);
  height: var(--history-square-size);
  min-width: var(--history-square-size);
  min-height: var(--history-square-size);
  max-width: var(--history-square-size);
  flex: none;
}

.main-content .board-test-status-table .rft-tag {
  min-width: 0;
  padding: 1px 4px;
  white-space: nowrap;
}

.main-content .board-test-status-table .failure-value {
  min-width: 0;
  gap: 2px;
}

.summary-strip {
  flex: 0 0 76px;
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
}

.metric-tile {
  min-width: 0;
  min-height: 0;
  padding: 9px 12px;
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: 7px;
  background: var(--secondary-bg);
}

.metric-tile :deep(.dashboard-metric-cell) {
  height: 100%;
  align-items: flex-start;
}

.metric-tile :deep(.dashboard-metric-cell__leading) {
  margin-top: 2px;
}

.metric-tile :deep(.dashboard-metric-cell__metric strong) {
  font-size: 22px;
}

.metric-tile :deep(.dashboard-metric-cell__hint) {
  font-size: 12px;
}

.analytics-grid {
  flex: 0 0 258px;
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1.72fr) minmax(410px, 0.78fr);
  gap: 8px;
}

.surface-panel {
  min-width: 0;
  min-height: 0;
  padding: 10px 12px;
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--card-bg-solid);
}

.ranking-panel,
.yield-panel {
  display: flex;
}

.ranking-layout {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 238px;
  gap: 12px;
  overflow: hidden;
}

.ranking-chart-host,
.gauge-host {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.ranking-chart-host {
  height: 100%;
}

.failure-priority {
  min-width: 0;
  min-height: 0;
  padding-left: 12px;
  overflow: hidden;
  border-left: 1px solid var(--border-color);
}

.failure-priority__heading {
  height: 26px;
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--accent-red);
  font-size: 13px;
  font-weight: 700;
}

.failure-priority__list {
  min-height: 0;
  display: grid;
  gap: 2px;
}

.failure-priority__list :deep(.dashboard-metric-cell) {
  min-height: 34px;
  padding-bottom: 3px;
  border-bottom: 1px solid var(--border-color);
}

.failure-priority__list :deep(.dashboard-metric-cell__label) {
  font-size: 12px;
}

.failure-priority__list :deep(.dashboard-metric-cell__hint) {
  display: none;
}

.failure-priority__empty {
  height: 130px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--text-secondary);
  font-size: 13px;
}

.dashboard-data-state {
  display: flex;
  min-height: 120px;
  align-items: center;
  justify-content: center;
  gap: 12px;
  margin-top: 16px;
  padding: 20px;
  border: 1px solid color-mix(in srgb, var(--refresh-line) 80%, transparent);
  color: var(--refresh-copy);
  background: var(--refresh-surface-raised);
}

.dashboard-data-error { color: var(--accent-orange); }
.dashboard-data-empty { color: var(--refresh-muted); }
.dashboard-data-state button {
  padding: 6px 14px;
  border: 1px solid currentColor;
  border-radius: 3px;
  color: inherit;
  background: transparent;
  cursor: pointer;
  font: inherit;
}

.empty-row td {
  height: 160px;
  color: var(--refresh-muted);
  text-align: center;
}

.frame-summary {
  color: var(--text-secondary);
  white-space: nowrap;
}

.yield-content {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(190px, 1fr) 148px;
  align-items: center;
  gap: 10px;
  overflow: hidden;
}

.gauge-host {
  height: 154px;
}

.yield-breakdown {
  min-width: 0;
  min-height: 0;
  display: grid;
  align-content: center;
  gap: 5px;
}

.yield-breakdown :deep(.dashboard-metric-cell) {
  min-height: 38px;
  padding-bottom: 4px;
  border-bottom: 1px solid var(--border-color);
}

.yield-breakdown :deep(.dashboard-metric-cell__label) {
  font-size: 12px;
}

.yield-panel :deep(.dashboard-chart-frame__body) {
  padding-top: 4px;
}

.yield-panel :deep(.dashboard-chart-frame__footer) {
  padding-top: 6px;
}

.yield-panel :deep(.dashboard-status-rail__track) {
  height: 8px;
}

.yield-panel :deep(.dashboard-status-rail__legend) {
  gap: 8px 14px;
  margin-top: 5px;
  font-size: 12px;
}

.data-panel {
  flex: 1;
  display: flex;
  flex-direction: column;
}

/**
 * 制程段状态表分页器（用户 2026-10-23：20 一页、常驻面板底部左侧、规格参考飞达保养预警看板的规格列表）。
 *
 * 控件本体是共享组件 `FeederDetailTablePagination`，外观规则在
 * `dashboard-refresh.css` 的 `html [data-ui-version='industrial-v2'] .feeder-detail-pagination …`；
 * 这里只覆盖三处：
 *   ① `justify-content: flex-start` —— 组件默认右对齐，本看板要求**底部左侧**；
 *      选择器写成 `.data-panel .data-panel-pagination`（比组件自身的 `.feeder-detail-pagination` 高一级），
 *      与 `StencilStatusDashboard` 覆盖 `.stencil-status-pagination` 的做法一致。
 *   ② 字号 20px —— 全局分页器是 12px 的通用小字，摆在本看板 26px 的表格旁会小得看不见。
 * 贴底由模板里的 `.data-panel-pagination-spacer` 负责（弹性吃掉表格取整剩下的 0~20px），
 * 这里**不要**用 `margin-top: auto`：`useDetailTableRowSnap.blockHeight()` 会把解析后的 auto 外边距
 * 算进「被排除高度」，导致可用高度与余量互相追着变，分页器会在两次 layout 刷新之间上下跳。
 */
.data-panel .data-panel-pagination {
  flex: 0 0 auto;
  justify-content: flex-start;
  padding-top: 6px;
  color: var(--text-secondary);
}

/* 余量吸收器：表体与分页器之间的弹性空档（不参与 `availableHeight` 计算，也不画任何东西）。 */
.data-panel-pagination-spacer {
  flex: 1 1 0;
  min-height: 0;
}

/* 提高一级特异性（`.data-panel-pagination .feeder-detail-pagination-*`）才能盖过全局 12px 档。 */
.data-panel-pagination :deep(.feeder-detail-pagination-button),
.data-panel-pagination :deep(.feeder-detail-pagination-input),
.data-panel-pagination :deep(.feeder-detail-pagination-separator),
.data-panel-pagination :deep(.feeder-detail-pagination-total) {
  padding: 3px 10px;
  font-size: 20px;
  line-height: 1.3;
}

.data-panel-pagination :deep(.feeder-detail-pagination-input) {
  width: 2.8em;
  padding-left: 4px;
  padding-right: 4px;
}

/* 补白行：与数据行同一行高，但不可见（网格仍由表格自己画，看起来就是一整页）。 */
.status-pad-row td {
  color: transparent;
}

.section-heading {
  flex: 0 0 43px;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border-color);
}

.section-identity {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 9px;
  color: var(--accent-cyan);
}

.section-identity > span {
  min-width: 0;
  display: grid;
  gap: 2px;
}

.section-identity strong {
  overflow: hidden;
  color: var(--text-primary);
  font-size: 26px;
  font-weight: 700;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.section-identity small {
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.table-legend {
  display: flex;
  align-items: center;
  /*
   * Chrome 70 兼容：**不能用 flex `gap`**（Chrome 84 才有）。这里原来写的是 `gap: 18px`，
   * 现场内核会整条声明失效 → 三个图例项（通过 / 失败 / 最近二十次测试）紧贴在一起。
   * 改用子项外边距（与同仓 `ProductionDashboardRenderer.vue` 的既有做法一致）。
   */
  color: var(--text-secondary);
  font-size: 20px;
  white-space: nowrap;
}

.table-legend > * {
  margin-right: 18px;
}

.table-legend .copy-hint {
  color: var(--text-muted);
}

.table-legend > *:last-child {
  margin-right: 0;
}

.table-legend span {
  display: inline-flex;
  align-items: center;
}

/* 同上：`gap: 8px` 换成色块外边距，保证 Chrome 70 上色块与文字仍有间距。 */
.table-legend .legend-square {
  margin-right: 8px;
}

.filter-hint {
  color: var(--text-tertiary, #8a9bb0);
  font-weight: 400;
}

.filter-hint {
  color: var(--accent-warning, #f5a623);
}

/**
 * 制程段状态表的加载态（用户 2026-10-23：「切换明细版/简化版时列表先出现暂无数据提示」）。
 *
 * 表体：20 行骨架色块 —— 色块本身复用全局 `.dashboard-skeleton`
 * （`tech-theme.css` / `dashboard-refresh.css` 的工业风渐变 + 1.4s 微光动画，含
 * `[data-ui-version='industrial-v2']` 变体），这里只负责尺寸，不重复写渐变/关键帧。
 * 状态栏：`.panel-loading-hint` 的小转圈 + 「正在获取数据」，让操作员一眼看出是「还没到」
 * 而不是「表格坏了」；同时对读屏播报一次（`role="status"`）。
 */
.panel-loading-hint {
  display: inline-flex;
  align-items: center;
  color: var(--accent-info, #55c5e8);
  font-weight: 400;
}

/* 转圈：与仓库其它头部加载点（`combobox-spinner` / `route-meta-spinner`）同一写法。 */
.panel-loading-hint__spinner {
  flex: 0 0 auto;
  width: 12px;
  height: 12px;
  margin-right: 6px;
  border: 2px solid rgba(85, 197, 232, 0.28);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: board-test-loading-spin 0.8s linear infinite;
}

@keyframes board-test-loading-spin {
  to {
    transform: rotate(360deg);
  }
}

/* 骨架格：垂直居中、按列宽留白；行高由行内 `--board-test-status-row-height` 撑起，与数据行同高。
   （不用 `padding-inline`：Chrome 70 不认识逻辑属性，写成两侧 padding 更稳。） */
.main-content .board-test-status-table .status-skeleton-row td {
  padding-top: 0;
  padding-bottom: 0;
  padding-left: 6px;
  padding-right: 6px;
}

.status-skeleton-cell {
  width: 62%;
  margin: 0 auto;
  border-radius: 4px;
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  height: 20px;
  height: calc(var(--board-test-status-row-height, 59px) * 0.34);
}

/* 岗位资源列最宽（明细版 386px），色块也给宽一点，骨架看起来才像真表。 */
.status-skeleton-row td:first-child .status-skeleton-cell {
  width: 76%;
}

/* 测试状态列是 20 个色块：用更细的块表示，避免和真实色块混淆。 */
.status-skeleton-row td:nth-child(9) .status-skeleton-cell {
  width: 82%;
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  height: 14px;
  height: calc(var(--board-test-status-row-height, 59px) * 0.24);
}

.legend-square {
  display: inline-block;
  width: 14px;
  height: 14px;
}

.data-panel .table-wrapper {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.tech-table {
  width: max-content;
  min-width: 100%;
  height: auto;
  border-collapse: collapse;
  table-layout: auto;
  color: var(--text-primary);
}

.tech-table th,
.tech-table td {
  padding: 3px 4px;
  text-align: center;
  overflow-wrap: anywhere;
}

.tech-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  color: var(--text-primary);
  background: var(--tertiary-bg);
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
  vertical-align: middle;
  overflow: visible;
  text-overflow: clip;
}

.tech-table td {
  height: auto;
  min-height: 34px;
  white-space: normal;
  vertical-align: middle;
}

.tech-table td.model-name {
  text-align: center;
  white-space: normal !important;
}

.tech-table tbody tr {
  border-bottom: 1px solid var(--border-color);
  background: color-mix(in srgb, var(--secondary-bg) 28%, transparent);
}

.tech-table tbody tr.is-alert-row {
  background: color-mix(in srgb, var(--secondary-bg) 28%, transparent);
}

.tech-table tbody tr:hover,
.tech-table tbody tr.is-alert-row:hover {
  background: color-mix(in srgb, var(--accent-blue) 8%, transparent);
}

.recent-sn-section {
  min-width: 0;
  margin-top: 12px;
  padding-top: 8px;
  border-top: 1px solid var(--border-color);
}

.recent-sn-heading {
  display: grid;
  gap: 2px;
  margin-bottom: 6px;
}

.recent-sn-heading strong {
  color: var(--text-primary);
  font-size: 15px;
}

.recent-sn-heading small {
  color: var(--text-muted);
  font-size: 11px;
  overflow-wrap: anywhere;
}

.recent-sn-table-wrap {
  min-width: 0;
  overflow: visible;
}

.recent-sn-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: auto;
  color: var(--text-primary);
  font-size: 12px;
}

.recent-sn-table th,
.recent-sn-table td {
  padding: 3px 4px;
  border: 1px solid var(--border-color);
  overflow-wrap: anywhere;
  text-align: center;
}

.recent-sn-table th {
  white-space: nowrap;
  vertical-align: middle;
  line-height: 1;
}

.recent-sn-table td {
  white-space: normal;
  vertical-align: middle;
}

.recent-sn-table th {
  color: var(--accent-cyan);
  font-weight: 600;
}

.model-name {
  color: var(--accent-cyan);
  font-weight: 600;
}

.rft-tag {
  min-width: 34px;
  padding: 3px 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid currentColor;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 600;
}

.rft-cal {
  color: var(--accent-green);
  background: color-mix(in srgb, var(--accent-green) 13%, transparent);
}

.rft-rft {
  color: var(--accent-blue);
  background: color-mix(in srgb, var(--accent-blue) 13%, transparent);
}

.rft-mbt {
  color: var(--accent-orange);
  background: color-mix(in srgb, var(--accent-orange) 13%, transparent);
}

.rft-box {
  color: #38bdf8;
  background: color-mix(in srgb, #38bdf8 13%, transparent);
}

.rft-py {
  color: #a78bfa;
  background: color-mix(in srgb, #a78bfa 13%, transparent);
}

.rft-ict {
  color: #f472b6;
  background: color-mix(in srgb, #f472b6 13%, transparent);
}

.rft-fct {
  color: #2dd4bf;
  background: color-mix(in srgb, #2dd4bf 13%, transparent);
}

.rft-tone-0 {
  color: #60a5fa;
  background: color-mix(in srgb, #60a5fa 13%, transparent);
}

.rft-tone-1 {
  color: #34d399;
  background: color-mix(in srgb, #34d399 13%, transparent);
}

.rft-tone-2 {
  color: #fbbf24;
  background: color-mix(in srgb, #fbbf24 13%, transparent);
}

.rft-tone-3 {
  color: #fb7185;
  background: color-mix(in srgb, #fb7185 13%, transparent);
}

.rft-tone-4 {
  color: #c084fc;
  background: color-mix(in srgb, #c084fc 13%, transparent);
}

.rft-tone-5 {
  color: #22d3ee;
  background: color-mix(in srgb, #22d3ee 13%, transparent);
}

.failure-value {
  min-width: 42px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  font-weight: 700;
}

/*
 * NG次数分档（用户 2026-09-28 裁定）：≥5 红 rgb(234,68,49) / 3–4 黄 rgb(232,147,37) / 其余不着色。
 * ⚠️ 类名必须带 `ng-count-` 前缀：全局 `dashboard-refresh.css` 有一条
 * `:is(..., .is-warning)` / `.is-danger` 语义类规则（--refresh-warning/danger），
 * 通用 `is-warning` 会被它盖掉（实测变成 #f59e0b）。
 */
.failure-value.ng-count-critical {
  color: rgb(234, 68, 49);
}

.failure-value.ng-count-warning {
  color: rgb(232, 147, 37);
}

.failure-value.is-zero {
  color: var(--text-muted);
  font-weight: 500;
}

.text-success,
.yield-good,
.defect-good {
  color: var(--accent-green) !important;
}

.yield-bad,
.defect-bad {
  color: var(--accent-red) !important;
}

.yield-warning,
.defect-warning {
  color: var(--accent-orange) !important;
}

.usage-rate-critical {
  color: rgb(234, 68, 49) !important;
}

.usage-rate-warning {
  color: rgb(232, 147, 37) !important;
}

.test-history {
  width: auto;
  min-width: 0;
  vertical-align: middle;
}

.history-squares {
  width: var(--history-square-track-width, 238px);
  min-width: var(--history-square-track-width, 238px);
  min-height: 16px;
  display: grid;
  grid-template-columns: repeat(20, 10px);
  gap: 2px;
  align-items: center;
  justify-content: center;
  margin-inline: auto;
}

.square-empty {
  opacity: 0;
  pointer-events: none;
}

.square {
  width: 10px;
  height: 10px;
  min-width: 10px;
  min-height: 10px;
  max-width: 10px;
  flex: none;
  box-sizing: border-box;
  border: 1px solid transparent;
  border-radius: 1px;
  cursor: help;
  outline: none;
  transition: filter 150ms ease, transform 150ms ease;
}

.square:hover,
.square:focus-visible {
  filter: brightness(1.22);
  transform: scaleY(1.08);
}

.square:focus-visible {
  outline: 2px solid var(--accent-cyan);
  outline-offset: 2px;
}

.square-pass {
  background: var(--accent-green);
  border-color: color-mix(in srgb, var(--accent-green) 72%, var(--text-primary));
}

.square-fail {
  background: var(--accent-red);
  border-color: color-mix(in srgb, var(--accent-red) 72%, var(--text-primary));
}

.history-tooltip {
  position: fixed;
  z-index: 1200;
  width: 280px;
  max-width: calc(100vw - 16px);
  padding: 8px 10px;
  overflow-wrap: anywhere;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 4px;
  color: #fff;
  background: rgba(96, 96, 96, 0.96);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.28);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.35;
  pointer-events: none;
  white-space: normal;
  display: grid;
  gap: 4px;
}

.history-tooltip-line {
  display: grid;
  grid-template-columns: 3.2em minmax(0, 1fr);
  gap: 6px;
  align-items: start;
}

.history-tooltip-label {
  color: rgba(255, 255, 255, 0.78);
  font-weight: 600;
}

.history-tooltip-value {
  min-width: 0;
  overflow-wrap: anywhere;
}

.history-tooltip.is-compact {
  width: 220px;
  max-width: min(220px, calc(100vw - 16px));
  padding: 6px 8px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.25;
  gap: 3px;
}

.history-tooltip.is-compact .history-tooltip-line {
  grid-template-columns: 2.8em minmax(0, 1fr);
  gap: 4px;
}

/* 「岗位资源」4 个汉字，默认 3.2em / 2.8em 的标签列装不下会折行。 */
.history-tooltip.is-wide-label .history-tooltip-line {
  grid-template-columns: 4.8em minmax(0, 1fr);
}

.history-tooltip.is-compact.is-wide-label .history-tooltip-line {
  grid-template-columns: 4.4em minmax(0, 1fr);
}

@media (prefers-reduced-motion: reduce) {
  .square {
    transition: none;
  }

  /* 加载态同样降级：转圈放慢、骨架不再流光（保留静态色块，仍然看得出「加载中」）。 */
  .panel-loading-hint__spinner {
    animation-duration: 2.4s;
  }

  .status-skeleton-cell {
    animation: none;
  }
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}


/*
 * 板测看板统一表格字号（对齐原型 04 明细版实测）：
 * 原型「制程段状态监控」表头/数据同一字级，按 3332px 截图 ÷ 1.3016 换算约 26px；
 * 工单表数据约 18px、表头约 22px。
 */
.tech-dashboard[data-dashboard='board-test-status'] :is(
  .tech-table,
  .detail-orders-table,
  .recent-sn-table
) th {
  font-size: 22px;
  font-weight: 700;
  white-space: nowrap;
  text-align: center;
  vertical-align: middle;
  line-height: 1;
  overflow: visible;
  text-overflow: clip;
}

.tech-dashboard[data-dashboard='board-test-status'] :is(
  .tech-table,
  .detail-orders-table,
  .recent-sn-table
) td {
  font-size: 18px;
  font-weight: 400;
  text-align: center;
  vertical-align: middle;
}

.tech-dashboard[data-dashboard='board-test-status'] .board-test-status-table th {
  /*
   * 原型 04 表头字级实测：4 个汉字的「岗位资源」131px/4 = 32.75（3332 截图）
   * → 32.75 ÷ 2 × 1.5494 ≈ 25.4px（2560 画布）；「射频头使用率」等 6 字列约 24.4px。
   * 取 25px：既更贴原型，也给 11 列留出「不裁切表头」的宽度（原用 26px 时
   * 「NG次数(2H)」在真实后端下会被裁掉 2px）。
   */
  font-size: 25px;
}

.tech-dashboard[data-dashboard='board-test-status'] .board-test-status-table td {
  font-size: 26px;
}

.tech-dashboard[data-dashboard='board-test-status'] .board-test-status-table td.ng-count-cell,
.tech-dashboard[data-dashboard='board-test-status'] .board-test-status-table td.ng-count-cell .failure-value {
  font-size: 26px;
}

.tech-dashboard[data-dashboard='board-test-status'] .board-test-status-table .rft-tag {
  font-size: 20px;
}

.tech-dashboard[data-dashboard='board-test-status'] .board-test-status-table td.model-name.is-long {
  font-size: 22px;
}

.tech-dashboard[data-dashboard='board-test-status'] .board-test-status-table td.model-name.is-extra-long {
  font-size: 19px;
}

.tech-dashboard[data-dashboard='board-test-status'] .board-test-status-table .rft-tag.is-long {
  font-size: 16px;
}

.tech-dashboard[data-dashboard='board-test-status'] .board-test-status-table .rft-tag.is-extra-long {
  font-size: 12px;
}

.tech-dashboard[data-dashboard='board-test-status'] .board-test-status-table td.model-name {
  text-align: center;
  white-space: nowrap !important;
  word-break: normal;
}

/*
 * R27：「岗位资源」列超长时用省略号收在格子里，悬浮用 title 显示全称。
 * 只对本列生效——其余列仍保持 overflow: visible / 不截断。
 * R26 的两行换行只作用于工单表，与本列无关。
 */
.tech-dashboard[data-dashboard-visual='operations-v2'][data-dashboard='board-test-status'] .data-panel .board-test-status-table td.model-name {
  padding-inline: 10px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  overflow-wrap: normal;
  word-break: normal;
}

/* 岗位资源与相邻「测试总数」列之间留出明确间距（原型两列之间亦留白） */
.tech-dashboard[data-dashboard-visual='operations-v2'][data-dashboard='board-test-status'] .data-panel .board-test-status-table td.model-name + td {
  padding-inline: 10px;
}

.tech-dashboard[data-dashboard='board-test-status'] .tech-table:not(.board-test-status-table) td.model-name {
  text-align: center;
  white-space: normal !important;
}

.tech-dashboard[data-dashboard='board-test-status'] .detail-orders-table th {
  padding: 2px 3px;
  font-size: 22px;
}

.tech-dashboard[data-dashboard-visual='operations-v2'][data-dashboard='board-test-status'] .data-panel .board-test-status-table :is(th, td) {
  height: var(--board-test-status-row-height, 59px);
  min-height: var(--board-test-status-row-height, 59px);
  max-height: var(--board-test-status-row-height, 59px);
  padding: 4px 5px;
  white-space: nowrap;
  overflow: visible;
  text-overflow: clip;
  overflow-wrap: normal;
}

.tech-dashboard[data-dashboard-visual='operations-v2'][data-dashboard='board-test-status'] .data-panel .tech-table td {
  height: auto;
  min-height: 34px;
  padding: 3px 4px;
}

.tech-dashboard[data-dashboard-visual='operations-v2'][data-dashboard='board-test-status'] .data-panel .tech-table th {
  padding: 2px 4px;
  min-height: 0;
}

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * 2026-09-28 原型 04 对齐（R28）
 * 依据：`看板原型/04.板测制程段测试状态监控看板/*.jpg`（3332×1679 = 1652×840 设计画布 2 倍图）
 *       ÷2 × 1.5494（2560 ÷ 1652）= 2560 画布像素
 * ─────────────────────────────────────────────────────────────────────────────
 */

/*
 * 0926 第 5 条：工单编号两行展示。
 * 真根因：全局 `html [data-ui-version='industrial-v2'] table:not(.summary-table):not(.reference-table) :is(th, td)`
 * 里的 `white-space: nowrap` 优先级 (0,3,3) 高于本组件 `.detail-orders-table td[data-v]` (0,2,1)，
 * 18 位工单号被撑出格子并压住「开立数」。这里用足够高的特异性 + !important 改回正常换行。
 */
html [data-ui-version='industrial-v2'] table.detail-orders-table td.work-order-no,
.tech-dashboard[data-dashboard='board-test-status'] .detail-orders-table td.work-order-no {
  height: var(--detail-orders-body-row-height) !important;
  padding: 4px 8px !important;
  white-space: normal !important;
  overflow-wrap: anywhere !important;
  word-break: break-word !important;
  line-height: 1.22 !important;
  text-align: center !important;
}

/* 原型工单列约占表面 35%，5 个计数列各约 13%（当前 150px/72px 偏窄，编号无处折行）。 */
/*
 * 2026-09-28 用户裁定（列宽）：
 *   工单 30% / 开立数 15% / 投入·产出·完工 各 13.2% / 剩余 15.4%（合计正好 100%）。
 *   工单号反正要折两行，收窄到 30% 把宽度让给「开立数」（5 位数原来只有 68px）。
 *
 * 表头文案为什么是「剩余」而不是「剩余数量」：
 *   22px 字号下「剩余数量」实宽 91px + 内边距 = 97px，15.4%（79.3px）装不下 → 溢出 18px，
 *   且溢出会把 `.detail-orders-table-wrap` 变成可横向滚动（Chrome70/Windows 经典滚动条再吃
 *   掉 17px 高度 → 第 3 行被切一半）。用户选了「缩文案」这条，列宽按上面的比例不动。
 *   重新变长前先回到这条注释：91px 是实测值，不是估的。
 *
 * 「开立数」「剩余」的列宽规则必须排在 `.detail-orders-col-count` 之后（同特异性靠源序覆盖）。
 */
.tech-dashboard[data-dashboard='board-test-status'] .detail-orders-table col.detail-orders-col-work-order,
.tech-dashboard[data-dashboard='board-test-status'] table.detail-orders-table colgroup col.detail-orders-col-work-order {
  width: 30%;
}

.tech-dashboard[data-dashboard='board-test-status'] .detail-orders-table col.detail-orders-col-count,
.tech-dashboard[data-dashboard='board-test-status'] table.detail-orders-table colgroup col.detail-orders-col-count {
  width: 13.2%;
}

.tech-dashboard[data-dashboard='board-test-status'] .detail-orders-table col.detail-orders-col-opened,
.tech-dashboard[data-dashboard='board-test-status'] table.detail-orders-table colgroup col.detail-orders-col-opened {
  width: 15%;
}

.tech-dashboard[data-dashboard='board-test-status'] .detail-orders-table col.detail-orders-col-remaining,
.tech-dashboard[data-dashboard='board-test-status'] table.detail-orders-table colgroup col.detail-orders-col-remaining {
  width: 15.4%;
}

</style>
