<script setup lang="ts">
import { computed, onActivated, onMounted, onUnmounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import TechHeader from '@/components/common/TechHeader.vue'
import { globalWSManager } from '@/websocket/globalManager'
import { displayProcessSection, resolveProcessVariantFromSection } from '@/api/kbn13HmiWorkOrderPortal'
import {
  isRealHmiSmtRow,
  markRealHmiSmtRowForBoard,
  projectHmiSmtVisibleRows,
} from '@/api/kbn13HmiWorkOrderMapping'

type ReferenceWorkOrder = {
  project: string
  workOrderNo: string
  materialNo: string
  line: string
  orderQty: number
  completedQty: number
  remainingQty: number
  notInputQty: number
  scrapQty: number
  disassemblyQty: number
  executionHours: number
  erpRemainingQty?: number
  mesRemainingQty?: number
  fullMaterialNo?: string
  headMaterialNo?: string
  inputQty?: number
  mesCompletedQty?: number
  erpCompletedQty?: number
  closeNode?: string
  appearance1Qty?: number
  assemblyWipQty?: number
  appearance2Qty?: number
  workOrderWipQty?: number
  defectQty?: number
  orderType?: 'normal' | 'rework'
}

type WorkOrderSummary = {
  project: string
  orderCount: number
  /** C#「工单数量」列取 INPUTQTY（投入数量合计）；缺省时回退工单条数。 */
  inputQty?: number
  completedCount: number
  unfinishedCount: number
}

type NormalWorkOrderSummary = WorkOrderSummary & {
  defect: number
}

const props = withDefaults(
  defineProps<{
    title?: string
    processName?: string
    processSection?: string
    subscriptionKey?: string
    /** API 快照映射后的看板数据；存在时优先于 WebSocket 订阅。 */
    dataPayload?: Record<string, unknown> | null
    /** 为 true 时不订阅 WebSocket，仅使用 dataPayload。 */
    disableLiveSubscription?: boolean
    /** 使用 Portal 标准 TechHeader 时隐藏旧版顶栏。 */
    hideLegacyHeader?: boolean
    /** 打开及时率时原样透传当前 KBN-13 路由与 HMI 原始筛选。 */
    timelyRateLinkQuery?: Record<string, string>
    /**
     * 组装表「工单WIP」下钻跳转用的看板筛选（原样带到明细页，明细页再解析成 routeId）。
     * 未提供时不渲染点击入口。
     *
     * 2026-11-05 用户要求「工单WIP明细表格，更改为点击跳转新页面展示」：原浮层弹窗已删除，
     * 现在点数字跳独立路由 `work-order-wip-detail`（页面右上角带「导出 Excel」与「返回」）。
     */
    wipDetailLinkQuery?: Record<string, string>
  }>(),
  {
    title: '贴片在制工单查询看板',
    processName: 'SMT线',
    processSection: '',
    subscriptionKey: 'dashboard:assembly_work_order:data',
    dataPayload: null,
    disableLiveSubscription: false,
    hideLegacyHeader: false,
    timelyRateLinkQuery: () => ({}),
    wipDetailLinkQuery: () => ({}),
  },
)

const PACKAGING_CLOSE_NODES = [
  '2026-08-13 10:13:15',
  '2026-08-13 16:30:39',
  '2026-08-13 22:14:32',
  '2026-08-14 01:55:35',
  '2026-08-14 03:49:22',
  '2026-08-14 04:09:51',
  '2026-08-14 04:30:29',
  '2026-08-14 04:34:19',
  '2026-08-14 04:54:12',
  '2026-08-14 05:27:54',
  '2026-08-14 09:46:10',
  '2026-08-14 09:47:45',
  '2026-08-14 10:15:12',
  '2026-08-14 13:28:43',
  '2026-08-14 14:18:29',
  '2026-08-14 16:29:33',
  '2026-08-14 17:25:22',
  '2026-08-14 17:31:48',
  '2026-08-14 21:36:37',
  '2026-08-14 23:17:59',
  '2026-08-14 23:19:01',
  '2026-08-15 01:05:26',
  '2026-08-15 03:25:51',
  '2026-08-15 04:26:13',
  '2026-08-15 05:52:07',
  '2026-08-15 08:01:41',
  '2026-08-15 08:11:56',
  '2026-08-15 08:56:38',
]

const rows = ref<ReferenceWorkOrder[]>([])

const normalSummaryData = ref<NormalWorkOrderSummary[]>([])
const reworkSummaryData = ref<WorkOrderSummary[]>([])
const hasPayloadSummary = ref(false)

const selectedProcessSection = computed(() => props.processSection?.trim() || '')
const normalizedProcessSection = computed(() =>
  displayProcessSection(resolveProcessVariantFromSection(selectedProcessSection.value)),
)

type WorkOrderBoardVariant = 'smt' | 'preassembly' | 'assembly' | 'packaging'

const boardVariant = computed<WorkOrderBoardVariant>(() => {
  if (normalizedProcessSection.value === '组装') return 'assembly'
  if (normalizedProcessSection.value === '预组') return 'preassembly'
  if (normalizedProcessSection.value === '包装') return 'packaging'
  return 'smt'
})

const showAssemblySummary = computed(() => boardVariant.value === 'assembly')
const showPackagingTimelyExit = computed(() => boardVariant.value === 'packaging')
const timelyRateLinkQuery = computed(() => props.timelyRateLinkQuery)
/**
 * #33/#34：标题一律由调用方给定（口径为「{制程段}在制工单查询看板-HMI」）。
 * 这里不再按 boardVariant 自行拼「预组/包装在制工单查询看板」——
 * 那套文案用的是「在制」且没有 -HMI 后缀，与目录名不一致。
 */
const displayTitle = computed(() => props.title)

type DetailColumnKey =
  | 'project'
  | 'line'
  | 'workOrderNo'
  | 'materialNo'
  | 'orderQty'
  | 'completedQty'
  | 'remainingQty'
  | 'notInputQty'
  | 'scrapQty'
  | 'disassemblyQty'
  | 'erpRemainingQty'
  | 'mesRemainingQty'
  | 'fullMaterialNo'
  | 'headMaterialNo'
  | 'inputQty'
  | 'mesCompletedQty'
  | 'erpCompletedQty'
  | 'closeNode'
  | 'appearance1Qty'
  | 'assemblyWipQty'
  | 'appearance2Qty'
  | 'workOrderWipQty'
  | 'executionHours'

type DetailColumn = {
  key: DetailColumnKey
  label: string
  colClass: string
}

const defaultDetailColumns: DetailColumn[] = [
  { key: 'project', label: '项目', colClass: 'col-project' },
  { key: 'workOrderNo', label: '工单号', colClass: 'col-order' },
  { key: 'materialNo', label: '料号', colClass: 'col-material' },
  { key: 'line', label: '线体', colClass: 'col-line' },
  { key: 'orderQty', label: '工单数量', colClass: 'col-quantity' },
  { key: 'completedQty', label: '已完工数量', colClass: 'col-completed' },
  { key: 'remainingQty', label: '工单未完工数', colClass: 'col-remaining' },
  { key: 'notInputQty', label: '未投入数量', colClass: 'col-not-input' },
  { key: 'scrapQty', label: '报废数量', colClass: 'col-scrap' },
  { key: 'disassemblyQty', label: '拆解数量', colClass: 'col-disassembly' },
  { key: 'executionHours', label: '工单执行时间(H)', colClass: 'col-execution' },
]

const assemblyDetailColumns: DetailColumn[] = [
  { key: 'project', label: '项目', colClass: 'assembly-col-project' },
  { key: 'line', label: '线体', colClass: 'assembly-col-line' },
  { key: 'workOrderNo', label: '工单号', colClass: 'assembly-col-order' },
  { key: 'orderQty', label: '工单数量', colClass: 'assembly-col-quantity' },
  { key: 'completedQty', label: '投入数量', colClass: 'assembly-col-input' },
  { key: 'appearance1Qty', label: '外观1', colClass: 'assembly-col-appearance' },
  { key: 'assemblyWipQty', label: '组装WIP', colClass: 'assembly-col-assembly-wip' },
  { key: 'appearance2Qty', label: '外观2', colClass: 'assembly-col-appearance' },
  { key: 'workOrderWipQty', label: '工单WIP', colClass: 'assembly-col-work-order-wip' },
  { key: 'executionHours', label: '工单执行时间(H)', colClass: 'assembly-col-execution' },
]

const preassemblyDetailColumns: DetailColumn[] = [
  { key: 'project', label: '项目', colClass: 'preassembly-col-project' },
  { key: 'workOrderNo', label: '工单号', colClass: 'preassembly-col-order' },
  { key: 'materialNo', label: '料号', colClass: 'preassembly-col-material' },
  { key: 'line', label: '线体', colClass: 'preassembly-col-line' },
  { key: 'orderQty', label: '工单数量', colClass: 'preassembly-col-quantity' },
  { key: 'erpRemainingQty', label: 'ERP未完工数', colClass: 'preassembly-col-erp-remaining' },
  { key: 'mesRemainingQty', label: 'MES未完工数', colClass: 'preassembly-col-mes-remaining' },
  { key: 'notInputQty', label: '未投入数量', colClass: 'preassembly-col-not-input' },
  { key: 'executionHours', label: '工单执行时间(H)', colClass: 'preassembly-col-execution' },
]

const packagingDetailColumns: DetailColumn[] = [
  { key: 'project', label: '项目', colClass: 'packaging-col-project' },
  { key: 'workOrderNo', label: '工单号', colClass: 'packaging-col-order' },
  { key: 'fullMaterialNo', label: '整机料号', colClass: 'packaging-col-full-material' },
  { key: 'headMaterialNo', label: '机头料号', colClass: 'packaging-col-head-material' },
  { key: 'line', label: '线体', colClass: 'packaging-col-line' },
  { key: 'orderQty', label: '工单数量', colClass: 'packaging-col-quantity' },
  { key: 'inputQty', label: '已投入数量', colClass: 'packaging-col-input' },
  { key: 'mesCompletedQty', label: 'MES完工数', colClass: 'packaging-col-mes-completed' },
  { key: 'erpCompletedQty', label: 'ERP完工数', colClass: 'packaging-col-erp-completed' },
  { key: 'executionHours', label: '工单执行时间(H)', colClass: 'packaging-col-execution' },
  { key: 'closeNode', label: '关单节点(3天)', colClass: 'packaging-col-close-node' },
]

const detailColumns = computed(() => {
  if (boardVariant.value === 'assembly') return assemblyDetailColumns
  if (boardVariant.value === 'preassembly') return preassemblyDetailColumns
  if (boardVariant.value === 'packaging') return packagingDetailColumns
  return defaultDetailColumns
})

function getDetailCellValue(row: ReferenceWorkOrder, key: DetailColumnKey): string | number {
  switch (key) {
    case 'appearance1Qty':
      return row.appearance1Qty ?? row.notInputQty
    case 'assemblyWipQty':
      return row.assemblyWipQty ?? row.remainingQty
    case 'appearance2Qty':
      return row.appearance2Qty ?? row.scrapQty
    case 'workOrderWipQty':
      return row.workOrderWipQty ?? row.disassemblyQty
    case 'erpRemainingQty':
      return row.erpRemainingQty ?? row.remainingQty
    case 'mesRemainingQty':
      return row.mesRemainingQty ?? row.remainingQty
    case 'fullMaterialNo':
      return row.fullMaterialNo || row.materialNo
    case 'headMaterialNo':
      return row.headMaterialNo || row.materialNo
    case 'inputQty':
      return row.inputQty ?? row.orderQty
    case 'mesCompletedQty':
      return row.mesCompletedQty ?? row.completedQty
    case 'erpCompletedQty':
      return row.erpCompletedQty ?? row.completedQty
    case 'closeNode':
      return formatCloseNode(row.closeNode)
    default:
      return row[key] ?? 0
  }
}

function getPackagingCompletedValue(row: ReferenceWorkOrder, key: 'mesCompletedQty' | 'erpCompletedQty'): number {
  return key === 'mesCompletedQty'
    ? row.mesCompletedQty ?? row.completedQty
    : row.erpCompletedQty ?? row.completedQty
}

/**
 * 工单WIP明细（C# 组装页「工单WIP」→ HMIWorkOrder/WIPDetail）。
 *
 * 2026-11-05 用户要求「更改为点击跳转新页面展示」：这里不再取数、不再渲染浮层，
 * 只负责把当前看板筛选 + 工单号拼成明细页的 URL。取数、表格、导出都在
 * `@/views/dashboard/WorkOrderWipDetailPage.vue` 里做。
 *
 * 触发条件：组装表 + 调用方给了跳转参数（`wipDetailLinkQuery`）。其它看板（贴片/预组/包装）
 * 不传这个 prop，因此照旧不出现点击入口。
 */
const canShowWipDetail = computed(
  () => boardVariant.value === 'assembly' && Object.keys(props.wipDetailLinkQuery ?? {}).length > 0,
)

/**
 * 明细页 URL：看板筛选 + 工单号 + 产线（仅展示）。
 *
 * 交给 `RouterLink` 渲染成真 `<a href>`（新窗口打开时浏览器才知道完整地址），
 * 这里不再 `router.push` —— 那会把当前看板顶掉。
 * 明细页右上角的「返回」已按用户要求去掉（新窗口看完直接关标签页），
 * 所以不再需要往 URL 里塞 `backPath`。
 */
function wipDetailTo(row: ReferenceWorkOrder) {
  return {
    name: 'work-order-wip-detail',
    query: {
      ...props.wipDetailLinkQuery,
      moCode: row.workOrderNo,
      line: row.line,
    },
  }
}

type PackagingCompletionTone = 'normal' | 'warning' | 'critical' | 'success'

function getPackagingCompletionTone(
  row: ReferenceWorkOrder,
  key: 'mesCompletedQty' | 'erpCompletedQty',
): PackagingCompletionTone {
  if (boardVariant.value !== 'packaging') return 'normal'

  const inputQty = row.inputQty ?? row.orderQty
  const mesCompletedQty = getPackagingCompletedValue(row, 'mesCompletedQty')
  const erpCompletedQty = getPackagingCompletedValue(row, 'erpCompletedQty')
  const isMatched = key === 'mesCompletedQty' ? inputQty === mesCompletedQty : mesCompletedQty === erpCompletedQty

  // Preserve the original HMI priority: a completed match is green regardless of duration;
  // only mismatches are escalated by the 48/60-hour execution-time thresholds.
  if (isMatched) return 'success'
  if (row.executionHours > 60) return 'critical'
  if (row.executionHours > 48) return 'warning'
  return 'normal'
}

function formatCloseNode(value?: string): string {
  const normalized = value?.trim()
  if (!normalized) return '--'

  const match = normalized.match(/^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2}:\d{2})/)
  return match ? `${match[1]} ${match[2]}` : normalized
}

