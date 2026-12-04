<script setup lang="ts">
/**
 * 中控看板
 *
 * 保持既有数据字段与 WebSocket topic，仅按生产运营总览的展示要求重组页面。
 */
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { EChartsOption } from 'echarts'
import type { ECharts } from '@/plugins/echarts'
import { DASHBOARD_CUSTOMERS } from '@/config/smtLayoutProfiles'
import { SMT_PROCESS_BACKEND_ROUTE_MAP } from '@/config/smtProduction'
import { resolveSmtDashboardRouteContext, toSmtProductionQuery } from '@/utils/smtDashboardRoute'
import { bindLineChartNavigation } from '@/utils/lineChartNavigation'
import { fetchCentralControlWorkshops } from '@/api/kbn03CentralControlDiscovery'
import { accountSetLabelFromFactoryCode, displayKbn01BigLine } from '@/api/smtPortalFilters'
import {
  getCentralControlDiscoveredWorkshops,
  normalizeCentralControlQuery,
  resolveCentralControlBigsscode,
  type CentralControlWorkshopDiscoveryOption,
} from '@/api/kbn03CentralControlPortalFilters'
/*
 * R62：跳转消歧。两条依赖：
 *   · `fetchKbn01Routes` —— **真实**的 KBN-01 路由目录（带内存+持久化缓存与 inflight 去重），
 *     用于点击前判断哪一档组织维度能唯一解析（与线体看板页面用的是同一个函数，口径不漂）；
 *   · `centralLineBoardJump` —— 候选生成 + 消歧预检的共用实现（两块中控看板同一份）。
 */
