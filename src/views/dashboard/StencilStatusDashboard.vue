<script setup lang="ts">
/**
 * 钢网状态看板
 *
 * 布局结构：
 * - 顶部：标题、更新时间
 * - 主体：钢网状态表格
 */

import { computed, ref, shallowRef, onActivated, onDeactivated, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { useRoute } from 'vue-router'
import TechHeader from '@/components/common/TechHeader.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import DashboardStatusBadge from '@/components/dashboard/DashboardStatusBadge.vue'
import DashboardStatusRail from '@/components/dashboard/DashboardStatusRail.vue'
import FeederDetailTablePagination from '@/components/dashboard/FeederDetailTablePagination.vue'
import { isDashboardApiMode } from '@/api/dashboardMode'
import { fetchStencilStatusSnapshot } from '@/api/legacyDashboardSnapshots'
import { useStencilDetailsPagination } from '@/composables/useStencilDetailsPagination'
import { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'
import { useDashboardSnapshotDisplay } from '@/composables/useDashboardSnapshotDisplay'
import DashboardSnapshotStatusBanner from '@/components/dashboard/DashboardSnapshotStatusBanner.vue'
import { applyDashboardSourceUpdatedAt, useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'
import {
  buildStencilStatusSnapshotQuery,
  KBN12_SNAPSHOT_REFRESH_MS,
  resolveStencilStatusRouteIdsForQuery,
  resolveStencilStatusSelection,
  stencilStatusDistributionBucket,
  type StencilStatusFilterOption,
} from '@/api/kbn12StencilPortal'
import { getCachedDashboardRoutes } from '@/api/dashboardFilters'
import {
  buildDashboardSnapshotScopeKey,
  dashboardSnapshotAuthScopeFrom,
  SNAPSHOT_SCOPE_DASHBOARD_CODES,
} from '@/api/dashboardSnapshotScope'
import { getActiveScope } from '@/security/scope'
import { sameStencilRows } from '@/utils/stencilRows'
import { copyRecord } from '@/utils/plainRecord'
import { buildDashboardSnapshotStatusView } from '@/utils/dashboardSnapshotStatus'

/** 明细表视觉合同：表头固定、所有已加载明细连续显示、视口恰好容纳 10 行。 */
const STENCIL_VISIBLE_ROW_COUNT = 10
const STENCIL_TABLE_EDGE_GUARD_PX = 2
const STENCIL_TABLE_HEADER_HEIGHT_PX = 48
const STENCIL_TABLE_BODY_FONT_PX = 24
const STENCIL_TABLE_HEADER_FONT_PX = 22
// Keep the last first-screen column inside the scrollport. Without this guard,
// the core range ends exactly beneath the right scrollbar/edge and 张力差F is
// visually clipped by a few pixels after the Portal canvas is scaled.
const STENCIL_CORE_VISIBLE_EDGE_GUARD_PX = 2

const dataLoadedAt = ref<string | null>(null)
const route = useRoute()
const tableWrapperEl = ref<HTMLElement | null>(null)

const tableViewportWidthPx = ref(0)
const tableBodyViewportPx = ref(400)
let tableSectionEl: HTMLElement | null = null
let tableLayoutObserver: ResizeObserver | undefined
let tableLayoutFrame: number | undefined
let tableLayoutActive = false

function layoutStencilTableMetrics(): void {
  const wrapper = tableWrapperEl.value
  if (!wrapper) return

  tableViewportWidthPx.value = wrapper.clientWidth
  // Never feed the rendered height back into its own CSS token: table borders
  // can add 1px on each layout pass and gradually inflate the sticky header.
  const headerHeight = STENCIL_TABLE_HEADER_HEIGHT_PX
  const bodyViewport = wrapper.clientHeight - headerHeight
  if (bodyViewport <= 0) return

  // Preserve the two-pixel table-edge guard, then distribute the remaining
  // height across all ten visible rows. CSS supports fractional pixels, so
  // this avoids leaving the accumulated Math.floor remainder at the bottom.
  const rowHeight = (bodyViewport - STENCIL_TABLE_EDGE_GUARD_PX) / STENCIL_VISIBLE_ROW_COUNT
  if (rowHeight <= 0) return
  tableBodyViewportPx.value = bodyViewport

  wrapper.style.setProperty('--tech-table-header-height', `${headerHeight}px`)
  wrapper.style.setProperty('--tech-table-body-height', `${bodyViewport}px`)
  wrapper.style.setProperty('--tech-table-row-height', `${rowHeight}px`)
  wrapper.style.setProperty('--tech-table-scroll-padding-top', `${headerHeight}px`)
  wrapper.style.setProperty('--tech-table-body-font-size', `${STENCIL_TABLE_BODY_FONT_PX}px`)
  wrapper.style.setProperty('--tech-table-header-font-size', `${STENCIL_TABLE_HEADER_FONT_PX}px`)
  wrapper.style.setProperty('--tech-table-width', `${tableMinWidthPx.value}px`)
}

function scheduleLayoutStencilTableMetrics(): void {
  if (!tableLayoutActive || tableLayoutFrame !== undefined) return
  tableLayoutFrame = requestAnimationFrame(() => {
    tableLayoutFrame = undefined
    layoutStencilTableMetrics()
  })
}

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

function buildStencilStatusQuery(): Record<string, unknown> {
  return buildStencilStatusSnapshotQuery(route.query, props.previewQuery)
}

const apiMode = isDashboardApiMode()
const snapshotScopeKey = computed(() => {
  const query = buildStencilStatusQuery()
  const { routeIds } = resolveStencilStatusRouteIdsForQuery(getCachedDashboardRoutes('stencil_status'), query)
  return buildDashboardSnapshotScopeKey({
    dashboardCode: SNAPSHOT_SCOPE_DASHBOARD_CODES.stencilStatus,
    routeId: routeIds.slice().sort().join('|'),
    query,
    authScope: dashboardSnapshotAuthScopeFrom(getActiveScope(), props.previewScope),
  })
})
const apiSnapshot = useDashboardSnapshot(
  (refreshOptions) => fetchStencilStatusSnapshot(buildStencilStatusQuery(), refreshOptions),
  {
    enabled: apiMode,
    refreshMs: KBN12_SNAPSHOT_REFRESH_MS,
    scopeKey: snapshotScopeKey,
    getSourceUpdatedAt: (data) => data.sourceUpdatedAt,
  },
)
const apiDisplay = useDashboardSnapshotDisplay(apiSnapshot, {
  enabled: apiMode,
  hasRows: () => apiSnapshot.data.value !== null,
})


interface StencilBaseItem {
  stencilNo: string
  area: string
  status: string
  date: string
  time: string
  operationStatus: string
  workOrderCode: string
  usedCount: number
  maxUsage: number
  version: string
  table: string
  tensionA: number | null
  tensionB: number | null
  tensionC: number | null
  tensionD: number | null
  tensionE: number | null
  maintainer: string
}

interface StencilItem extends StencilBaseItem {
  base: string
  accountSet: string
  department: string
  floor: string
  workshopName: string
  line: string
  model: string
  cleaningStatus: string
  expiryDate: string
  tensionF: number | null
  cornerTensionDiff: number | null
  tensionDiffE: number | null
  tensionDiffF: number | null
}

function enrichStencilItem(item: StencilBaseItem & Partial<StencilItem>): StencilItem {
  return {
    // 快照和分页明细共用：先转普通记录，避免 APK 展开响应式行时丢失编号/状态等字段。
    ...copyRecord(item),
    base: item.base ?? '',
    accountSet: item.accountSet ?? '',
    department: item.department ?? '',
    floor: item.floor ?? '',
    workshopName: item.workshopName ?? '',
    line: item.line ?? '',
    model: item.model ?? '',
    cleaningStatus: item.cleaningStatus ?? '',
    expiryDate: item.expiryDate ?? '',
    tensionA: item.tensionA ?? null,
    tensionB: item.tensionB ?? null,
    tensionC: item.tensionC ?? null,
    tensionD: item.tensionD ?? null,
    tensionE: item.tensionE ?? null,
    // SQL deliberately exports F / 张力差F as NULL. Do not turn those blanks
    // into zeroes: zero would create a false green KPI and a false color state.
    tensionF: item.tensionF ?? null,
    cornerTensionDiff: item.cornerTensionDiff ?? null,
    tensionDiffE: item.tensionDiffE ?? null,
    tensionDiffF: item.tensionDiffF ?? null,
  } as unknown as StencilItem
}

const stencilData = shallowRef<StencilItem[]>([])

watch(apiSnapshot.data, (data) => {
  if (!data) {
    stencilData.value = []
    return
  }
  applyDashboardSourceUpdatedAt(dataLoadedAt, data.sourceUpdatedAt)
  // A 304 response reuses the cached payload but the adapter still wraps it in
  // a fresh view-model object. Keep the existing reactive array when the detail
  // values are unchanged; replacing it would rebuild every table row and rerun
  // the width measurement on every polling cycle.
  const rows = data.stencilData.map((item) => enrichStencilItem(item as unknown as StencilBaseItem & Partial<StencilItem>))
  if (!sameStencilRows(stencilData.value, rows)) stencilData.value = rows
})

type StatusBadgeType = 'normal' | 'success' | 'warning' | 'danger' | 'muted'

/**
 * 状态配色唯一调色板（客户 2026-09-30 提单：「百分比状态分布颜色调整与下面指标卡相同，
 * 而且颜色可以做调整，增强对比和可读性」）。
 *
 * **调色只改这一处**：色条本色、指标卡左侧 12px 竖条、色条段内百分比墨迹色三处全部从
 * 这 6 个值派生（色条与指标卡共用 `segment.color`；墨迹色由 `resolveStatusSegmentInk()`
 * 按本色对比度自动选），不存在第二张手工维护的色表。
 *
 * 六个值的语义必须保留（与明细表状态徽标 `#ffe033` / `--accent-orange` / `--accent-green` /
 * `--accent-red` 同源），只调亮度和饱和度、不换色相。
 */
const STENCIL_STATUS_COLORS = {
  pendingInspection: '#FFE033',
  pendingClean: '#FF9A2E',
  inUse: '#00E676',
  outbound: '#42A5FF',
  inStock: '#82B896',
  scrapped: '#FF5252',
} as const

/** 从同一状态色派生旧浏览器使用的 RGB 分量，避免维护第二套调色板。 */
function statusAccentRgb(color: string): string {
  const value = Number.parseInt(color.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255].join(', ')
}

/** 色条段内百分比用的两种墨（深 / 浅），按本色对比度二选一。 */
const STATUS_SEGMENT_INK_DARK = '#06121F'
const STATUS_SEGMENT_INK_LIGHT = '#EEF7FF'

/** sRGB 相对亮度（WCAG 2.0 定义）。非法输入返回 null，调用方走浅墨兜底。 */
function relativeLuminance(hex: string): number | null {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim())
  if (!match) return null
  const value = Number.parseInt(match[1], 16)
  const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255]
  const linear = channels.map((channel) => {
    const ratio = channel / 255
    return ratio <= 0.03928 ? ratio / 12.92 : ((ratio + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

function contrastRatio(a: number, b: number): number {
  const high = Math.max(a, b)
  const low = Math.min(a, b)
  return (high + 0.05) / (low + 0.05)
}

/**
 * 段内百分比墨迹色：在本色上挑对比度更高的那支墨。
 *
 * 为什么必须动态选、而不是固定白字：原实现是固定白字 + 黑描边，压在本看板 6 个高亮本色上
 * 实测对比度只有 **1.21（待检测）/ 1.96（待清洗）/ 1.54（使用中）/ 2.41（出库）/ 2.10（入库）/
 * 2.95（退回/报废）**，连 WCAG AA（4.5）的一半都不到 —— 现场就是「百分比看不清」。
 * 改成按本色选墨后实测 6.1~13.8，全部过 AA。
 *
 * 为什么按「对比度最大」而不是「亮度阈值」：阈值法会把 `#42A5FF`（L=0.37）判成浅墨，
 * 而它在两支墨里深墨明显更好（7.3 vs 2.5）。「对比度最大」对任何本色都成立，
 * 所以客户/后续调色时不需要同时维护墨色表 —— 这正是提单里「颜色可以做调整」的前提。
 */
function resolveStatusSegmentInk(color: string): string {
  const luminance = relativeLuminance(color)
  const dark = relativeLuminance(STATUS_SEGMENT_INK_DARK)
  const light = relativeLuminance(STATUS_SEGMENT_INK_LIGHT)
  if (luminance === null || dark === null || light === null) return STATUS_SEGMENT_INK_LIGHT
  return contrastRatio(luminance, dark) >= contrastRatio(luminance, light)
    ? STATUS_SEGMENT_INK_DARK
    : STATUS_SEGMENT_INK_LIGHT
}

const statusDefinitions = [
  { key: 'pendingInspection', label: '待检测', status: 'warning' as const, color: STENCIL_STATUS_COLORS.pendingInspection },
  { key: 'pendingClean', label: '待清洗', status: 'warning' as const, color: STENCIL_STATUS_COLORS.pendingClean },
  { key: 'inUse', label: '使用中', status: 'normal' as const, color: STENCIL_STATUS_COLORS.inUse },
  { key: 'outbound', label: '出库', status: 'neutral' as const, color: STENCIL_STATUS_COLORS.outbound },
  { key: 'inStock', label: '入库', status: 'neutral' as const, color: STENCIL_STATUS_COLORS.inStock },
  { key: 'other', label: '退回', status: 'abnormal' as const, color: STENCIL_STATUS_COLORS.scrapped },
  // 状态分布不展示报废；门户筛选仍由 STENCIL_STATUS_FILTER_OPTIONS 独立维护。
]

const queryFromRoute = computed<Record<string, string>>(() =>
  Object.keys(route.query).reduce<Record<string, string>>((result, key) => {
    const value = route.query[key]
    result[key] = Array.isArray(value) ? value.join(',') : String(value ?? '')
    return result
  }, {}),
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

const effectiveQuery = computed<Record<string, string>>(() =>
  Object.keys(props.previewQuery).length > 0 ? props.previewQuery : queryFromRoute.value,
)

const getQueryValue = (key: string): string => {
  const value = effectiveQuery.value[key]?.trim() || ''
  return value === '1' ? '' : value
}

const getQueryValues = (key: string): string[] =>
  getQueryValue(key).split(',').map((value) => value.trim()).filter(Boolean)

const matchesQueryValue = (actual: string, key: string): boolean => {
  const expectedValues = getQueryValues(key)
  if (expectedValues.length === 0) return true
  return expectedValues.includes(actual)
}

const getStatusBadgeType = (status: string): StatusBadgeType => {
  switch (status) {
    case '待钢网检测':
    case '待钢网检测登记':
    case '待检测':
    case '待清洗':
    case '钢网检测':
      return 'warning'
    case '启用':
    case '使用中':
      return 'success'
    case '报废':
    case '禁用':
    case '停用':
      return 'danger'
    case '检测完成':
      return 'success'
    case '登记':
    case '出库':
      return 'normal'
    case '入库':
    case '在库':
      return 'muted'
    default:
      return 'normal'
  }
}

const getStatusCellClass = (status: string): string => {
  const classes: Record<string, string> = {
    待钢网检测: 'status-cell-inspection',
    待钢网检测登记: 'status-cell-inspection',
    待检测: 'status-cell-inspection',
    待清洗: 'status-cell-cleaning',
    钢网检测: 'status-cell-inspection',
    启用: 'status-cell-active',
    使用中: 'status-cell-active',
    出库: 'status-cell-neutral',
    入库: 'status-cell-neutral',
    登记: 'status-cell-neutral',
    检测完成: 'status-cell-neutral',
    报废: 'status-cell-scrapped',
    禁用: 'status-cell-scrapped',
    停用: 'status-cell-scrapped',
  }
  return classes[status] || 'status-cell-neutral'
}

const getUsageClass = (used: number): string => {
  if (used >= 75000 && used < 80000) return 'usage-warning-bright'
  if (used >= 70000 && used < 75000) return 'usage-warning'
  return 'usage-normal'
}

// The SQL defines only A–E as tension measurements. F / 张力差F are retained
// as blank compatibility columns and must never affect the overview counts.
const tensionKeys = ['tensionA', 'tensionB', 'tensionC', 'tensionD', 'tensionE'] as const

const hasFiniteValue = (value: number | null): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const getTensionClass = (value: number | null): string => {
  if (!hasFiniteValue(value)) return ''
  if (value >= 30 && value <= 35) return 'tension-warning'
  return 'tension-normal'
}

const getTensionDiffClass = (value: number | null): string => {
  if (!hasFiniteValue(value)) return ''
  if (value < 10) return 'diff-success'
  if (value <= 18) return 'diff-warning'
  return 'diff-danger'
}

const matchesWorkshopQuery = (item: StencilItem): boolean => {
  const expectedValues = [...getQueryValues('workshop'), ...getQueryValues('workshopName')]
  if (expectedValues.length === 0) return true
  const workshopLabel = item.workshopName.trim()
  return expectedValues.some((expected) => expected === workshopLabel)
}

const filteredStencilData = computed(() => {
  const query = effectiveQuery.value
  const selectedStatuses = resolveStencilStatusSelection(query)
  const selectedBuckets = new Set(selectedStatuses.map(stencilStatusDistributionBucket).filter(Boolean))
  const legacyStatuses = new Set(selectedStatuses.filter((status) => stencilStatusDistributionBucket(status) === null))

  return stencilData.value.filter((item) => {
    const bucket = stencilStatusDistributionBucket(item.status)
    if (selectedBuckets.size > 0 && !selectedBuckets.has(bucket)) return false
    if (selectedBuckets.size === 0 && legacyStatuses.size > 0 && !legacyStatuses.has(item.status)) return false
    if (!matchesQueryValue(item.base, 'base')) return false
    if (!matchesQueryValue(item.accountSet, 'accountSet')) return false
    if (!matchesQueryValue(item.department, 'department')) return false
    if (!matchesQueryValue(item.floor, 'floor')) return false
    if (!matchesWorkshopQuery(item)) return false
    if (!matchesQueryValue(item.line, 'line')) return false
    if (!matchesQueryValue(item.model, 'model')) return false
    return true
  })
})

const statusSummary = computed(() => {
  const summary: Record<string, number> = {}
  statusDefinitions.forEach((definition) => {
    summary[definition.key] = filteredStencilData.value.filter(
      (item) => stencilStatusDistributionBucket(item.status) === definition.label,
    ).length
  })
  return summary
})

const statusSegments = computed(() => statusDefinitions.map((definition) => ({
  key: definition.key,
  label: definition.label,
  value: statusSummary.value[definition.key],
  status: definition.status,
  color: definition.color,
  // 色条段内百分比的墨迹色；指标卡不需要它（卡片数字画在深底上，用本色即高对比）。
  ink: resolveStatusSegmentInk(definition.color),
})))

/**
 * 送进色条的段：**只保留有数据的段**（指标卡仍用完整的 `statusSegments`，6 张卡一张不少）。
 *
 * 客户 2026-09-30 追加：「条形占比图 给点圆角」。色条两端的圆角原本挂在段元素的
 * `:first-child` / `:last-child` / `:only-child` 上，而本看板把组件的 `min-width: 4px`
 * 覆盖成了 `min-width: 0`（`minSegmentShare: 0` = 严格按比例，零值段就是 0 宽不可见）。
 * 现场数据是「使用中 1，其余全 0」→ 唯一有色块的段既不是 first-child 也不是 last-child、
 * 更不是 only-child，四个圆角全是 0 → 用户看到的是一根**方头绿条**（实测：
 * 使用中段 w=978 且 tl/tr/bl/br 全为 0px，999px 那两个圆角落在了 w=0 的「退回」上）。
 * 先滤掉零值段，DOM 的首/末段就恒等于可见色块，圆角自然落在两端。
 *
 * 为什么是过滤器而不是给组件加「可见首/末」类名：零值段本来就是 0 宽不可见，
 * 滤掉**不改变任何可见像素**（只改圆角归属），也不需要动共享组件里跟 min-width 相关的语义。
 * 全为 0 时数组为空 → 组件落到既有的 empty 态（与改动前一致）。
 * 另：色条的 aria 摘要（`railSummary`）从此只念有数据的状态，零值状态在本就由指标卡表达。
 */
const railSegments = computed(() => statusSegments.value.filter((segment) => segment.value > 0))

const getTensionValues = (item: StencilItem): Array<number | null> => tensionKeys.map((key) => item[key])

type RangeStatKey =
  | 'tension-30-35'
  | 'tension-over-35'
  | 'diff-under-10'
  | 'diff-10-18'
  | 'diff-over-18'
  | 'usage-under-7w'
  | 'usage-7-7-5w'
  | 'usage-7-5-8w'
  | 'usage-over-8w'

type RangeStat = {
  key: RangeStatKey
  label: string
  value: number
  tone: string
}

type StencilQuickFilter =
  | { kind: 'status'; value: StencilStatusFilterOption }
  | { kind: 'range'; key: RangeStatKey }

const activeQuickFilter = ref<StencilQuickFilter | null>(null)

const matchesRangeStat = (item: StencilItem, key: RangeStatKey): boolean => {
  switch (key) {
    case 'tension-30-35':
      return getTensionValues(item).some((value) => hasFiniteValue(value) && value >= 30 && value <= 35)
    case 'tension-over-35':
      return getTensionValues(item).some((value) => hasFiniteValue(value) && value > 35)
    case 'diff-under-10':
      return hasFiniteValue(item.tensionDiffE) && item.tensionDiffE < 10
    case 'diff-10-18':
      return hasFiniteValue(item.tensionDiffE) && item.tensionDiffE >= 10 && item.tensionDiffE <= 18
    case 'diff-over-18':
      return hasFiniteValue(item.tensionDiffE) && item.tensionDiffE > 18
    case 'usage-under-7w':
      return item.usedCount < 70000
    case 'usage-7-7-5w':
      return item.usedCount >= 70000 && item.usedCount < 75000
    case 'usage-7-5-8w':
      return item.usedCount >= 75000 && item.usedCount < 80000
    case 'usage-over-8w':
      return item.usedCount >= 80000
  }
}

const rangeStats = computed<RangeStat[]>(() => {
  const rows = filteredStencilData.value
  const countBy = (predicate: (item: StencilItem) => boolean) => rows.filter(predicate).length

  return [
    { key: 'tension-30-35', label: '张力 30–35', value: countBy((item) => matchesRangeStat(item, 'tension-30-35')), tone: 'warning' },
    { key: 'tension-over-35', label: '张力 ＞35', value: countBy((item) => matchesRangeStat(item, 'tension-over-35')), tone: 'neutral' },
    { key: 'diff-under-10', label: '张力差 ＜10', value: countBy((item) => matchesRangeStat(item, 'diff-under-10')), tone: 'success' },
    { key: 'diff-10-18', label: '张力差 10–18', value: countBy((item) => matchesRangeStat(item, 'diff-10-18')), tone: 'warning' },
    { key: 'diff-over-18', label: '张力差 ＞18', value: countBy((item) => matchesRangeStat(item, 'diff-over-18')), tone: 'danger' },
    { key: 'usage-under-7w', label: '次数 ＜7W', value: countBy((item) => matchesRangeStat(item, 'usage-under-7w')), tone: 'neutral' },
    { key: 'usage-7-7-5w', label: '次数 7W–7.5W', value: countBy((item) => matchesRangeStat(item, 'usage-7-7-5w')), tone: 'warning' },
    { key: 'usage-7-5-8w', label: '次数 7.5W–8W', value: countBy((item) => matchesRangeStat(item, 'usage-7-5-8w')), tone: 'warning-bright' },
    { key: 'usage-over-8w', label: '次数 ≥8W', value: countBy((item) => matchesRangeStat(item, 'usage-over-8w')), tone: 'neutral' },
  ]
})

const isQuickFilterActive = (kind: StencilQuickFilter['kind'], value: string): boolean => {
  const filter = activeQuickFilter.value
  if (!filter || filter.kind !== kind) return false
  return filter.kind === 'status' ? filter.value === value : filter.key === value
}

const toggleStatusQuickFilter = (label: string): void => {
  if (!statusDefinitions.some((definition) => definition.label === label)) return
  const status = label as StencilStatusFilterOption
  activeQuickFilter.value = isQuickFilterActive('status', status)
    ? null
    : { kind: 'status', value: status }
}

const toggleRangeQuickFilter = (key: RangeStatKey): void => {
  activeQuickFilter.value = isQuickFilterActive('range', key)
    ? null
    : { kind: 'range', key }
}

const clearQuickFilter = (): void => {
  activeQuickFilter.value = null
}

const tableFilteredStencilData = computed(() => {
  const filter = activeQuickFilter.value
  if (!filter) return filteredStencilData.value
  if (filter.kind === 'status') {
    return filteredStencilData.value.filter((item) => stencilStatusDistributionBucket(item.status) === filter.value)
  }
  return filteredStencilData.value.filter((item) => matchesRangeStat(item, filter.key))
})


watch(effectiveQuery, clearQuickFilter, { deep: true })

const pendingActionTotal = computed(() =>
  statusSummary.value.pendingInspection + statusSummary.value.pendingClean,
)

const outboundStencilTotal = computed(() =>
  statusSummary.value.pendingInspection
  + statusSummary.value.pendingClean
  + statusSummary.value.inUse
  + statusSummary.value.outbound,
)

const tensionRangeStats = computed(() =>
  rangeStats.value.filter((stat) => stat.key.startsWith('tension-') && !stat.key.includes('diff')),
)

const tensionDiffRangeStats = computed(() =>
  rangeStats.value.filter((stat) => stat.key.includes('diff')),
)

const usageRangeStats = computed(() =>
  rangeStats.value.filter((stat) => stat.key.startsWith('usage-')),
)

type StencilColumnKey =
  | 'model'
  | 'stencilNo'
  | 'area'
  | 'status'
  | 'date'
  | 'time'
  | 'operationStatus'
  | 'workOrderCode'
  | 'usedCount'
  | 'maxUsage'
  | 'version'
  | 'table'
  | 'tensionA'
  | 'tensionB'
  | 'tensionC'
  | 'tensionD'
  | 'tensionE'
  | 'tensionF'
  | 'cornerTensionDiff'
  | 'tensionDiffE'
  | 'tensionDiffF'
  | 'maintainer'

/** 首屏尽量一屏可见：机型 → 张力差 F；其后列为扩展列，需横滚。 */
const DEFAULT_STENCIL_COLUMN_ORDER: StencilColumnKey[] = [
  'model',
  'stencilNo',
  'area',
  'status',
  'date',
  'time',
  'operationStatus',
  'usedCount',
  'tensionA',
  'tensionB',
  'tensionC',
  'tensionD',
  'tensionE',
  'tensionF',
  'cornerTensionDiff',
  'tensionDiffE',
  'tensionDiffF',
]

/** 向右横滚可见的扩展列。 */
const EXTENDED_STENCIL_COLUMN_KEYS: StencilColumnKey[] = [
  'workOrderCode',
  'maxUsage',
  'version',
  'table',
  'maintainer',
]

const ALL_STENCIL_COLUMN_KEYS: StencilColumnKey[] = [
  ...DEFAULT_STENCIL_COLUMN_ORDER,
  ...EXTENDED_STENCIL_COLUMN_KEYS,
]

const STENCIL_COLUMN_LABELS: Record<StencilColumnKey, string> = {
  model: '机型',
  stencilNo: '钢网编号',
  area: '区域',
  status: '状态',
  date: '日期',
  time: '时间',
  operationStatus: '操作状态',
  workOrderCode: '工单代码',
  usedCount: '已使用次数',
  maxUsage: '最大使用次数',
  version: '钢网版本',
  table: 'Table',
  tensionA: '张力A',
  tensionB: '张力B',
  tensionC: '张力C',
  tensionD: '张力D',
  tensionE: '张力E',
  tensionF: '张力F',
  cornerTensionDiff: '四角张力差',
  tensionDiffE: '张力差E',
  tensionDiffF: '张力差F',
  maintainer: '维护人',
}

const COLUMN_GROUP_STARTS = new Set<StencilColumnKey>([
  'model',
  'status',
  'tensionA',
  'cornerTensionDiff',
  'maintainer',
])

// v6：默认展示全部 22 列；旧版仅 17 列的 prefs 不再沿用。
const TABLE_PREFS_STORAGE_KEY = 'stencil-status-table-prefs-v6'
const MAX_SORT_LEVELS = 5

type SortDirection = 'asc' | 'desc'

interface SortStackItem {
  column: StencilColumnKey
  direction: SortDirection
}

function isStencilColumnKey(value: unknown): value is StencilColumnKey {
  return typeof value === 'string' && value in STENCIL_COLUMN_LABELS
}

function isSortDirection(value: unknown): value is SortDirection {
  return value === 'asc' || value === 'desc'
}

function isSortStackItem(value: unknown): value is SortStackItem {
  if (!value || typeof value !== 'object') return false
  const item = value as SortStackItem
  return isStencilColumnKey(item.column) && isSortDirection(item.direction)
}

const columnOrder = ref<StencilColumnKey[]>([...ALL_STENCIL_COLUMN_KEYS])
const draggingColumnKey = ref<StencilColumnKey | null>(null)
const dragOverColumnKey = ref<StencilColumnKey | null>(null)
const sortStack = ref<SortStackItem[]>([])
const draggingSortIndex = ref<number | null>(null)
const dragOverSortIndex = ref<number | null>(null)
const isTablePanning = ref(false)
const tablePanStartX = ref(0)
const tablePanStartScrollLeft = ref(0)
const columnCount = computed(() => columnOrder.value.length)

function getColumnSortValue(item: StencilItem, columnKey: StencilColumnKey): string | number {
  const value = item[columnKey]

  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0
  }

  const text = String(value ?? '').trim()
  if (text === '') return ''

  const numericValue = Number(text)
  if (!Number.isNaN(numericValue) && /^-?\d+(?:\.\d+)?$/.test(text)) {
    return numericValue
  }

  return text
}

function compareColumnValues(
  left: StencilItem,
  right: StencilItem,
  columnKey: StencilColumnKey,
  direction: SortDirection,
): number {
  const multiplier = direction === 'asc' ? 1 : -1
  const leftValue = getColumnSortValue(left, columnKey)
  const rightValue = getColumnSortValue(right, columnKey)

  if (typeof leftValue === 'number' && typeof rightValue === 'number') {
    return (leftValue - rightValue) * multiplier
  }

  return String(leftValue).localeCompare(String(rightValue), 'zh-CN', { numeric: true, sensitivity: 'base' }) * multiplier
}

const sortedStencilData = computed(() => {
  const activeSortStack = sortStack.value
  const indexedRows = tableFilteredStencilData.value.map((item, index) => ({ item, index }))

  if (activeSortStack.length === 0) {
    return indexedRows.map((row) => row.item)
  }

  const effectiveSortStack: SortStackItem[] = [...activeSortStack]
  if (!effectiveSortStack.some((item) => item.column === 'stencilNo')) {
    effectiveSortStack.push({ column: 'stencilNo', direction: 'asc' })
  }

  return indexedRows
    .sort((left, right) => {
      for (const sortItem of effectiveSortStack) {
        const result = compareColumnValues(left.item, right.item, sortItem.column, sortItem.direction)
        if (result !== 0) return result
      }
      return left.index - right.index
    })
    .map((row) => row.item)
})

const detailsRouteIds = computed(() => {
  const query = buildStencilStatusQuery()
  const resolved = resolveStencilStatusRouteIdsForQuery(getCachedDashboardRoutes('stencil_status'), query).routeIds
  if (resolved.length > 0) return resolved
  const snapshotRouteId = apiSnapshot.data.value?.detailsRouteId
  return snapshotRouteId ? [snapshotRouteId] : []
})
const detailsServerEligible = computed(() => {
  // 明细接口不接收机型/状态参数；筛选缩小范围时使用完整快照过滤并在本地分页。
  const selectedModels = getQueryValues('model')
  const hasModelSubset = selectedModels.length > 0
    && (stencilData.value.length === 0 || stencilData.value.some((item) => !selectedModels.includes(item.model)))
  const selectedStatuses = new Set(
    resolveStencilStatusSelection(effectiveQuery.value).map((status) => stencilStatusDistributionBucket(status) || status),
  )
  const snapshotStatuses = new Set(stencilData.value.map((item) => stencilStatusDistributionBucket(item.status) || item.status))
  const hasStatusSubset = selectedStatuses.size > 0
    && [...snapshotStatuses].some((status) => !selectedStatuses.has(status))
  return apiMode
    && Boolean(apiSnapshot.data.value?.detailsRouteId)
    && detailsRouteIds.value.length === 1
    && !hasModelSubset
    && !hasStatusSubset
    && !activeQuickFilter.value
})
const detailsSortScope = computed(() => sortStack.value.map((item) => `${item.column}:${item.direction}`).join('|'))
watch(detailsSortScope, clearQuickFilter, { flush: 'sync' })
const detailsResetKey = computed(() => JSON.stringify([
  snapshotScopeKey.value, detailsSortScope.value, activeQuickFilter.value,
]))
const {
  pageSize: stencilPageSize,
  currentPage: stencilCurrentPage,
  pageInput: stencilPageInput,
  snapshot: detailsSnapshot,
  total: displayedTotal,
  totalPages: displayedTotalPages,
  displayedPage,
  setPage: setStencilPage,
  commitPage: commitStencilPage,
} = useStencilDetailsPagination({
  query: buildStencilStatusQuery,
  resetKey: detailsResetKey,
  sortStack,
  serverEnabled: detailsServerEligible,
  localTotal: () => sortedStencilData.value.length,
})
const stencilDetailsData = detailsSnapshot.data
// 明细筛选/翻页是已打开看板内的交互，不重放首次加载的遮罩和完成动画。
// 请求状态只在表格工具栏提示，错误/预热仍保留重试入口。
const detailsStatus = computed(() => buildDashboardSnapshotStatusView({
  enabled: detailsServerEligible.value,
  loading: detailsSnapshot.loading.value,
  hasData: stencilDetailsData.value !== null,
  hasRows: stencilDetailsData.value !== null,
  error: detailsSnapshot.error.value,
  warmingRetryCount: detailsSnapshot.warmingRetryCount.value,
  warmingGiveUpRetries: detailsSnapshot.warmingGiveUpRetries,
  retryExhausted: detailsSnapshot.retryExhausted.value,
  lastHttpStatus: detailsSnapshot.lastHttpStatus.value,
  cancelled: detailsSnapshot.cancelled.value,
}))

const localPagedRows = computed(() => {
  const rows = sortedStencilData.value
  const totalPages = rows.length === 0 ? 0 : Math.ceil(rows.length / stencilPageSize)
  const page = Math.min(Math.max(1, stencilCurrentPage.value), Math.max(1, totalPages))
  const start = (page - 1) * stencilPageSize
  return rows.slice(start, start + stencilPageSize)
})
const displayedStencilRows = computed(() => {
  if (detailsServerEligible.value) {
    return (stencilDetailsData.value?.details ?? []).map((item) => enrichStencilItem(item as unknown as StencilBaseItem & Partial<StencilItem>))
  }
  return localPagedRows.value
})
const tableRowRangeLabel = computed(() => displayedTotal.value === 0 ? '0 条' : `共 ${displayedTotal.value} 条`)
watch(stencilCurrentPage, () => {
  void nextTick(() => {
    if (tableWrapperEl.value) tableWrapperEl.value.scrollTop = 0
  })
})


watch(
  () => sortedStencilData.value.length,
  () => {
    void nextTick(() => {
      scheduleLayoutStencilTableMetrics()
    })
  },
)

watch([sortStack, columnOrder], () => {
  void nextTick(() => scheduleLayoutStencilTableMetrics())
}, { deep: true })

function normalizeSavedColumnOrder(saved: StencilColumnKey[]): StencilColumnKey[] {
  const ordered: StencilColumnKey[] = []
  const seen = new Set<StencilColumnKey>()

  for (const key of saved) {
    if (!isStencilColumnKey(key) || seen.has(key)) continue
    ordered.push(key)
    seen.add(key)
  }

  for (const key of ALL_STENCIL_COLUMN_KEYS) {
    if (seen.has(key)) continue
    ordered.push(key)
    seen.add(key)
  }

  return ordered
}

function loadTablePrefs() {
  if (typeof window === 'undefined') return

  try {
    const raw = window.localStorage.getItem(TABLE_PREFS_STORAGE_KEY)
    if (!raw) return

    const prefs = JSON.parse(raw) as {
      columnOrder?: unknown
      sortStack?: unknown
      sortColumn?: unknown
      sortDirection?: unknown
    }

    if (
      Array.isArray(prefs.columnOrder)
      && prefs.columnOrder.length > 0
      && prefs.columnOrder.length <= ALL_STENCIL_COLUMN_KEYS.length
      && prefs.columnOrder.every(isStencilColumnKey)
      && new Set(prefs.columnOrder).size === prefs.columnOrder.length
    ) {
      columnOrder.value = normalizeSavedColumnOrder(prefs.columnOrder as StencilColumnKey[])
    }

    if (Array.isArray(prefs.sortStack)) {
      sortStack.value = prefs.sortStack
        .filter(isSortStackItem)
        .slice(0, MAX_SORT_LEVELS)
    } else if (isStencilColumnKey(prefs.sortColumn) && isSortDirection(prefs.sortDirection)) {
      sortStack.value = [{ column: prefs.sortColumn, direction: prefs.sortDirection }]
    }
  } catch {
    // Ignore malformed prefs.
  }
}

function saveTablePrefs() {
  if (typeof window === 'undefined') return

  window.localStorage.setItem(TABLE_PREFS_STORAGE_KEY, JSON.stringify({
    columnOrder: columnOrder.value,
    sortStack: sortStack.value,
  }))
}

function isColumnGroupStart(columnKey: StencilColumnKey): boolean {
  return COLUMN_GROUP_STARTS.has(columnKey)
}

function getSortStackItem(columnKey: StencilColumnKey): SortStackItem | undefined {
  return sortStack.value.find((item) => item.column === columnKey)
}

function getColumnHeaderClass(columnKey: StencilColumnKey) {
  const draggingKey = draggingColumnKey.value
  return {
    'is-dragging': draggingKey === columnKey,
    'is-drag-over': draggingKey !== null
      && draggingKey !== columnKey
      && dragOverColumnKey.value === columnKey,
    'is-sorted': Boolean(getSortStackItem(columnKey)),
  }
}

function getSortIndicatorClass(columnKey: StencilColumnKey) {
  const item = getSortStackItem(columnKey)
  if (!item) return 'is-idle'
  return item.direction === 'asc' ? 'is-asc' : 'is-desc'
}

function toggleColumnSort(columnKey: StencilColumnKey) {
  const existingIndex = sortStack.value.findIndex((item) => item.column === columnKey)
  if (existingIndex >= 0) {
    const current = sortStack.value[existingIndex]
    if (current.direction === 'asc') {
      sortStack.value = sortStack.value.map((item, index) =>
        index === existingIndex ? { ...copyRecord(item), direction: 'desc' as SortDirection } : item,
      )
    } else {
      sortStack.value = sortStack.value.filter((item) => item.column !== columnKey)
    }
  } else if (sortStack.value.length < MAX_SORT_LEVELS) {
    sortStack.value = [...sortStack.value, { column: columnKey, direction: 'asc' }]
  }
  saveTablePrefs()
}

function removeSortColumn(columnKey: StencilColumnKey) {
  sortStack.value = sortStack.value.filter((item) => item.column !== columnKey)
  saveTablePrefs()
}

function moveSortStackItem(fromIndex: number, toIndex: number) {
  if (fromIndex === toIndex) return
  const nextStack = [...sortStack.value]
  const [moved] = nextStack.splice(fromIndex, 1)
  if (!moved) return
  nextStack.splice(toIndex, 0, moved)
  sortStack.value = nextStack
}

function onSortChipDragStart(index: number, event: DragEvent) {
  draggingSortIndex.value = index
  dragOverSortIndex.value = index
  event.dataTransfer?.setData('text/plain', String(index))
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
  }
}

function onSortChipDragOver(index: number, event: DragEvent) {
  event.preventDefault()
  if (draggingSortIndex.value === null) return
  dragOverSortIndex.value = index
  moveSortStackItem(draggingSortIndex.value, index)
  draggingSortIndex.value = index
}

function onSortChipDrop() {
  clearSortChipDragState()
  saveTablePrefs()
}

function onSortChipDragEnd() {
  clearSortChipDragState()
  saveTablePrefs()
}

function clearSortChipDragState() {
  draggingSortIndex.value = null
  dragOverSortIndex.value = null
}

const TABLE_PAN_ACTIVATE_PX = 5
let tablePanPending = false
let tablePanStartY = 0

function shouldStartTablePan(event: MouseEvent): boolean {
  if (event.button !== 0) return false
  const target = event.target as HTMLElement | null
  if (!target) return false
  if (target.closest('thead, button, .column-header-drag, .column-header-sort, .sort-stack__chip')) return false
  return Boolean(target.closest('tbody, .table-wrapper'))
}

function onTablePanMove(event: MouseEvent) {
  if (!tableWrapperEl.value) return

  if (tablePanPending && !isTablePanning.value) {
    const deltaX = Math.abs(event.clientX - tablePanStartX.value)
    const deltaY = Math.abs(event.clientY - tablePanStartY)
    if (deltaX < TABLE_PAN_ACTIVATE_PX && deltaY < TABLE_PAN_ACTIVATE_PX) return

    const selection = window.getSelection()
    if (selection && selection.toString().length > 0) {
      stopTablePan()
      return
    }

    // 水平拖拽才启动平移，避免与选中文本冲突。
    if (deltaX <= deltaY) return

    tablePanPending = false
    isTablePanning.value = true
  }

  if (!isTablePanning.value || !tableWrapperEl.value) return
  event.preventDefault()
  const deltaX = (tablePanStartX.value - event.clientX) * 1.6
  tableWrapperEl.value.scrollLeft = tablePanStartScrollLeft.value + deltaX
}

function onTableWheel(event: WheelEvent) {
  const wrapper = tableWrapperEl.value
  if (!wrapper) return

  // Trackpads commonly emit a small deltaX during a vertical gesture. Only
  // take over a deliberate horizontal gesture; otherwise native vertical
  // scrolling must keep ownership of the event.
  const horizontalGesture = event.shiftKey
    || (Math.abs(event.deltaX) > Math.abs(event.deltaY) && event.deltaX !== 0)
  if (!horizontalGesture || wrapper.scrollWidth <= wrapper.clientWidth) return

  const horizontalDelta = event.shiftKey ? event.deltaY : event.deltaX
  if (horizontalDelta === 0) return
  wrapper.scrollLeft += horizontalDelta
  event.preventDefault()
}

function stopTablePan() {
  tablePanPending = false
  if (isTablePanning.value) {
    isTablePanning.value = false
  }
  window.removeEventListener('mousemove', onTablePanMove)
  window.removeEventListener('mouseup', stopTablePan)
}

function onTablePanStart(event: MouseEvent) {
  if (!shouldStartTablePan(event)) return
  tablePanPending = true
  tablePanStartX.value = event.clientX
  tablePanStartY = event.clientY
  tablePanStartScrollLeft.value = tableWrapperEl.value?.scrollLeft ?? 0
  window.addEventListener('mousemove', onTablePanMove)
  window.addEventListener('mouseup', stopTablePan)
}

function resetColumnOrder(): void {
  columnOrder.value = [...ALL_STENCIL_COLUMN_KEYS]
  clearQuickFilter()
  saveTablePrefs()
}

function moveColumn(sourceKey: StencilColumnKey, targetKey: StencilColumnKey) {
  if (sourceKey === targetKey) return

  const nextOrder = [...columnOrder.value]
  const fromIndex = nextOrder.indexOf(sourceKey)
  const toIndex = nextOrder.indexOf(targetKey)
  if (fromIndex < 0 || toIndex < 0) return

  nextOrder.splice(fromIndex, 1)
  nextOrder.splice(toIndex, 0, sourceKey)
  columnOrder.value = nextOrder
}

function onColumnDragStart(columnKey: StencilColumnKey, event: DragEvent) {
  event.stopPropagation()
  draggingColumnKey.value = columnKey
  dragOverColumnKey.value = columnKey
  event.dataTransfer?.setData('text/plain', columnKey)
  event.dataTransfer?.setData('application/x-stencil-column', columnKey)

  if (!event.dataTransfer) return

  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.dropEffect = 'move'

  const ghost = document.createElement('div')
  ghost.textContent = STENCIL_COLUMN_LABELS[columnKey]
  Object.assign(ghost.style, {
    position: 'fixed',
    top: '-9999px',
    left: '-9999px',
    padding: '4px 10px',
    borderRadius: '4px',
    background: 'rgba(8, 28, 52, 0.92)',
    border: '1px solid rgba(50, 220, 255, 0.45)',
    color: '#eaf4ff',
    fontSize: '13px',
    fontWeight: '600',
    whiteSpace: 'nowrap',
    pointerEvents: 'none',
    boxShadow: '0 4px 12px rgba(0, 0, 0, 0.35)',
  })
  document.body.appendChild(ghost)
  event.dataTransfer.setDragImage(ghost, ghost.offsetWidth / 2, ghost.offsetHeight / 2)
  requestAnimationFrame(() => ghost.remove())
}

function onColumnDragOver(columnKey: StencilColumnKey, event: DragEvent) {
  event.preventDefault()
  const sourceKey = draggingColumnKey.value
  if (!sourceKey || sourceKey === columnKey) return

  dragOverColumnKey.value = columnKey
}

function onColumnDrop(columnKey: StencilColumnKey) {
  const sourceKey = draggingColumnKey.value
  if (sourceKey) {
    moveColumn(sourceKey, columnKey)
    saveTablePrefs()
  }
  clearColumnDragState()
}

function clearColumnDragState() {
  draggingColumnKey.value = null
  dragOverColumnKey.value = null
}

function onColumnDragEnd() {
  clearColumnDragState()
}

function getColumnCellClass(columnKey: StencilColumnKey, item: StencilItem): string {
  switch (columnKey) {
    case 'model':
      return 'model-cell'
    case 'stencilNo':
      return 'stencil-no'
    case 'workOrderCode':
      return 'work-order'
    case 'usedCount':
      return getUsageClass(item.usedCount)
    case 'tensionA':
      return getTensionClass(item.tensionA)
    case 'tensionB':
      return getTensionClass(item.tensionB)
    case 'tensionC':
      return getTensionClass(item.tensionC)
    case 'tensionD':
      return getTensionClass(item.tensionD)
    case 'tensionE':
      return getTensionClass(item.tensionE)
    default:
      return ''
  }
}

function getColumnValue(item: StencilItem, columnKey: StencilColumnKey): string | number | null {
  const value = item[columnKey]
  if (columnKey === 'date' || columnKey === 'time') {
    const text = String(value ?? '').trim()
    return text || '—'
  }
  // Null measurements (notably F / 张力差F) are deliberately blank in the SQL.
  return value ?? ''
}

function getSortRankLabel(index: number): string {
  if (index === 0) return '主排序'
  if (index === 1) return '次排序'
  if (index === 2) return '第三排序'
  if (index === 3) return '第四排序'
  return '第五排序'
}

const STENCIL_CORE_COLUMN_KEYS = new Set<StencilColumnKey>(DEFAULT_STENCIL_COLUMN_ORDER)

function isCoreStencilColumn(columnKey: StencilColumnKey): boolean {
  return STENCIL_CORE_COLUMN_KEYS.has(columnKey)
}

function isNowrapStencilColumn(columnKey: StencilColumnKey): boolean {
  return isStencilColumnKey(columnKey)
}

const COLUMN_MIN_WIDTHS: Partial<Record<StencilColumnKey, number>> = {
  model: 168,
  stencilNo: 140,
  area: 80,
  status: 120,
  date: 100,
  time: 80,
  operationStatus: 120,
  usedCount: 100,
  tensionA: 72,
  tensionB: 72,
  tensionC: 72,
  tensionD: 72,
  tensionE: 72,
  tensionF: 72,
  cornerTensionDiff: 100,
  tensionDiffE: 88,
  tensionDiffF: 88,
  workOrderCode: 160,
  maxUsage: 96,
  version: 84,
  table: 60,
  maintainer: 88,
}

// Measure the entire filtered result once per data/font change, not the ten-row
// window: scrolling and sorting must not resize columns or hide longer values.
const tableFontFamily = ref("'Microsoft YaHei', 'PingFang SC', sans-serif")
const tableFontRevision = ref(0)
const contentColumnWidths = computed(() => {
  void tableFontRevision.value
  const context = typeof document === 'undefined'
    ? null
    : document.createElement('canvas').getContext('2d')
  const widths = new Map<StencilColumnKey, number>()
  const rows = filteredStencilData.value
  const digitByFont = new Map<string, string>()

  function measure(text: string, fontSize: number, weight: number): number {
    if (!context) return Array.from(text).length * fontSize
    context.font = `${weight} ${fontSize}px ${tableFontFamily.value}`
    // Include letter spacing, subpixel rounding and tabular digit advances.
    let widestDigit = digitByFont.get(context.font)
    if (!widestDigit) {
      widestDigit = '0123456789'.split('').reduce((widest, digit) =>
        context.measureText(digit).width > context.measureText(widest).width ? digit : widest, '0')
      digitByFont.set(context.font, widestDigit)
    }
    return context.measureText(text.replace(/[0-9]/g, widestDigit)).width
      + Array.from(text).length * 0.5
  }

  for (const key of ALL_STENCIL_COLUMN_KEYS) {
    // Header: drag grip, both button paddings, gaps, sort control, and rounding.
    let width = Math.max(COLUMN_MIN_WIDTHS[key] ?? 88,
      measure(STENCIL_COLUMN_LABELS[key], STENCIL_TABLE_HEADER_FONT_PX, 600) + 72)
    const seen = new Set<string>()
    for (const row of rows) {
      const text = String(getColumnValue(row, key) ?? '')
      if (seen.has(text)) continue
      seen.add(text)
      const isStatus = key === 'status'
      const contentWidth = measure(text, isStatus ? 15 : STENCIL_TABLE_BODY_FONT_PX, 400)
      // Status includes badge padding, borders, dot and gap, plus cell padding.
      width = Math.max(width, contentWidth + (isStatus ? 56 : 24))
    }
    widths.set(key, Math.ceil(width))
  }
  return widths
})

function getColumnMinWidth(columnKey: StencilColumnKey): number {
  return contentColumnWidths.value.get(columnKey) ?? COLUMN_MIN_WIDTHS[columnKey] ?? 88
}

const tableColumnWidths = computed(() => {
  const widths = new Map<StencilColumnKey, number>()
  const coreColumns = columnOrder.value.filter(isCoreStencilColumn)
  const coreMinimumWidth = coreColumns.reduce(
    (sum, columnKey) => sum + getColumnMinWidth(columnKey),
    0,
  )
  const coreViewportWidth = Math.max(
    0,
    tableViewportWidthPx.value - STENCIL_CORE_VISIBLE_EDGE_GUARD_PX,
  )
  // Real source values can make the natural core width a few pixels wider
  // than the viewport. Scale only the first-screen range in that case so
  // 张力差F never falls beneath the right edge; extended columns keep their
  // content widths and remain available via horizontal scrolling.
  const coreWidthScale = coreMinimumWidth > coreViewportWidth && coreMinimumWidth > 0
    ? coreViewportWidth / coreMinimumWidth
    : 1
  const coreBaseWidths = new Map<StencilColumnKey, number>()
  let coreBaseWidth = 0

  for (const columnKey of coreColumns) {
    const width = Math.floor(getColumnMinWidth(columnKey) * coreWidthScale)
    coreBaseWidths.set(columnKey, width)
    coreBaseWidth += width
  }

  const coreVisibleWidth = Math.max(coreBaseWidth, coreViewportWidth)
  const extraCoreWidth = Math.max(0, coreVisibleWidth - coreBaseWidth)
  let distributedExtraWidth = 0

  coreColumns.forEach((columnKey, index) => {
    const minimumWidth = coreBaseWidths.get(columnKey) ?? getColumnMinWidth(columnKey)
    const extraWidth = index === coreColumns.length - 1
      ? extraCoreWidth - distributedExtraWidth
      : Math.floor(extraCoreWidth * minimumWidth / Math.max(1, coreMinimumWidth))
    widths.set(columnKey, minimumWidth + extraWidth)
    distributedExtraWidth += extraWidth
  })

  for (const columnKey of columnOrder.value) {
    if (widths.has(columnKey)) continue
    widths.set(columnKey, getColumnMinWidth(columnKey))
  }

  return widths
})

const tableMinWidthPx = computed(() =>
  columnOrder.value.reduce((sum, columnKey) => sum + (tableColumnWidths.value.get(columnKey) ?? getColumnMinWidth(columnKey)), 0),
)

function getColumnStyle(columnKey: StencilColumnKey): { width: string; minWidth: string } {
  const widthPx = tableColumnWidths.value.get(columnKey) ?? getColumnMinWidth(columnKey)
  return {
    width: `${widthPx}px`,
    minWidth: `${widthPx}px`,
  }
}

watch(tableMinWidthPx, () => {
  const wrapper = tableWrapperEl.value
  if (wrapper) wrapper.style.setProperty('--tech-table-width', `${tableMinWidthPx.value}px`)
  scheduleLayoutStencilTableMetrics()
})

function startTableLayoutObservers(): void {
  if (tableLayoutActive) return
  tableLayoutActive = true
  const wrapper = tableWrapperEl.value
  if (!wrapper) return
  tableSectionEl = wrapper.closest('.section-card')
  scheduleLayoutStencilTableMetrics()
  tableLayoutObserver = new ResizeObserver(scheduleLayoutStencilTableMetrics)
  if (tableSectionEl instanceof HTMLElement) tableLayoutObserver.observe(tableSectionEl)
  tableLayoutObserver.observe(wrapper)
}

onMounted(() => {
  loadTablePrefs()
  const wrapper = tableWrapperEl.value
  if (!wrapper) return
  tableFontFamily.value = getComputedStyle(wrapper).fontFamily
  void document.fonts.ready.then(() => {
    if (!tableWrapperEl.value) return
    tableFontFamily.value = getComputedStyle(tableWrapperEl.value).fontFamily
    tableFontRevision.value += 1
  })
  startTableLayoutObservers()
})

function stopTableLayoutObservers(): void {
  tableLayoutActive = false
  stopTablePan()
  if (tableLayoutFrame !== undefined) {
    cancelAnimationFrame(tableLayoutFrame)
    tableLayoutFrame = undefined
  }
  tableLayoutObserver?.disconnect()
  tableLayoutObserver = undefined
  tableSectionEl = null
}

onActivated(startTableLayoutObservers)
onDeactivated(stopTableLayoutObservers)
onUnmounted(stopTableLayoutObservers)
</script>

<template>
  <div
    class="tech-dashboard dashboard-bg"
    data-ui-version="industrial-v2"
    data-dashboard-visual="operations-v2"
    data-dashboard-kind="stencil-status"
  >
    <div class="dashboard-container">
      <TechHeader height="84px" tech-title="钢网状态看板" reference-contract>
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

      <div class="main-content">
        <section class="overview-panel tech-card" aria-label="钢网运营总览" data-visual-region="stencil-overview">
          <div class="overview-layout">
            <div class="overview-layout__summary" aria-label="核心指标">
              <article class="overview-kpi-tile overview-kpi-tile--primary">
                <span class="overview-kpi-tile__label">钢网总数</span>
                <div class="overview-kpi-tile__metric">
                  <strong class="overview-kpi-tile__value">{{ filteredStencilData.length }}</strong>
                  <span class="overview-kpi-tile__unit">张</span>
                </div>
              </article>
              <article
                class="overview-kpi-tile overview-kpi-tile--alert"
                :class="{ 'has-value': pendingActionTotal > 0 }"
              >
                <span class="overview-kpi-tile__label">待处理合计</span>
                <div class="overview-kpi-tile__value-stack">
                  <div class="overview-kpi-tile__metric">
                    <strong class="overview-kpi-tile__value">{{ pendingActionTotal }}</strong>
                    <span class="overview-kpi-tile__unit">项</span>
                  </div>
                  <p class="overview-kpi-tile__sub">
                    <span class="overview-kpi-tile__sub-item">待检测 {{ statusSummary.pendingInspection }}</span>
                    <span class="overview-kpi-tile__sub-separator" aria-hidden="true">·</span>
                    <span class="overview-kpi-tile__sub-item">待清洗 {{ statusSummary.pendingClean }}</span>
                  </p>
                </div>
              </article>
              <article class="overview-kpi-tile overview-kpi-tile--primary">
                <span class="overview-kpi-tile__label">钢网在库数量</span>
                <div class="overview-kpi-tile__metric">
                  <strong class="overview-kpi-tile__value">{{ statusSummary.inStock }}</strong>
                  <span class="overview-kpi-tile__unit">张</span>
                </div>
              </article>
              <article
                class="overview-kpi-tile overview-kpi-tile--alert overview-kpi-tile--outbound"
                :class="{ 'has-value': outboundStencilTotal > 0 }"
              >
                <span class="overview-kpi-tile__label">钢网出库数量</span>
                <div class="overview-kpi-tile__metric">
                  <strong class="overview-kpi-tile__value">{{ outboundStencilTotal }}</strong>
                  <span class="overview-kpi-tile__unit">张</span>
                </div>
              </article>
            </div>

            <div class="overview-layout__status" aria-label="状态分布">
              <div class="kpi-group-heading">状态分布</div>
              <DashboardStatusRail
                class="stencil-status-rail"
                :segments="railSegments"
                :show-legend="false"
                :show-percent="false"
                :show-track-percent="true"
                :show-segment-tooltip="true"
                :track-height="34"
                :segment-gap="0"
                :min-segment-share="0"
                :segment-blend="0"
              />
              <div class="status-breakdown">
                <!--
                  客户 2026-09-30 提单：「删除这列」（用户抓到的元素 = `.status-legend-grid`，
                  611x9 的 6 格圆点图例，内容「待检测/待清洗/使用中/出库/入库/退回」）。
                  信息没有丢：状态名 + 数量在本图例正下方的 `.status-mini-card` 上逐项都在，
                  且卡片本身可点选筛选；删掉的是一层纯重复的圆点色标。
                  让出的高度（图例 9px + 4px 间隔）归 `.status-mini-grid`（flex:1）→ 指标卡变高，
                  状态分布整列与明细表的位置不动（门禁 r74 逐像素卡住）。
                -->
                <div
                  class="status-mini-grid"
                  :class="{ 'has-active': activeQuickFilter?.kind === 'status' }"
                  aria-label="状态数量"
                >
                  <button
                    v-for="segment in statusSegments"
                    :key="segment.key"
                    type="button"
                    class="status-mini-card"
                    :class="[`is-${segment.key}`, { 'is-active': isQuickFilterActive('status', segment.label) }]"
                    :style="{ '--status-accent': segment.color, '--status-accent-rgb': statusAccentRgb(segment.color) }"
                    :aria-label="`${segment.label}，${segment.value}项，点击筛选明细`"
                    :aria-pressed="isQuickFilterActive('status', segment.label)"
                    @click="toggleStatusQuickFilter(segment.label)"
                  >
                    <span class="status-mini-card__label">{{ segment.label }}</span>
                    <span class="status-mini-card__value">{{ segment.value }}</span>
                  </button>
                </div>
              </div>
            </div>

            <div class="overview-layout__ranges" aria-label="范围统计">
              <div class="kpi-range-group">
                <div class="kpi-group-heading">张力</div>
                <div class="kpi-range-grid" :class="{ 'has-active': activeQuickFilter?.kind === 'range' }">
                  <button
                    v-for="stat in tensionRangeStats"
                    :key="stat.key"
                    type="button"
                    class="kpi-range-card"
                    :class="[`is-${stat.tone}`, { 'is-active': isQuickFilterActive('range', stat.key) }]"
                    :aria-label="`${stat.label}，${stat.value}项，点击筛选明细`"
                    :aria-pressed="isQuickFilterActive('range', stat.key)"
                    @click="toggleRangeQuickFilter(stat.key)"
                  >
                    <span class="kpi-range-card__label">{{ stat.label }}</span>
                    <strong class="kpi-range-card__value">{{ stat.value }}</strong>
                  </button>
                </div>
              </div>
              <div class="kpi-range-group">
                <div class="kpi-group-heading">张力差</div>
                <div class="kpi-range-grid" :class="{ 'has-active': activeQuickFilter?.kind === 'range' }">
                  <button
                    v-for="stat in tensionDiffRangeStats"
                    :key="stat.key"
                    type="button"
                    class="kpi-range-card"
                    :class="[`is-${stat.tone}`, { 'is-active': isQuickFilterActive('range', stat.key) }]"
                    :aria-label="`${stat.label}，${stat.value}项，点击筛选明细`"
                    :aria-pressed="isQuickFilterActive('range', stat.key)"
                    @click="toggleRangeQuickFilter(stat.key)"
                  >
                    <span class="kpi-range-card__label">{{ stat.label }}</span>
                    <strong class="kpi-range-card__value">{{ stat.value }}</strong>
                  </button>
                </div>
              </div>
              <div class="kpi-range-group">
                <div class="kpi-group-heading">使用次数</div>
                <div class="kpi-range-grid" :class="{ 'has-active': activeQuickFilter?.kind === 'range' }">
                  <button
                    v-for="stat in usageRangeStats"
                    :key="stat.key"
                    type="button"
                    class="kpi-range-card"
                    :class="[`is-${stat.tone}`, { 'is-active': isQuickFilterActive('range', stat.key) }]"
                    :aria-label="`${stat.label}，${stat.value}项，点击筛选明细`"
                    :aria-pressed="isQuickFilterActive('range', stat.key)"
                    @click="toggleRangeQuickFilter(stat.key)"
                  >
                    <span class="kpi-range-card__label">{{ stat.label }}</span>
                    <strong class="kpi-range-card__value">{{ stat.value }}</strong>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section class="section-card tech-card" aria-label="钢网状态">
          <div class="table-toolbar">
            <div class="table-toolbar__title">
              <span class="table-toolbar__label">钢网状态明细</span>
              <span class="table-toolbar__count">{{ tableRowRangeLabel }}</span>
              <FeederDetailTablePagination
                class="stencil-status-pagination"
                :current-page="displayedPage"
                :total-pages="displayedTotalPages"
                :page-input="stencilPageInput"
                label="钢网状态明细分页"
                :disabled="(detailsServerEligible && detailsSnapshot.loading.value) || displayedTotalPages === 0"
                @update:page-input="stencilPageInput = $event"
                @first="setStencilPage(1)"
                @previous="setStencilPage(displayedPage - 1)"
                @next="setStencilPage(displayedPage + 1)"
                @last="setStencilPage(displayedTotalPages)"
                @commit="commitStencilPage"
              />
              <span
                v-if="detailsServerEligible && detailsStatus.showBanner"
                class="stencil-details-status"
                :class="{ 'is-error': detailsStatus.phase === 'error' }"
                :title="detailsStatus.detail || detailsStatus.hint"
                role="status"
                aria-live="polite"
              >
                {{ detailsStatus.title }}
                <button v-if="detailsStatus.showRetry" type="button" @click="detailsSnapshot.retry()">重试</button>
              </span>
            </div>
            <div class="table-toolbar__actions">
              <div v-if="sortStack.length > 0" class="sort-stack" aria-label="组合排序优先级">
                <span
                  v-for="(item, index) in sortStack"
                  :key="`${item.column}-${index}`"
                  class="sort-stack__chip"
                  :class="{ 'is-dragging': draggingSortIndex === index, 'is-drag-over': dragOverSortIndex === index }"
                  draggable="true"
                  @dragstart="onSortChipDragStart(index, $event)"
                  @dragover.prevent="onSortChipDragOver(index, $event)"
                  @drop.prevent="onSortChipDrop"
                  @dragend="onSortChipDragEnd"
                >
                  <span class="sort-stack__rank" :title="getSortRankLabel(index)">{{ index + 1 }}</span>
                  <span class="sort-stack__label">{{ STENCIL_COLUMN_LABELS[item.column] }}</span>
                  <span class="sort-stack__direction">{{ item.direction === 'asc' ? '↑' : '↓' }}</span>
                  <button
                    type="button"
                    class="sort-stack__remove"
                    :aria-label="`移除 ${STENCIL_COLUMN_LABELS[item.column]} 排序`"
                    @click.stop="removeSortColumn(item.column)"
                  >
                    ×
                  </button>
                </span>
              </div>
              <button type="button" class="column-reset-button" @click="resetColumnOrder">
                恢复默认列顺序
              </button>
            </div>
          </div>
          <div
            ref="tableWrapperEl"
            class="table-wrapper"
            data-fixed-body-rows="10"
            data-visual-region="stencil-table"
            data-visual-scroll-container="stencil-status-table-scroll"
            :class="{ 'is-panning': isTablePanning }"
            @mousedown="onTablePanStart"
            @wheel="onTableWheel"
          >
            <table
              class="tech-table tech-table--header"
              aria-label="钢网状态明细表头"
              :style="{ minWidth: `${tableMinWidthPx}px` }"
            >
              <colgroup>
                <col
                  v-for="columnKey in columnOrder"
                  :key="`header-col-${columnKey}`"
                  :style="getColumnStyle(columnKey)"
                />
              </colgroup>
              <thead>
                <tr>
                  <th
                    v-for="columnKey in columnOrder"
                    :key="columnKey"
                    class="column-header"
                    :class="getColumnHeaderClass(columnKey)"
                    :data-column-key="columnKey"
                    :style="getColumnStyle(columnKey)"
                    @dragover.prevent="onColumnDragOver(columnKey, $event)"
                    @drop.prevent="onColumnDrop(columnKey)"
                  >
                    <div class="column-header-inner">
                      <div
                        class="column-header-drag"
                        draggable="true"
                        :aria-label="`拖动调整 ${STENCIL_COLUMN_LABELS[columnKey]} 列顺序`"
                        @mousedown.stop
                        @click.prevent
                        @dragstart="onColumnDragStart(columnKey, $event)"
                        @dragend="onColumnDragEnd"
                      >
                        <span class="column-drag-handle" aria-hidden="true">⋮⋮</span>
                        <span class="column-header-label">{{ STENCIL_COLUMN_LABELS[columnKey] }}</span>
                      </div>
                      <button
                        type="button"
                        class="column-header-sort"
                        :aria-label="`${STENCIL_COLUMN_LABELS[columnKey]}，点击排序`"
                        @click="toggleColumnSort(columnKey)"
                      >
                        <span
                          class="column-sort-indicator"
                          :class="getSortIndicatorClass(columnKey)"
                          aria-hidden="true"
                        >
                          <span
                            class="sort-arrow sort-arrow--up"
                            :class="{ 'is-active': getSortStackItem(columnKey)?.direction === 'asc' }"
                          >▲</span>
                          <span
                            class="sort-arrow sort-arrow--down"
                            :class="{ 'is-active': getSortStackItem(columnKey)?.direction === 'desc' }"
                          >▼</span>
                        </span>
                      </button>
                    </div>
                  </th>
                </tr>
              </thead>
            </table>
            <table
              class="tech-table tech-table--body"
              aria-label="钢网状态明细表数据"
              :style="{ minWidth: `${tableMinWidthPx}px` }"
            >
              <colgroup>
                <col
                  v-for="columnKey in columnOrder"
                  :key="`body-col-${columnKey}`"
                  :style="getColumnStyle(columnKey)"
                />
              </colgroup>
              <tbody>
                <tr
                  v-for="item in displayedStencilRows"
                  :key="`${item.stencilNo}-${item.time}`"
                >
                  <td
                    v-for="columnKey in columnOrder"
                    :key="`${item.stencilNo}-${columnKey}`"
                    :class="[
                      { 'is-group-start': isColumnGroupStart(columnKey), 'cell-nowrap': isNowrapStencilColumn(columnKey) },
                      columnKey === 'status' ? ['status-cell', getStatusCellClass(item.status)] : getColumnCellClass(columnKey, item),
                    ]"
                    :style="getColumnStyle(columnKey)"
                  >
                    <DashboardStatusBadge
                      v-if="columnKey === 'status'"
                      :status="getStatusBadgeType(item.status)"
                      :label="item.status"
                    />
                    <template v-else>{{ getColumnValue(item, columnKey) }}</template>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 电视旧内核不支持混色函数；基础规则提供静态色 / rgba，支持新颜色语法时按原顺序恢复混色，保留边框和筛选选中态。 */

.tech-dashboard {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.dashboard-container {
  display: flex;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  gap: 16px;
  padding: 20px;
  box-sizing: border-box;
}

:deep(.tech-title) {
  flex: 2;
  min-width: 0;
  overflow: hidden;
  color: #eaf4ff;
  font-size: 40px;
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: 3px;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.main-content {
  display: grid;
  min-width: 0;
  min-height: 0;
  flex: 1;
  grid-template-rows: auto minmax(0, 1fr);
  gap: 10px;
}

.overview-panel,
.section-card,
:deep(.tech-card) {
  border: 1px solid var(--refresh-line);
  border-radius: var(--refresh-radius);
  background: var(--refresh-surface-raised) !important;
  box-shadow: inset 0 0 24px rgba(0, 110, 196, 0.09);
  cursor: default;
}

.overview-panel {
  --overview-text: var(--text-primary, #f5fbff);
  /* Chrome 70 适配：写在自定义属性里的 color-mix 在老内核上不会被解析期拒绝，
     后一条声明获胜，构建期注入的静态回退永远不生效，只会在 var() 替换时
     变成 invalid-at-computed-value-time → unset（文字色消失）。
     改用 rgba(..., 0.86)：与 color-mix(in srgb, C 86%, transparent) 定义上等色。
     注意别改回 `var(--overview-text)` + `@supports (color: color-mix(...))` 的写法：
     tech-theme.css 里 `--text-primary-rgb` 与 `--text-primary` 始终成对定义，
     rgba 取值精确等价；而 @supports 前奏里的 `color-mix(` 会被
     scripts/verify-chrome70-syntax.mjs 当成「未配回退的声明」判失败。 */
  --overview-text-soft: rgba(var(--text-primary-rgb, 234, 244, 255), 0.86);
  --overview-font-heading: 32px;
  --overview-font-label: 24px;
  --overview-font-value: 26px;
  --overview-font-metric: 30px;
  --overview-font-unit: 19px;
  --overview-font-sub: 18px;
  --overview-font-legend: 14px;
  --overview-font-rail: 13px;
  /*
  色条（条形占比图）两端的圆角。
  客户口径 2026-09-30：先提「给点圆角」，看到药丸后又提「圆角太过分了，给一点点就好了」。
  所以定在 4px（条高 34px 的 ~12%）：能看出是圆角，又明显不是胶囊。
  色条的轨道凹槽、首/末段、独子段四处全部读这一个 token —— 下次客户再改口味只动这一行。
  ⚠️ 只要不超过条高（34px）的一半 17px 就还是「圆角」而不是药丸；门禁 r74 用「≤ 8px」把它锁住。
  chrome70 安全：纯长度值，没有任何 color-mix / clamp。
  */
  --overview-status-rail-radius: 4px;
  display: flex;
  min-width: 0;
  flex: 0 0 auto;
  flex-direction: column;
  padding: 10px 12px;
  color: var(--overview-text);
}

.overview-layout {
  display: grid;
  width: 100%;
  min-width: 0;
  min-height: 0;
  grid-template-columns: minmax(0, 1.2fr) minmax(0, 2fr) minmax(0, 1.7fr);
  gap: 10px;
  align-items: stretch;
}

.overview-layout__summary,
.overview-layout__status,
.overview-layout__ranges {
  min-width: 0;
  min-height: 0;
  padding: 12px 14px;
  border: 1px solid rgba(6, 103, 159, 0.68);
  border-radius: 8px;
  background: #03162f;
}

@supports (color: color(display-p3 1 1 1)) {
  .overview-layout__summary,
  .overview-layout__status,
  .overview-layout__ranges {
    border: 1px solid color-mix(in srgb, var(--refresh-line) 68%, transparent);
    background: color-mix(in srgb, var(--refresh-surface) 92%, var(--refresh-blue));
  }
}

.overview-layout__summary {
  display: grid;
  grid-auto-flow: column;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.overview-kpi-tile {
  display: flex;
  width: 100%;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  padding: 8px 10px;
  border: 1px solid rgba(6, 103, 159, 0.68);
  border-radius: 8px;
  background: transparent;
  box-shadow: none;
}

@supports (color: color(display-p3 1 1 1)) {
  .overview-kpi-tile {
    border: 1px solid color-mix(in srgb, var(--refresh-line) 72%, transparent);
  }
}

.overview-kpi-tile--primary {
  flex-direction: row;
  align-items: center;
  justify-content: flex-start;
  border-color: var(--refresh-line);
}

@supports (color: color(display-p3 1 1 1)) {
  .overview-kpi-tile--primary {
    border-color: color-mix(in srgb, var(--accent-cyan) 22%, var(--refresh-line));
  }
}

.overview-kpi-tile--alert {
  flex-direction: row;
  align-items: center;
  justify-content: flex-start;
  border-color: var(--refresh-line);
}

@supports (color: color(display-p3 1 1 1)) {
  .overview-kpi-tile--alert {
    border-color: color-mix(in srgb, var(--accent-orange) 18%, var(--refresh-line));
  }
}

.overview-kpi-tile__label {
  color: var(--overview-text);
  font-size: var(--overview-font-label);
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: 0.02em;
  white-space: nowrap;
}

.overview-kpi-tile__metric {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 6px;
}

.overview-kpi-tile--primary .overview-kpi-tile__metric,
.overview-kpi-tile__value-stack {
  margin-left: auto;
}

.overview-kpi-tile--outbound .overview-kpi-tile__metric {
  margin-left: auto;
}

.overview-kpi-tile__value-stack {
  display: flex;
  min-width: 0;
  height: 100%;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
}

.overview-kpi-tile__value {
  color: var(--overview-text);
  font-size: var(--overview-font-value);
  font-weight: 700;
  line-height: 1;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
}

.overview-kpi-tile--alert.has-value .overview-kpi-tile__value {
  color: var(--accent-orange);
}

.overview-kpi-tile__unit {
  color: var(--overview-text-soft);
  font-size: var(--overview-font-unit);
}

.overview-kpi-tile__sub {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  width: 100%;
  margin: 0;
  color: var(--overview-text-soft);
  font-size: var(--overview-font-sub);
  line-height: 1.3;
  white-space: nowrap;
}

.overview-kpi-tile__sub-item {
  min-width: 0;
}

.overview-kpi-tile__sub-item:first-child {
  text-align: right;
}

.overview-kpi-tile__sub-item:last-child {
  text-align: left;
}

.overview-kpi-tile--alert.has-value .overview-kpi-tile__sub {
  color: var(--overview-text);
}

@supports (color: color(display-p3 1 1 1)) {
  .overview-kpi-tile--alert.has-value .overview-kpi-tile__sub {
    color: color-mix(in srgb, var(--accent-orange) 72%, var(--overview-text));
  }
}

.overview-kpi-tile__value-stack .overview-kpi-tile__sub {
  text-align: center;
}

/*
 * R30-1（2026-09-24 用户提单）：「待检测 / 待清洗」等状态标签文字挤压重叠，要求换行展示。
 *
 * 根因实测：`.overview-kpi-tile` 实际是 **row** flex（label 约 120px + value-stack 138px
 * ≈ 整格 262px 可用宽，已排满、没有空余宽度），而标签行按
 * `minmax(0,1fr) auto minmax(0,1fr)` 只分到每侧 64px；「待检测 NN」「待清洗 NN」各需 78px
 * → 各横向溢出 13~14px，两个标签朝中间那个「·」挤，互相压字。
 *
 * 既然整格宽度已被 label + 数值占满、没有加宽空间，就按提单要求**改成上下两行**：
 * 标签行由 grid 改为纵向 flex，两个标签各自占一行、居中对齐，中间那个「·」分隔点隐藏。
 * 每行 78px « 138px，横向不再溢出；两行共 47px，而 value-stack 可用高度 >120px，
 * **不挤压 label、数值行位置不变、也不动 KPI 列与下方明细表的高度**。
 *
 * Chrome70 安全：不含 color-mix / clamp / :is / :where / inset / @container / dvh /
 * aspect-ratio / **flex gap**（纵向排列靠 line-height 分行，未用 gap）。
 */
.overview-kpi-tile__sub {
  display: flex;
  flex-direction: column;
  align-items: center;
  white-space: normal;
}

.overview-kpi-tile__sub-item {
  white-space: nowrap;
}

.overview-kpi-tile__sub-item:first-child,
.overview-kpi-tile__sub-item:last-child {
  text-align: center;
}

.overview-kpi-tile__sub-separator {
  display: none;
}

.overview-layout__status {
  display: flex;
  height: 100%;
  min-height: 0;
  flex-direction: column;
  gap: 6px;
}

.overview-layout__status :deep(.stencil-status-rail) {
  flex: 0 0 auto;
  overflow: visible;
  padding-top: 36px;
  /* R30：:track-height 26 → 34（+8px）。把这 8px 从 margin 里让回去，
     状态分布整列的高度不变（36 + 34 - 36 == 36 + 26 - 28），
     明细表视口与状态小卡高度因此都不受加宽影响。 */
  margin-top: -36px;
}

.overview-layout__status :deep(.stencil-status-rail .dashboard-status-rail__track) {
  overflow: visible;
  border: 1px solid rgba(6, 103, 159, 0.68);
  /* 圆角与色块两端取同一个 token（见 `--overview-status-rail-radius`）：
     轨道凹槽的角跟色条的角必须对齐，否则会在两端露出一截月牙形暗底。 */
  border-radius: var(--overview-status-rail-radius);
  padding: 0;
  background-color: rgba(2, 8, 20, 0.92);
  /* R30 立体感（凹槽）：静态 rgba 内高光 + 外投影，chrome70 直接支持，无需 @supports。 */
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.16),
    inset 0 -1px 0 rgba(2, 8, 20, 0.55),
    0 2px 10px rgba(0, 0, 0, 0.28);
}

@supports (color: color(display-p3 1 1 1)) {
  .overview-layout__status :deep(.stencil-status-rail .dashboard-status-rail__track) {
    border: 1px solid color-mix(in srgb, var(--refresh-line) 82%, transparent);
  }
}

.overview-layout__status :deep(.stencil-status-rail .dashboard-status-rail__segment) {
  min-width: 0;
  border: 0;
  /*
  客户 2026-09-30 提单：「百分比状态分布颜色调整与下面指标卡相同」——
  色条本色必须与下方指标卡左侧 12px 竖条**逐位相同**。
  原先这里在本色上又叠了一层 180deg 受光渐变（白 42% → 白 8% → 黑 34%），
  底色被洗白/压暗，实测与指标卡不是同一个色。现改为**只填本色**，
  与 `.status-mini-card` 的 `border-left-color: var(--status-accent)` 取自同一个
  `segment.color`（门禁 r74 逐段卡住两边的计算色必须相等）。
  立体感改由不改变填充色的 1px 内描边 + 轨道凹槽承担（描边只压边缘，不动本色）。
  ⚠️ Chrome 70 安全：这里只写 `var()`，未用 color-mix / 渐变里的 color-mix。
  */
  background: var(--dashboard-status-color) !important;
  box-shadow: inset 0 0 0 1px rgba(2, 8, 20, 0.24);
  opacity: 1;
  filter: none;
  outline: none;
}

.overview-layout__status :deep(.stencil-status-rail .dashboard-status-rail__segment.has-segment-tooltip:hover),
.overview-layout__status :deep(.stencil-status-rail .dashboard-status-rail__segment.has-segment-tooltip:focus-visible) {
  outline: none;
  filter: brightness(1.06);
}

.overview-layout__status :deep(.stencil-status-rail .dashboard-status-rail__segment:first-child) {
  border-radius: var(--overview-status-rail-radius) 0 0 var(--overview-status-rail-radius);
}

.overview-layout__status :deep(.stencil-status-rail .dashboard-status-rail__segment:last-child) {
  border-radius: 0 var(--overview-status-rail-radius) var(--overview-status-rail-radius) 0;
}

.overview-layout__status :deep(.stencil-status-rail .dashboard-status-rail__segment:only-child) {
  border-radius: var(--overview-status-rail-radius);
}

.overview-layout__status :deep(.stencil-status-rail .dashboard-status-rail__segment-label) {
  /* 段内百分比墨迹：由 `segment.ink`（按本色对比度自动选深/浅）驱动的 CSS 变量。
     原实现是固定白字 + 黑描边，6 个本色上实测只有 1.21~2.95（见
     `resolveStatusSegmentInk()` 注释），现场反馈「看不清」；现在 6.1~13.8 全过 WCAG AA。
     text-shadow 必须显式清掉：组件默认给深墨配了白色光晕，浅墨段上会反向伤可读性
     （深墨段也不依赖它 —— 本色够亮，墨迹自己就够衬）。 */
  color: var(--dashboard-status-ink, var(--overview-text));
  font-size: var(--overview-font-rail);
  font-weight: 700;
  text-shadow: none;
}

.status-breakdown {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  /*
  客户 2026-09-30 追加：「指标卡和上方的条形占比图之间给一点间距」。
  色条与卡片块之间原有 6px（`.overview-layout__status` 的 flex gap），这里再让 8px→合计 14px。
  这 8px **只能从指标卡身上出**：状态分布整列的高度由 grid 行高（兄弟列）决定，
  撑高它会把下面的明细表整体往下推（上一轮刚用门禁把面板/明细表 rect 冻结在改动前）。
  所以卡片 94.38 → 约 90.4 设计像素（仍比删图例前的 81.98 高），
  面板 335.14 / 色条 t=197.39 / 明细表 t=465.14 全部不动（门禁 r74 卡住）。
  */
  margin-top: 8px;
}

/* 客户 2026-09-30「删除这列」：`.status-legend-grid` / `.status-legend-cell` /
   `__dot` / `__label` 四条规则连同模板里的图例一起删掉（整层纯重复的圆点色标）。
   状态名与数量在下方的 `.status-mini-card` 上逐项保留，信息层级未变。
   注：`--overview-font-legend` 仍被 `.dashboard-status-rail__legend` 那组规则使用，保留。 */

.status-mini-grid {
  display: grid;
  min-height: 0;
  flex: 1 1 0;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  grid-template-rows: repeat(2, minmax(0, 1fr));
  gap: 5px;
}

.status-mini-grid {
  margin-top: 0;
  padding-top: 0;
  border-top: 0;
}

.status-mini-card {
  position: relative;
  display: grid;
  min-width: 0;
  min-height: 0;
  height: 100%;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  padding: 6px 9px;
  border: 1px solid rgba(6, 103, 159, 0.68);
  /* R30：状态分类前方标识竖条 2px → 6px（改前/改后见 .status-mini-card::before 注释）。
     0929「钢网状态」#1：再按用户「加宽为原来的一倍」6px → 12px（待检测/待清洗/出库/入库等状态）。 */
  border-left: 12px solid var(--status-accent, var(--refresh-line));
  border-radius: 5px;
  background: #03162f;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 160ms ease, background-color 160ms ease, box-shadow 160ms ease, opacity 160ms ease;
}

@supports (color: color(display-p3 1 1 1)) {
  .status-mini-card {
    border: 1px solid color-mix(in srgb, var(--refresh-line) 58%, transparent);
    background: color-mix(in srgb, var(--refresh-surface) 94%, var(--refresh-blue));
    border-left: 12px solid var(--status-accent, var(--refresh-line));
  }
}

/* R30 立体感：左侧标识竖条从「2px 纯色」加宽到「6px 立柱」——
   边框给出本色宽度，这层伪元素在其上叠一条垂直高光（顶亮 → 中透 → 底暗），
   形成受光立柱而非平涂色条。竖条因此更宽、更有体积感，
   6 个状态之间的辨识度也随之提高。
   偏移量说明：绝对定位的包含块是**内边距盒**，不是边框盒，所以 left/top 要用负值
   才能落到边框上（left:-5px + width:5px 覆盖 6px 边框的内侧 5px，外侧留 1px 本色描边；
   top/bottom:0 同理留出上下各 1px 本色）。圆角 4px 与卡片的 5px 同心，不会探出圆角外。
   chrome70 处理：只用静态 rgba 渐变，不用 color-mix()（本文件 .overview-panel 附近
   记录过 color-mix 写进自定义属性/渐变时老内核整条丢失的陷阱），无需 @supports 降级。
   绝对定位的伪元素不参与 grid 布局，不会挤占 label/value 两列。 */
.status-mini-card::before {
  position: absolute;
  top: 0;
  bottom: 0;
  /* 0929：竖条 6px → 12px，高光层同步放大；仍留 1px 本色描边（left/-width 与边框对齐）。 */
  left: -11px;
  width: 11px;
  border-radius: 4px 0 0 4px;
  background: linear-gradient(
    180deg,
    rgba(255, 255, 255, 0.62) 0%,
    rgba(255, 255, 255, 0.14) 46%,
    rgba(2, 8, 20, 0.38) 100%
  );
  pointer-events: none;
  content: '';
}

/* 拆成两条：`:focus-visible` 是 Chrome 86 才认识的伪类，与 `:hover` 同处一个选择器列表时
   会让**整条规则**在 chrome70 上被判非法丢弃 —— hover 反馈会跟着一起消失。 */
.status-mini-card:hover {
  border-color: var(--status-accent, var(--accent-cyan));
}

.status-mini-card:focus-visible {
  border-color: var(--status-accent, var(--accent-cyan));
}

.status-mini-card:focus-visible,
.kpi-range-card:focus-visible {
  outline: 2px solid var(--accent-cyan);
  outline-offset: 2px;
}

.status-mini-card.is-active {
  border-color: var(--status-accent, var(--accent-cyan));
  background: rgba(var(--status-accent-rgb, 0, 216, 243), 0.16);
  box-shadow:
    0 0 0 1px rgba(var(--status-accent-rgb, 0, 216, 243), 0.52),
    0 0 10px rgba(var(--status-accent-rgb, 0, 216, 243), 0.28);
}

@supports (color: color(display-p3 1 1 1)) {
  .status-mini-card.is-active {
    background: color-mix(in srgb, var(--status-accent, var(--accent-cyan)) 16%, var(--refresh-surface));
    box-shadow:
      0 0 0 1px color-mix(in srgb, var(--status-accent, var(--accent-cyan)) 52%, transparent),
      0 0 10px color-mix(in srgb, var(--status-accent, var(--accent-cyan)) 28%, transparent);
  }
}

.status-mini-grid.has-active .status-mini-card:not(.is-active) {
  opacity: 0.58;
}

.status-mini-card__label {
  min-width: 0;
  overflow: hidden;
  color: var(--overview-text);
  font-size: var(--overview-font-label);
  font-weight: 400;
  line-height: 1.2;
  /* R30-1：状态标签由「nowrap + 省略号」改为可换行。
     原写在空间不足时会把整行压扁/截断，可读性差；这里允许在标签内部换行，
     配合 --overview-font-label 24px × line-height 1.2，两行 57.6px
     仍小于卡片内容高（改后 82 - 2 边框 - 12 内边距 = 68px），不会溢出卡片。
     overflow-wrap（Chrome 23+）保证英文/数字机型态标签也不会横向顶出卡片；
     overflow: hidden 仅作最后兜底。 */
  overflow-wrap: break-word;
  white-space: normal;
}

.status-mini-card__value {
  color: var(--status-accent, var(--overview-text));
  font-size: var(--overview-font-value);
  font-weight: 400;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

.status-mini-card.is-inStock .status-mini-card__value {
  color: var(--status-accent, #82b896);
}

@supports (color: color(display-p3 1 1 1)) {
  .status-mini-card.is-inStock .status-mini-card__value {
    color: color-mix(in srgb, var(--status-accent, #82b896) 82%, var(--overview-text));
  }
}

.overview-layout__ranges {
  display: grid;
  min-height: 0;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  align-items: stretch;
}

.kpi-group-heading {
  margin-bottom: 9px;
  overflow: hidden;
  color: var(--overview-text);
  font-size: var(--overview-font-heading);
  font-weight: 700;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kpi-range-group {
  display: flex;
  min-width: 0;
  min-height: 0;
  height: 100%;
  flex-direction: column;
  gap: 9px;
}

.kpi-range-grid {
  display: grid;
  flex: 1;
  min-height: 0;
  gap: 6px;
  align-content: stretch;
  grid-auto-rows: minmax(0, 1fr);
}

.kpi-range-card {
  display: grid;
  min-width: 0;
  min-height: 0;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid rgba(6, 103, 159, 0.68);
  border-radius: 5px;
  background: #03162f;
  color: inherit;
  font: inherit;
  text-align: left;
  font-weight: 400;
  cursor: pointer;
  transition: border-color 160ms ease, background-color 160ms ease, box-shadow 160ms ease, opacity 160ms ease;
}

@supports (color: color(display-p3 1 1 1)) {
  .kpi-range-card {
    border: 1px solid color-mix(in srgb, var(--refresh-line) 68%, transparent);
    background: color-mix(in srgb, var(--refresh-surface) 88%, var(--refresh-blue));
  }
}

.kpi-range-card:hover {
  border-color: var(--accent-cyan);
}

.kpi-range-card.is-active {
  border-color: var(--accent-cyan);
  background: rgba(var(--accent-cyan-rgb, 0, 216, 243), 0.14);
  box-shadow:
    0 0 0 1px rgba(var(--accent-cyan-rgb, 0, 216, 243), 0.52),
    0 0 10px rgba(var(--accent-cyan-rgb, 0, 216, 243), 0.24);
}

@supports (color: color(display-p3 1 1 1)) {
  .kpi-range-card.is-active {
    background: color-mix(in srgb, var(--accent-cyan) 14%, var(--refresh-surface));
    box-shadow:
      0 0 0 1px color-mix(in srgb, var(--accent-cyan) 52%, transparent),
      0 0 10px color-mix(in srgb, var(--accent-cyan) 24%, transparent);
  }
}

.kpi-range-grid.has-active .kpi-range-card:not(.is-active) {
  opacity: 0.58;
}

.kpi-range-card__label {
  overflow: hidden;
  color: var(--overview-text);
  font-size: var(--overview-font-label);
  font-weight: 400;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kpi-range-card__value {
  color: var(--overview-text);
  font-size: var(--overview-font-value);
  font-weight: 400;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

.kpi-range-card.is-warning .kpi-range-card__value,
.kpi-range-card.is-warning-bright .kpi-range-card__value {
  color: var(--accent-orange);
}

.kpi-range-card.is-success .kpi-range-card__value {
  color: var(--accent-green);
}

.kpi-range-card.is-danger .kpi-range-card__value {
  color: var(--accent-red);
}

:deep(.dashboard-status-rail__track) {
  height: 12px;
}

.overview-panel :deep(.dashboard-status-rail__legend) {
  gap: 6px 14px;
  margin-top: 4px;
  color: var(--overview-text-soft);
  font-size: var(--overview-font-legend);
}

.overview-panel :deep(.dashboard-status-rail__legend strong) {
  color: var(--overview-text);
  font-size: calc(var(--overview-font-legend) + 2px);
}

:deep(.dashboard-status-rail__dot) {
  width: 8px;
  height: 8px;
  flex-basis: 8px;
}

.section-card {
  display: flex;
  height: 100%;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  padding: 12px 14px;
  box-sizing: border-box;
}

.table-toolbar {
  display: flex;
  min-height: 48px;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid rgba(18, 92, 141, 0.6);
}

.table-toolbar .stencil-status-pagination {
  margin-top: 0;
  padding-top: 0;
  justify-content: flex-start;
}

.stencil-details-status {
  color: var(--refresh-muted);
  font-size: 18px;
  white-space: nowrap;
}

.stencil-details-status.is-error {
  color: var(--accent-red, #ff5252);
}

.stencil-details-status button {
  margin-left: 8px;
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--accent-cyan, #02d7e9);
  font: inherit;
  cursor: pointer;
}

.table-toolbar__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  min-width: 0;
  flex: 0 1 auto;
}

.column-reset-button {
  min-height: 34px;
  padding: 6px 12px;
  border: 1px solid var(--refresh-line);
  border-radius: 4px;
  background: var(--refresh-surface);
  color: var(--refresh-muted);
  font: inherit;
  font-size: 18px;
  white-space: nowrap;
  cursor: pointer;
}

.column-reset-button:hover {
  border-color: var(--accent-cyan);
  color: var(--accent-cyan);
}

.column-header {
  padding: 0;
  vertical-align: middle;
  border-top: 0;
  border-right: 0;
  border-left: 0;
  background-color: inherit;
  background-image: inherit;
}

.column-header.is-dragging {
  opacity: 0.92;
}

.column-header.is-drag-over {
  box-shadow: inset 0 -3px 0 rgba(50, 220, 255, 0.85);
  background: rgba(50, 220, 255, 0.08);
}

.column-header-inner {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 2px;
  width: 100%;
  /* The header cell's 1px bottom border is part of the fixed 48px total. */
  height: calc(var(--tech-table-header-height, 48px) - 1px);
  min-height: calc(var(--tech-table-header-height, 48px) - 1px);
  max-height: calc(var(--tech-table-header-height, 48px) - 1px);
  padding: 0 4px 0 2px;
  background-color: inherit;
  background-image: inherit;
}

.column-header-drag {
  display: inline-flex;
  min-width: 0;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0 4px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  cursor: grab;
  user-select: none;
  -webkit-user-drag: element;
}

.column-header-drag:focus,
.column-header-drag:focus-visible {
  outline: none;
  box-shadow: none;
}

.column-header-drag:active {
  cursor: grabbing;
}

.column-header-drag:hover {
  background: rgba(var(--accent-cyan-rgb), 0.08);
}

.column-header.is-dragging .column-header-drag {
  cursor: grabbing;
}

.column-drag-handle {
  flex: 0 0 16px;
  width: 16px;
  color: color-mix(in srgb, var(--refresh-copy) 90%, #fff);
  font-size: 14px;
  line-height: 1;
  letter-spacing: -2px;
  text-align: center;
  pointer-events: none;
}

.column-header-sort {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  min-width: 28px;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  appearance: none;
  box-shadow: none;
  cursor: pointer;
  outline: none;
}

.column-header-sort:focus-visible {
  outline: none;
}

.column-header-label {
  flex-shrink: 0;
  overflow: visible;
  font-size: var(--tech-table-header-font-size, 16px);
  font-weight: 600;
  line-height: 1;
  text-overflow: clip;
  white-space: nowrap;
}

.column-header.is-sorted .column-header-label {
  color: var(--accent-cyan);
}

.column-header.is-sorted .column-header-drag {
  color: var(--accent-cyan);
}

.column-sort-indicator {
  display: inline-flex;
  flex-direction: column;
  flex-shrink: 0;
  gap: 0;
  margin-left: 3px;
  line-height: 0.9;
}

.sort-arrow {
  color: color-mix(in srgb, var(--refresh-muted) 50%, transparent);
  font-size: 11px;
  line-height: 1;
}

.sort-arrow.is-active {
  color: var(--accent-cyan);
  filter: drop-shadow(0 0 5px rgba(50, 220, 255, 0.55));
}

.column-header-sort:hover .sort-arrow:not(.is-active) {
  color: color-mix(in srgb, var(--refresh-muted) 72%, var(--accent-cyan));
}

.tech-table td.is-group-start {
  box-shadow: inset 2px 0 0 rgba(var(--accent-cyan-rgb), 0.22);
}

.table-toolbar__title {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 12px;
}

.table-toolbar__label {
  overflow: hidden;
  color: var(--refresh-copy);
  font-size: 20px;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.table-toolbar__count {
  color: color-mix(in srgb, var(--refresh-copy) 75%, var(--refresh-muted));
  font-size: 18px;
  white-space: nowrap;
}

.sort-stack {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.sort-stack__chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 4px 8px 4px 6px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--refresh-blue) 16%, var(--refresh-surface));
  color: color-mix(in srgb, var(--refresh-copy) 90%, white);
  font-size: 16px;
  cursor: grab;
  user-select: none;
}

.sort-stack__chip.is-dragging {
  opacity: 0.65;
}

.sort-stack__rank {
  display: inline-flex;
  width: 18px;
  height: 18px;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  background: rgba(var(--accent-cyan-rgb), 0.24);
  color: var(--accent-cyan);
  font-size: 12px;
  font-weight: 700;
}

.sort-stack__direction {
  color: var(--accent-cyan);
  font-weight: 700;
}

.sort-stack__remove {
  display: inline-flex;
  width: 20px;
  height: 20px;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: color-mix(in srgb, var(--refresh-copy) 70%, var(--refresh-muted));
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}

.sort-stack__remove:hover {
  color: var(--accent-cyan);
}

.table-wrapper {
  --tech-table-width: max-content;
  --tech-table-header-height: 48px;
  --tech-table-body-height: 400px;
  --tech-table-row-height: 40px;
  --tech-table-body-font-size: 24px;
  --tech-table-header-font-size: 22px;
  --tech-table-h-scrollbar-size: 14px;
  position: relative;
  isolation: isolate;
  min-width: 0;
  min-height: 0;
  flex: 1 1 0;
  overflow-x: auto;
  overflow-y: auto;
  overscroll-behavior: contain;
  scroll-snap-type: y mandatory;
  scroll-padding-top: var(--tech-table-scroll-padding-top, var(--tech-table-header-height, 48px));
  scroll-padding-bottom: var(--tech-table-scroll-padding-bottom, 0px);
}

.table-wrapper tbody {
  cursor: text;
}

.tech-table tbody td {
  user-select: text;
  -webkit-user-select: text;
}

.table-wrapper.is-panning {
  cursor: grabbing;
}

.table-wrapper.is-panning tbody {
  cursor: grabbing;
  user-select: none;
}

.table-wrapper .tech-table tbody tr td {
  height: var(--tech-table-row-height, 40px);
  min-height: var(--tech-table-row-height, 40px);
  max-height: var(--tech-table-row-height, 40px);
}

.table-wrapper .tech-table--body tbody tr {
  scroll-snap-align: start;
}

.tech-table {
  width: max-content;
  min-width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: var(--tech-table-body-font-size, 18px);
  table-layout: fixed;
}

.tech-table--header {
  position: sticky;
  top: 0;
  z-index: 7;
}

.tech-table th,
.tech-table td {
  box-sizing: border-box;
  padding: 0 8px;
  border-top: 0;
  border-right: 0;
  border-left: 0;
  border-bottom: 1px solid rgba(18, 92, 141, 0.45);
  text-align: center;
  overflow: hidden;
}

.tech-table th {
  position: sticky;
  top: 0;
  z-index: 6;
  height: var(--tech-table-header-height, 40px);
  min-height: var(--tech-table-header-height, 40px);
  max-height: var(--tech-table-header-height, 40px);
  background-color: rgb(5, 31, 63);
  background-image: linear-gradient(180deg, rgb(11, 42, 77) 0%, rgb(5, 31, 63) 100%);
  box-shadow:
    0 1px 0 rgba(18, 92, 141, 0.72),
    0 3px 0 rgb(5, 31, 63),
    0 8px 12px rgba(2, 8, 20, 0.78);
  color: var(--refresh-copy);
  font-size: var(--tech-table-header-font-size, 16px);
  font-weight: 600;
  letter-spacing: 0.01em;
}

.tech-table tbody tr:not(.empty-row) {
  scroll-snap-align: none;
}

.tech-table td {
  height: var(--tech-table-row-height, 40px);
  min-height: var(--tech-table-row-height, 40px);
  max-height: var(--tech-table-row-height, 40px);
  font-size: var(--tech-table-body-font-size, 18px);
  font-weight: 400;
  line-height: 1.2;
  vertical-align: middle;
  white-space: nowrap;
  text-overflow: clip;
}

.tech-table td.cell-nowrap {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: clip;
}

.tech-table tbody tr:nth-child(even) td {
  /* Chrome 70 fallback; modern engines restore the theme mix below. */
  background: rgba(2, 18, 39, 0.9616);
}

@supports (color: color(display-p3 1 1 1)) {
  .tech-table tbody tr:nth-child(even) td {
    background: color-mix(in srgb, var(--refresh-blue) 4%, var(--refresh-surface));
  }
}

.tech-table tbody tr:hover td {
  background: rgba(0, 216, 243, 0.07);
}

.stencil-no {
  color: var(--accent-cyan);
}

.model-cell {
  color: var(--refresh-copy);
  white-space: nowrap;
  word-break: normal;
  text-overflow: clip;
}

.work-order {
  font-family: inherit;
  font-size: inherit;
}

.status-cell {
  overflow: visible;
  text-overflow: clip;
}

.status-cell :deep(.dashboard-status-badge) {
  max-width: 100%;
  min-height: 26px;
  height: 26px;
  padding: 2px 8px;
  overflow: hidden;
  border-radius: 4px;
  font-size: 15px;
  font-weight: 400;
  text-overflow: clip;
  white-space: nowrap;
}

.status-cell :deep(.dashboard-status-badge__label) {
  overflow: visible;
  text-overflow: clip;
}

:deep(.dashboard-status-badge) {
  min-height: 26px;
  height: 26px;
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 15px;
}

:deep(.dashboard-status-badge__dot) {
  width: 8px;
  height: 8px;
}

.usage-warning {
  color: var(--accent-orange) !important;
  background: rgba(var(--accent-orange-rgb), 0.1);
}

.usage-warning-bright {
  color: color-mix(in srgb, var(--accent-orange) 72%, var(--refresh-copy)) !important;
  background: rgba(var(--accent-orange-rgb), 0.17);
}

.usage-normal {
  color: var(--accent-cyan) !important;
}

.empty-row td {
  height: var(--tech-table-row-height, 40px) !important;
  min-height: var(--tech-table-row-height, 40px) !important;
  max-height: var(--tech-table-row-height, 40px) !important;
  padding: 0 !important;
  border-bottom: 1px solid rgba(18, 92, 141, 0.25) !important;
  background: transparent !important;
}

.dashboard-data-state {
  display: flex;
  min-height: 120px;
  align-items: center;
  justify-content: center;
  gap: 12px;
  margin-top: 16px;
  padding: 20px;
  border: 1px solid rgba(6, 103, 159, 0.8);
  color: var(--refresh-copy);
  background: var(--refresh-surface-raised);
}

@supports (color: color(display-p3 1 1 1)) {
  .dashboard-data-state {
    border-color: color-mix(in srgb, var(--refresh-line) 80%, transparent);
  }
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

.tension-warning {
  color: var(--accent-orange) !important;
  background: rgba(var(--accent-orange-rgb), 0.1);
}

.diff-success {
  color: var(--accent-green) !important;
  background: rgba(var(--accent-green-rgb), 0.1);
}

.diff-warning {
  color: var(--accent-orange) !important;
  background: rgba(var(--accent-orange-rgb), 0.1);
}

.diff-danger {
  color: var(--accent-red) !important;
  background: rgba(var(--accent-red-rgb), 0.12);
}

.status-cell-inspection :deep(.dashboard-status-badge) {
  color: #ffe033;
}

.status-cell-cleaning :deep(.dashboard-status-badge) {
  color: rgb(245, 158, 11);
  background: rgba(var(--accent-orange-rgb), 0.2);
}

@supports (color: color(display-p3 1 1 1)) {
  .status-cell-cleaning :deep(.dashboard-status-badge) {
    color: color-mix(in srgb, var(--accent-orange) 72%, var(--refresh-copy));
  }
}

.status-cell-active :deep(.dashboard-status-badge) {
  color: var(--accent-green);
}

.status-cell-scrapped :deep(.dashboard-status-badge) {
  color: var(--accent-red);
}

.table-wrapper::-webkit-scrollbar {
  width: 14px;
  height: 14px;
}

.table-wrapper::-webkit-scrollbar-track {
  background: rgba(4, 23, 46, 0.96);
  border: 1px solid rgba(70, 171, 231, 0.55);
  border-radius: 11px;
}

.table-wrapper::-webkit-scrollbar-thumb {
  background: linear-gradient(90deg, #087df0, #35d9f4);
  border: 3px solid rgba(4, 23, 46, 0.96);
  border-radius: 8px;
}

.table-wrapper::-webkit-scrollbar-thumb:hover {
  background: rgba(8, 125, 240, 0.64);
}

/* dashboard-refresh.css provides a shared industrial baseline. These scoped
   overrides are intentionally keyed to this board so other dashboards keep
   their existing density and typography. */
/* :global(html [data-dashboard-kind='stencil-status'] .tech-title) {
  font-size: 40px;
} */

/* 对齐线体看板 header-state：日期与数据加载时间 16px */
:global(html [data-dashboard-kind='stencil-status'] .tech-header-wrapper .header-right) {
  color: #d4e3f2;
  font-size: 16px;
  line-height: 1.35;
}

:global(html [data-dashboard-kind='stencil-status'] .tech-table) {
  width: var(--tech-table-width, max-content) !important;
  min-width: 100%;
  font-size: var(--tech-table-body-font-size, 24px) !important;
  table-layout: fixed !important;
}

:global(html [data-dashboard-kind='stencil-status'] .tech-table th),
:global(html [data-dashboard-kind='stencil-status'] .tech-table td) {
  box-sizing: border-box;
  padding: 0 8px;
  border-top: 0 !important;
  border-left: 0 !important;
  border-right: 0 !important;
}

:global(html [data-dashboard-kind='stencil-status'] .tech-table td) {
  box-shadow: none !important;
}

:global(html [data-dashboard-kind='stencil-status'] .tech-table thead) {
  position: sticky;
  top: 0;
  z-index: 5;
  background: rgb(5, 31, 63);
}

:global(html [data-dashboard-kind='stencil-status'] .tech-table th) {
  position: sticky !important;
  top: 0 !important;
  z-index: 6 !important;
  height: var(--tech-table-header-height, 48px) !important;
  min-height: var(--tech-table-header-height, 48px) !important;
  max-height: var(--tech-table-header-height, 48px) !important;
  padding-top: 0;
  padding-bottom: 0;
  font-size: var(--tech-table-header-font-size, 22px) !important;
  background-color: rgb(5, 31, 63) !important;
  background-image: linear-gradient(180deg, rgb(11, 42, 77) 0%, rgb(5, 31, 63) 100%) !important;
  box-shadow:
    0 1px 0 rgba(18, 92, 141, 0.72),
    0 3px 0 rgb(5, 31, 63),
    0 8px 12px rgba(2, 8, 20, 0.78) !important;
}

:global(html [data-dashboard-kind='stencil-status'] .tech-table td) {
  height: var(--tech-table-row-height, 40px) !important;
  min-height: var(--tech-table-row-height, 40px) !important;
  max-height: var(--tech-table-row-height, 40px) !important;
  color: var(--refresh-ink);
  font-size: var(--tech-table-body-font-size, 24px) !important;
  font-weight: 400;
  line-height: 1.2;
  user-select: text;
  -webkit-user-select: text;
  vertical-align: middle;
  white-space: nowrap;
  text-overflow: clip;
  overflow: hidden;
}

:global(html [data-dashboard-kind='stencil-status'] .tech-table tr.empty-row td) {
  height: var(--tech-table-row-height, 40px) !important;
  min-height: var(--tech-table-row-height, 40px) !important;
  max-height: var(--tech-table-row-height, 40px) !important;
}

:global(html [data-dashboard-kind='stencil-status'] .tech-table th.column-header) {
  height: var(--tech-table-header-height, 48px) !important;
  min-height: var(--tech-table-header-height, 48px) !important;
  max-height: var(--tech-table-header-height, 48px) !important;
  padding: 0 !important;
  border: 0 !important;
  border-bottom: 1px solid rgba(18, 92, 141, 0.65) !important;
  background-color: rgb(5, 31, 63) !important;
  background-image: linear-gradient(180deg, rgb(11, 42, 77) 0%, rgb(5, 31, 63) 100%) !important;
  color: var(--refresh-copy) !important;
  font-size: var(--tech-table-header-font-size, 22px) !important;
  font-weight: 600 !important;
  outline: none !important;
  z-index: 6 !important;
  box-shadow:
    0 1px 0 rgba(18, 92, 141, 0.72),
    0 3px 0 rgb(5, 31, 63),
    0 8px 12px rgba(2, 8, 20, 0.78) !important;
}

:global(html [data-dashboard-kind='stencil-status'] .tech-table th.column-header:focus-visible) {
  outline: none !important;
  box-shadow: none !important;
}

:global(html [data-dashboard-kind='stencil-status'] .dashboard-status-badge) {
  min-height: 26px;
  height: 26px;
  font-size: 15px;
  font-weight: 400;
}

:global(html [data-dashboard-kind='stencil-status'] .tech-header-brand) {
  /* #7：规格统一走全局令牌（此前硬编码 160×32）。 */
  width: var(--brand-logo-width, 192px);
  height: var(--brand-logo-height, 38.4px);
}

:global(html [data-dashboard-kind='stencil-status'] .table-wrapper) {
  overflow-x: auto !important;
  overflow-y: auto !important;
  scroll-snap-type: y mandatory !important;
  scroll-padding-top: var(--tech-table-scroll-padding-top, var(--tech-table-header-height, 48px)) !important;
  scroll-padding-bottom: var(--tech-table-scroll-padding-bottom, 0px) !important;
  scrollbar-width: auto;
  scrollbar-color: #35d9f4 rgba(4, 23, 46, 0.96);
}

:global(html [data-dashboard-kind='stencil-status'] .table-wrapper .tech-table--body tbody tr) {
  scroll-snap-align: start !important;
}

:global(html [data-dashboard-kind='stencil-status'] .table-wrapper::-webkit-scrollbar) {
  width: 14px;
  height: 14px;
}

:global(html [data-dashboard-kind='stencil-status'] .table-wrapper::-webkit-scrollbar-track) {
  background: rgba(4, 23, 46, 0.96);
  border: 1px solid rgba(70, 171, 231, 0.55);
  border-radius: 11px;
}

:global(html [data-dashboard-kind='stencil-status'] .table-wrapper::-webkit-scrollbar-thumb) {
  background: linear-gradient(90deg, #087df0, #35d9f4);
  border: 4px solid rgba(4, 23, 46, 0.96);
  border-radius: 11px;
}

@media (prefers-reduced-motion: reduce) {
  .column-header,
  .tech-table th,
  .tech-table td {
    transition-duration: 0.01ms !important;
  }
}
</style>