// 对齐 LoadSA/FA/PK/SMTDataNew：48 小时不着色，组装黄到 72，其余制程黄到 60（含上界）。
const executionTone = (value: number) => {
  const criticalHours = boardVariant.value === 'assembly' ? 72 : 60
  return value > criticalHours ? 'critical' : value > 48 ? 'warning' : 'normal'
}

const getValue = (source: Record<string, unknown>, keys: string[]) =>
  keys.map((key) => source[key]).find((value) => value !== undefined && value !== null && value !== '')

function numberFrom(source: Record<string, unknown>, keys: string[]): number {
  const value = Number(getValue(source, keys) ?? 0)
  return Number.isFinite(value) ? value : 0
}

function optionalNumberFrom(source: Record<string, unknown>, keys: string[]): number | undefined {
  const raw = getValue(source, keys)
  if (raw === undefined || raw === null || raw === '') return undefined
  const value = Number(raw)
  return Number.isFinite(value) ? value : undefined
}

function isReworkValue(value: unknown): boolean {
  if (value === true || value === 1) return true
  const normalized = String(value ?? '').trim().toLowerCase()
  return ['rework', 'repair', '返工', '维修', '是', 'true', '1'].includes(normalized)
}

function isReworkRow(row: ReferenceWorkOrder): boolean {
  return row.orderType === 'rework'
}