import { fetchKbn01Snapshot, fetchKbn01Routes } from '@/api/kbn01'
import { adaptKbn01SnapshotToSmtProduction } from '@/api/smtProduction'
import type { Kbn01RouteOption } from '@/types/kbn01'
import {
  applyCentralLineBoardMetric,
  extractCentralLineBoardMetric,
  formatCentralShiftDay,
  type CentralLineBoardMetric,
} from '@/utils/centralLineBoardMetrics'
import {
  buildLineBoardCandidates,
  buildLineBoardSourceQuery,
  pickResolvedLineBoardQuery,
  resolveCentralLineProcessSection,
  type LineBoardJumpQuery,
  type LineBoardOrgVariant,
} from '@/utils/centralLineBoardJump'
import BaseChart from '@/components/chart/BaseChart.vue'
import IndustrialIcon from '@/components/dashboard/IndustrialIcon.vue'
import DashboardSmallTitle from '@/components/dashboard/DashboardSmallTitle.vue'
import TechHeader from '@/components/common/TechHeader.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import { chartColors, chartRgba } from '@/config/chartColors'
import { createLinearGradient } from '@/chart/dashboardTheme'
import { globalWSManager } from '@/websocket/globalManager'
import { isDashboardApiMode } from '@/api/dashboardMode'
import {
  deriveCentralControlKpis,
  fetchCentralControlSnapshot,
  mapCentralControlRealtimePayload,
} from '@/api/legacyDashboardSnapshots'
import { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'
import { useDashboardSnapshotDisplay } from '@/composables/useDashboardSnapshotDisplay'
import DashboardSnapshotStatusBanner from '@/components/dashboard/DashboardSnapshotStatusBanner.vue'
/* R61（0928 第 4 条）：新增的「数据加载中断」提示行。独立组件而非改动 `DashboardHeaderChrome.vue`
 * （后者在已过审闭包内，144 文件之一，被 5 块已过审看板共用）。 */
import DashboardLoadInterruptionHint from '@/components/dashboard/DashboardLoadInterruptionHint.vue'
/* R61（0928 第 2 条）：图内字号/字族的唯一来源，与两块中控看板共用。 */
import { CHART_FONT_FAMILY, CHART_TEXT_FONT_SIZE } from '@/chart/chartTypography'
/* R67（第 1 条）：看板内标题 = 车间筛选值原样（共享实现，新增文件、不在已过审闭包内）。 */
import { resolveCentralControlBoardTitle } from '@/utils/centralBoardTitle'
/* R68（第 2 / 3 条）：柱色分档与右上角图例同源，且「目标 ≤ 0 视为实际大于目标」。 */
import { resolveBarAchievementRate, resolveBarToneForRow } from '@/chart/centralBarTone'
/* R68（第 4 条）：项目参数信息自动缓慢向下滚动 + 悬浮暂停。 */
import { useAutoScrollTable } from '@/composables/useAutoScrollTable'
import { buildDashboardQuery } from '@/api/dashboardQuery'
import { applyDashboardSourceUpdatedAt, useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'

interface LineAchievement {
  lineCode: string
  project?: string
  target: number
  actual: number
  rate: number
}

interface ProjectParam {
  project: string
  lineCount: number
  uph: number
}

interface LineInfo {
  line: string
  fpyTarget: string
  fpy: string
  pyTarget: string
  py: string
}

interface ProductionTableRow {
  lineCode: string
  shift: string
  project: string
  plannedQty?: number
  currentTarget?: number
  currentInput?: number
  currentOutput?: number
  achievementRate?: number
  py?: number
  fpy?: number
  defectCount?: number
  sevenDayDefectWip?: number
  /** 制程段编码 / 名称，仅用于「点击柱状图跳转线体看板」解析目标路由。 */
  processSection?: string
  processSectionName?: string
  /** 线体看板路由解析用的车间/班次日；与线体看板同源。 */
  segcode?: string
  shiftDay?: number
  hasData?: boolean
}

interface KpiSummary {
  planTarget: number
  totalInput: number
  totalOutput: number
  inputDifference: number
  outputDifference: number
  achievementRate: number
  lineCount: number
}

interface RawProductionTableRow extends Partial<ProductionTableRow> {
  outputCounts?: unknown
  inputCounts?: unknown
  totalInput?: unknown
  totalOutput?: unknown
  hourTarget?: unknown
  planQty?: unknown
  linePy?: unknown
  lineFpy?: unknown
  ngQty?: unknown
  wip7Qty?: unknown
  defectRecords?: unknown
  repairCompletedRecords?: unknown
}

const props = withDefaults(
  defineProps<{
    previewQuery?: Record<string, string>
  }>(),
  {
    previewQuery: () => ({}),
  },
)

const route = useRoute()
const router = useRouter()
const customer = computed(() => {
  const value = props.previewQuery.customer ?? route.query.customer
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '')
})
const isFeaturedCustomer = computed(() => customer.value === '示例客户')
const selectedWorkshop = computed(() => {
  const value = props.previewQuery.workshop ?? route.query.workshop
  const workshop = Array.isArray(value) ? (value[0] ?? '') : value
  return String(workshop ?? '').trim()
})
const dashboardTitle = computed(() =>
  resolveCentralControlBoardTitle({
    // 权威值＝车间 discovery 的 `paramCode`（也是车间下拉的展示值）；直连页面时 discovery 可能还没就绪，
    // 那时回落到 query 原值（Portal 传的就是 paramCode），两者同值。
    workshopParamCode: selectedWorkshopDiscovery.value?.paramCode,
    workshopValue: selectedWorkshop.value,
    fallback: '中控生产达成看板',
  }),
)
const dataLoadedAt = ref<string | null>(null)

const tableThresholds = {
  achievementRate: 90,
  py: 90,
  fpy: 90,
  defectCount: 10,
  sevenDayDefectWip: 50,
} as const

const CHART_BRIGHT_TEXT = '#eef7ff'
/**
 * R61（0928 第 2 条「各个图或表内的字体要统一」）：图内字号/字族收口到
 * `src/chart/chartTypography.ts` 的单一令牌。
 *
 * 改前本文件是「15 / 14 / 16 + `size + 4`」的混档写法：同一张图里轴标签 15、
 * 纵轴刻度 14、tooltip 15、空态提示 17 各不相同，正是本条要修的问题。
 *
 * ⚠️ 刻意**不**保留 `chartFontSize(n)`：留一个忽略入参的函数只会让下一个人继续按元素分档。
 * ⚠️ 本文件共 8 处引用 `CHART_TEXT_FONT_SIZE`（轴标签 / 纵轴刻度 / 图例 / tooltip /
 *   柱顶数值 / 空态提示），改字号只改 `chartTypography.ts`。
 */

const toFiniteNumber = (value: unknown, fallback = 0) => {
  const numberValue =
    typeof value === 'number'
      ? value
      : Number(
          String(value ?? '')
            .replace('%', '')
            .trim(),
        )
  return Number.isFinite(numberValue) ? numberValue : fallback
}

/**
 * KBN-03 新增指标必须由已确认的后端合同提供；缺字段不能显示为 0 或 100%。
 */
const toOptionalFiniteNumber = (value: unknown): number | undefined => {
  if (value === null || value === undefined || String(value).trim() === '') return undefined
  const numberValue = toFiniteNumber(value, Number.NaN)
  return Number.isFinite(numberValue) ? numberValue : undefined
}

// API 模式及 WebSocket 模式都必须从受确认的后端 payload 开始，禁止短暂展示设计稿样例。
const lineAchievementData = ref<LineAchievement[]>([])
const projectParamsData = ref<ProjectParam[]>([])

/**
 * R45-2：项目参数表固定展示 5 行（原型表格高度）。
 *
 * 后端只下发已有项目的 UPH 时，仍要把整张表画满：不足部分补 `null` 占位行，
 * 空行只留表格框线、不写任何 0/—，避免让操作员把「无数据」误读成「值为 0」。
 *
 * ⚠️ R61（0928 第 1 条「项目参数信息（固定展示 5 行主体数据，保持现状）超出 5 条，
 *   要有自动滚动条」）修掉了这里的**静默截断**：改前 `projectParamRows` 取的是
 *   `visibleProjectParams`（= `projectParamsData.value.slice(0, 5)`），第 6 条及以后的项目
 *   **从不渲染**（既没滚动条、也没任何提示 —— 静默丢数据）。
 *   实测改前：shell `clientHeight === scrollHeight === 356`、`overflow-y: hidden`，
 *   根本没有滚动分支。现在改为「全部下发、视口只显 5 行、超出可滚动」，与 HMI 侧 R60 同源。
 */
const PROJECT_PARAM_ROW_COUNT = 5
/**
 * 视口容纳的**行档数** = 1 行表头 + 5 行正文 = 6。
 *
 * ⚠️ 它与 `PROJECT_PARAM_ROW_COUNT`（5）是**两条不同口径**，不要合并：
 *   · `PROJECT_PARAM_ROW_COUNT` = 至少补到 5 行正文（空数据也画满，R45-2 / R58-⑤）；
 *   · `PROJECT_TABLE_VISIBLE_STRIDES` = 容器高 = 行高 × 6 + 1px（含表头）。
 *     TS 侧只在此声明；模板以 `data-visible-strides` 输出供验收脚本断言，
 *     CSS 侧同值声明在 `.project-param-panel` 的 `--project-table-visible-strides`。
 */
const PROJECT_TABLE_VISIBLE_STRIDES = 6
const projectParamRows = computed<Array<ProjectParam | null>>(() => {
  const rows: Array<ProjectParam | null> = projectParamsData.value.slice()
    // 仅显示可见行
  // while (rows.length < PROJECT_PARAM_ROW_COUNT) rows.push(null)
  return rows
})
/** 项目数 > 5 时容器可滚动（与 HMI 侧 `projectTableScrollable` 同口径）。 */
const projectTableScrollable = computed(() => projectParamsData.value.length > PROJECT_PARAM_ROW_COUNT)

/**
 * R68（第 4 条）：项目参数信息**自动缓慢向下滚动**，鼠标悬浮暂停。
 *
 * 容器不可滚（真实后端常见 3~5 条项目）时 composable 自门控、什么都不做，
 * 所以这里只管传容器 ref。速度 12px/s ≈ 55px 行高 4.6s 一行（「缓慢」）。
 */
const projectTableViewportRef = useTemplateRef<HTMLElement>('projectTableViewportRef')
/* ⚠️ 滚动目标是**正文视口**（`.project-param-table-viewport`），不是外层 shell。 */
useAutoScrollTable({ container: projectTableViewportRef, speedPxPerSecond: 12 })

const lineInfoData = ref<LineInfo[]>([])

const normalizeProductionRow = (row: RawProductionTableRow): ProductionTableRow => {
  return {
    lineCode: String(row.lineCode ?? '').trim(),
    shift: String(row.shift ?? '').trim(),
    project: String(row.project ?? '').trim(),
    plannedQty: toOptionalFiniteNumber(row.plannedQty ?? row.planQty),
    currentTarget: toOptionalFiniteNumber(row.currentTarget ?? row.hourTarget),
    currentInput: toOptionalFiniteNumber(row.currentInput ?? row.totalInput ?? row.inputCounts),
    currentOutput: toOptionalFiniteNumber(row.currentOutput ?? row.totalOutput ?? row.outputCounts),
    achievementRate: toOptionalFiniteNumber(row.achievementRate),
    py: toOptionalFiniteNumber(row.py ?? row.linePy),
    fpy: toOptionalFiniteNumber(row.fpy ?? row.lineFpy),
    defectCount: toOptionalFiniteNumber(row.defectCount ?? row.ngQty),
    sevenDayDefectWip: toOptionalFiniteNumber(row.sevenDayDefectWip ?? row.wip7Qty),
    processSection: String(row.processSection ?? '').trim() || undefined,
    processSectionName: String(row.processSectionName ?? '').trim() || undefined,
    segcode: String(row.segcode ?? '').trim() || undefined,
    shiftDay: toOptionalFiniteNumber(row.shiftDay),
    hasData: typeof row.hasData === 'boolean' ? row.hasData : undefined,
  }
}

// 收到中控真实快照前保持空态，不能把设计稿样例当作业务数据。
const productionRowsData = ref<ProductionTableRow[]>([])
const remoteKpiData = ref<Partial<KpiSummary>>({})

const kpiData = computed<Partial<KpiSummary>>(() => {
  return deriveCentralControlKpis(productionRowsData.value, remoteKpiData.value)
})

// Mock 数据通过与真实接口相同的快照链路加载；只有旧的非 API、非 Mock 场景继续使用 WebSocket。
const apiMode = isDashboardApiMode()
const apiSnapshot = useDashboardSnapshot(
  (refreshOptions) => fetchCentralControlSnapshot(buildDashboardQuery(route.query, props.previewQuery), refreshOptions),
  {
    enabled: apiMode,
    getSourceUpdatedAt: (data) => data.sourceUpdatedAt,
  },
)
const apiDisplay = useDashboardSnapshotDisplay(apiSnapshot, {
  enabled: apiMode,
  hasRows: () => (apiSnapshot.data.value?.productionRows?.length ?? 0) > 0,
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
  lineAchievementData.value = []
  projectParamsData.value = []
  lineInfoData.value = []
  productionRowsData.value = []
}

watch(apiSnapshot.data, (data) => {
  if (!data) return
  applyDashboardSourceUpdatedAt(dataLoadedAt, data.sourceUpdatedAt)
  lineAchievementData.value = data.lineAchievement
  projectParamsData.value = data.projectParams
  lineInfoData.value = data.lineInfo
  remoteKpiData.value = data.kpis ?? {}
  productionRowsData.value = data.productionRows?.map(normalizeProductionRow) ?? []
})

/**
 * 图上「达成率」——R67（第 2 条）口径：**一律取图上画出来的那两个数**（柱=actual、白线=target）。
 *
 * R68 沿用同一口径（用户本轮 #2「柱状图颜色规则与标签保持一致」+ #3「累计目标值为 0 属于实际大于目标」
 * 都是按「实际 vs 目标」在说话），所以这里不再优先读后端 `achievementRate`：
 * 那个字段按 **UPH × 已生产工时** 算，分母与白线的 `currentTarget` 不是同一个数，
 * 实测会出现「柱子比目标线矮、颜色却是≥100% 那种」。
 *
 * ⚠️ 底部明细表的「达成率」列与 KPI 卡仍是**后端**那个字段（同屏两个口径同时存在）——
 *    这是本轮有意保留的取舍，理由与待裁定记录见 `docs/r68-central-2boards-20260929.md`。
 */
const chartRateOf = (item: LineAchievement): number | null =>
  toFiniteNumber(item.target) > 0
    ? resolveBarAchievementRate({ actual: item.actual, target: item.target, fallbackRate: item.rate })
    : null

/** 柱色分档（R68 #2 / #3）：与右上角图例同一套规则，目标 ≤ 0 归 success。 */
const barToneOf = (item: LineAchievement) =>
  resolveBarToneForRow({ actual: item.actual, target: item.target, fallbackRate: item.rate })

const formatInteger = (value: number | undefined) =>
  value === undefined ? '—' : Math.round(toFiniteNumber(value)).toLocaleString('en-US')
const formatPercent = (value: number | undefined) =>
  value === undefined ? '—' : `${toFiniteNumber(value).toFixed(0)}%`
const formatProductionInteger = (value: number | undefined) =>
  value === 0 ? '' : formatInteger(value)
/**
 * 明细表 达成率/PY/FPY 与线体看板同一显示精度（`formatPercent`：<100 两位、≥100 一位）；
 * 0 不再留空，避免线体显示 0.00% 时中控看起来像缺数据。
 */
const formatProductionPercent = (value: number | undefined) => {
  const numeric = value === undefined ? null : toFiniteNumber(value)
  return numeric === null ? '—' : `${numeric.toFixed(numeric >= 100 ? 1 : 2)}%`
}

/**
 * R45-4：当前投入与当前产出都为空值（`0` 或后端未下发）的线体，明细表整行不显示。
 *
 * 只以这两个字段判定，不看计划数量/当前目标：有计划、还没开工的线体仍然要留在表里。
 * KPI 汇总与柱状图仍用未过滤的 `productionRowsData`，本过滤只作用于明细表展示。
 */
const visibleProductionRows = computed(() =>
  productionRowsData.value.filter((row) => Boolean(row.currentInput) || Boolean(row.currentOutput)),
)

/**
 * 线体看板同源指标（2026-10-26 用户口径）：中控-通用取线体-通用。
 *
 * 只在 API 模式、且已解析出对应线体看板路由时覆盖；解析/预热失败保留中控原值，
 * 不回退到另一套口径冒充一致。
 */
const lineBoardMetrics = ref<Record<string, CentralLineBoardMetric>>({})
const centralLineBoardMetricKey = (row: Pick<ProductionTableRow, 'lineCode' | 'shiftDay'>): string =>
  `${row.lineCode}|${row.shiftDay ?? ''}`
const alignedProductionRows = computed(() =>
  visibleProductionRows.value.map((row) =>
    applyCentralLineBoardMetric(row, lineBoardMetrics.value[centralLineBoardMetricKey(row)]),
  ),
)

/**
 * R45-4 / R58-④（0927 用户口径「少于 8 条也将空白表格列出展示出来」）：明细表固定 8 行。
 * 数据行在前，不足 8 条在尾部补空白行；空行逐列渲染 `<td>`（不是 colspan），
 * 保证列线与列宽与数据行完全一致。空行同时被 `useDetailTableRowSnap` 的行选择器排除。
 */
const PRODUCTION_DETAIL_ROW_COUNT = 8
const PRODUCTION_DETAIL_COLUMN_COUNT = 13
const PRODUCTION_DETAIL_PAD_COLUMNS = Array.from(
  { length: PRODUCTION_DETAIL_COLUMN_COUNT },
  (_unused, index) => index,
)
const productionDetailRows = computed<Array<ProductionTableRow | null>>(() => {
  const rows: Array<ProductionTableRow | null> = [...alignedProductionRows.value]
  while (rows.length < PRODUCTION_DETAIL_ROW_COUNT) rows.push(null)
  return rows
})

/**
 * 中控看板的「机型」等价于项目（后端 TBLITEM.MAT_PROJECT），没有独立机型字段。
 * 原型中未投产的线体在柱状图下方第二行显示「未生产」而不是留空，表格保持同一口径。
 */
const PRODUCTION_IDLE_LABEL = '未生产'
const resolveProjectLabel = (project: string | undefined): string =>
  String(project ?? '').trim() || PRODUCTION_IDLE_LABEL
const isAchievementAlert = (row: ProductionTableRow) =>
  row.achievementRate !== undefined && row.achievementRate < tableThresholds.achievementRate
const isPyAlert = (row: ProductionTableRow) => row.py !== undefined && row.py < tableThresholds.py
const isFpyAlert = (row: ProductionTableRow) => row.fpy !== undefined && row.fpy < tableThresholds.fpy
const isDefectAlert = (row: ProductionTableRow) =>
  row.defectCount !== undefined && row.defectCount >= tableThresholds.defectCount
const isWipAlert = (row: ProductionTableRow) =>
  row.sevenDayDefectWip !== undefined && row.sevenDayDefectWip >= tableThresholds.sevenDayDefectWip

const lineChartRowGroups = computed(() => {
  const rows = lineAchievementData.value
  if (rows.length <= 1) return [rows]

  const splitIndex = Math.ceil(rows.length / 2)
  return [rows.slice(0, splitIndex), rows.slice(splitIndex)]
})

const hasSecondLineChartRow = computed(() => lineChartRowGroups.value.length > 1)

/**
 * 线体越少，单柱越宽；设置局部最大宽度，避免 business-dark 的 18px 默认上限覆盖自适应结果。
 *
 * R45-1 要求柱宽放大 1 倍：上下限与基准值同时 ×2（64→128 / 18→36 / 120→240），
 * 柱宽仍随每行线体数按同一反比曲线收窄，1 条线与 20 条线都不会挤占相邻槽位。
 */
const resolveAdaptiveLineBarWidth = (rowCount: number) =>
  Math.round(Math.min(128, Math.max(36, 240 / Math.sqrt(Math.max(rowCount, 1)))))

/** R59：「累计目标」标识线的笔高（宽度与柱体同宽，见 `createLineTargetActualOption`）。 */
const TARGET_MARKER_HEIGHT = 3

/**
 * 「各线体累计实时达成情况」的三档颜色表 —— **柱体与右上角图例的唯一真值**（R68 #2）。
 *
 * 用户 2026-09-29 口径：
 * > 「右上角值标签颜色与实际颜色不匹配……柱状图颜色规则与标签保持一致，
 * > 实际≥100%、实际 90-100 是两个颜色一个蓝色一个绿色，实际≤90 是红色」
 *
 * 改前图例项的颜色是 `primaryLight`(#02D7E9) / `accent`(#02D7E9，**与上一档完全同色**) / `warning`(#FFB21A 橙)，
 * 而柱体分别是「青→蓝渐变 / 橙渐变 / 红渐变」—— 于是「90%~100%」这一档的图例与柱体彻底不是一回事。
 *
 * 取值依据：从原型 `central-general.jpg`（3840×1907）**逐像素采样**得到图例色块真实值：
 *   · 实际≥100% → `#02D7E9`（青蓝，= `chartColors.primaryLight`）
 *   · 90%~100% → `#75DEB3`（薄荷绿）
 *   · 实际≤90% → `#EA4330`（红）
 * 柱体仍用原型那种**同色系渐变**（原型柱体实测：青蓝 #03c1db → 深蓝 #0b61ae；红 #e07062 → #9c4041），
 * 而**图例色块取渐变起点色** —— 这正是原型自己的做法（图例 `#02D7E9` 就是柱体渐变顶部那个色）。
 *
 * ⚠️ 不要再把图例与柱体分成两处各写一种颜色：R55（HMI 侧）与 R68（通用侧）两次修的都是同一个病。
 * ⚠️ 绿档改了色（原为橙 `#FFB21A`）——有意为之：用户明说「实际 90-100」是**绿色**。
 */
const CENTRAL_BAR_BAND_COLORS: Record<
  'success' | 'warning' | 'danger',
  { bar: readonly [string, string]; legend: string }
> = {
  /* 实际≥100% —— 蓝（图例 = 渐变起点）。 */
  success: { bar: [chartColors.primaryLight, chartColors.primary], legend: chartColors.primaryLight },
  /* 90%~100% —— 绿（原型采样 #75DEB3，渐变到深一点的绿）。 */
  warning: { bar: ['#75DEB3', '#2F9E72'], legend: '#75DEB3' },
  /* 实际≤90% —— 红。 */
  danger: { bar: [chartColors.danger, '#C43026'], legend: chartColors.danger },
}

/**
 * Use the current chart values themselves to determine the Y-axis ceiling.
 * A small, data-relative headroom keeps top labels visible without the overly
 * broad generic 1/2/5 rounding that made active values look compressed.
 */
const resolveDataDrivenAxisMaximum = (values: readonly number[]): number => {
  const peak = values.reduce((maximum, value) => Math.max(maximum, toFiniteNumber(value)), 0)
  if (peak <= 0) return 1

  const paddedPeak = peak * 1.08
  const magnitude = 10 ** Math.floor(Math.log10(paddedPeak))
  const tick = Math.max(1, magnitude / 10)
  return Math.ceil(paddedPeak / tick) * tick
}

const createLineTargetActualOption = (rows: LineAchievement[], showLegend: boolean): EChartsOption => {
  const axisMaximum = resolveDataDrivenAxisMaximum(rows.flatMap((item) => [item.target, item.actual]))
  const barWidth = resolveAdaptiveLineBarWidth(rows.length)
  // R59（用户口径）：「累计目标」标记的宽度不再走 40px / ×0.7 的“默认宽度”公式，
  // 而是与「实际达成」柱体**同宽**，与已过审的 HMI-中控（packaging_production 的
  // `createTargetMarkerSeries` 取 `LINE_BAR_WIDTH`）保持同一契约，两块看板不再各写一套宽度口径。
  //
  // 为什么声明宽度 == 渲染宽度：ECharts 对显式 `barWidth` 取 `min(barWidth, 类别带宽)`
  // （`layout/barGrid.js` → `Math.min(columnsOnAxis.remainedWidth, barWidth)`）。
  // 本看板是 2560×1440 固定设计画布（ScreenLayout 只做 transform 缩放，不改逻辑宽度），
  // 线体图绘图区逻辑宽实测 ≈1690px（5 类目 × 带宽 337.94），`resolveAdaptiveLineBarWidth` 落在 36~128px：
  //   · `240/√n ≤ 1690/n` ⇔ `√n ≤ 1690/240` ⇒ n ≤ 49（自适应支）
  //   · `36 ≤ 1690/n` ⇔ n ≤ 46（下限支，更紧）
  // 故单图行数 ≤ 46 时恒有 barWidth ≤ 带宽；n ≥ 47 时带宽才降到 35.95px、低于 36px 下限，
  // 那时柱体会被收窄而标记仍是 36px —— 届时应改为按实测带宽取宽，而不是回退到硬编码系数。
  // ⚠️ 上限跟着绘图区宽度走：1690px 是本看板实测值，若绘图区窄到 1656px 以下，上限降为 45（以此类推）。
  const targetMarkerWidth = barWidth

  // 目标标记与其他柱体共用同一 category 槽位：逐项 symbolSize 而不是过滤数组。
  // 目标为 0 / 无效（未生产）的线体不画标识线，否则会在 X 轴基线上留下一条白色横线
  // （HMI-中控 `createTargetMarkerSeries` 早就过滤了这类行，这里只是对齐同一口径）。
  // ⚠️ 不能用 `filter()`：scatter 的 dataIndex 会与 `rows` 错位，
  // `openLineDashboard` 按 `params.dataIndex` 取 `rows` → 点击柱体会跳到另一条线体。
  const targetMarkerData = rows.map((item) => {
    const target = toFiniteNumber(item.target)
    return {
      value: [item.lineCode, target],
      symbolSize: target > 0 ? [targetMarkerWidth, TARGET_MARKER_HEIGHT] : [0, 0],
    }
  })
  // 目标标记与实际柱共用一个 category 槽位，按项着色而不是拆成多个状态 bar series。
  // R68（#2 / #3）：分档规则与右上角图例**同一套**（`resolveBarToneForRow`），颜色取下面那张表。
  const actualBarData = rows.map((item) => {
    const [startColor, endColor] = CENTRAL_BAR_BAND_COLORS[barToneOf(item)].bar
    return {
      value: item.actual,
      itemStyle: {
        color: createLinearGradient(startColor, endColor),
        borderRadius: [3, 3, 0, 0],
      },
    }
  })
  // R68（#1）：值标签**单独一层**（`z=6` > 目标标记的 `z=5`），锚点取 `max(实际, 累计目标)`，
  // 所以「值标签与累计目标重叠」时值标签一定在上、且压在目标线上方。详见常量注释。
  const valueLabelData = rows.map((item) => ({
    value: [item.lineCode, Math.max(toFiniteNumber(item.actual), toFiniteNumber(item.target))],
    /* 标签文字要显示的是**实际值**，不是锚点值（锚点可能被目标抬高）。
       ECharts 会把整个 data 项透传给 formatter 的 `params.data`，所以自定义字段能读回来。 */
    labelValue: toFiniteNumber(item.actual),
  }))

  return {
    backgroundColor: 'transparent',
    animationDuration: 320,
    animationDurationUpdate: 260,
    animationEasing: 'cubicOut',
    animationEasingUpdate: 'cubicOut',
    /* R61（第 2 条）：option 根 `textStyle` 的默认字号来自共享预设（12px），本看板显式覆盖为图内统一值。 */
    textStyle: { fontSize: CHART_TEXT_FONT_SIZE },
    tooltip: {
      trigger: 'axis',
      confine: true,
      appendToBody: false,
      backgroundColor: chartRgba.tooltipBg,
      borderColor: chartRgba.tooltipBorder,
      borderWidth: 1,
      textStyle: { color: chartColors.textPrimary, fontSize: CHART_TEXT_FONT_SIZE },
      /*
       * R68（#1）：必须用自定义 formatter —— 新增的「值标签」层是个 scatter，
       * 它的 y 值是 `max(实际, 目标)`，默认 tooltip 会多出一行「值标签: 1470」，与柱值混淆。
       * 这里改成与「中控看板-HMI」同一形状的文本，并顺带把「达成率」按本轮口径（实际/目标）显示。
       * 目标 ≤ 0 时图上没有目标线，达成率显示 `—`（不把后端那个分母不同的值拿出来误导人）。
       */
      formatter: (params: unknown) => {
        const items = Array.isArray(params) ? params : [params]
        const index = Number((items[0] as { dataIndex?: number })?.dataIndex ?? 0)
        const row = rows[index]
        if (!row) return ''
        const rate = chartRateOf(row)
        return `${row.lineCode}<br/>累计目标：${toFiniteNumber(row.target)}<br/>实际达成：${toFiniteNumber(row.actual)}<br/>达成率：${rate === null ? '—' : `${rate.toFixed(1)}%`}`
      },
    },
    legend: showLegend
      ? {
          top: 2,
          right: 10,
          itemWidth: 11,
          itemHeight: 8,
          itemGap: 16,
          selectedMode: false,
          textStyle: {
            color: CHART_BRIGHT_TEXT,
            fontFamily: CHART_FONT_FAMILY,
            fontSize: CHART_TEXT_FONT_SIZE,
          },
          /* R61（第 2 条）：`selectorLabel` 来自共享预设的 `createScrollableLegend`（12px），
             本看板显式覆盖，否则「图内字号统一为 18」这条不变量不成立。 */
          selectorLabel: { fontSize: CHART_TEXT_FONT_SIZE },
          // 图例项仅用于说明颜色，不再用空的 bar series 占用柱体分组槽位。
          data: [
            { name: '累计目标', icon: 'rect', itemStyle: { color: chartColors.white } },
            /* R68（#2）：图例色块取**柱体同一张表**的颜色（= 渐变起点色），不再另写一个色值 ——
               改前这里 `90%~100%` 用的是 `accent`(#02D7E9，与上一档完全同色)、`实际≤90%` 是 `warning`(#FFB21A 橙)，
               与柱体（橙渐变 / 红渐变）完全对不上。 */
            { name: '实际≥100%', icon: 'rect', itemStyle: { color: CENTRAL_BAR_BAND_COLORS.success.legend } },
            { name: '90%~100%', icon: 'rect', itemStyle: { color: CENTRAL_BAR_BAND_COLORS.warning.legend } },
            { name: '实际≤90%', icon: 'rect', itemStyle: { color: CENTRAL_BAR_BAND_COLORS.danger.legend } },
          ],
        }
      : {
          show: false,
          /* R61（第 2 条）：即使不显示，共享预设仍会把 legend 的 12px 默认值合并进来
             （实测 chart2 的 `legend.textStyle.fontSize` 与 `selectorLabel.fontSize` 都是 12）。
             这里显式覆盖，让「图内所有 fontSize 均为 18」成为可断言的不变量。 */
          textStyle: { fontSize: CHART_TEXT_FONT_SIZE },
          selectorLabel: { fontSize: CHART_TEXT_FONT_SIZE },
        },
    grid: {
      top: showLegend ? 46 : 20,
      right: 22,
      // containLabel 已额外让出两行横轴标签的高度，这里只保留标签下方的间距。
      bottom: 12,
      left: 48,
      containLabel: true,
    },
    xAxis: {
      type: 'category',
      data: rows.map((item) => item.lineCode),
      boundaryGap: true,
      axisTick: { show: false },
      axisLine: { lineStyle: { color: chartRgba.axisLine } },
      axisLabel: {
        color: CHART_BRIGHT_TEXT,
        fontFamily: CHART_FONT_FAMILY,
        fontSize: CHART_TEXT_FONT_SIZE,
    /* R67（第 2 条）：字号 18 → 21（= `--cc-font-body`，与最下方明细表表头同档）。
       两行类目标签（线体号 + 机型）的行高按 1.24× 跟随字号：21 → 26。
       改前 18 配 22（1.22×）—— 行高不跟着走会让两行贴在一起（R61 已踩过一次）。 */
        lineHeight: 26,
        interval: 0,
        // 覆盖 business-dark 的自动避让，避免密集线体的线体号和项目名被整组隐藏。
        hideOverlap: false,
        formatter: (_value: string | number, index: number) => {
          const row = rows[index]
          if (!row) return ''
          return `${row.lineCode}\n${resolveProjectLabel(row.project)}`
        },
      },
    },
    yAxis: {
      type: 'value',
      min: 0,
      max: axisMaximum,
      splitNumber: 5,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: {
        color: CHART_BRIGHT_TEXT,
        fontFamily: CHART_FONT_FAMILY,
        fontSize: CHART_TEXT_FONT_SIZE,
      },
      splitLine: { lineStyle: { color: chartRgba.splitLine, type: 'dashed' } },
    },
    series: [
      {
        name: '累计目标',
        type: 'scatter',
        data: targetMarkerData,
        symbol: 'rect',
        symbolSize: [targetMarkerWidth, TARGET_MARKER_HEIGHT],
        z: 5,
        itemStyle: { color: chartColors.white },
      },
      {
        name: '实际达成',
        type: 'bar',
        data: actualBarData,
        barWidth,
        barMaxWidth: barWidth,
        z: 3,
      },
      /*
       * R68（#1）：值标签单独一层（`z: 6` > 目标标记的 5 > 柱体的 3）。
       *
       * 用户口径：「当柱状图值标签与累计目标出现重叠时，值标签显示优先级高于累计目标，值标签置于上方」。
       * 改前标签挂在柱体系列上（`z=3`）—— 目标标记（`z=5`，与柱等宽的 3px 白条）会**压在数值上**，
       * R59 当年只加了 `textShadow` 缓解，没解决层序。
       *
       * 两件事一起做才成立：
       *   ① **层序**：标签必须在标记之上（本系列 `z=6`）；
       *   ② **位置**：锚点取 `max(实际, 累计目标)` + `position: 'top'` —— 目标高于柱顶时，
       *      标签会整体抬到目标线之上，而不是正好坐在白条上。
       * 文字仍显示**实际值**（见 `valueLabelData` 的 `labelValue`）。
       *
       * ⚠️ **不能用 `symbol: 'none'` / `symbolSize: 0`**：ECharts 会把整个图形元素当不存在，
       *    **连标签一起不画**（实测：改完之后柱子上一个数字都没有）。用 `silent` 代替 `symbol:'none'`：
       *    1px 的方点 + 透明填充，看不见但不影响标签渲染，也不抢鼠标事件（柱体双击跳转不受影响）。
       */
      {
        name: '值标签',
        type: 'scatter',
        data: valueLabelData,
        symbol: 'rect',
        symbolSize: [1, 1],
        itemStyle: { color: 'transparent' },
        z: 6,
        silent: true,
        label: {
          show: true,
          position: 'top',
          distance: 5,
          color: CHART_BRIGHT_TEXT,
          fontFamily: CHART_FONT_FAMILY,
          fontSize: CHART_TEXT_FONT_SIZE,
          textShadowColor: 'rgba(4, 14, 32, 0.92)',
          textShadowBlur: 3,
          formatter: (params: unknown) => {
            const item = params as { data?: { labelValue?: number } }
            const value = item?.data?.labelValue
            return Number.isFinite(value) ? String(value) : ''
          },
        },
      },
      // 仅在上行添加状态图例占位 series；使用空 line，避免参与 bar 分组布局。
      ...(showLegend
        ? [
            {
              name: '实际≥100%',
              type: 'line' as const,
              data: [],
              silent: true,
              showSymbol: false,
              lineStyle: { color: 'transparent', width: 0 },
              itemStyle: { color: chartColors.primaryLight },
            },
            {
              name: '90%~100%',
              type: 'line' as const,
              data: [],
              silent: true,
              showSymbol: false,
              lineStyle: { color: 'transparent', width: 0 },
              itemStyle: { color: chartColors.accent },
            },
            {
              name: '实际≤90%',
              type: 'line' as const,
              data: [],
              silent: true,
              showSymbol: false,
              lineStyle: { color: 'transparent', width: 0 },
              itemStyle: { color: chartColors.warning },
            },
          ]
        : []),
    ],
    ...(rows.length === 0
      ? {
          graphic: {
            type: 'text',
            left: 'center',
            top: 'middle',
            style: {
              text: '暂无线体达成数据',
              fill: CHART_BRIGHT_TEXT,
              font: `${CHART_TEXT_FONT_SIZE}px ${CHART_FONT_FAMILY}`,
            },
          },
        }
      : {}),
  }
}

const upperLineTargetActualOption = computed<EChartsOption>(() =>
  createLineTargetActualOption(lineChartRowGroups.value[0] ?? [], true),
)
const lowerLineTargetActualOption = computed<EChartsOption>(() =>
  createLineTargetActualOption(lineChartRowGroups.value[1] ?? [], false),
)

const annualSummaryOption = computed<EChartsOption>(() => {
  const target = lineAchievementData.value.reduce((sum, item) => sum + toFiniteNumber(item.target), 0)
  const actual = lineAchievementData.value.reduce((sum, item) => sum + toFiniteNumber(item.actual), 0)
  const summaryPeak = Math.max(target, actual, 0)
  const axisMaximum = resolveDataDrivenAxisMaximum([summaryPeak])

  return {
    backgroundColor: 'transparent',
    /* R61（第 2 条）：同上，覆盖共享预设的 12px 根默认。 */
    textStyle: { fontSize: CHART_TEXT_FONT_SIZE },
    animationDuration: 320,
    animationDurationUpdate: 260,
    animationEasing: 'cubicOut',
    animationEasingUpdate: 'cubicOut',
    tooltip: {
      trigger: 'axis',
      confine: true,
      appendToBody: false,
      backgroundColor: chartRgba.tooltipBg,
      borderColor: chartRgba.tooltipBorder,
      borderWidth: 1,
      textStyle: { color: chartColors.textPrimary, fontSize: CHART_TEXT_FONT_SIZE },
      formatter: (params) => {
        const items = Array.isArray(params) ? params : [params]
        const item = items[0]
        return item ? `${item.name ?? ''}<br/>${formatInteger(toFiniteNumber(item.value))}` : ''
      },
    },
    grid: {
      top: 16,
      right: 14,
      bottom: 10,
      left: 42,
      containLabel: true,
    },
    xAxis: {
      type: 'category',
      data: ['累计目标', '累计实际'],
      axisTick: { show: false },
      axisLine: { lineStyle: { color: chartRgba.axisLine } },
      axisLabel: {
        color: CHART_BRIGHT_TEXT,
        fontFamily: CHART_FONT_FAMILY,
        fontSize: CHART_TEXT_FONT_SIZE,
        interval: 0,
      },
    },
    yAxis: {
      type: 'value',
      min: 0,
      max: axisMaximum,
      splitNumber: 5,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: {
        color: CHART_BRIGHT_TEXT,
        fontFamily: CHART_FONT_FAMILY,
        fontSize: CHART_TEXT_FONT_SIZE,
      },
      splitLine: { lineStyle: { color: chartRgba.splitLine, type: 'dashed' } },
    },
    series: [
      {
        name: '当前车间汇总',
        type: 'bar',
        data: [
          {
            value: target,
            itemStyle: {
              color: createLinearGradient(chartColors.primaryLight, chartColors.primary),
              borderRadius: [3, 3, 0, 0],
            },
          },
          {
            value: actual,
            itemStyle: {
              color: createLinearGradient(chartColors.warning, '#D98000'),
              borderRadius: [3, 3, 0, 0],
            },
          },
        ],
        barWidth: 136,
        barMaxWidth: 136,
        z: 3,
        label: {
          show: true,
          position: 'top',
          distance: 5,
          color: CHART_BRIGHT_TEXT,
          fontFamily: CHART_FONT_FAMILY,
          fontSize: CHART_TEXT_FONT_SIZE,
          formatter: '{c}',
        },
      },
    ],
  }
})

/**
 * #23 单击 / R46 双击线体柱状图，进入该线体的**通用线体看板**。
 *
 * `BaseChart` 只暴露 `getInstance()`，没有点击事件出口，因此在宿主组件上按实例绑定
 * ECharts 原生 `click` / `dblclick`，并在 `lineChartRowGroups` 变化时先解绑再绑定
 * （选项重算会换掉行集合）。两个手势目标一致（`smt-production` 即「通用-线体看板」，
 * 见 Portal 的 `smt_production_achievement` 入口），因此单击保留、双击新增，
 * 双击时浏览器先派发的那次 click 已经完成同目标跳转，第二次派发不再产生新导航。
 */
type LineChartHandle = { getInstance?: () => ECharts | null }
type LineChartGestureHandlers = {
  click: (params: unknown) => void
  dblclick: (params: unknown) => void
}

const upperLineChartRef = ref<unknown>(null)
const lowerLineChartRef = ref<unknown>(null)
const lineChartGestureHandlers = new WeakMap<object, LineChartGestureHandlers>()
const lineChartHostCleanups = new Map<ECharts, () => void>()

const chartInstanceOf = (target: unknown): ECharts | null => {
  if (!target || typeof target !== 'object') return null
  const handle = target as LineChartHandle
  return typeof handle.getInstance === 'function' ? handle.getInstance() : null
}

/**
 * 中控快照下发的是后端制程段（编码 `0` / 名称 `贴片`），线体看板用的是 Portal 侧制程段键（`SMT`）。
 * 反向索引直接取自 `SMT_PROCESS_BACKEND_ROUTE_MAP`，不另起一份对照表；
 * 无法识别的取值原样返回，由 `resolveSmtDashboardRouteContext` 兜底（解析失败则不跳转）。
 */
const SMT_PROCESS_SECTION_BY_BACKEND_TOKEN: Record<string, string> = (() => {
  const index: Record<string, string> = {}
  for (const [processSection, backend] of Object.entries(SMT_PROCESS_BACKEND_ROUTE_MAP)) {
    for (const token of [backend.processName, backend.processCode]) {
      if (token && !(token in index)) index[token] = processSection
    }
  }
  return index
})()

const normalizeLineProcessSection = (value: string): string => {
  const token = String(value ?? '').trim()
  if (!token) return ''
  return SMT_PROCESS_SECTION_BY_BACKEND_TOKEN[token] ?? token
}

/** 快照行自带的制程段：优先名称，退回编码。 */
const lineProcessSectionByLine = computed(() => {
  const index = new Map<string, string>()
  for (const row of productionRowsData.value) {
    const lineCode = String(row.lineCode ?? '').trim()
    const processSection = normalizeLineProcessSection(row.processSectionName || row.processSection || '')
    if (lineCode && processSection) index.set(lineCode, processSection)
  }
  return index
})

/**
 * 当前中控车间在 discovery 列表里匹配到的记录。
 *
 * 中控的车间下拉取值是 `tblsysparam.ParamCode`（如 `2号楼三楼生产达成看板（组装）`），
 * 而 discovery 每条记录**同时**带 `paramCode` 与 `segcode`，所以两种取值都认。
 *
 * R62：把它从「只用 processName」扩成「同时提供 processName 与 segcode」的单一来源 ——
 * 之前 `processName` 与（新需要的）`segcode` 会各自查一次缓存，容易任一侧漂移。
 */
const selectedWorkshopDiscovery = ref<CentralControlWorkshopDiscoveryOption | null>(null)
let workshopLoadKey = ''
let workshopLoad: Promise<void> | null = null
const loadSelectedWorkshop = (): Promise<void> => {
  const scopedQuery = normalizeCentralControlQuery(buildDashboardQuery(route.query, props.previewQuery))
  const bigsscode = resolveCentralControlBigsscode(scopedQuery.accountSet, scopedQuery.department)
  const paramGroupCode = customer.value === '示例客户' ? 'zkkbsscode' : 'zkkbsscode_longcheer'
  const workshop = selectedWorkshop.value
  const key = `${bigsscode}|${paramGroupCode}|${workshop}`
  if (key === workshopLoadKey && workshopLoad) return workshopLoad
  workshopLoadKey = key
  selectedWorkshopDiscovery.value = null
  const task = (async () => {
    if (!bigsscode || !workshop) return
    let options = getCentralControlDiscoveredWorkshops(bigsscode, paramGroupCode)
    if (options.length === 0) options = await fetchCentralControlWorkshops(bigsscode, paramGroupCode)
    if (workshopLoadKey !== key) return
    selectedWorkshopDiscovery.value = options.find((item) => item.paramCode?.trim() === workshop)
      ?? options.find((item) => item.segcode?.trim() === workshop)
      ?? null
  })()
  workshopLoad = task
  void task.catch(() => { if (workshopLoad === task) workshopLoad = null })
  return task
}
watch([selectedWorkshop, customer, () => props.previewQuery.accountSet, () => route.query.accountSet], () => {
  void loadSelectedWorkshop().catch((error) => console.warn('[中控看板] 车间映射加载失败', error))
}, { immediate: true })

/**
 * 快照行缺制程段时的兜底：当前筛选车间（`workshop`）对应的 discovery `processName`。
 * 中控看板整屏按一个车间过滤，因此该值对屏内所有线体成立。
 */
const selectedWorkshopProcessSection = computed(() =>
  normalizeLineProcessSection(String(selectedWorkshopDiscovery.value?.processName ?? '')),
)

/**
 * R62 关键修正：转发给线体看板的**车间维度**。
 *
 * 必须是 MES 的车间编码 `segcode`，**不能**是中控的 `paramCode`：
 *   · KBN-01 路由的车间维度就是 `segcode`（`smtOrgDimensionValues(route,'workshop')` 的候选值里含裸 `segcode`）；
 *   · 两者同源 —— 权威 SQL 是 `MES_DB.TBLSS s JOIN MES_DB.TBLSEG g ON g.SEGCODE = s.SEGCODE`
 *     （`scripts/generate-line-process-sections.mjs`），而 KBN-03 discovery 与 C# 登录页
 *     `GetSegCodeByCode` 同源（`docs/backend-api/通用-中控看板-前端联调接口文档.md`）。
 *
 * R58 当年实测「传 `workshop` 反而把可唯一的组合推回 4 条歧义」，是因为当时传的是 `paramCode`
 * （`2号楼三楼生产达成看板（组装）`）—— 那个值**永远**匹配不到 `segcode`。
 * 本值最坏情况只是再过滤出 0 条并内部回落，**结果与不传完全一样**，不会比现状差。
 */
const selectedWorkshopSegcode = computed(() =>
  String(selectedWorkshopDiscovery.value?.segcode ?? '').trim(),
)

/**
 * 通用中控跳转不指定客户，由目标根据工段 + 线体解析标准布局；
 * 显式指定客户的定制入口保留当前客户，不跨客户兜底。
 *
 * R58-⑥（0927 用户口径：点线体跳新标签页「加载失败 / 数据请求失败」）的实测根因与修法 A：
 * 跳转 query 只带 `customer/processSection/line`，而 KBN-01 同一条线体有多条授权路由
 * （实测 34T01 / 23F06 各有 4 条 SMT、BC 路由，分属不同制造部）→ 前端 `findAuthorizedSmtKbn01Route`
 * 判歧义 → `ROUTE_NOT_FOUND：线体 X 匹配到 N 条授权路由，请补充基地/制造部/车间后重试`（HTTP 404）。
 * 因此把来源看板的组织维度一起带上（`base` + 账套统称，见 `resolveLineBoardOrg`）。
 */
// 挂载时缓存路由目录；点击时同步使用已有结果，未就绪则由目标页面解析。
const kbn01Routes = ref<readonly Kbn01RouteOption[] | null>(null)
onMounted(() => {
  void fetchKbn01Routes()
    .then((result) => { kbn01Routes.value = result.data ?? null })
    .catch(() => undefined)
})

/**
 * 跳转 query 的**候选序列**（从最具体到最宽松），每项都已通过前端 Profile 校验。
 *
 * R58-⑥ 的修法只带 `base` + 账套统称；R62（现场报错「34S01 匹配到 4 条授权路由」）
 * 再加一档 **带 `workshop = segcode`** 的最具体候选，并把「无组织维度」保留为最后一档。
 *
 * 「前端 Profile 校验」这一步不能省：`resolveSmtDashboardRouteContext` 解析不出
 * `customer + processSection + line` 的组合时线体看板会直接报错，那种候选不应被拿去试。
 */
const buildLineBoardQueryCandidates = (
  lineCode: string,
  processSection: string,
): LineBoardJumpQuery[] => {
  const org = resolveLineBoardOrg()
  const workshop = selectedWorkshopSegcode.value
  /* R63：来源账套 → 线体看板侧的**大线**（见 `resolveLineBoardBigLine` 的注释与实测证据）。 */
  const bigLine = resolveLineBoardBigLine()

  const variants: LineBoardOrgVariant[] = []
  // ① 最具体：基地 + 账套统称 + 车间（segcode）。
  if (workshop) {
    variants.push({ label: '基地+账套+车间', base: org.base, department: org.department, workshop })
  }
  // ② R58-⑥ 的原口径：基地 + 账套统称。
  variants.push({ label: '基地+账套', base: org.base, department: org.department })
  // ③ R63（真实后端实测有效的关键一档）：基地 + **大线**。
  //    账套统称在线体看板的 department 维度里往往不存在，而大线一定在（同仓 `SMT_BIGLINE_BY_BIGSSCODE`）。
  if (bigLine && bigLine !== org.department) {
    if (workshop) variants.push({ label: '基地+大线+车间', base: org.base, department: bigLine, workshop })
    variants.push({ label: '基地+大线', base: org.base, department: bigLine })
  }
  // ④ 账套没解析出来时的兜底：只给车间。
  if (workshop) variants.push({ label: '仅车间', workshop })
  // ⑤ 最后一档：不带任何组织维度（即 R58 之前的旧行为）。
  variants.push({ label: '无组织维度' })

  const requestedCustomer = customer.value.trim()
  // 通用中控的 customer 是“通用”，它不是线体布局客户。留空让目标线体看板
  // 依据 processSection + line 解析真实客户；示例客户/其它定制入口仍保留显式客户。
  const customers = (DASHBOARD_CUSTOMERS as readonly string[]).includes(requestedCustomer)
    ? [requestedCustomer]
    : ['']

  const sourceQuery = buildLineBoardSourceQuery(
    buildDashboardQuery(route.query, props.previewQuery),
    workshop,
  )
  return buildLineBoardCandidates({
    customers,
    processSection,
    lineCode,
    orgVariants: [{ label: '当前完整筛选', ...sourceQuery }, ...variants],
  }).filter(
    (query) => {
      try {
        resolveSmtDashboardRouteContext({
          routeQuery: {},
          previewQuery: query,
          defaultProcessSection: processSection,
          defaultLine: lineCode,
        })
        return true
      } catch {
        // 该客户下没有此制程段的线体看板配置，丢掉这个候选。
        return false
      }
    },
  )
}

/**
 * R58-⑥ 修法 A：来源看板的组织维度（`base` + 账套）→ 线体看板 query。
 *
 * 账套取值要换算成 KBN-01 路由的**统称**：中控 `/factories` 下发的是旧短名
 * （如 `惠州-制造-制造五部`）或业务源库名（如 `惠州制造三部库`），而线体看板只认 KBN-01 的账套展示名
 * （`惠州-制造-制造五部` / `惠州-制造-制造一部【二期4楼】`），这里按 `bigsscode` 用既有
 * `accountSetLabelFromFactoryCode` 还原。实测：五部·1 号楼四楼（组装）车间的 12F02 →
 * `kbn01-hz-md5~1Q2F~12F02~KanBanDetail`。
 *
 * ⚠️ 不传 `workshop`：中控车间取值是 `tblsysparam.ParamCode`（如 `1号楼四楼生产达成看板（组装）`），
 * 与线体看板车间维度（`1Q4F` / `1号楼四楼车间`）不是同一词表；传了会把组织维度过滤打空
 * （实测会把本可唯一的组合重新推回 4 条歧义）。需后端补车间映射后才可下传。
 */
const resolveLineBoardOrg = (): Record<string, string> => {
  const scoped = normalizeCentralControlQuery(buildDashboardQuery(route.query, props.previewQuery))
  const base = String(scoped.base || '').trim()
  const bigsscode = resolveCentralControlBigsscode(scoped.accountSet, scoped.department)
  const canonical = bigsscode ? accountSetLabelFromFactoryCode(bigsscode) : ''
  const department = String(canonical || scoped.department || scoped.accountSet || '').trim()
  const org: Record<string, string> = {}
  if (base) org.base = base
  if (department) org.department = department
  return org
}

/**
 * R63：把来源看板的账套映射成线体看板侧的**大线**（C# `BIGLINEGROUP`）。
 *
 * 为什么必须有这一档 —— 2026-09-29 用**真实后端**（惠州 31080 条 KBN-01 路由）实测：
 *
 * ```
 * 账套「惠州-制造-制造三部【三期】」→ bigsscode LCT_MES3HSMT
 * ``34S01` 在 KBN-01 里恰好 4 条 SMT 路由：
 *   kbn01-hz-md5~HYSMT~34S01~SMT  bigsscode=dep5  department 可匹配值 = [惠州-制造-制造五部, dep5, 制造五部]
 *   kbn01-hz-md3~HYSMT~34S01~SMT  bigsscode=dep3  department 可匹配值 = [惠州-制造-制造一部【二期2&3楼】, dep3, 制造三部]
 *   kbn01-hz-md1~HYSMT~34S01~SMT  bigsscode=dep1  department 可匹配值 = [惠州-制造-制造一部【二期4楼】, dep1, 制造一部]
 *   kbn01-hz-smt~HYSMT~34S01~SMT  bigsscode=dep6  department 可匹配值 = [惠州-制造-制造三部【二期】, dep6, 制造六部]
 *   → 四条 segcode 全为 `HYSMT`（所以传 workshop 消歧不了）
 *   → 账套统称「惠州-制造-制造三部【三期】」**在四条里都不存在** → scoped 过滤出 0 条
 *     → 内部回落到全局匹配 → 4 条 → **ambiguous 404**
 * ```
 *
 * 而 `LCT_MES3HSMT` 的**大线**是「制造六部」（`SMT_BIGLINE_BY_BIGSSCODE`），
 * 它就出现在 `dep6` 那条的 `department` 可匹配值里 → **唯一命中 `kbn01-hz-smt~HYSMT~34S01~SMT`**。
 *
 * 口径上：KBN-01 的 `department` 维度能接受三类值 —— 客户表统称、真 MES 代号（`dep6`）、**大线中文名**
 * （`smtDepartmentRouteValues` 实测返回 `["惠州-制造-制造三部【二期】","dep6","制造六部"]`），
 * 所以大线值走 **`department`**，**不能**走 `majorLine`。
 * ⚠️ `majorLine` 那条通道实测不通：`majorLineMatchKeys` 不认中文大线名，传它会把四条全过滤掉
 * （scoped 0 → 回落 → 照样 4 条歧义）。
 *
 * ⚠️ 大线比账套**粗**（三部二期与三部三期的大线都是「制造六部」），所以这一档只能作为
 * 「统称匹配不上时的兜底」放在统称之后 —— 由 R62 的候选预检用 `scopedMatchCount === 1` 择优。
 */
const resolveLineBoardBigLine = (): string => {
  const scoped = normalizeCentralControlQuery(buildDashboardQuery(route.query, props.previewQuery))
  const bigsscode = resolveCentralControlBigsscode(scoped.accountSet, scoped.department)
  return bigsscode ? displayKbn01BigLine(bigsscode) : ''
}

/* ────────────────────────────────────────────────────────────────────────────
 * 明细表 7 列 → 线体看板同源（2026-10-26 用户口径）
 *
 * 「计划数量 / 当前目标 / 当前投入 / 当前产出 / 达成率 / PY / FPY」直接取线体看板快照的
 * 适配结果，不再使用中控后端那套 C# 明细 SQL。路由解析复用「点击线体跳转」的同一套
 * `pickResolvedLineBoardQuery` / `buildLineBoardQueryCandidates`，保证与现场打开的线体
 * 看板是同一个 routeId、同一份数据。
 *
 * 只覆盖明细表；柱图/KPI 仍用中控口径（本轮需求只涉及明细表）。
 * 预热/无权限/路由不匹配时保留中控原值，下一轮快照周期重试。
 * ──────────────────────────────────────────────────────────────────────────── */
const CENTRAL_LINE_METRICS_MIN_INTERVAL_MS = 10_000
let centralLineMetricsTimer: ReturnType<typeof setTimeout> | null = null
let centralLineMetricsGeneration = 0
let centralLineMetricsLastAt = 0
let centralLineMetricsDisposed = false
let centralLineMetricsInFlight = false
/** lineCode + 制程段 + 组织维度 → 已解析的线体看板路由；路由目录/车间变化时才重算。 */
const resolvedLineBoardTargets = new Map<string, { routeId: string; processSection: string; query: LineBoardJumpQuery } | null>()
let resolvedLineBoardRoutesRef: readonly Kbn01RouteOption[] | null = null

const resolveCentralLineBoardMetrics = async (): Promise<void> => {
  if (!apiMode || centralLineMetricsDisposed || centralLineMetricsInFlight) return
  const routes = kbn01Routes.value
  if (!routes || routes.length === 0) return
  if (resolvedLineBoardRoutesRef !== routes) {
    resolvedLineBoardTargets.clear()
    resolvedLineBoardRoutesRef = routes
  }
  const rows = visibleProductionRows.value.slice(0, PRODUCTION_DETAIL_ROW_COUNT)
  if (rows.length === 0) {
    lineBoardMetrics.value = {}
    return
  }
  centralLineMetricsInFlight = true
  const generation = ++centralLineMetricsGeneration
  const next: Record<string, CentralLineBoardMetric> = {}
  const fallbackShiftDay = formatCentralShiftDay(apiSnapshot.data.value?.productionRows?.[0]?.shiftDay)
  const org = resolveLineBoardOrg()
  const orgKey = `${selectedWorkshopSegcode.value}|${org.base ?? ''}|${org.department ?? ''}`
  try {
    await Promise.all(
      rows.map(async (row) => {
        const processSection = resolveCentralLineProcessSection(
          row.lineCode,
          row.processSectionName ||
            lineProcessSectionByLine.value.get(row.lineCode) ||
            selectedWorkshopProcessSection.value,
          selectedWorkshopSegcode.value,
        )
        if (!processSection) return
        const targetKey = `${row.lineCode}|${processSection}|${orgKey}`
        let target = resolvedLineBoardTargets.get(targetKey)
        if (target === undefined) {
          const picked = pickResolvedLineBoardQuery(
            routes,
            buildLineBoardQueryCandidates(row.lineCode, processSection),
          )
          const pickedQuery = picked?.query
          const routeId = String(pickedQuery?.routeId ?? '').trim()
          target = pickedQuery && routeId
            ? { routeId, processSection, query: pickedQuery }
            : null
          resolvedLineBoardTargets.set(targetKey, target)
        }
        if (!target) return
        const route = routes.find((item) => item.routeId === target.routeId)
        if (!route) return
        try {
          // 与线体看板页面相同的快照端点与 ETag；预热时只做一次短重试，失败留待下一轮。
          const snapshot = await fetchKbn01Snapshot(target.routeId, {
            maxWarmupAttempts: 1,
            maxRetryElapsedMs: 2_500,
          })
          if (!snapshot.data) return
          // 与线体看板页面同一套上下文解析：通用入口没有客户时回退 `OV` 标准布局。
          const context = resolveSmtDashboardRouteContext({
            routeQuery: {
              ...target.query,
              date:
                formatCentralShiftDay(row.shiftDay) ||
                fallbackShiftDay ||
                new Date().toISOString().slice(0, 10),
            },
            previewQuery: {},
            defaultProcessSection: target.processSection,
            defaultLine: row.lineCode,
          })
          const query = { ...toSmtProductionQuery(context), lineBoardVariant: 'GENERAL' as const }
          const adapted = adaptKbn01SnapshotToSmtProduction(query, route, snapshot.data)
          const metric = extractCentralLineBoardMetric(adapted, 'GENERAL')
          if (metric) next[centralLineBoardMetricKey(row)] = metric
        } catch {
          // 无权限、预热未完成或该线路由已撤销：保留中控原值。
        }
      }),
    )
    if (centralLineMetricsDisposed || generation !== centralLineMetricsGeneration) return
    lineBoardMetrics.value = next
  } finally {
    centralLineMetricsInFlight = false
  }
}

const scheduleCentralLineBoardMetrics = (): void => {
  if (!apiMode || centralLineMetricsDisposed || centralLineMetricsTimer !== null) return
  centralLineMetricsTimer = setTimeout(() => {
    centralLineMetricsTimer = null
    if (centralLineMetricsDisposed) return
    if (Date.now() - centralLineMetricsLastAt < CENTRAL_LINE_METRICS_MIN_INTERVAL_MS) return
    centralLineMetricsLastAt = Date.now()
    void resolveCentralLineBoardMetrics().catch(() => {
      // 单个周期异常不打断看板；保留中控原值，下一轮重试。
    })
  }, 250)
}

watch(
  [
    () => apiSnapshot.refreshCount.value,
    () => apiSnapshot.lastUpdatedAt.value,
    () => visibleProductionRows.value.map((row) => `${row.lineCode}:${row.shiftDay ?? ''}`).join('|'),
    () => kbn01Routes.value?.length ?? 0,
    () => selectedWorkshopSegcode.value,
  ],
  () => scheduleCentralLineBoardMetrics(),
  { immediate: true },
)

/** 换车间/账套时先清掉旧指标，避免同名线体在新车间下短暂显示上一车间的值。 */
watch(
  [
    selectedWorkshop,
    () => route.query.accountSet,
    () => route.query.department,
    () => props.previewQuery.workshop,
    () => props.previewQuery.accountSet,
  ],
  () => {
    lineBoardMetrics.value = {}
    resolvedLineBoardTargets.clear()
    centralLineMetricsGeneration += 1
  },
)

/** 恢复早期版本：点击回调内同步生成目标 URL 并直接打开新标签页。 */
let lastOpenedLineHref = ''
let lastOpenedLineAt = 0
const openLineBoardForLine = (lineCode: string): void => {
  const processSection = resolveCentralLineProcessSection(
    lineCode,
    lineProcessSectionByLine.value.get(lineCode) || selectedWorkshopProcessSection.value,
    selectedWorkshopSegcode.value,
  )
  if (!processSection) return
  const picked = pickResolvedLineBoardQuery(
    kbn01Routes.value,
    buildLineBoardQueryCandidates(lineCode, processSection),
  )
  if (!picked) return
  const query = {
    ...picked.query,
    ...buildLineBoardSourceQuery(buildDashboardQuery(route.query, props.previewQuery), selectedWorkshopSegcode.value),
  }
  const href = new URL(
    router.resolve({ name: 'smt-production', query }).href,
    window.location.href,
  ).href
  const now = Date.now()
  if (href === lastOpenedLineHref && now - lastOpenedLineAt < 700) return
  lastOpenedLineHref = href
  lastOpenedLineAt = now
  window.open(href, '_blank', 'noopener')
}

const openLineDashboard = (rows: LineAchievement[], params: unknown): void => {
  if (!params || typeof params !== 'object') return
  const event = params as { componentType?: unknown; dataIndex?: unknown }
  if (event.componentType !== 'series' || typeof event.dataIndex !== 'number') return
  const lineCode = String(rows[event.dataIndex]?.lineCode ?? '').trim()
  if (lineCode) void openLineBoardForLine(lineCode)
}

const bindLineChartGesture = (chart: ECharts | null, rows: LineAchievement[]): void => {
  if (!chart) return
  lineChartHostCleanups.get(chart)?.()
  lineChartHostCleanups.set(chart, bindLineChartNavigation(chart, rows, (line) => { void openLineBoardForLine(line) }))
  const previous = lineChartGestureHandlers.get(chart)
  if (previous) {
    chart.off('click', previous.click)
    chart.off('dblclick', previous.dblclick)
  }
  const handlers: LineChartGestureHandlers = {
    click: (params: unknown) => openLineDashboard(rows, params),
    dblclick: (params: unknown) => openLineDashboard(rows, params),
  }
  chart.on('click', handlers.click)
  chart.on('dblclick', handlers.dblclick)
  lineChartGestureHandlers.set(chart, handlers)
}

const syncLineChartGestureBindings = (): void => {
  const groups = lineChartRowGroups.value
  bindLineChartGesture(chartInstanceOf(upperLineChartRef.value), groups[0] ?? [])
  bindLineChartGesture(chartInstanceOf(lowerLineChartRef.value), groups[1] ?? [])
}

/**
 * 下半区图表随 `v-if` 出现 / 消失，且行集合每次重算都是新数组，因此重算后重新绑定。
 *
 * 同时监听 `showMainContent`：图表被 `v-if="apiDisplay.showMainContent"` 包住，快照到达时
 * `lineChartRowGroups` 先变、`showMainContent` 后置真，若只看前者会在 BaseChart 挂载前
 * 绑定到 null，导致单击/双击跳线体看板（R46）失效。两者任一变化都在 nextTick 后重绑。
 */
watch(
  [lineChartRowGroups, () => apiDisplay.showMainContent.value],
  () => {
    void nextTick(syncLineChartGestureBindings)
  },
)

const handleDataUpdate = (
  data: unknown,
) => {
  const mapped = mapCentralControlRealtimePayload(data)
  // Every WS message is a complete replacement. Empty arrays/objects are meaningful
  // snapshots and must clear the previous chart, quality, project, and KPI state.
  lineAchievementData.value = mapped.lineAchievement
  projectParamsData.value = mapped.projectParams
  lineInfoData.value = mapped.lineInfo
  remoteKpiData.value = mapped.kpis ?? {}
  productionRowsData.value = mapped.productionRows.map(normalizeProductionRow)
  applyDashboardSourceUpdatedAt(dataLoadedAt, mapped.sourceUpdatedAt)
}

onMounted(() => {
  syncLineChartGestureBindings()
  if (!apiMode) {
    globalWSManager.subscribe('dashboard:central_control:data', handleDataUpdate)
    globalWSManager.send({
      type: 'subscribe',
      subscriptionKeys: ['dashboard:central_control:data'],
    })
  }
})

onUnmounted(() => {
  if (!apiMode) globalWSManager.unsubscribe('dashboard:central_control:data', handleDataUpdate)
  centralLineMetricsDisposed = true
  centralLineMetricsGeneration += 1
  if (centralLineMetricsTimer !== null) {
    clearTimeout(centralLineMetricsTimer)
    centralLineMetricsTimer = null
  }
  lineChartHostCleanups.forEach((cleanup) => cleanup())
  lineChartHostCleanups.clear()
})
</script>

<template>
  <div
    class="tech-dashboard dashboard-bg central-control-facade"
    data-ui-version="industrial-v2"
    data-dashboard="central-control"
    data-dashboard-visual="operations-v3"
  >
    <div class="dashboard-container">
      <!--
        R61（0928 第 4 条）：头部 88px → 112px，容纳新增的「数据加载中断」提示行。
        三行自上而下：① 中断提示 ② 2026/09/28 星期一 ③ 数据加载时间 HH:mm:ss
        —— 即用户所说「中断提示位于第一行，这两个向下移动调整」。

        ⚠️ 88 → 112 会让整屏纵向基线 +24px（底部明细表可视区少 24px），是用户已确认接受的代价。
        ⚠️ `tech-header` 高度是 `TechHeader` 的 prop；但只改模板不够 —— 本文件下面还有一条
           `:deep(.tech-header-wrapper) { flex: 0 0 88px }` 会压过它，已一并改为 `flex: 0 0 auto`。
      -->
      <TechHeader height="112px" side-width="320px" right-width="340px" :tech-title="dashboardTitle" reference-contract>

        <template #right>
          <div class="header-right-stack">
            <DashboardLoadInterruptionHint :loaded-at="loadedAtSource" />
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
                <img v-if="isFeaturedCustomer" src="/customer-mark.svg" alt="示例客户" class="customer-logo" />
              </template>
            </DashboardHeaderChrome>
          </div>
        </template>
      </TechHeader>

      <DashboardSnapshotStatusBanner
        v-if="apiDisplay.showBanner.value || apiDisplay.phase.value === 'empty'"
        :status="apiDisplay.status.value"
        :refresh-count="apiSnapshot.refreshCount.value"
        :warming-retry-count="apiSnapshot.warmingRetryCount.value"
        :last-updated-at="apiSnapshot.lastUpdatedAt.value"
        @retry="apiDisplay.retryLoading"
        @cancel="apiDisplay.cancelLoading"
        @close="apiDisplay.closeLoading"
      />

      <!--
        后端仍在生成快照时，接口可能返回空集合并带 X-Kanban-Refreshing。
        这时绝不能先画出一张空看板；仅在快照有可展示的明细数据后再挂载主体。
      -->
      <section v-if="apiDisplay.showMainContent.value" class="kpi-strip" aria-label="生产 KPI 指标">
        <div class="kpi-card">
          <span class="kpi-icon"><IndustrialIcon name="target" tone="info" decorative /></span>
          <div class="kpi-body">
            <span class="kpi-label">计划总目标</span>
            <strong class="kpi-value">{{ formatInteger(kpiData.planTarget) }}</strong>
          </div>
        </div>
        <div class="kpi-card">
          <span class="kpi-icon"><IndustrialIcon name="database" tone="primary" decorative /></span>
          <div class="kpi-body">
            <span class="kpi-label">累计总投入</span>
            <strong class="kpi-value">{{ formatInteger(kpiData.totalInput) }}</strong>
          </div>
        </div>
        <div class="kpi-card">
          <span class="kpi-icon"><IndustrialIcon name="production" tone="success" decorative /></span>
          <div class="kpi-body">
            <span class="kpi-label">累计总产出</span>
            <strong class="kpi-value">{{ formatInteger(kpiData.totalOutput) }}</strong>
          </div>
        </div>
        <div class="kpi-card">
          <span class="kpi-icon"><IndustrialIcon name="trend" tone="warning" decorative /></span>
          <div class="kpi-body">
            <span class="kpi-label">投入差异数</span>
            <strong class="kpi-value">{{ formatInteger(kpiData.inputDifference) }}</strong>
          </div>
        </div>
        <div class="kpi-card">
          <span class="kpi-icon"><IndustrialIcon name="report" tone="warning" decorative /></span>
          <div class="kpi-body">
            <span class="kpi-label">产出差异数</span>
            <strong class="kpi-value">{{ formatInteger(kpiData.outputDifference) }}</strong>
          </div>
        </div>
        <div class="kpi-card">
          <span class="kpi-icon"><IndustrialIcon name="gauge" tone="info" decorative /></span>
          <div class="kpi-body">
            <span class="kpi-label">产出达成率</span>
            <strong class="kpi-value">{{ formatPercent(kpiData.achievementRate) }}</strong>
          </div>
        </div>
        <div class="kpi-card">
          <span class="kpi-icon"><IndustrialIcon name="factory" tone="primary" decorative /></span>
          <div class="kpi-body">
            <span class="kpi-label">总开线数</span>
            <strong class="kpi-value">{{ formatInteger(kpiData.lineCount) }}</strong>
          </div>
        </div>
      </section>

      <main v-if="apiDisplay.showMainContent.value" class="main-content">
        <div class="analysis-grid">
          <section class="dashboard-surface project-param-panel" aria-labelledby="project-parameter-title">
            <section class="summary-chart-panel" aria-label="当前车间汇总情况">
              <DashboardSmallTitle title="当前车间汇总情况" />
              <div class="summary-chart-plot">
                <BaseChart :option="annualSummaryOption" visual-preset="business-dark" />
              </div>
            </section>

            <section class="project-param-section" aria-labelledby="project-parameter-title">
              <DashboardSmallTitle id="project-parameter-title" title="项目参数信息" />

              <div
                class="project-param-table-shell"
                :class="{ 'project-param-table-shell--scrollable': projectTableScrollable }"
                data-detail-row-snap="managed"
                :data-visible-strides="PROJECT_TABLE_VISIBLE_STRIDES"
                :data-project-row-count="projectParamRows.length"
              >
                <!--
                  R68（第 4 条）：表头与正文拆成两张表，**只有正文那张在 `project-param-table-viewport` 里滚**。
                  为什么必须拆：本轮给该表加了自动滚动，若继续用 sticky 表头，滚上来的正文文字会从表头文字下穿过
                  （2K 实测截图：`P85 / 1 / 400` 与表头 `项目 / 线体数 / UPH` 完全叠在一起）。
                  两张表共用同一套 `table-layout: fixed` 与列宽百分比，列线严格对齐。
                -->
                <!-- R70：表头表与正文表共用同一份列宽定义（固定布局下 `<col>` 优先级最高）→ 列线天然对齐。 -->
                <table class="operations-table project-table project-table--head">
                  <colgroup class="project-table-cols">
                    <col /><col /><col />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>项目</th>
                      <th>线体数</th>
                      <th>UPH</th>
                    </tr>
                  </thead>
                </table>
                <!--
                  ⚠️ `data-detail-row-snap="managed"`：共享的 `useDetailTableRowSnap` 会自动接管
                  「`overflow-y: auto` 且含 `<table>`」的容器并回写 inline `flex: 0 0 auto`（实测会把本视口
                  的高度退化成内容高、自动滚动失效）。本仓库既有写法就是用它跳过自动挂载。
                -->
                <div ref="projectTableViewportRef" class="project-param-table-viewport" data-detail-row-snap="managed">
                  <table class="operations-table project-table project-table--body">
                    <colgroup class="project-table-cols">
                      <col /><col /><col />
                    </colgroup>
                    <tbody>
                      <!-- R45-2：固定 5 行，无数据的行只留空单元格，表格框线照常绘制。 -->
                      <tr v-for="(item, index) in projectParamRows" :key="item ? item.project : `project-param-empty-${index}`">
                        <td>{{ item ? item.project : '' }}</td>
                        <td>{{ item ? item.lineCount : '' }}</td>
                        <td>{{ item ? item.uph : '' }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          </section>

          <section
            class="dashboard-surface line-chart-group"
            :class="{ 'is-single-row': !hasSecondLineChartRow }"
            aria-label="各线体累计目标与实际达成对比"
          >
            <DashboardSmallTitle id="project-parameter-title" title="各线体实时累计达成情况" />

            <section class="line-chart-row" aria-label="各线体累计目标与实际达成对比（上半区）">
              <BaseChart
                ref="upperLineChartRef"
                :option="upperLineTargetActualOption"
                visual-preset="business-dark"
              />
            </section>

            <section
              v-if="hasSecondLineChartRow"
              class="line-chart-row"
              aria-label="各线体累计目标与实际达成对比（下半区）"
            >
              <BaseChart
                ref="lowerLineChartRef"
                :option="lowerLineTargetActualOption"
                visual-preset="business-dark"
              />
            </section>
          </section>
        </div>

        <section class="production-table-panel" aria-label="生产达成明细">
          <div
            key="central-production-detail-manual-scroll"
            class="production-table-container"
            data-detail-row-snap="managed"
            data-fixed-body-rows="8"
          >
            <table class="operations-table production-table">
              <caption class="dashboard-sr-only">
                包装生产线当前达成及不良维修在制明细
              </caption>
              <thead>
                <tr>
                  <th>序号</th>
                  <th>线体</th>
                  <th>班别</th>
                  <th>项目</th>
                  <th>计划数量</th>
                  <th>当前目标</th>
                  <th>当前投入</th>
                  <th>当前产出</th>
                  <th>达成率</th>
                  <th>PY</th>
                  <th>FPY</th>
                  <th>不良数</th>
                  <th>7日不良 WIP</th>
                </tr>
              </thead>
              <tbody>
                <!-- R45-4：当前投入与当前产出都为空值的线体不显示该行。
                     R58-④：固定 8 行 —— 不足 8 条补空白行（逐列 `<td>`，列线/列宽与数据行一致）。 -->
                <tr
                  v-for="(row, index) in productionDetailRows"
                  :key="row ? `${row.lineCode}-${row.project}-${index}` : `production-detail-pad-${index}`"
                  :class="{ 'detail-table-pad-row': !row }"
                >
                  <template v-if="row">
                    <td>{{ index + 1 }}</td>
                    <td class="line-code">{{ row.lineCode }}</td>
                    <td>{{ row.shift }}</td>
                    <td>{{ resolveProjectLabel(row.project) }}</td>
                    <td>{{ formatProductionInteger(row.plannedQty) }}</td>
                    <td>{{ formatProductionInteger(row.currentTarget) }}</td>
                    <td>{{ formatProductionInteger(row.currentInput) }}</td>
                    <td>{{ formatProductionInteger(row.currentOutput) }}</td>
                    <td :class="{ 'table-alert': isAchievementAlert(row) }">{{ formatProductionPercent(row.achievementRate) }}</td>
                    <td :class="{ 'table-alert': isPyAlert(row) }">{{ formatProductionPercent(row.py) }}</td>
                    <td :class="{ 'table-alert': isFpyAlert(row) }">{{ formatProductionPercent(row.fpy) }}</td>
                    <td :class="{ 'table-alert': isDefectAlert(row) }">{{ formatProductionInteger(row.defectCount) }}</td>
                    <td :class="{ 'table-alert': isWipAlert(row) }">{{ formatProductionInteger(row.sevenDayDefectWip) }}</td>
                  </template>
                  <template v-else>
                    <td v-for="column in PRODUCTION_DETAIL_PAD_COLUMNS" :key="column" />
                  </template>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  </div>
</template>
<style>
.central-control-facade .header-time-toolbar-anchor{
  transform: translateY(5%)!important;
}
.central-control-facade .tech-header-brand{
  transform: translateY(21%)!important;
}
</style>
<style scoped>
@import '@/styles/tech-theme.css';

.tech-dashboard {
  /*
   * R61：令牌收口。改前这里是两份独立字面量（本文件与 HMI 各一份 40px / 24px），
   * 现在唯一真值在 `src/styles/tech-theme.css` 的 `--cc-font-*`。
   * 保留 `--dash-font-*` 这两个名字作为本文件的内部别名，避免改 8 处引用点。
   */
  --dash-font-title: var(--cc-font-title, 40px);
  --dash-font-header: var(--cc-font-header, 24px);
  --text-primary: #eef7ff;
  --text-secondary: #c7d6e4;
  --text-muted: #7798b5;
  --accent-blue: #087df0;
  --accent-cyan: #00d8f3;
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.tech-dashboard :deep(.tech-title) {
  font-size: var(--dash-font-title) !important;
}

/*
 * R61（0928 第 4 条）：把「中断提示 / 日期 / 数据加载时间」三行的字号确定性钉在
 * `--dash-font-header`（24px）。
 *
 * 为什么要这么长的选择器（实测而非推测，证据来自 CDP `CSS.getMatchedStylesForNode`）：
 * `TechHeader.vue` 自带一条 reference-contract 覆盖
 *   `.tech-header-wrapper.header-reference-contract[data-v-…] .update-time, … .header-time
 *    { font-size: 16px !important; line-height: 1.35 !important }`  ← 特异性 **(0,4,0)** 且 `!important`。
 * 把 `DashboardHeaderChrome` 包进 `.header-right-stack` 之后，这条就成了字体属性上的最终胜出者，
 * 头部字号会从 24px 掉到 **16px**（实测：日期行高 33.59 → 21.59）。
 * 下面用 **(0,5,0) + !important** 压过它，不再依赖两条同特异性 (0,4,0) 规则之间的源序
 * （源序在 HMR / 路由懒加载下会变，这正是原机制脆弱的地方）。
 */

:global([data-ui-version='industrial-v2'] .tech-dashboard.central-control-facade .tech-title) {
  font-size: var(--dash-font-title) !important;
}

.tech-dashboard.central-control-facade {
  --facade-panel: transparent;
  --facade-kpi-background: linear-gradient(rgba(1, 9, 19, 0.16), rgba(1, 9, 19, 0.16)), url('/dashboard-bg.png');
  --facade-kpi-background-image:url('@/assets/images/central-control/card-bg-revert.png')
  --facade-content-background: linear-gradient(rgba(1, 9, 19, 0.08), rgba(1, 9, 19, 0.08)), url('/dashboard-bg.png');
  --facade-line: rgba(54, 207, 255, 0.58);
  --facade-line-soft: rgba(84, 195, 239, 0.24);
  --facade-table-head: rgba(5, 79, 132, 0.42);
  --facade-table-row: rgba(1, 14, 32, 0.06);
  --facade-table-row-alt: rgba(7, 47, 82, 0.12);
  background-color: #010913 !important;
  background-image: url('/dashboard-bg.png') !important;
  background-position: center;
  background-repeat: no-repeat;
  background-size: cover;
}

.dashboard-container {
  display: flex;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  gap: 0;
  padding: 12px;
}

:deep(.tech-header-wrapper) {
  /*
   * R61（0928 第 4 条）：88px → auto。
   *
   * 改前这里是 `flex: 0 0 88px`。在 **flex 列容器**里 `flex-basis: 88px` 会决定主轴尺寸，
   * 于是 `TechHeader` 通过内联 `height` 传进来的值（`headerStyle` 的 `height: props.height`）
   * 被完全忽略 —— 实测把模板改成 `height="112px"` 后 header 渲染高度仍是 **88.0px**。
   * 改成 `flex: 0 0 auto` 后高度回归**单一来源**：只由模板上的 `height` prop 决定。
   */
  flex: 0 0 auto;
  inset: auto;
  width: 100%;
  background-color: transparent !important;
}

/* :deep(.tech-header-wrapper::before),
:deep(.header-overlay) {
  background: transparent !important;
} */

.header-context {
  color: var(--text-secondary);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

:deep(.tech-title) {
  flex: 2;
  text-align: center;
  font-size: var(--dash-font-title);
  line-height: 1.2;
}

.customer-logo {
  width: 34px;
  height: 34px;
  object-fit: contain;
}

.kpi-strip {
  display: grid;
  /* 标题栏以下：KPI 10%，中段分析 60%，底部明细 30%。 */
  flex: 1 1 0;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 36px;
  min-width: 0;
  min-height: 0;
  padding: 8px 10px 0;
  box-sizing: border-box;
}

.tech-dashboard.central-control-facade .kpi-card {
  display: flex;
  min-width: 0;
  min-height: 0;
  align-items: center;
  gap: 9px;
  padding: 6px 12px;
  overflow: hidden;
  border-radius: 4px;
  background:url(../../assets/images/central-control/card-bg-revert.png);
  background-repeat: no-repeat;
  background-size: 100% 100%;
  box-shadow:
    inset 0 1px 0 rgba(189, 239, 255, 0.09),
    inset 0 -1px 0 rgba(0, 166, 225, 0.12);
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}
.kpi-body {
  display: flex;
  height: 100%;
  flex: 1;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
  min-width: 0;
  overflow: hidden;
}

.kpi-label {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 23px;
  font-weight: 400;
  line-height: 1.2;
  text-shadow:
    0 1px 2px rgba(0, 0, 0, 0.7),
    0 0 5px rgba(126, 219, 255, 0.8),
    0 0 10px rgba(44, 157, 220, 0.48);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kpi-icon {
  /* display: inline-grid;
  flex: 0 0 36px;
  width: 36px;
  height: 36px;
  place-items: center;
  border: 1px solid rgba(104, 220, 255, 0.3);
  border-radius: 50%;
  background: rgba(4, 69, 108, 0.1);
  box-shadow: inset 0 0 12px rgba(0, 201, 255, 0.07); */


  display: inline-grid;
  flex: 0 0 62px;
  width: 72px;
  height: 72px;
  white-space: nowrap;
  place-items: center;
  background: url('../../assets/images/central-control/card-icon-frame.png') center / 62px 72px no-repeat;
  margin:0 30px;
}

.kpi-icon :deep(.industrial-icon) {
  width: 30px;
  height: 30px;
}

.kpi-value {
  /* flex: 0 0 auto;
  margin-left: auto; */
  color: var(--text-primary);
  font-size: 34px;
  font-variant-numeric: tabular-nums;
  line-height: 1.05;
  /* text-align: right; */
  text-shadow: 0 0 12px rgba(104, 224, 255, 0.12);
  white-space: nowrap;

  background: linear-gradient(180deg, #f5fcff 0%, #e9f8ff 36%, #58bde8 100%);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
}

.main-content {
  display: grid;
  flex: 9 1 0;
  grid-template-rows: minmax(0, 2fr) minmax(0, 1fr);
  gap: 8px;
  margin-top: 8px;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  padding:10px
}

.analysis-grid {
  display: grid;
  min-width: 0;
  min-height: 0;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 16px;
}

.dashboard-surface.line-chart-group {
  display: grid;
  grid-column: 3 / -1;
  grid-row: 1;
  min-width: 0;
  min-height: 0;
  /* 标题组件自带56px高度与下边距，按实际高度分配，避免图例挤入标题。 */
  grid-template-rows: auto repeat(2, minmax(0, 1fr));
  gap: 0;
  background: var(--dashboard-card-bg);
  background-size: 100% 100%;
  padding: 15px 15px 6px;
}

.dashboard-surface.line-chart-group.is-single-row {
  grid-template-rows: auto minmax(0, 1fr);
}

.line-chart-heading {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: flex-start;
  padding: 0 12px;
  border-bottom: 1px solid var(--facade-line-soft);
}

.line-chart-heading h2 {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  color: var(--text-primary);
  /* R61（第 2 / 7 条）：改前 21px，与另两块不统一。 */
  font-size: var(--cc-font-panel-title, 26px);
  line-height: 1.2;
  font-weight: 700;
  white-space: nowrap;
}

.line-chart-heading h2::before {
  width: 3px;
  height: 14px;
  border-radius: 999px;
  background: var(--accent-cyan);
  box-shadow: 0 0 8px rgba(0, 216, 243, 0.42);
  content: '';
}

.line-chart-row {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.dashboard-surface {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  padding: 10px 12px;
  overflow: hidden;
  border: 1px solid var(--facade-line);
  border-radius: 4px;
  background-color: var(--facade-panel);
  background-image: var(--facade-content-background);
  background-position: center 68%;
  background-repeat: no-repeat;
  background-size: cover;
  box-shadow: inset 0 1px 0 rgba(192, 239, 255, 0.08);
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}

.line-chart-row :deep(.base-chart) {
  width: 100%;
  height: 100%;
}

/*
 * R61（0928 第 4 条）：头条右侧改成纵向堆叠 —— 第 1 行是「数据加载中断」提示，
 * 第 2 行是原有的日期 / 数据加载时间块（`DashboardHeaderChrome`）。
 * 字号取 `--dash-font-header`（= 24px），使提示与日期/时间同档；
 * 下游 `.header-time` 自身是 `font-size: inherit`，但会被 `TechHeader` 的
 * reference-contract 覆盖拿走，所以真正生效的是上面那条 (0,5,0) 规则。
 */
.header-right-stack {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  justify-content: center;
  gap: 3px;
  min-width: 0;
  font-size: var(--dash-font-header);
  line-height: 1.35;
}

.project-param-panel {
  grid-column: 1 / span 2;
  grid-row: 1;
  padding: 0;
  /*
   * R61（0928 第 1 / 5 / 6 条）：项目参数信息表的两个唯一真值。
   *
   * `--project-table-row-height`：表头与正文的**同一个**行高（第 5 条），取「6 档正好铺满容器」的值（2K 实测 55px）；
   * `--project-table-visible-strides`：视口容 1 行表头 + 5 行正文 = 6（第 1 条）。
   *   TS 侧同值声明为 `PROJECT_TABLE_VISIBLE_STRIDES` 并以 `data-visible-strides` 输出。
   *
   * ⚠️ 实测可用内高 = 6 × 55 + 1 = 331px（与容器高**恰好**相等）。
   *    不要再把行高往上调 —— 调到 55.2px 就会溢出 0.2px 而**凭空出滚动条**。
   * ⚠️ 这两个数与 HMI 侧不是同一套（HMI 是 2 行表头 + 5 行正文 = 7 档、78px），
   *    因为两个看板的头部高、面板分栏比、表头行数都不同。不要互相对齐。
   */
  --project-table-row-height: 44px;
  --project-table-visible-strides: 6;
}

.project-param-section {
  display: flex;
  flex: 0 0 50%;
  box-sizing: border-box;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
  background: var(--dashboard-card-bg);
  background-size: 100% 100%;
  padding:15px;
}

.summary-chart-panel {
  display: flex;
  flex: 0 0 50%;
  box-sizing: border-box;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  border-bottom: 1px solid var(--facade-line-soft);
  background: var(--dashboard-card-bg);
  background-size: 100% 100%;
  padding: 15px 15px 6px;
}

.summary-chart-heading {
  flex: 0 0 34px;
  margin: 0;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 7px;
  color: var(--text-primary);
  /* R61（第 2 / 7 条）：三块面板标题统一到同一档（改前 25px，另两块 21px）。 */
  font-size: var(--cc-font-panel-title, 26px);
  font-weight: 700;
  line-height: 32px;
  text-align: left;
}

.summary-chart-heading::before,
.project-param-heading h2::before {
  width: 3px;
  height: 14px;
  border-radius: 999px;
  background: var(--accent-cyan);
  box-shadow: 0 0 8px rgba(0, 216, 243, 0.42);
  content: '';
}

.summary-chart-plot {
  flex: 1;
  min-height: 0;
}

.summary-chart-plot :deep(.base-chart) {
  width: 100%;
  height: 100%;
}

.project-param-heading {
  display: flex;
  flex: 0 0 34px;
  align-items: center;
  justify-content: flex-start;
  padding: 0 10px;
  border-bottom: 1px solid var(--facade-line-soft);
}

.project-param-heading h2 {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  color: var(--text-primary);
  /* R61（第 2 / 7 条）：改前 21px，与另两块不统一。 */
  font-size: var(--cc-font-panel-title, 26px);
  line-height: 1.2;
  font-weight: 700;
}

.table-shell {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

/*
 * R61（0928 第 1 / 5 / 6 条）：项目参数信息表的容器。
 *
 * ⚠️ 类名刻意**不叫 `.table-shell`**（这是 R61 自查出的一个真实缺陷，详见交付文档 §自查发现项）：
 * `src/styles/dashboard-refresh.css:630-669` 有一条全局规则
 *   `:is(…, .table-shell:not(.line-summary-shell), …) { scroll-snap-type: y proximity;
 *                                                scroll-padding-top: … }`
 *   `:is(…) tbody tr:not(…) { scroll-snap-align: start; }`
 * —— 只要容器真的可滚动，浏览器就会把 `tbody tr` 吸到容器顶部，实测把静止位置拉偏了半行，
 * 于是**表头行的文字与第 1 行正文的文字叠在同一个行盒里**（表现为「SO项目IAX」这类互相压字）；
 * 而 ≤ 5 行（不可滚动）时吸附不生效，所以看起来完全正常 —— 缺陷只在 > 5 行分支出现。
 *
 * HMI 侧 R60 当初就是靠**换类名**（用 `.project-table-shell`）绕开这整套全局行为的，
 * 其文档里写得很清楚：「该变量只被 `dashboard-refresh.css` 的 `.table-shell` 等选择器消费，
 * 而本容器类名是 `project-table-shell`（不匹配）」。本轮通用侧一开始复用了 `.table-shell`，
 * 等于把这个坑重新踩了 —— 现在对齐 R60 的做法。
 *
 * ⚠️ **不改全局 `dashboard-refresh.css`**：那条规则是 18 个看板共用的行为，
 * 改它需要全量回归；换类名是零风险的局部解法。
 */
/*
 * R68（第 4 条）：表头固定在上、**正文在自己的视口里滚动**（自动滚动的目标就是它）。
 *
 * 高度账（两处折叠边框 +2）：表头 1 行 `55 + 1 = 56`，正文视口 `55×5 + 1 = 276`
 *   → 总 `55 × 6 + 2 = 332`（改前是 `+1 = 331`，多出的 1px 是拆表后的第二条折叠边框）。
 */
.project-param-table-shell {
  display: flex;
  flex-direction: column;
  flex: 0 0 auto;
  overflow: hidden;
  height: calc(var(--project-table-row-height) * var(--project-table-visible-strides, 6) + 2px);
  max-height: 100%;
  /* 双保险：即使将来又有规则把吸附加回这类容器，本容器也保持自由滚动。 */
  scroll-snap-type: none;
}

.project-table--head {
  flex: 0 0 auto;
}

/* 表头与正文的交界只留一条线：正文首行的上边框去掉，保留下方表格的底边框。 */
.project-table--body tbody tr:first-child td {
  border-top: 0;
}

.project-param-table-viewport {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  scroll-snap-type: none;
}

/*
 * R70（用户口径）：**滚动条隐藏** —— 表格本来就在自动上下滚动，不需要可见滚动条。
 *
 * ⚠️ 顺带修掉一个隐藏的错位源：Windows/Linux 的经典滚动条会占约 15px 内容宽 →
 *    正文表比表头表窄 15px → 列线再错开 15px。隐藏后两者等宽。
 * ⚠️ `::-webkit-scrollbar` 是 Blink 专有伪元素（Chrome 70 支持），`display:none` 与 `width:0` 双写。
 */
.project-param-table-viewport::-webkit-scrollbar {
  display: none;
  width: 0;
  height: 0;
}

/* 数据 > 5 条：容器高度与行高都不变，只把裁剪切换成纵向滚动（第 1 条）。 */
.project-param-table-shell--scrollable {
  overflow: hidden;
  scroll-snap-type: none;
}

.project-param-panel .project-table {
  flex: 0 0 auto;
  height: auto;
  min-height: 0;
}

.operations-table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  color: var(--text-primary);
  background: transparent;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.operations-table__row{
  display: flex;

}
.project-table {
  flex: 0 0 auto;
  height: auto;
  max-height: 100%;
}

.operations-table th,
.operations-table td {
  overflow: hidden;
  /* border: 1px solid var(--facade-line-soft); */
  line-height: 1.2;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.operations-table th {
  color: var(--text-primary);
  background: var(--facade-table-head);
  font-weight: 700;
}

.operations-table td {
  color: var(--text-primary);
  background: var(--facade-table-row);
}

.operations-table tbody tr:nth-child(even) td {
  /* background: var(--facade-table-row-alt); */
  /* background: rgba(8, 79, 140,.5); */
  /* background: rgba(0, 150, 255, .1); */
  background: rgba(var(--accent-cyan-rgb), 0.12);
}

.project-table th,
.project-table td {
  /* R61（第 5 条）：表头与正文同高 —— 唯一真值 `--project-table-row-height`。
     改前这里是写死的 `height: 38px`，而 `tbody tr` 又单独写了一次 38px，
     且**两种情况都压不住全局默认**（见下方高特异性块）。 */
  height: var(--project-table-row-height, 55px);
  padding: 0 10px;
}

.project-table tbody tr {
  height: var(--project-table-row-height, 55px);
}

/*
 * R61（第 5 条）：把行高确定性写进表头行 + 正文行。
 *
 * 实测（CDP `CSS.getMatchedStylesForNode`）改前的胜出者是全局样式表里的
 *   `html [data-ui-version="industrial-v2"] table:not(.summary-table…) :is(th, td) { height: 30px }`
 *   ← 特异性因 `:not(类)` 而高于 `.project-table th`，所以**表头行恒为 30px**、
 *   而正文行靠 `tbody tr { height }` 拿到 55px —— 就是用户第 5 条看到的「列名行比其他行矮一半」。
 * 下面两条用 (0,4,1) 压过它；行高同时写在 `tr` 与单元格上，避免 `tr` / `td` 两条链路任一失效。
 */
.tech-dashboard[data-ui-version='industrial-v2'] .project-param-panel .project-table th,
.tech-dashboard[data-ui-version='industrial-v2'] .project-param-panel .project-table td {
  height: var(--project-table-row-height, 55px);
  padding: 0 10px;
}

.tech-dashboard[data-ui-version='industrial-v2'] .project-param-panel .project-table thead tr,
.tech-dashboard[data-ui-version='industrial-v2'] .project-param-panel .project-table tbody tr {
  height: var(--project-table-row-height, 55px);
}

.tech-dashboard[data-ui-version='industrial-v2'] .project-table {
  min-height: 0;
  /* R67（第 2 条）：17 → 21，与「当前年间汇总情况 / 各线体实时累计达成情况」两块主体、
     以及最下方明细表表头（R61 已定的 21px）统一到同一档。 */
  font-size: var(--cc-font-body, 21px);
  font-weight: 700;
}

.tech-dashboard[data-ui-version='industrial-v2'] .project-table th,
.tech-dashboard[data-ui-version='industrial-v2'] .project-table td {
  font-size: var(--cc-font-body, 21px);
  font-weight: 700;
}

.tech-dashboard[data-ui-version='industrial-v2'] .production-table th {
  /* R61（第 2 条「各个…表内的字体要统一」）：改前表头 26px、正文 21px，
     同一张表内两档。统一到正文现值 21px（取正文值为锚点，**不缩小**已过审的正文）。 */
  font-size: 21px;
  font-weight: 700;
}

.tech-dashboard[data-ui-version='industrial-v2'] .production-table td {
  font-size: 21px;
  font-weight: 700;
}

/*
 * R70：列宽的**唯一真值**（表头表与正文表共用一份 colgroup；固定布局下 `<col>` 优先级最高）。
 * ⚠️ 不要再把列宽写回 `th:nth-child(n)` / `td:nth-child(n)` —— 两处并存正是列线错位的成因。
 */
.project-table-cols col:nth-child(1) {
  width: 36%;
}

.project-table-cols col:nth-child(2) {
  width: 28%;
}

.project-table-cols col:nth-child(3) {
  width: 36%;
}

.production-table-panel {
  display: flex;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--facade-line);
  border-radius: 4px;
  /* background-color: var(--facade-panel);
  background-image: var(--facade-content-background);
  background-position: center 68%;
  background-repeat: no-repeat;
  background-size: cover; */
  background-color: var(--dashboard-card-bg);
  box-shadow: inset 0 1px 0 rgba(192, 239, 255, 0.06);
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}

.production-table-container {
  /*
   * R45-3 / R69：明细表固定显示 **8 整行**，超出的行鼠标滚动。
   *
   * 三条唯一真值（表头高 / 行高 / 可见行数）在这里声明，容器高由它们算出来：
   *
   *     370px = 表头 50 + 8 × 40
   *
   * ⚠️ R69 缺陷（用户 2026-09-29：「第九行展示一半」）的**根因不是容器高，而是表头高**：
   *    全局样式表里有一条
   *      `html [data-ui-version="industrial-v2"] table:not(.summary-table…) :is(th, td) { height: 30px }`
   *    特异性 (0,2,2) 高于 `.production-table th { height: 50px }` 的 (0,2,0) → **表头实测恒为 30px**。
   *    于是容器里多出 `370 − 30 − 8×40 = 20px` 空白，正好把第 9 行露出**半行**
   *    （真实后端实测：`head.h = 30`、`ninthVisible = 20`、`visibleFullRows = 8`）。
   *    修法与 R61 修「项目参数表」完全一样：用 (0,4,1) 特异性把行高**确定性**写死
   *    （见下面 `thead tr/th` + `tbody tr/td` 那两条规则）。
   * ⚠️ 不要再把容器高写成一个与行高无关的字面量 —— 两者必须同源，否则下次改行高又会错位。
   *
   * 历史备注：原值是 `min(100%, 360px)`；`min()` 是 Chrome 79 才有的函数，现场 Chromium 70 会
   * 整条声明失效、退回内容高度，所以现在是「静态高度 + `max-height: 100%`」长写。
   */
  --production-table-head-height: 50px;
  --production-table-row-height: 40px;
  --production-table-visible-rows: 8;
  flex: 1 1 auto;
  width: 100%;
  min-height: 0;
  height: calc(
    var(--production-table-head-height) + var(--production-table-row-height) * var(--production-table-visible-rows)
  );
  max-height: 100%;
  box-sizing: border-box;
  overflow: auto;
  scrollbar-gutter: stable;
}

/*
 * R69：把表头 / 正文行高**确定性写死**，压过全局的 30px 默认值（与 R61 修项目参数表同一套做法）。
 * 行高同时写在 `tr` 与单元格上：两条链路任一生效即可；特异性 (0,4,1) > 全局的 (0,2,2)。
 */
.tech-dashboard[data-ui-version='industrial-v2'] .production-table thead tr,
.tech-dashboard[data-ui-version='industrial-v2'] .production-table thead th {
  height: var(--production-table-head-height, 50px);
}

.tech-dashboard[data-ui-version='industrial-v2'] .production-table tbody tr,
.tech-dashboard[data-ui-version='industrial-v2'] .production-table tbody td {
  height: var(--production-table-row-height, 40px);
}

.production-table {
  width: max-content;
  min-width: 100%;
  table-layout: auto;
  border-collapse: separate;
  border-spacing: 0;
  font-size: 17px;
}

.production-table th,
.production-table td {
  box-sizing: border-box;
  overflow: visible;
  height: 40px;
  padding: 0 10px;
  text-overflow: clip;
  white-space: nowrap;
}

.production-table th {
  position: sticky;
  top: 0;
  z-index: 2;
  /* R69：值走令牌（真实生效的是上面那条 (0,4,1) 规则，这里只是同源声明 + 无变量时的兜底）。 */
  height: var(--production-table-head-height, 50px);
  /* 固定表头必须使用不透明底色，遮住滚动到表头下方的正文。 */
  background: #05365a;

  font-size: 26px;
}

.production-table tbody tr {
  height: var(--production-table-row-height, 40px);
}

.production-table .line-code {
  font-weight: 700;
}

.production-table .table-alert {
  color: #d65a5e;
  font-weight: 800;
}

.production-table th:nth-child(1),
.production-table td:nth-child(1) {
  min-width: 64px;
}

.production-table th:nth-child(2),
.production-table td:nth-child(2) {
  min-width: 132px;
}

.production-table th:nth-child(3),
.production-table td:nth-child(3) {
  min-width: 86px;
}

.production-table th:nth-child(4),
.production-table td:nth-child(4) {
  min-width: 190px;
}

.production-table th:nth-child(5),
.production-table td:nth-child(5),
.production-table th:nth-child(6),
.production-table td:nth-child(6),
.production-table th:nth-child(7),
.production-table td:nth-child(7),
.production-table th:nth-child(8),
.production-table td:nth-child(8) {
  min-width: 122px;
}

.production-table th:nth-child(9),
.production-table td:nth-child(9),
.production-table th:nth-child(10),
.production-table td:nth-child(10),
.production-table th:nth-child(11),
.production-table td:nth-child(11),
.production-table th:nth-child(12),
.production-table td:nth-child(12) {
  min-width: 102px;
}

.production-table th:nth-child(13),
.production-table td:nth-child(13) {
  min-width: 148px;
}

.dashboard-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
</style>