function aggregateRows(sourceRows: ReferenceWorkOrder[]): WorkOrderSummary[] {
  const summary = new Map<string, WorkOrderSummary>()
  sourceRows.forEach((row) => {
    const project = row.project || '未指定项目'
    const current = summary.get(project) || {
      project,
      orderCount: 0,
      inputQty: 0,
      completedCount: 0,
      unfinishedCount: 0,
    }
    current.orderCount += 1
    current.inputQty = (current.inputQty ?? 0) + (row.inputQty ?? row.orderQty)
    current.completedCount += row.completedQty
    current.unfinishedCount += row.remainingQty
    summary.set(project, current)
  })
  return Array.from(summary.values())
}

function aggregateNormalRows(sourceRows: ReferenceWorkOrder[]): NormalWorkOrderSummary[] {
  const summary = new Map<string, NormalWorkOrderSummary>()
  sourceRows.forEach((row) => {
    const project = row.project || '未指定项目'
    const current = summary.get(project) || {
      project,
      defect: 0,
      orderCount: 0,
      inputQty: 0,
      completedCount: 0,
      unfinishedCount: 0,
    }
    current.defect += row.defectQty ?? row.scrapQty + row.disassemblyQty
    current.orderCount += 1
    current.inputQty = (current.inputQty ?? 0) + (row.inputQty ?? row.orderQty)
    current.completedCount += row.completedQty
    current.unfinishedCount += row.remainingQty
    summary.set(project, current)
  })
  return Array.from(summary.values())
}

function normalizeSummaryRows(payload: unknown, includeDefect: boolean): NormalWorkOrderSummary[] | WorkOrderSummary[] {
  if (!Array.isArray(payload)) return []
  return payload
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const source = item as Record<string, unknown>
      const inputQty = optionalNumberFrom(source, ['inputQty'])
      const base: WorkOrderSummary = {
        project: String(getValue(source, ['project', 'projectCode', 'model', 'item']) ?? '未指定项目'),
        orderCount: numberFrom(source, ['orderCount', 'workOrderCount', 'count', 'orderQuantity']),
        ...(inputQty === undefined ? {} : { inputQty }),
        completedCount: numberFrom(source, ['completedCount', 'completedQty', 'completed', 'finishCount']),
        unfinishedCount: numberFrom(source, ['unfinishedCount', 'unfinishedQty', 'remainingQty', 'remaining']),
      }
      return includeDefect
        ? { ...base, defect: numberFrom(source, ['defect', 'defectQty', 'badCount', 'ngQty', 'scrapQty']) }
        : base
    })
    .filter((item): item is NormalWorkOrderSummary | WorkOrderSummary => Boolean(item))
}

const normalSummaryRows = computed<NormalWorkOrderSummary[]>(() =>
  hasPayloadSummary.value ? normalSummaryData.value : aggregateNormalRows(rows.value.filter((row) => !isReworkRow(row))),
)

const reworkSummaryRows = computed<WorkOrderSummary[]>(() =>
  hasPayloadSummary.value ? reworkSummaryData.value : aggregateRows(rows.value.filter(isReworkRow)),
)

// 返工汇总固定 7 行可视区，超出部分在卡片内滚动，不足则补空白行。
const REWORK_SUMMARY_ROW_COUNT = 7
// 空态提示占一行，其余位置补空白行，固定可视行数不会被撑破。
const reworkSummaryBodyRowCount = computed(() => Math.max(1, reworkSummaryRows.value.length))
const reworkSummaryPadRowCount = computed(() => Math.max(0, REWORK_SUMMARY_ROW_COUNT - reworkSummaryBodyRowCount.value))

// 正常汇总固定 5 行可视区，同样补空白行、超出滚动。
const NORMAL_SUMMARY_ROW_COUNT = 5
const normalSummaryBodyRowCount = computed(() => Math.max(1, normalSummaryRows.value.length))
const normalSummaryPadRowCount = computed(() => Math.max(0, NORMAL_SUMMARY_ROW_COUNT - normalSummaryBodyRowCount.value))

// 空白行的列数必须与表头一致（#28(a)：每列之间要有分隔线）。
const normalSummaryColumns = ['项目', '不良', '工单数量', '完工数量', '未完工数']
const reworkSummaryColumns = ['项目', '工单数量', '完工数量', '未完工数']

/*
 * #28(b)/#29：两张汇总卡片必须正好填满左侧栏，表格下方不留空白背景。
 * 标题栏、表头及数据行共用 --summary-row-height：
 *   卡片间距 + 外框 2px×2 + (2 个标题 + 2 行表头 + 5 + 7 行数据) × 行高 = 栏内高度。
 * 直接按栏高反解，避免标题高度与行高互相测量造成反馈重排。
 * 正常卡片给确定高度，返工卡片用 1fr 吃掉余量，两者相加等于栏内高度。
 */
const SUMMARY_TABLE_ROW_COUNT = NORMAL_SUMMARY_ROW_COUNT + REWORK_SUMMARY_ROW_COUNT + 4

/*
 * 每张卡片在「行高」之外还要吃掉的像素，必须全部计入反解，否则容器会溢出 1~2px，
 * `overflow-y: auto` 就会长出**不该出现的滚动条**（2026-11-05 现场反馈：数据没超出也在滚）。
 *
 *   SUMMARY_TABLE_BORDER_PX  表格自身上下边框（2）
 *   SUMMARY_WRAP_BORDER_PX   滚动容器的底边线（1，见 .summary-table-wrap 的注释）
 *   SUMMARY_SLACK_TOTAL     ? 两张卡片合计预留的余量（相机型差异，见下）
 *   SUMMARY_SLACK_NORMAL     分给「正常汇总」卡片的余量
 */
const SUMMARY_TABLE_BORDER_PX = 2
const SUMMARY_WRAP_BORDER_PX = 1
const SUMMARY_CARD_FRAME_PX = SUMMARY_TABLE_BORDER_PX + SUMMARY_WRAP_BORDER_PX
const SUMMARY_SLACK_TOTAL = 2
const SUMMARY_SLACK_NORMAL = 1
const SUMMARY_ROW_MIN_PX = 24
const summaryRailRef = ref<HTMLElement | null>(null)
const summaryRowHeight = ref(52)

const summaryRailStyle = computed(() => {
  const normalCardHeight = SUMMARY_CARD_FRAME_PX + SUMMARY_SLACK_NORMAL
    + (NORMAL_SUMMARY_ROW_COUNT + 2) * summaryRowHeight.value
  return {
    '--summary-row-height': `${summaryRowHeight.value}px`,
    gridTemplateRows: `${normalCardHeight}px minmax(0, 1fr)`,
  }
})

function fitSummaryRail() {
  const rail = summaryRailRef.value
  if (!rail) return

  const railStyle = window.getComputedStyle(rail)
  const gap = Number.parseFloat(railStyle.rowGap) || 0
  const innerHeight = rail.clientHeight
    - (Number.parseFloat(railStyle.paddingTop) || 0)
    - (Number.parseFloat(railStyle.paddingBottom) || 0)
  /*
   * 行高按可视区反解，并把「表框 + 容器底边线 + 预留余量」都先减掉；
   * 取整一律**向下**到 0.1px：宁可整体矮一点（下方留 1px 背景，肉眼看不出来，
   * 而且底边线由容器自己画），也不能让表格比容器高 —— 高出来的每一像素都会变成滚动条。
   */
  const available = innerHeight - gap - SUMMARY_CARD_FRAME_PX * 2 - SUMMARY_SLACK_TOTAL
  const nextHeight = Math.max(SUMMARY_ROW_MIN_PX, available / SUMMARY_TABLE_ROW_COUNT)
  const rounded = Math.floor(nextHeight * 10) / 10
  // 误差只可能来自取整，保留 0.5px 容差避免反复重排。
  if (Math.abs(rounded - summaryRowHeight.value) < 0.5) return
  summaryRowHeight.value = rounded
}

const detailScrollRef = ref<HTMLElement | null>(null)
// 仅手动翻页，每页按可视高度确定行数；不足一页时补空白网格。
const detailPageSize = ref(1)
const currentDetailPage = ref(1)
const detailRowHeight = ref(56)
const detailAreaStyle = computed(() => ({
  '--reference-table-row-height': `${detailRowHeight.value}px`,
  // 折叠边框下，一行的实际高度包含 1px 分隔线。
  '--reference-pagination-height': `${summaryRowHeight.value + 1}px`,
}))
// 用稳定的目标行高计算页大小，避免测量自适应后的行高导致行数反复变化。
const DETAIL_ROW_HEIGHT = 56
let detailResizeObserver: ResizeObserver | null = null

const visibleDetailRows = computed(() => projectHmiSmtVisibleRows(rows.value))
const totalDetailPages = computed(() => Math.max(1, Math.ceil(visibleDetailRows.value.length / detailPageSize.value)))
const pagedDetailRows = computed(() => {
  const start = (currentDetailPage.value - 1) * detailPageSize.value
  return visibleDetailRows.value.slice(start, start + detailPageSize.value)
})
// 空态提示占一行，其余位置同样补空白行，避免表格底部露出背景。
const detailBodyRowCount = computed(() => Math.max(1, pagedDetailRows.value.length))
const detailPadRowCount = computed(() => Math.max(0, detailPageSize.value - detailBodyRowCount.value))

function changeDetailPage(direction: number) {
  currentDetailPage.value = Math.min(totalDetailPages.value, Math.max(1, currentDetailPage.value + direction))
}

watch([totalDetailPages, detailPageSize], () => {
  currentDetailPage.value = Math.min(currentDetailPage.value, totalDetailPages.value)
})
watch(currentDetailPage, () => {
  if (detailScrollRef.value) detailScrollRef.value.scrollTop = 0
}, { flush: 'post' })

function measureDetailPageSize() {
  const container = detailScrollRef.value
  if (!container || container.clientHeight <= 0) return

  // 使用布局像素，兼容 Portal 预览缩放。表头与数据行等高，并铺满到对齐线。
  const availableHeight = Math.max(0, container.clientHeight - 1)
  detailPageSize.value = Math.max(1, Math.floor(availableHeight / DETAIL_ROW_HEIGHT) - 1)
  detailRowHeight.value = Math.max(1, availableHeight / (detailPageSize.value + 1) - 1)
}

function normalizeRows(payload: unknown): ReferenceWorkOrder[] | null {
  if (!Array.isArray(payload)) return null
  return payload
    .map((item, index): ReferenceWorkOrder | null => {
      if (!item || typeof item !== 'object') return null
      const source = item as Record<string, unknown>
      const numberValue = (...keys: string[]) => Number(getValue(source, keys) ?? 0)
      const orderQty = numberValue('orderQty', 'orderQuantity', 'planQty', 'quantity', 'process')
      const completedQty = numberValue('completedQty', 'completed', 'erpComplete', 'wipComplete', 'inputCount')
      const rawDefectQty = getValue(source, ['defectQty', 'defect', 'badCount', 'ngQty'])
      const remainingQty =
        numberValue('remainingQty', 'remaining', 'unfinishedQty', 'uninputCount') ||
        Math.max(orderQty - completedQty, 0)
      const normalizedRow: ReferenceWorkOrder = {
        project: String(getValue(source, ['project', 'model']) ?? ''),
        workOrderNo: String(getValue(source, ['workOrderNo', 'workOrder', 'orderNo']) ?? ''),
        materialNo: String(getValue(source, ['materialNo', 'partNumber', 'materialNumber']) ?? ''),
        line: String(getValue(source, ['line', 'lineBody']) ?? ''),
        orderQty,
        completedQty,
        remainingQty,
        notInputQty: numberValue('notInputQty', 'notInput', 'unreleasedQty'),
        scrapQty: numberValue('scrapQty', 'scrap', 'rejectQty'),
        disassemblyQty: numberValue('disassemblyQty', 'disassembly', 'unpackQty'),
        executionHours: numberValue('executionHours', 'executedHours', 'workOrderExecutionHours', 'executionTime'),
        erpRemainingQty: optionalNumberFrom(source, [
          'erpRemainingQty',
          'erpUnfinishedQty',
          'erpIncompleteQty',
          'erpNotCompletedQty',
          'erpUnfinishedCount',
          'ERP未完工数',
        ]),
        mesRemainingQty: optionalNumberFrom(source, [
          'mesRemainingQty',
          'mesUnfinishedQty',
          'mesIncompleteQty',
          'mesNotCompletedQty',
          'mesUnfinishedCount',
          'MES未完工数',
        ]),
        fullMaterialNo: String(
          getValue(source, ['fullMaterialNo', 'wholeMachineMaterialNo', 'completeMaterialNo', '整机料号']) ?? '',
        ).trim() || undefined,
        headMaterialNo: String(
          getValue(source, ['headMaterialNo', 'machineHeadMaterialNo', 'headNo', '机头料号']) ?? '',
        ).trim() || undefined,
        inputQty: optionalNumberFrom(source, ['inputQty', 'inputCount', 'inQty', '已投入数量']),
        mesCompletedQty: optionalNumberFrom(source, ['mesCompletedQty', 'mesComplete', 'mesFinishedQty', 'mesFinishQty', 'MES完工数']),
        erpCompletedQty: optionalNumberFrom(source, ['erpCompletedQty', 'erpComplete', 'erpFinishedQty', 'erpFinishQty', 'ERP完工数']),
        closeNode: String(
          getValue(source, ['closeNode', 'closeNodeAt', 'closeTime', 'closeDeadline', 'closeAt', '关单节点(3天)']) ?? '',
        // 末尾用下标而非 .at(-1)：Chrome 70 无 Array.prototype.at()（ES2022），
        // 且 core-js 没有对应的 stable 模块可 polyfill。
        ).trim() || (props.disableLiveSubscription || props.dataPayload != null
          ? undefined
          : PACKAGING_CLOSE_NODES[index] || PACKAGING_CLOSE_NODES[PACKAGING_CLOSE_NODES.length - 1]),
        appearance1Qty: numberValue('appearance1Qty', 'appearance1', 'externalAppearance1', 'outsource1', 'notInputQty'),
        assemblyWipQty: numberValue('assemblyWipQty', 'assemblyWip', 'assemblyWipCount', 'wip', 'remainingQty'),
        appearance2Qty: numberValue('appearance2Qty', 'appearance2', 'externalAppearance2', 'outsource2', 'scrapQty'),
        workOrderWipQty: numberValue('workOrderWipQty', 'workOrderWip', 'workOrderWipCount', 'disassemblyQty'),
        defectQty: rawDefectQty === undefined ? undefined : numberValue('defectQty', 'defect', 'badCount', 'ngQty'),
        orderType: isReworkValue(getValue(source, ['orderType', 'workOrderType', 'type', 'isRework', 'rework']))
          ? 'rework'
          : 'normal',
      }
      return isRealHmiSmtRow(source)
        ? markRealHmiSmtRowForBoard(normalizedRow)
        : normalizedRow
    })
    .filter((item): item is ReferenceWorkOrder => Boolean(item))
}

function handleDataUpdate(data: unknown) {
  if (!data || typeof data !== 'object') return
  const payload = data as Record<string, unknown>
  const nextRows = normalizeRows(
    payload.rows ?? payload.workOrderRows ?? payload.workOrderList ?? payload.inProcessWorkOrderData ?? payload.data,
  )
  if (nextRows) rows.value = nextRows

  const nextNormalSummary =
    payload.normalSummaryData ?? payload.normalSummary ?? payload.normalWorkOrderSummary ?? payload.normalSummaryRows
  const nextReworkSummary =
    payload.reworkSummaryData ?? payload.reworkSummary ?? payload.reworkWorkOrderSummary ?? payload.reworkSummaryRows
  const hasNormalSummary = Array.isArray(nextNormalSummary)
  const hasReworkSummary = Array.isArray(nextReworkSummary)
  if (hasNormalSummary || hasReworkSummary) {
    hasPayloadSummary.value = true
    if (hasNormalSummary) normalSummaryData.value = normalizeSummaryRows(nextNormalSummary, true) as NormalWorkOrderSummary[]
    if (hasReworkSummary) reworkSummaryData.value = normalizeSummaryRows(nextReworkSummary, false) as WorkOrderSummary[]
  } else if (nextRows) {
    hasPayloadSummary.value = false
    normalSummaryData.value = []
    reworkSummaryData.value = []
  }

}

watch(
  () => props.dataPayload,
  (payload) => {
    if (payload) handleDataUpdate(payload)
  },
  { immediate: true, deep: true },
)

onMounted(() => {
  detailResizeObserver = new ResizeObserver(() => {
    measureDetailPageSize()
    fitSummaryRail()
  })
  if (detailScrollRef.value) detailResizeObserver.observe(detailScrollRef.value)
  if (summaryRailRef.value) detailResizeObserver.observe(summaryRailRef.value)

  if (!props.disableLiveSubscription) {
    globalWSManager.subscribe(props.subscriptionKey, handleDataUpdate)
    globalWSManager.send({ type: 'subscribe', subscriptionKeys: [props.subscriptionKey] })
  }
  measureDetailPageSize()
  fitSummaryRail()
})

onActivated(() => {
  measureDetailPageSize()
  fitSummaryRail()
})

onUnmounted(() => {
  detailResizeObserver?.disconnect()
  detailResizeObserver = null
  if (!props.disableLiveSubscription) {
    globalWSManager.unsubscribe(props.subscriptionKey, handleDataUpdate)
  }
})
</script>

<template>
  <div
    class="reference-work-order-dashboard"
    :class="{ 'without-legacy-header': hideLegacyHeader }"
    :aria-label="displayTitle"
  >
    <TechHeader v-if="!hideLegacyHeader" height="72px" side-width="610px" right-width="160px" left-slot-position="left" :tech-title="displayTitle" reference-contract>
      <template #left>
        <div v-if="showAssemblySummary || showPackagingTimelyExit" class="reference-indicators" aria-label="及时指标">
          <RouterLink
            class="reference-indicator"
            :to="{ name: 'timely-exit-rate', query: timelyRateLinkQuery }"
            target="_blank"
            rel="noopener noreferrer"
          >及时退机率</RouterLink>
          <RouterLink
            v-if="showAssemblySummary"
            class="reference-indicator"
            :to="{ name: 'timely-repair-rate', query: timelyRateLinkQuery }"
            target="_blank"
            rel="noopener noreferrer"
          >及时维修率</RouterLink>
        </div>
      </template>
      <template #right>
        <img class="reference-customer" src="/customer-mark.svg" alt="示例客户" />
      </template>
    </TechHeader>
    <div
      v-else-if="showAssemblySummary || showPackagingTimelyExit"
      class="reference-indicators reference-indicators--below-header"
      aria-label="及时指标"
    >
      <RouterLink
        class="reference-indicator"
        :to="{ name: 'timely-exit-rate', query: timelyRateLinkQuery }"
        target="_blank"
        rel="noopener noreferrer"
      >及时退机率</RouterLink>
      <RouterLink
        v-if="showAssemblySummary"
        class="reference-indicator"
        :to="{ name: 'timely-repair-rate', query: timelyRateLinkQuery }"
        target="_blank"
        rel="noopener noreferrer"
      >及时维修率</RouterLink>
    </div>

    <main
      class="reference-board-content"
      :class="{
        'has-assembly-summary': showAssemblySummary,
        'without-legacy-header': hideLegacyHeader,
      }"
    >
      <aside
        v-if="showAssemblySummary"
        ref="summaryRailRef"
        class="summary-rail"
        :style="summaryRailStyle"
        aria-label="工单汇总信息"
      >
        <section class="summary-card" aria-labelledby="normal-summary-title">
          <h2 id="normal-summary-title" class="summary-title">正常工单汇总信息</h2>
          <div class="summary-table-wrap" data-detail-row-snap="managed">
            <table class="summary-table normal-summary-table">
              <colgroup>
                <col class="summary-project" />
                <col class="summary-defect" />
                <col class="summary-order-count" />
                <col class="summary-completed" />
                <col class="summary-unfinished" />
              </colgroup>
              <thead>
                <tr>
                  <th>项目</th>
                  <th>不良</th>
                  <th>工单数量</th>
                  <th>完工数量</th>
                  <th>未完工数</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in normalSummaryRows" :key="`normal-${row.project}`">
                  <td class="summary-project-cell" :title="row.project">{{ row.project }}</td>
                  <td class="summary-defect-cell">{{ row.defect }}</td>
                  <td>{{ row.inputQty ?? row.orderCount }}</td>
                  <td>{{ row.completedCount }}</td>
                  <td>{{ row.unfinishedCount }}</td>
                </tr>
                <tr v-if="normalSummaryRows.length === 0" class="summary-empty-row">
                  <td colspan="5">暂无数据</td>
                </tr>
                <tr
                  v-for="index in normalSummaryPadRowCount"
                  :key="`normal-pad-${index}`"
                  class="detail-table-pad-row"
                  aria-hidden="true"
                >
                  <!-- 逐列输出空白单元格，列分隔线才能像原型一样贯穿空白行（#28(a)）。 -->
                  <td v-for="column in normalSummaryColumns" :key="column">&nbsp;</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="summary-card rework-summary-card" aria-labelledby="rework-summary-title">
          <h2 id="rework-summary-title" class="summary-title">返工工单汇总信息</h2>
          <div class="summary-table-wrap" data-detail-row-snap="managed">
            <table class="summary-table">
              <colgroup>
                <col class="summary-project" />
                <col class="summary-order-count" />
                <col class="summary-completed" />
                <col class="summary-unfinished" />
              </colgroup>
              <thead>
                <tr>
                  <th>项目</th>
                  <th>工单数量</th>
                  <th>完工数量</th>
                  <th>未完工数</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in reworkSummaryRows" :key="`rework-${row.project}`">
                  <td>{{ row.project }}</td>
                  <td>{{ row.inputQty ?? row.orderCount }}</td>
                  <td>{{ row.completedCount }}</td>
                  <td>{{ row.unfinishedCount }}</td>
                </tr>
                <tr v-if="reworkSummaryRows.length === 0" class="summary-empty-row">
                  <td colspan="4">暂无数据</td>
                </tr>
                <tr
                  v-for="index in reworkSummaryPadRowCount"
                  :key="`rework-pad-${index}`"
                  class="detail-table-pad-row"
                  aria-hidden="true"
                >
                  <td v-for="column in reworkSummaryColumns" :key="column">&nbsp;</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </aside>

      <section class="reference-table-area" :style="detailAreaStyle" aria-label="在制工单明细">
        <div ref="detailScrollRef" class="reference-table-scroll" data-detail-row-snap="managed">
          <table
            class="reference-table"
            :class="{
              'assembly-detail-table': showAssemblySummary,
              'preassembly-detail-table': boardVariant === 'preassembly',
              'packaging-detail-table': boardVariant === 'packaging',
            }"
          >
        <colgroup>
          <col v-for="column in detailColumns" :key="column.key" :class="column.colClass" />
        </colgroup>
        <thead>
          <tr>
            <th v-for="column in detailColumns" :key="column.key">{{ column.label }}</th>
          </tr>
        </thead>
            <tbody>
              <tr v-for="(row, rowIndex) in pagedDetailRows" :key="`${row.workOrderNo}-${rowIndex}`">
                <td
                  v-for="column in detailColumns"
                  :key="column.key"
                  :class="[
                    column.key === 'executionHours' ? ['execution-cell', `is-${executionTone(row.executionHours)}`] : undefined,
                    column.key === 'mesCompletedQty'
                      ? `mes-completed-tone-${getPackagingCompletionTone(row, 'mesCompletedQty')}`
                      : undefined,
                    column.key === 'erpCompletedQty'
                      ? `erp-completed-tone-${getPackagingCompletionTone(row, 'erpCompletedQty')}`
                      : undefined,
                  ]"
                >
                  <!--
                    2026-11-05：工单WIP明细改为**浏览器新窗口**打开（用户要求「需浏览器新窗口打开」）。
                    用 RouterLink + target="_blank"（与同看板「及时退机率/及时维修率」一致）：
                    原生新标签页，中键/⌘点击都按浏览器习惯走，不占当前看板。
                  -->
                  <RouterLink
                    v-if="column.key === 'workOrderWipQty' && canShowWipDetail"
                    class="wip-detail-trigger"
                    :to="wipDetailTo(row)"
                    :title="`在新窗口打开 ${row.workOrderNo} 工单WIP明细`"
                    target="_blank"
                    rel="noopener noreferrer"
                  >{{ getDetailCellValue(row, column.key) }}</RouterLink>
                  <template v-else>{{ getDetailCellValue(row, column.key) }}</template>
                </td>
              </tr>
              <tr v-if="visibleDetailRows.length === 0" class="empty-row">
                <td :colspan="detailColumns.length">暂无工单数据</td>
              </tr>
              <tr
                v-for="index in detailPadRowCount"
                :key="`detail-pad-${index}`"
                class="detail-table-pad-row"
                aria-hidden="true"
              >
                <!-- #R14：补空白格必须逐列输出。colspan 的单格在 border-collapse 下只画外框，
                     拿不到折叠边框的列线，空白区就只剩横线、竖线整段消失。 -->
                <td v-for="column in detailColumns" :key="column.key">&nbsp;</td>
              </tr>
            </tbody>
          </table>
        </div>
        <nav class="reference-pagination" aria-label="在制工单明细分页">
          <button type="button" :disabled="currentDetailPage === 1" @click="changeDetailPage(-1)">上一页</button>
          <span aria-live="polite">第 {{ currentDetailPage }} / {{ totalDetailPages }} 页 · 共 {{ visibleDetailRows.length }} 条</span>
          <button type="button" :disabled="currentDetailPage === totalDetailPages" @click="changeDetailPage(1)">下一页</button>
        </nav>
      </section>
    </main>
  </div>
</template>

<style scoped>
.reference-work-order-dashboard {
  /*
   * 2026-11-05 用户要求「添加背景图，背景透明化 参考生产工序WIP看板」：
   * 底图挂在页面根元素（`.assembly-work-order-page`，见
   * `AssemblyWorkOrderQueryDashboard.vue`），本组件不再自己铺底色，而是把
   * 「看板底色 / 表格与卡片填充」都置为透明，让底图透上来——与
   * `ProductionProcessWIPDashboard.vue` 的做法一致：
   *   · `--reference-bg`      看板根背景（原来是 --line-body-primary-bg 实色）
   *   · `--reference-surface` 明细表 / 汇总表 / 汇总卡片 / 数据单元格的填充色
   * 语义色不动：表头（`--reference-header` 与汇总表绿/蓝表头）、工单执行时间的
   * 红/黄/绿状态底色都是实色，仍压得住底图，保证可读性。
   */
  --reference-bg: transparent;
  --reference-surface: transparent;
  --reference-grid: rgba(173, 181, 195, 0.52);
  --reference-header: #cc787a;
  /*
   * R83（用户 2026-10-12：「不变动布局、不造成文字省略、不造成换行」下「字体尽可能调大」+
   * 「2 个样式（组装 / 其他）所有表格字体都调大」+「主体大小统一」）：
   * 表头 / 数据行各**一个统一字号**，汇总表与明细表、组装与预组/包装/贴片全部共用，
   * 不再有 15/16/20 各写一套。数值是实测顶格值减 1px 安全余量：
   *   · 表头 25px —— 瓶颈是包装明细「MES完工数」（6% 列，140px 内容盒，余量 5.5px）；
   *   · 数据 32px —— 瓶颈移到**不参与列宽重分**的两列：包装「关单节点(3天)」
   *     （19 位时间戳，302px 内容盒，余量 10.9px）与组装「外观1/外观2」（5% 列，76px 内容盒，
   *     4 位数量，余量 4.8px）；再 +1px（33）两者只剩 ~2px，风险大于收益。
   * 门禁：`scripts/acceptance/r83-hmi-workorder-table-font.mjs`（真实后端 + 四个样式逐格量溢出，
   * 且逐行扫全部数据行）。
   */
  --reference-table-header-font-size: 25px;
  --reference-table-body-font-size: 32px;
  /* #28：明细表表头行与数据行共用同一行高，行数据此按面板高度换算。 */
  --reference-table-row-height: 56px;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  color: #f7f7fa;
  background: var(--reference-bg);
  font-family: Arial, 'Microsoft YaHei', 'PingFang SC', sans-serif;
  font-variant-numeric: tabular-nums;
}
.reference-header {
  position: relative;
  display: flex;
  align-items: flex-start;
  width: 100%;
  height: 72px;
  padding: 0 16px 0 20px;
  background-color: var(--line-body-secondary-bg, #0e1e35);
  background-image: url('/header-bg.png');
  background-position: center;
  background-size: 100% 100%;
  background-repeat: no-repeat;
}
.reference-brand {
  display: block;
  /* #7（0926 用户裁定「统一全部调整」）：LOGO 规格只从全局令牌取
     （数值见 `src/styles/tech-theme.css` 的 `--brand-logo-*`，当前 230.4×46.08）。
     本块由 `hideLegacyHeader` 控制，在制工单看板当前不渲染。 */
  flex: 0 0 var(--brand-logo-width, 192px);
  width: var(--brand-logo-width, 192px);
  height: var(--brand-logo-height, 38.4px);
  margin-top: 3px;
  object-fit: contain;
  object-position: left center;
}
.reference-indicators {
  display: flex;
  align-items: center;
  margin: 10px 0 0 28px;
}

.reference-indicators--below-header {
  flex: 0 0 auto;
  margin: 0 0 6px 12px;
}
.reference-indicator {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 40px;
  padding: 0 22px;
  box-sizing: border-box;
  border: 1px solid rgba(8, 229, 243, 0.85);
  border-radius: 20px;
  color: #08e5f3;
  background: rgba(8, 229, 243, 0.10);
  text-decoration: none;
  cursor: pointer;
  font:
    700 21px/1 Arial,
    'Microsoft YaHei',
    'PingFang SC',
    sans-serif;
  text-align: center;
  white-space: nowrap;
  text-shadow: 0 0 8px rgba(8, 229, 243, 0.35);
  transition: color 0.2s ease, background-color 0.2s ease, box-shadow 0.2s ease;
}
.reference-indicator + .reference-indicator {
  margin-left: 12px;
}
.reference-indicator:hover {
  color: #0a1628;
  background: #08e5f3;
  box-shadow: 0 0 14px rgba(8, 229, 243, 0.6);
}
.reference-title {
  position: absolute;
  top: 6px;
  left: 50%;
  min-width: 0;
  margin: 0;
  color: #08e5f3;
  font-size: 42px;
  font-weight: 700;
  line-height: 1;
  text-align: center;
  white-space: nowrap;
  transform: translateX(-50%);
}
.reference-customer {
  display: block;
  width: 54px;
  height: 54px;
  margin: 9px 0 0 auto;
  object-fit: contain;
}
.reference-table-area {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  width: auto;
  min-width: 0;
  min-height: 0;
  height: 100%;
  padding: 0 0 14px 19px;
  overflow: hidden;
}
.reference-table-scroll {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  /* 分页区独立于表格；较小窗口下仍允许手动滚动。 */
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: rgba(4, 196, 231, 0.5) transparent;
}
.reference-pagination {
  flex: 0 0 var(--reference-pagination-height, 53px);
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 0;
  color: #cce9fa;
  font-size: 18px;
  white-space: nowrap;
}
.reference-pagination button {
  margin: 0 18px;
  padding: 4px 18px;
  border: 1px solid #1687ce;
  border-radius: 4px;
  color: #e6f6ff;
  background: #123553;
  font: inherit;
  cursor: pointer;
}
.reference-pagination button:hover:not(:disabled) {
  background: #1687ce;
}
.reference-pagination button:disabled {
  opacity: 0.4;
  cursor: default;
}
.reference-board-content {
  display: flex;
  width: 100%;
  height: calc(100% - 72px);
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.reference-board-content.without-legacy-header {
  flex: 1;
  height: auto;
  min-height: 0;
}
.summary-rail {
  display: grid;
  flex: 0 0 33.3333%;
  /* 正常汇总高度（标题 + 表头行 + 5 行数据）由脚本按栏高反解后内联覆盖，
     返工汇总用 1fr 吃掉余量：两张表正好铺满，下方不留空白背景。 */
  grid-template-rows: auto minmax(0, 1fr);
  gap: 18px;
  width: 33.3333%;
  min-width: 0;
  min-height: 0;
  padding: 0 8px 14px 19px;
  overflow: hidden;
}
.summary-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--reference-surface);
}
.summary-title {
  flex: 0 0 var(--summary-row-height, 52px);
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  margin: 0;
  padding: 0 10px;
  border: 1px solid rgba(80, 180, 89, 0.72);
  color: #fff;
  background: #008a00;
  font-size: 28px;
  font-weight: 700;
  line-height: 1;
  text-align: center;
  white-space: nowrap;
}
.summary-table-wrap {
  flex: 1 1 auto;
  min-height: 0;
  /* 可视行数固定：数据不足由空白行补齐，超出后在本卡片内纵向滚动。 */
  overflow-x: hidden;
  overflow-y: auto;
  /*
   * 底边线画在**滚动容器自己**身上，不再依赖「表格高度恰好等于容器高度」。
   *
   * 现场（Windows + 那台机器的 Chrome）反馈「左侧表格底部线条消失」：汇总表的
   * 表框/字体度量比本地多出 1~2px，表格就比这个滚动容器高一点，最后一行（连同
   * 它的下边框和表格自身的 border-bottom）全被 `overflow` 裁掉 —— 竖线到边就断，
   * 底边线整个不见。容器自身的边框不参与内容裁剪，永远画得出来，于是换任何
   * 浏览器/缩放/字体都不会再丢线（多出的 1px 正好把表格自身那条被裁掉的线补齐，
   * 正常环境下粗细不变）。
   */
  border-bottom: 1px solid var(--reference-grid);
  /* 汇总表有 sticky 表头，禁止全局行吸附把首行推到表头后面，确保滚动到顶部停在第一行。 */
  scroll-snap-type: none !important;
  scroll-padding-top: 0 !important;
}
.summary-table {
  width: 100%;
  height: auto;
  table-layout: fixed;
  border-collapse: collapse;
  border: 1px solid var(--reference-grid);
  background: var(--reference-surface);
}
.summary-table col.summary-project {
  width: 22%;
}
.summary-table col.summary-defect {
  width: 17%;
}
.summary-table col.summary-order-count {
  width: 21%;
}
.summary-table col.summary-completed {
  width: 20%;
}
.summary-table col.summary-unfinished {
  width: 20%;
}
.normal-summary-table col.summary-project {
  width: 32%;
}
.normal-summary-table col.summary-defect {
  width: 13%;
}
.normal-summary-table col.summary-order-count {
  width: 15%;
}
.summary-table th,
.summary-table td {
  /* #28(c)/#29：表头行与数据行共用 --summary-row-height（由脚本按栏高反解），两者行高一致。 */
  height: var(--summary-row-height, 52px);
  overflow: hidden;
  border: 1px solid var(--reference-grid);
  text-align: center;
  text-overflow: clip;
  white-space: nowrap;
}
.summary-table-wrap tbody tr {
  scroll-snap-align: none !important;
}
.summary-table th {
  padding: 0 5px;
  color: #fff;
  background: #008a00;
  font-size: var(--reference-table-header-font-size, 25px);
  font-weight: 700;
  line-height: 1;
}
.summary-table td {
  padding: 0 5px;
  color: #f7f7f8;
  background: var(--reference-surface);
  font-size: var(--reference-table-body-font-size, 32px);
  font-weight: 400;
  line-height: 1;
}
.summary-table td.summary-defect-cell {
  color: #f7f7f8;
}
.summary-table td.summary-project-cell {
  text-overflow: ellipsis;
}
.summary-table .summary-empty-row td {
  color: rgba(255, 255, 255, 0.76);
  font-size: var(--reference-table-body-font-size, 32px);
}
.reference-table {
  width: 100%;
  height: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  border: 1px solid var(--reference-grid);
  /* 顶部沿用表头边线，底部保留明确外框，避免明细表收尾处与看板背景融在一起。 */
  border-top-width: 0;
  border-bottom-width: 1px;
  background: var(--reference-surface);
}
.reference-table col.col-project {
  width: 10%;
}
.reference-table col.col-order {
  width: 21%;
}
.reference-table col.col-material {
  width: 14%;
}
.reference-table col.col-line {
  width: 7%;
}
.reference-table col.col-quantity {
  width: 7%;
}
.reference-table col.col-completed {
  width: 7%;
}
.reference-table col.col-remaining {
  width: 8%;
}
.reference-table col.col-not-input {
  width: 7%;
}
.reference-table col.col-scrap {
  width: 5%;
}
.reference-table col.col-disassembly {
  width: 5%;
}
.reference-table col.col-execution {
  width: 9%;
}
.assembly-detail-table col.assembly-col-project {
  width: 15%;
}
.assembly-detail-table col.assembly-col-line {
  /* R83：包装/组装两套明细表的「文字前后净空一致」列宽（见下方 .packaging-detail-table 同组注释）。 */
  width: 7.18%;
}
.assembly-detail-table col.assembly-col-order {
  width: 21.82%;
}
.assembly-detail-table col.assembly-col-quantity {
  width: 7%;
}
.assembly-detail-table col.assembly-col-input {
  width: 8%;
}
.assembly-detail-table col.assembly-col-appearance {
  width: 5%;
}
.assembly-detail-table col.assembly-col-assembly-wip {
  width: 8%;
}
.assembly-detail-table col.assembly-col-work-order-wip {
  width: 8%;
}
.assembly-detail-table col.assembly-col-execution {
  width: 15%;
}
.preassembly-detail-table col.preassembly-col-project {
  width: 12%;
}
.preassembly-detail-table col.preassembly-col-order {
  width: 23%;
}
.preassembly-detail-table col.preassembly-col-material {
  width: 17%;
}
.preassembly-detail-table col.preassembly-col-line {
  width: 7%;
}
.preassembly-detail-table col.preassembly-col-quantity {
  width: 8%;
}
.preassembly-detail-table col.preassembly-col-erp-remaining,
.preassembly-detail-table col.preassembly-col-mes-remaining {
  width: 9%;
}
.preassembly-detail-table col.preassembly-col-not-input {
  width: 6%;
}
.preassembly-detail-table col.preassembly-col-execution {
  width: 9%;
}
.packaging-detail-table col.packaging-col-project {
  width: 10%;
}
.packaging-detail-table col.packaging-col-order {
  /*
   * R83（用户 2026-10-12：「工单号 / 整机料号 / 机头料号 / 线体 这 4 列……让其文字前后的空白看起来一致，
   * 就在这 4 列中调整」）：把这 4 列的宽度按「内容宽 + 相同净空」重分，四列百分比之和保持 44%
   * （与改前一致），因此**其余 7 列宽度一字未动**。
   * 算例（2K 实测，字号 32px，内容盒 = 列宽 − 8px padding，取全表最宽值）：
   *   工单号 338.0（18 位）/ 整机料号 249.1（13 位）/ 机头料号 249.1 / 线体 92.5
   *   → 组内可用 1060px → 每列净空 (1060 − 928.7) / 4 = 32.8px → 按此回写百分比。
   */
  width: 15.24%;
}
.packaging-detail-table col.packaging-col-full-material,
.packaging-detail-table col.packaging-col-head-material {
  width: 11.67%;
}
.packaging-detail-table col.packaging-col-line {
  width: 5.42%;
}
.packaging-detail-table col.packaging-col-quantity,
.packaging-detail-table col.packaging-col-input,
.packaging-detail-table col.packaging-col-mes-completed,
.packaging-detail-table col.packaging-col-erp-completed {
  width: 6%;
}
.packaging-detail-table col.packaging-col-execution {
  width: 10.5%;
}
.packaging-detail-table col.packaging-col-close-node {
  width: 12.5%;
}
.reference-table th,
.reference-table td {
  overflow: hidden;
  border: 1px solid var(--reference-grid);
  text-align: center;
  text-overflow: clip;
  white-space: nowrap;
}
.reference-table thead th {
  position: sticky;
  top: 0;
  z-index: 2;
}
.reference-table th {
  height: var(--reference-table-row-height, 56px);
  padding: 0 4px;
  color: #fff;
  background: var(--reference-header);
  font-size: var(--reference-table-header-font-size, 25px);
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
  word-break: keep-all;
  overflow-wrap: normal;
}
.reference-table td {
  height: var(--reference-table-row-height, 56px);
  padding: 0 8px;
  color: #f7f7f8;
  background: var(--reference-surface);
  font-size: var(--reference-table-body-font-size, 32px);
  font-weight: 400;
  line-height: 1;
}
.reference-table td.execution-cell {
  padding-right: 9px;
  padding-left: 9px;
}
.reference-table td.execution-cell.is-critical {
  color: #fff;
  background: #ff2418;
}
.reference-table td.execution-cell.is-warning {
  color: #000;
  background: #fff400;
}
.reference-table td.execution-cell.is-normal {
  color: #f7f7f8;
  background: var(--reference-surface);
}
.reference-table .empty-row td {
  color: rgba(255, 255, 255, 0.78);
  font-size: var(--reference-table-body-font-size, 32px);
}
/* 明细表/汇总表数据不足时补空白行：文字透明但保留网格线，避免底部露出看板背景。 */
.reference-table .detail-table-pad-row td,
.summary-table .detail-table-pad-row td {
  color: transparent;
  user-select: none;
}

/* 返工汇总区域保留亮蓝表头，表格分隔线统一使用中性网格色。 */
.rework-summary-card .summary-title,
.rework-summary-card .summary-table th {
  background: #0000ff;
}
.rework-summary-card .summary-table {
  border-color: var(--reference-grid);
}
.rework-summary-card .summary-table th,
.rework-summary-card .summary-table td {
  border-color: var(--reference-grid);
}

/* 左侧汇总栏出现时，给右侧明细表留出更充足的文字空间。 */
.reference-board-content.has-assembly-summary .summary-title {
  font-size: 22px;
}
.reference-board-content.has-assembly-summary .reference-table th {
  padding: 0 3px;
  line-height: 1;
}
.reference-board-content.has-assembly-summary .reference-table td,
.reference-board-content.has-assembly-summary .reference-table td.execution-cell {
  padding-right: 4px;
  padding-left: 4px;
}
.preassembly-detail-table th,
.packaging-detail-table th {
  padding-right: 4px;
  padding-left: 4px;
  line-height: 1;
  white-space: nowrap;
  word-break: keep-all;
  overflow-wrap: normal;
}
.preassembly-detail-table td,
.packaging-detail-table td {
  padding-right: 4px;
  padding-left: 4px;
}
.packaging-detail-table td:last-child {
  padding-right: 3px;
  padding-left: 3px;
  letter-spacing: -0.01em;
  white-space: nowrap;
}
.packaging-detail-table td.mes-completed-tone-warning,
.packaging-detail-table td.erp-completed-tone-warning {
  color: #e6e45c;
}
.packaging-detail-table td.mes-completed-tone-critical,
.packaging-detail-table td.erp-completed-tone-critical {
  color: #ff4d4f;
}
.packaging-detail-table td.mes-completed-tone-success,
.packaging-detail-table td.erp-completed-tone-success {
  color: #20b54b;
}
@media (max-width: 1180px) {
  .reference-header {
    padding-left: 14px;
  }
  .reference-brand {
    /* R12：窄屏变体保持原设计比例（160/192 = 83.3%）——但**不再写死具体像素**，
       改为从全局令牌推导，这样以后改令牌时它不会又变成「第四种尺寸」。
       注：本块由 `hideLegacyHeader` 控制，在制工单看板当前不渲染。 */
    flex-basis: calc(var(--brand-logo-width, 192px) * 0.833);
    width: calc(var(--brand-logo-width, 192px) * 0.833);
    height: calc(var(--brand-logo-height, 38.4px) * 0.833);
  }
  .reference-indicators {
    margin-left: 20px;
  }
  .reference-indicator {
    padding: 0 18px;
    font-size: 17px;
  }
  .reference-title {
    font-size: 31px;
  }
  .reference-customer {
    width: 44px;
    height: 44px;
  }
  .reference-table-area {
    padding-right: 0;
    padding-left: 10px;
  }
  .summary-rail {
    gap: 10px;
    padding-left: 10px;
  }
  .summary-title {
    font-size: 19px;
  }
  /* 左右表格沿用共用字号，窄视口不再分别缩小字体。 */
}

.wip-detail-trigger {
  display: inline-block;
  padding: 0;
  border: 0;
  color: #08e5f3;
  background: none;
  font: inherit;
  line-height: inherit;
  text-decoration: underline dotted;
  -webkit-tap-highlight-color: transparent;
  cursor: pointer;
}
.wip-detail-trigger:hover {
  color: #7ef5ff;
}
.wip-detail-trigger:focus {
  color: #7ef5ff;
  outline: none;
}
.wip-detail-trigger:focus-visible {
  outline: 2px solid rgba(126, 245, 255, 0.75);
  outline-offset: 2px;
}
</style>
