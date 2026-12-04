<script setup lang="ts">
/**
 * 设备保养看板
 *
 * 日/周点检使用与 SMT 吸嘴使用看板“在线吸嘴状态”一致的横向线体矩阵：
 * 可视区域完整展示 20 条线体、每列 25 行设备格，超出设备可纵向滚动，线体列与底部线体名称保持等宽等高。
 * 月季年点检保留周期计划总览，避免改变既有数据语义。
 */

import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import TechHeader from '@/components/common/TechHeader.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import IndustrialIcon from '@/components/dashboard/IndustrialIcon.vue'
import { globalWSManager } from '@/websocket/globalManager'
import { isDashboardApiMode } from '@/api/dashboardMode'
import { fetchEquipmentMaintenanceSnapshot } from '@/api/legacyDashboardSnapshots'
import { filterEquipmentMaintenanceTreeByProcessSection, resolveEffectiveProcessSection, summarizeEquipmentMaintenanceLines, parseEquipmentMaintenanceLineValues } from '@/api/kbn09EquipmentMaintenanceMapping'
import {
  resolveEquipmentMaintenanceMesScope,
  normalizeEquipmentMaintenanceSscode,
  type EquipmentMaintenanceTblssLine,
} from '@/api/kbn09EquipmentMaintenanceMesDiscovery'
import { fetchEquipmentMaintenanceAllTblssLines } from '@/api/kbn09EquipmentMaintenanceMesApi'
import {
  clearEquipmentMaintenanceBoardLineScope,
  publishEquipmentMaintenanceBoardLineScope,
} from '@/api/kbn09BoardLineScope'
import { getCachedDashboardRoutes } from '@/api/dashboardFilters'
import { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'
import { useDashboardSnapshotDisplay } from '@/composables/useDashboardSnapshotDisplay'
import DashboardSnapshotStatusBanner from '@/components/dashboard/DashboardSnapshotStatusBanner.vue'
import { buildDashboardQuery } from '@/api/dashboardQuery'
import { applyDashboardSourceUpdatedAt, useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'
import { onDisplayFullscreenChange } from '@/utils/displayFullscreen'

type MaintenanceStatus =
  | 'pending'
  | 'inspectionOk'
  | 'inspectionNg'
  | 'auditOk'
  | 'auditNg'
  | 'inspecting'
  | 'error'
  | 'reviewing'
  | 'approved'
type DateType = 'daily' | 'weekly' | 'monthlyQuarterlyYearly'
type MaintenanceSummaryKey = 'pending' | 'inspectionOk' | 'inspectionNg' | 'auditOk' | 'auditNg'

interface EquipmentNode {
  id: string
  name: string
  status: MaintenanceStatus
  displayStatus?: MaintenanceStatus
  children?: EquipmentNode[]
}

interface PeriodicMaintenancePlan {
  key: 'annual' | 'quarterly' | 'monthly'
  label: string
  lastDate: string
  plannedDate: string
  status: MaintenanceStatus
  completionRate: number
}

interface MaintenanceLane {
  id: string
  name: string
  status: MaintenanceStatus
  items: EquipmentNode[]
}

const dataLoadedAt = ref<string | null>(null)
const selectedDateType = ref<DateType>('daily')

const text = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''

const maintenanceCellTooltip = ref({
  visible: false,
  lineName: '',
  deviceName: '',
  x: 0,
  y: 0,
})
const tooltipTeleportTarget = ref<HTMLElement | null>(null)

const dateTypeOptions: { value: DateType; label: string }[] = [
  { value: 'daily', label: '日点检' },
  { value: 'weekly', label: '周点检' },
  { value: 'monthlyQuarterlyYearly', label: '月季年点检' },
]

const periodicMaintenancePlans = ref<PeriodicMaintenancePlan[]>([
  {
    key: 'annual',
    label: '年度保养',
    lastDate: '2026-01-15',
    plannedDate: '2027-01-15',
    status: 'auditOk',
    completionRate: 100,
  },
  {
    key: 'quarterly',
    label: '季度保养',
    lastDate: '2026-04-18',
    plannedDate: '2026-07-18',
    status: 'auditOk',
    completionRate: 100,
  },
  {
    key: 'monthly',
    label: '月保养',
    lastDate: '2026-06-24',
    plannedDate: '2026-07-24',
    status: 'auditOk',
    completionRate: 100,
  },
])

const equipmentLineNames = [
  '23S01',
  '23S02',
  '23S03',
  '23S04',
  '23S05',
  '23S06',
  '23S07',
  '23S08',
  '23S09',
  '23S10',
  '23S11',
  '23S12',
  '23S13',
  '23S14',
  '23S15',
  '23S周边设备',
  '23S钢网设备',
  '23S16',
  '23S17',
  '23S18',
  '23S19',
  '23S20',
  '23S21',
  '23S22',
  '23S23',
  '23S24',
  '23S25',
  '23S26',
  '23S27',
  '23S28',
  '23S29',
  '23S30',
  '23S31',
  '23S32',
  '23S33',
  '23S34',
  '23S35',
  '23S36',
  '23S37',
  '23S38',
  '23S39',
  '23S40',
  '23S41',
  '23S42',
  '23S43',
  '23S44',
  '23S45',
  '23S46',
  '23S47',
  '23S48',
]

const equipmentItemNames = [
  '分板机',
  '专用缓存机',
  '全自动拆插板机',
  '缓存机',
  'AOI',
  '回流炉',
  '移载机',
  '贴片机',
  '贴片机',
  '缓存机',
  'AOI',
  '贴片机',
  '筛选机',
  'SPI',
  '移载机',
  '印刷机',
  'PCB清洁机',
  '接驳台',
  '锉雕机',
  '离子风机',
  '上板机',
  '上板架',
]

const demoCellStatuses: MaintenanceStatus[] = [
  'pending',
  'inspectionOk',
  'inspectionNg',
  'auditOk',
  'auditNg',
  'auditOk',
  'inspectionOk',
  'auditOk',
]

// 固定演示分布：少数线体超过单列可视上限，便于本地直接验收滚动效果。
const demoLineItemCounts = [14, 12, 20, 10, 15, 13, 18, 28, 14, 16, 12, 32]
const MAX_LANE_CELL_ROWS = 25
const MAX_VISIBLE_EQUIPMENT_LINES = 12
const MAINTENANCE_LANE_GAP_PX = 6

const demoStatusOverrides: Record<string, MaintenanceStatus> = {
  '2:3': 'inspectionNg',
  '7:5': 'pending',
  '7:13': 'auditNg',
  '11:4': 'inspectionNg',
  '23:8': 'auditNg',
  '31:2': 'pending',
  '37:11': 'inspectionNg',
  '44:6': 'auditNg',
}

const getDemoDisplayStatus = (lineIndex: number, itemIndex: number): MaintenanceStatus =>
  demoStatusOverrides[`${lineIndex}:${itemIndex}`] ?? 'inspectionOk'

const createLineItems = (lineId: string, names: string[], lineIndex: number): EquipmentNode[] =>
  names.slice(0, demoLineItemCounts[lineIndex % demoLineItemCounts.length]).map((name, index) => ({
    id: `${lineId}-${index + 1}`,
    name,
    status: lineIndex < 30 ? 'auditOk' : demoCellStatuses[(lineIndex + index) % demoCellStatuses.length],
    displayStatus: getDemoDisplayStatus(lineIndex, index),
  }))

const equipmentTreeData = ref<EquipmentNode[]>(
  equipmentLineNames.map((name, index) => ({
    id: name,
    name,
    status: 'auditOk',
    children: createLineItems(name, equipmentItemNames, index),
  })),
)
const rawEquipmentTreeData = ref<EquipmentNode[]>([])

const props = withDefaults(
  defineProps<{
    previewQuery?: Record<string, string>
  }>(),
  {
    previewQuery: () => ({}),
  },
)
const route = useRoute()
const portalQuery = computed(() => buildDashboardQuery(route.query, props.previewQuery))
const selectedProcessSection = computed(() => {
  const value = portalQuery.value.processSection
  return typeof value === 'string' ? value.trim() : ''
})
const selectedLine = computed(() => {
  const value = portalQuery.value.line
  return typeof value === 'string' ? value.trim() : ''
})
const tblssLines = ref<EquipmentMaintenanceTblssLine[]>([])

async function refreshEquipmentMaintenanceTblssLines(): Promise<void> {
  const routes = getCachedDashboardRoutes('equipment_maintenance') as Array<Record<string, unknown>>
  const scope = resolveEquipmentMaintenanceMesScope(portalQuery.value, routes)
  if (!scope) {
    tblssLines.value = []
    return
  }

  try {
    tblssLines.value = await fetchEquipmentMaintenanceAllTblssLines(scope, { force: true })
  } catch (error) {
    console.warn('[KBN-09] TBLSS 线体发现失败', error)
  }
}

watch(
  () => [
    portalQuery.value.base,
    portalQuery.value.department,
  ] as const,
  () => { void refreshEquipmentMaintenanceTblssLines() },
  { immediate: true },
)

const mesFilterInactive = computed(() => {
  if (!selectedProcessSection.value) return false
  const tree = apiMode ? rawEquipmentTreeData.value : equipmentTreeData.value
  if (tree.length === 0 || tblssLines.value.length === 0) {
    return true
  }
  const mesKeys = new Set(
    tblssLines.value.map((line) => normalizeEquipmentMaintenanceSscode(line.sscode)).filter(Boolean),
  )
  const hasMesMapping = tree.some((line) => mesKeys.has(normalizeEquipmentMaintenanceSscode(line.id ?? line.name)))
  if (!hasMesMapping && selectedProcessSection.value) return true
  return false
})

const apiMode = isDashboardApiMode()
const apiSnapshot = useDashboardSnapshot(
  (refreshOptions) => fetchEquipmentMaintenanceSnapshot({
    ...portalQuery.value,
    dateType: selectedDateType.value,
  }, refreshOptions),
  {
    enabled: apiMode,
    scopeKey: () => JSON.stringify([Object.entries(portalQuery.value).sort(([a], [b]) => a.localeCompare(b)), selectedDateType.value]),
    getSourceUpdatedAt: (data) => data.sourceUpdatedAt,
  },
)
const apiDisplay = useDashboardSnapshotDisplay(apiSnapshot, {
  enabled: apiMode,
  hasRows: () => apiSnapshot.data.value !== null,
})

const normalizeMaintenanceStatus = (value: unknown): MaintenanceStatus => {
  const text = String(value ?? '').toLowerCase()
  if (text.includes('pending') || text.includes('待')) return 'pending'
  if (text.includes('inspectionng') || text.includes('inspection_ng') || text.includes('点检ng')) return 'inspectionNg'
  if (text.includes('auditng') || text.includes('audit_ng') || text.includes('审核ng')) return 'auditNg'
  if (text.includes('inspecting') || text.includes('点检中')) return 'inspecting'
  if (text.includes('error') || text.includes('出错')) return 'error'
  if (text.includes('reviewing') || text.includes('审核中')) return 'reviewing'
  if (text.includes('approved') || text.includes('审核ok')) return 'approved'
  if (text.includes('inspectionok') || text.includes('inspection_ok') || text.includes('点检ok')) return 'inspectionOk'
  return 'pending'
}
const normalizeEquipmentTree = (rows: unknown[]): EquipmentNode[] => rows.map((value, lineIndex) => {
  const row = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const childrenValue = row.children ?? row.devices ?? row.items ?? row.equipments
  const children = Array.isArray(childrenValue)
    ? childrenValue.map((child, childIndex) => {
      const item = child && typeof child === 'object' ? child as Record<string, unknown> : {}
      return {
        id: String(item.id ?? item.code ?? (String(lineIndex) + '-' + String(childIndex))),
        name: String(item.name ?? item.equipmentName ?? item.deviceName ?? item.code ?? ''),
        status: normalizeMaintenanceStatus(item.status ?? item.maintainStatus),
        displayStatus: normalizeMaintenanceStatus(item.displayStatus ?? item.status ?? item.maintainStatus),
      }
    })
    : []
  return {
    id: String(row.id ?? row.lineCode ?? row.line ?? ('line-' + String(lineIndex))),
    name: String(row.name ?? row.lineName ?? row.lineCode ?? row.line ?? ''),
    status: normalizeMaintenanceStatus(row.status ?? row.maintainStatus),
    children,
  }
})
const normalizePeriodicPlans = (rows: unknown[]): PeriodicMaintenancePlan[] => rows.map((value, index) => {
  const row = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const key = String(row.key ?? row.type ?? ['annual', 'quarterly', 'monthly'][index] ?? 'monthly')
  const normalizedKey = key.includes('annual') ? 'annual' : key.includes('quarter') ? 'quarterly' : 'monthly'
  return {
    key: normalizedKey,
    label: normalizedKey === 'annual' ? '年度保养' : String(row.label ?? row.name ?? key),
    lastDate: String(row.lastDate ?? row.lastMaintainDate ?? ''),
    plannedDate: String(row.plannedDate ?? row.nextDate ?? ''),
    status: normalizeMaintenanceStatus(row.status ?? row.maintainStatus),
    completionRate: Number(row.completionRate ?? row.rate ?? 0) || 0,
  }
})

if (apiMode) {
  equipmentTreeData.value = []
  rawEquipmentTreeData.value = []
  periodicMaintenancePlans.value = []
}

watch(apiSnapshot.data, (data) => {
  if (!data) {
    rawEquipmentTreeData.value = []
    equipmentTreeData.value = []
    periodicMaintenancePlans.value = []
    return
  }
  applyDashboardSourceUpdatedAt(dataLoadedAt, data.sourceUpdatedAt)
  rawEquipmentTreeData.value = normalizeEquipmentTree(data.equipmentTreeData)
  equipmentTreeData.value = rawEquipmentTreeData.value
  periodicMaintenancePlans.value = normalizePeriodicPlans(data.periodicMaintenancePlans)
}, { flush: 'sync' })

/**
 * 当前页签**实际显示**的线体。Portal 的「线体」筛选以它为准（用户 2026-10-26 裁定：
 * 日页签只列日点检线体、周/月季年各自列本页签线体），因此这里发布的是未叠加线体筛选的树。
 */
const boardLineTree = computed(() => (apiMode ? rawEquipmentTreeData.value : equipmentTreeData.value))
const boardLineCodes = computed(() => boardLineTree.value.map((node) => node.id).filter(Boolean))
const boardLineCodeSet = computed(() => new Set(
  boardLineCodes.value.map((code) => normalizeEquipmentMaintenanceSscode(code)).filter(Boolean),
))

/**
 * 真正参与过滤的线体：选中值不在当前页签时**摈弃它**（显示全部线体），
 * 与制程段的 `resolveEffectiveProcessSection` 同一口径，避免切页签后整片筛空。
 */
const effectiveLine = computed(() => {
  const raw = selectedLine.value
  if (!raw) return ''
  const targets = parseEquipmentMaintenanceLineValues(portalQuery.value)
  if (targets.length === 0) return ''
  return targets.some((value) => boardLineCodeSet.value.has(normalizeEquipmentMaintenanceSscode(value)))
    ? raw
    : ''
})
const selectedLineDisplay = computed(() =>
  parseEquipmentMaintenanceLineValues({ line: effectiveLine.value }).join('、'),
)

function publishBoardLineScope(): void {
  const base = text(portalQuery.value.base)
  const department = text(portalQuery.value.department)
  if (!base || !department) {
    clearEquipmentMaintenanceBoardLineScope()
    return
  }
  // 数据尚未到达时保留上一份 scope，避免筛选面板先被清空再恢复。
  if (apiMode && apiSnapshot.data.value === null) return
  publishEquipmentMaintenanceBoardLineScope({
    base,
    department,
    dateType: selectedDateType.value,
    lines: boardLineCodes.value,
  })
}

watch(
  [
    () => portalQuery.value.base,
    () => portalQuery.value.department,
    selectedDateType,
    boardLineCodes,
    () => (apiMode ? apiSnapshot.data.value : null),
  ],
  publishBoardLineScope,
  { immediate: true },
)
onActivated(publishBoardLineScope)
onDeactivated(() => clearEquipmentMaintenanceBoardLineScope())
onUnmounted(() => clearEquipmentMaintenanceBoardLineScope())

const getStatusLabel = (status: MaintenanceStatus): string => {
  const labels: Record<MaintenanceStatus, string> = {
    pending: '待点检',
    inspectionOk: '点检OK',
    inspectionNg: '点检NG',
    auditOk: '审核OK',
    auditNg: '审核NG',
    inspecting: '点检中',
    error: '点检出错',
    reviewing: '审核中',
    approved: '审核OK',
  }
  return labels[status]
}

const getStatusClass = (status: MaintenanceStatus): string => `status-${status}`

const getDateTypeLabel = (type: DateType): string => {
  const labels: Record<DateType, string> = {
    daily: '日点检',
    weekly: '周点检',
    monthlyQuarterlyYearly: '月季年点检',
  }
  return labels[type]
}

const handleDateTypeChange = (type: DateType) => {
  selectedDateType.value = type
}

const isPeriodicPlanMode = computed(() => selectedDateType.value === 'monthlyQuarterlyYearly')

/**
 * 真正参与过滤的制程段。
 *
 * 判定逻辑在 `resolveEffectiveProcessSection`（可单测）：选中的制程段在当前账套的
 * MES/TBLSS 线体表里不存在时**摈弃它**（用户 2026-09-27 裁定），显示全部线体。
 *
 * 不这么做的话：TBLSS 是**异步**到达的 —— 首帧 `tblssLines` 为空 → 过滤那一支不生效
 * （见 `filterEquipmentMaintenanceTreeByProcessSection` 的「两个来源都空 → 原样返回 tree」）
 * → **先显示全部线体**；TBLSS 到达后过滤才真正生效 → 选中值无匹配 → **整片筛成空**，
 * 操作员看到「暂无设备点检数据」，误以为没有点检数据。
 * 实测（2026-09-27，NC/42 南昌-SMT）：TBLSS 只有 `贴片`，选中 `预组` 时首帧 14 条 → TBLSS 到达后 0 条。
 */
const effectiveProcessSection = computed(() =>
  resolveEffectiveProcessSection(selectedProcessSection.value, tblssLines.value),
)

/** 选中值被摈弃了（用于给出显式提示，别让筛选框与实际生效范围对不上）。 */
const invalidProcessSection = computed(() =>
  Boolean(selectedProcessSection.value) && effectiveProcessSection.value === '',
)

const activeInspectionTreeData = computed(() =>
  filterEquipmentMaintenanceTreeByProcessSection(
    apiMode ? rawEquipmentTreeData.value : equipmentTreeData.value,
    effectiveProcessSection.value,
    tblssLines.value,
    '',
    {
      fullTblssLines: tblssLines.value,
      line: effectiveLine.value,
    },
  ) as EquipmentNode[],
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

const flattenLineItems = (nodes: EquipmentNode[]): EquipmentNode[] =>
  nodes.flatMap((node) =>
    node.children && node.children.length > 0
      ? flattenLineItems(node.children)
      : [{ id: node.id, name: node.name, status: node.status, displayStatus: node.displayStatus }],
  )

const getLineStatus = (items: EquipmentNode[], fallback: MaintenanceStatus): MaintenanceStatus => {
  const priority: MaintenanceStatus[] = [
    'auditNg',
    'error',
    'pending',
    'inspectionNg',
    'inspecting',
    'reviewing',
    'inspectionOk',
    'auditOk',
    'approved',
  ]
  return priority.find((status) => items.some((item) => item.status === status)) ?? fallback
}

const maintenanceLanes = computed<MaintenanceLane[]>(() =>
  activeInspectionTreeData.value.flatMap((line) => {
    const items = flattenLineItems(line.children ?? [])
    if (items.length === 0) return []
    return [{
      id: line.id,
      name: line.name,
      status: getLineStatus(items, line.status),
      items,
    }]
  }),
)

const getLaneDisplayItems = (lane: MaintenanceLane): EquipmentNode[] => lane.items

const getLaneCellCount = (lane: MaintenanceLane): number =>
  Math.max(lane.items.length, MAX_LANE_CELL_ROWS)

// 不足 12 条时也渲染空白线体格；超出时每屏仍恰好完整落下 12 列。
const maintenanceLaneSlots = computed<(MaintenanceLane | null)[]>(() => {
  const laneCount = Math.max(maintenanceLanes.value.length, MAX_VISIBLE_EQUIPMENT_LINES)
  return Array.from({ length: laneCount }, (_, index) => maintenanceLanes.value[index] ?? null)
})

const maintenanceMatrixScrollRef = ref<HTMLElement | null>(null)
const maintenanceMatrixViewportWidth = ref(0)
const maintenanceMatrixScrollLeft = ref(0)
const maintenanceMatrixScrollMax = ref(0)
const maintenanceMatrixThumbWidth = computed(() =>
  `${Math.max(32, maintenanceMatrixViewportWidth.value * MAX_VISIBLE_EQUIPMENT_LINES / maintenanceLaneSlots.value.length)}px`,
)
let maintenanceMatrixResizeObserver: ResizeObserver | null = null

// 以滚动视口的 layout 宽度计算内容宽度，抵消 12 列内的 11 个列间距，避免第 12 列被裁切。
const maintenanceMatrixWidth = computed(() => {
  const laneCount = maintenanceLaneSlots.value.length
  const viewportWidth = maintenanceMatrixViewportWidth.value
  if (viewportWidth <= 0) return '100%'
  return `${laneCount / MAX_VISIBLE_EQUIPMENT_LINES * (viewportWidth + MAINTENANCE_LANE_GAP_PX) - MAINTENANCE_LANE_GAP_PX}px`
})

const syncMaintenanceMatrixScroll = () => {
  const scroller = maintenanceMatrixScrollRef.value
  maintenanceMatrixScrollLeft.value = scroller?.scrollLeft ?? 0
  maintenanceMatrixScrollMax.value = scroller ? Math.max(0, scroller.scrollWidth - scroller.clientWidth) : 0
}

const handleMaintenanceMatrixRangeInput = (event: Event) => {
  const scroller = maintenanceMatrixScrollRef.value
  if (scroller) scroller.scrollLeft = Number((event.target as HTMLInputElement).value)
  syncMaintenanceMatrixScroll()
}

const syncMaintenanceMatrixViewportWidth = () => {
  maintenanceMatrixViewportWidth.value = maintenanceMatrixScrollRef.value?.clientWidth ?? 0
  nextTick(syncMaintenanceMatrixScroll)
}

const observeMaintenanceMatrixViewport = () => {
  maintenanceMatrixResizeObserver?.disconnect()
  maintenanceMatrixResizeObserver = null
  syncMaintenanceMatrixViewportWidth()

  if (maintenanceMatrixScrollRef.value && typeof ResizeObserver !== 'undefined') {
    maintenanceMatrixResizeObserver = new ResizeObserver(syncMaintenanceMatrixViewportWidth)
    maintenanceMatrixResizeObserver.observe(maintenanceMatrixScrollRef.value)
  }
}

let activeLaneScroller: HTMLElement | null = null
let lanePointerId: number | null = null
let lanePointerStart = 0
let laneScrollStart = 0

const handleLanePointerDown = (event: PointerEvent) => {
  if (event.button !== 0) return
  const scroller = event.currentTarget as HTMLElement
  if (scroller.scrollHeight <= scroller.clientHeight) return

  activeLaneScroller = scroller
  lanePointerId = event.pointerId
  lanePointerStart = event.clientY
  laneScrollStart = scroller.scrollTop
  scroller.classList.add('is-dragging')
  scroller.setPointerCapture(event.pointerId)
  event.preventDefault()
}

const handleLanePointerMove = (event: PointerEvent) => {
  const scroller = event.currentTarget as HTMLElement
  if (activeLaneScroller !== scroller || lanePointerId !== event.pointerId) return

  scroller.scrollTop = laneScrollStart - (event.clientY - lanePointerStart)
  event.preventDefault()
}

const finishLanePointerDrag = (event: PointerEvent) => {
  const scroller = event.currentTarget as HTMLElement
  if (activeLaneScroller !== scroller || lanePointerId !== event.pointerId) return

  if (scroller.hasPointerCapture(event.pointerId)) scroller.releasePointerCapture(event.pointerId)
  scroller.classList.remove('is-dragging')
  activeLaneScroller = null
  lanePointerId = null
}

const scrollMaintenanceLanesToBottom = () => {
  if (isPeriodicPlanMode.value) return

  nextTick(() => {
    document.querySelectorAll('.maintenance-lane__items').forEach((node) => {
      const scroller = node as HTMLElement
      if (scroller.scrollHeight > scroller.clientHeight) {
        scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight
      }
    })
  })
}

watch(maintenanceLanes, scrollMaintenanceLanesToBottom, { flush: 'post' })
watch(maintenanceMatrixWidth, () => nextTick(syncMaintenanceMatrixScroll), { flush: 'post' })
watch(maintenanceMatrixScrollRef, observeMaintenanceMatrixViewport, { flush: 'post' })

const getLaneItem = (lane: MaintenanceLane, position: number): EquipmentNode | undefined => {
  const items = getLaneDisplayItems(lane)
  const emptyRowsAtTop = Math.max(MAX_LANE_CELL_ROWS - items.length, 0)
  const rowFromTop = position
  if (rowFromTop < emptyRowsAtTop) return undefined

  // 线体名称固定在最下方，点检数据从底部第一格开始向上填充。
  const itemIndexFromBottom = rowFromTop - emptyRowsAtTop
  return items[items.length - 1 - itemIndexFromBottom]
}

const getLaneItemLabel = (lane: MaintenanceLane, position: number): string | undefined => {
  const item = getLaneItem(lane, position)
  return item ? `${item.name} ${getStatusLabel(item.displayStatus ?? item.status)}` : undefined
}

/** 格内仅保留设备主名称；型号、编号等括号补充信息通过悬浮提示查看。 */
const getMaintenanceCellDisplayName = (item: EquipmentNode | undefined): string =>
  (item?.name ?? '').replace(/\s*[（(][^（）()]*[）)]/g, '').trim()

const hideMaintenanceCellTooltip = () => {
  maintenanceCellTooltip.value.visible = false
}

const syncTooltipTeleportTarget = () => {
  const fullscreenDocument = document as Document & {
    webkitFullscreenElement?: Element | null
    msFullscreenElement?: Element | null
  }
  const fullscreenElement = fullscreenDocument.fullscreenElement
    ?? fullscreenDocument.webkitFullscreenElement
    ?? fullscreenDocument.msFullscreenElement
  tooltipTeleportTarget.value = fullscreenElement instanceof HTMLElement ? fullscreenElement : null
}

let removeTooltipFullscreenListener: (() => void) | undefined

/**
 * #50（0926）「悬浮显示超出」：提示框原先固定放在单元格右侧（`rect.right + 12`），
 * 靠近视口右缘的格子会把整块提示推出去。现在按实际文字宽度估算提示尺寸，
 * 右侧放不下就翻到左侧，并在四个方向都夹回视口内（留 12px 边距）。
 */
const TOOLTIP_MARGIN = 12
const TOOLTIP_MAX_WIDTH = 520

let tooltipMeasureCanvas: HTMLCanvasElement | null = null
const measureTooltipLineWidth = (text: string): number => {
  if (!tooltipMeasureCanvas) tooltipMeasureCanvas = document.createElement('canvas')
  const context = tooltipMeasureCanvas.getContext('2d')
  if (!context) return text.length * 18
  context.font = "600 18px 'Microsoft YaHei', 'PingFang SC', sans-serif"
  return context.measureText(text).width
}

const showMaintenanceCellTooltip = (event: PointerEvent, lane: MaintenanceLane, position: number) => {
  const item = getLaneItem(lane, position)
  if (!item) {
    hideMaintenanceCellTooltip()
    return
  }

  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const lineName = lane.name
  const deviceName = item.name
  // 提示框内容为两行（线体名称 / 点检设备），宽度取较宽一行 + 内边距 + 边框。
  const estimatedWidth = Math.min(
    TOOLTIP_MAX_WIDTH,
    Math.max(
      measureTooltipLineWidth(`线体名称：${lineName}`),
      measureTooltipLineWidth(`点检设备：${deviceName}`),
    ) + 36,
  )
  // 两行 × line-height(1.35×18px) + 上下 padding(24) + 边框(2) + gap(4)。
  const estimatedHeight = 2 * 24.3 + 24 + 2 + 4

  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight

  let x = rect.right + TOOLTIP_MARGIN
  if (x + estimatedWidth > viewportWidth - TOOLTIP_MARGIN) {
    x = rect.left - TOOLTIP_MARGIN - estimatedWidth
  }
  x = Math.max(TOOLTIP_MARGIN, Math.min(x, viewportWidth - estimatedWidth - TOOLTIP_MARGIN))

  const halfHeight = estimatedHeight / 2
  const centeredY = rect.top + rect.height / 2
  const y = Math.max(
    halfHeight + TOOLTIP_MARGIN,
    Math.min(centeredY, viewportHeight - halfHeight - TOOLTIP_MARGIN),
  )

  maintenanceCellTooltip.value = {
    visible: true,
    lineName,
    deviceName,
    x,
    y,
  }
}

const getMaintenanceSummaryKey = (status: MaintenanceStatus): MaintenanceSummaryKey => {
  if (status === 'pending') return 'pending'
  if (status === 'inspectionOk') return 'inspectionOk'
  if (status === 'inspectionNg' || status === 'error') return 'inspectionNg'
  if (status === 'auditNg') return 'auditNg'
  return 'auditOk'
}

const getMaintenanceCellTone = (device: EquipmentNode | undefined): string => {
  if (!device) return 'is-empty'
  const displayStatus = device.displayStatus ?? device.status
  const toneByStatus: Record<MaintenanceSummaryKey, string> = {
    pending: 'is-pending',
    inspectionOk: 'is-inspection-ok',
    inspectionNg: 'is-inspection-ng',
    auditOk: 'is-audit-ok',
    auditNg: 'is-audit-ng',
  }
  return toneByStatus[getMaintenanceSummaryKey(displayStatus)]
}

const periodicPlanRows = computed(() =>
  activeInspectionTreeData.value.flatMap((line) => {
    const items = flattenLineItems(line.children ?? [])
    if (items.length === 0) return []
    return [{
      id: line.id,
      line: line.name,
      plans: periodicMaintenancePlans.value.map((plan) => ({
        ...plan,
        status: getLineStatus(items, plan.status),
      })),
    }]
  }),
)

const dailyWeeklySummary = computed(() => {
  const summary = summarizeEquipmentMaintenanceLines(activeInspectionTreeData.value)

  return [
    { label: '总线体数', value: summary.total, tone: 'info' },
    { label: '点检完成线体', value: summary.inspectionCompleted, tone: 'success' },
    { label: '待点检线体', value: summary.pendingInspection, tone: 'pending' },
  ]
})

const periodicSummaryItems: { key: MaintenanceSummaryKey; label: string; className: string }[] = [
  { key: 'pending', label: '待点检', className: 'is-pending' },
  { key: 'inspectionOk', label: '点检OK', className: 'is-inspection-ok' },
  { key: 'inspectionNg', label: '点检NG', className: 'is-inspection-ng' },
  { key: 'auditOk', label: '审核OK', className: 'is-audit-ok' },
  { key: 'auditNg', label: '审核NG', className: 'is-audit-ng' },
]

const periodicSummaryRows = computed(() =>
  periodicMaintenancePlans.value.map((plan) => ({
    ...plan,
    total: periodicPlanRows.value.length,
  })),
)

const handleDataUpdate = (data: Record<string, unknown>) => {
  if (Array.isArray(data.equipmentTreeData)) {
    equipmentTreeData.value = data.equipmentTreeData as EquipmentNode[]
  }
  applyDashboardSourceUpdatedAt(
    dataLoadedAt,
    typeof data.sourceUpdatedAt === 'string' ? data.sourceUpdatedAt : undefined,
  )
}

onMounted(() => {
  observeMaintenanceMatrixViewport()
  syncTooltipTeleportTarget()
  removeTooltipFullscreenListener = onDisplayFullscreenChange(syncTooltipTeleportTarget)

  if (!apiMode) {
    globalWSManager.subscribe('dashboard:equipment_maintenance:data', handleDataUpdate)
    globalWSManager.send({
      type: 'subscribe',
      subscriptionKeys: ['dashboard:equipment_maintenance:data'],
    })
  }
})

onUnmounted(() => {
  maintenanceMatrixResizeObserver?.disconnect()
  maintenanceMatrixResizeObserver = null
  removeTooltipFullscreenListener?.()
  removeTooltipFullscreenListener = undefined
  if (activeLaneScroller && lanePointerId !== null && activeLaneScroller.hasPointerCapture(lanePointerId)) {
    activeLaneScroller.releasePointerCapture(lanePointerId)
  }
  activeLaneScroller?.classList.remove('is-dragging')
  activeLaneScroller = null
  lanePointerId = null
  if (!apiMode) globalWSManager.unsubscribe('dashboard:equipment_maintenance:data', handleDataUpdate)
})
</script>

<template>
  <div class="tech-dashboard dashboard-bg" data-ui-version="industrial-v2" data-dashboard-visual="operations-v2" data-dashboard-kind="equipment-maintenance">
    <div class="dashboard-container">
      <TechHeader height="88px" side-width="320px" right-width="340px" tech-title="设备保养看板" reference-contract>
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

      <section class="inspection-summary tech-card" data-visual-region="equipment-summary" aria-label="设备保养汇总">
        <div class="inspection-summary__heading">
          <span>保养汇总</span>
        </div>

        <div v-if="!isPeriodicPlanMode" class="summary-metrics">
          <article
            v-for="metric in dailyWeeklySummary"
            :key="metric.label"
            :class="['summary-metric', `is-${metric.tone}`]"
          >
            <span class="summary-metric__label">{{ metric.label }}</span>
            <strong>{{ metric.value }}</strong>
            <span class="summary-metric__unit">条线体</span>
          </article>
        </div>

        <div v-else class="periodic-summary-grid">
          <article v-for="row in periodicSummaryRows" :key="row.key" class="periodic-summary-card">
            <div class="periodic-summary-card__title">
              <div>
                <strong>{{ row.label }}</strong>
                <span>{{ row.lastDate }} → {{ row.plannedDate }}</span>
              </div>
              <b>{{ row.total }}<small>条线体</small></b>
            </div>
            <div class="periodic-summary-card__rate" :aria-label="`${row.label}保养达成率`">
              <span>保养达成率</span>
              <div class="periodic-summary-card__rate-track">
                <span :style="{ width: `${row.completionRate}%` }"></span>
              </div>
              <strong>{{ row.completionRate }}%</strong>
            </div>
          </article>
        </div>
      </section>

      <div class="filter-bar" data-visual-region="equipment-filters">
        <div class="date-selector">
          <span class="filter-label">点检类型：</span>
          <div class="date-buttons">
            <button
              v-for="option in dateTypeOptions"
              :key="option.value"
              :class="['date-btn', { active: selectedDateType === option.value }]"
              @click="handleDateTypeChange(option.value)"
            >
              {{ option.label }}
            </button>
          </div>
        </div>

        <div class="status-legend" aria-label="下方设备点检状态图例">
          <span
            v-for="item in periodicSummaryItems"
            :key="`legend-${item.key}`"
            :class="['summary-state', item.className]"
          >
            <i aria-hidden="true"></i>{{ item.label }}
          </span>
        </div>
      </div>

      <main class="main-content">
        <section
          class="equipment-matrix-container tech-card"
          data-visual-region="equipment-maintenance-matrix"
          :aria-label="isPeriodicPlanMode ? '月季年点检计划总览' : '设备点检清单'"
        >
          <div class="section-title">
            <IndustrialIcon name="maintenance" decorative />
            <span class="section-title__label">{{ isPeriodicPlanMode ? '月季年点检计划总览' : '线体设备点检清单' }}</span>
            <span v-if="isPeriodicPlanMode" class="section-count">年度保养 · 季度保养 · 月保养</span>
            <span v-else class="section-count" :title="selectedLineDisplay || undefined">
              {{ maintenanceLanes.length }} 条线体 · {{ getDateTypeLabel(selectedDateType) }}
              <template v-if="selectedProcessSection && !invalidProcessSection"> · 制程段 {{ selectedProcessSection }}</template>
              <template v-if="selectedLineDisplay"> · 线体 {{ selectedLineDisplay }}</template>
              <template v-if="mesFilterInactive"> · 制程段筛选未生效（AMS 未映射或 MES 无制程段）</template>
              · 可视区域 {{ MAX_VISIBLE_EQUIPMENT_LINES }} 条 · 横向滚动查看更多 · 单线超过 {{ MAX_LANE_CELL_ROWS }} 台可上下滚动
            </span>
          </div>

          <!--
            无效制程段的显式提示：选中值在当前账套的 TBLSS 里不存在时**不参与过滤**
            （见 `invalidProcessSection`），否则会把整张看板筛成空态，
            让人误以为「没有点检数据」。这里把「已忽略该筛选」讲明白。
          -->
          <div v-if="invalidProcessSection" class="matrix-notice" role="status">
            当前账套无「{{ selectedProcessSection }}」制程段的线体，已显示全部线体（该制程段筛选已忽略）
          </div>

          <div class="matrix-wrapper">
            <section v-if="isPeriodicPlanMode" class="periodic-plan-overview" aria-label="年季度月保养计划" data-visual-scroll-container="equipment-periodic-plan-scroll">
              <table class="periodic-plan-table">
                <colgroup>
                  <col class="periodic-plan-table__line-column" />
                  <col v-for="index in 9" :key="index" />
                </colgroup>
                <thead>
                  <tr>
                    <th rowspan="2">线体</th>
                    <th v-for="plan in periodicMaintenancePlans" :key="plan.key" colspan="3">
                      {{ plan.label }}
                    </th>
                  </tr>
                  <tr>
                    <template v-for="plan in periodicMaintenancePlans" :key="`${plan.key}-fields`">
                      <th>上次日期</th>
                      <th>计划日期</th>
                      <th>状态</th>
                    </template>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in periodicPlanRows" :key="row.id">
                    <th scope="row">{{ row.line }}</th>
                    <template v-for="plan in row.plans" :key="`${row.id}-${plan.key}`">
                      <td>{{ plan.lastDate }}</td>
                      <td>{{ plan.plannedDate }}</td>
                      <td :class="['periodic-plan-state', getStatusClass(plan.status)]">
                        {{ getStatusLabel(plan.status) }}
                      </td>
                    </template>
                  </tr>
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">保养达成率</th>
                    <td v-for="plan in periodicMaintenancePlans" :key="`${plan.key}-rate`" colspan="3">
                      <div class="periodic-plan-rate">
                        <span class="periodic-plan-rate__label">{{ plan.label }}</span>
                        <div class="periodic-plan-rate__track" :aria-label="`${plan.label}达成率`">
                          <span :style="{ width: `${plan.completionRate}%` }"></span>
                        </div>
                        <strong>{{ plan.completionRate }}%</strong>
                      </div>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </section>

            <div v-else-if="maintenanceLanes.length === 0" class="matrix-empty">暂无设备点检数据</div>

            <div v-else class="maintenance-matrix-area">
              <div
                ref="maintenanceMatrixScrollRef"
                class="maintenance-matrix-scroll"
                data-visual-scroll-container="equipment-maintenance-matrix-scroll"
                @scroll="syncMaintenanceMatrixScroll"
              >
                <div
                  class="maintenance-matrix"
                  :style="{
                    '--line-count': Math.max(maintenanceLanes.length, MAX_VISIBLE_EQUIPMENT_LINES),
                    '--matrix-width': maintenanceMatrixWidth,
                  }"
                >
                  <article
                    v-for="(lane, index) in maintenanceLaneSlots"
                    :key="lane?.id ?? `maintenance-lane-placeholder-${index}`"
                    :class="['maintenance-lane', { 'is-placeholder': !lane }]"
                  >
                    <template v-if="lane">
                      <div
                        class="maintenance-lane__items"
                        :aria-label="`${lane.name}设备列表，可按住鼠标拖动滚动`"
                        :data-visual-scroll-container="`equipment-maintenance-lane-${lane.id}-items-scroll`"
                        @pointerdown="handleLanePointerDown"
                        @pointermove="handleLanePointerMove"
                        @pointerup="finishLanePointerDrag"
                        @pointercancel="finishLanePointerDrag"
                        @dragstart.prevent
                        @selectstart.prevent
                      >
                        <div
                          class="maintenance-lane__grid"
                          :style="{ '--cell-count': getLaneCellCount(lane) }"
                        >
                          <div
                            v-for="position in getLaneCellCount(lane)"
                            :key="`${lane.id}-${position}`"
                            :class="['maintenance-cell', getMaintenanceCellTone(getLaneItem(lane, position - 1))]"
                            :aria-label="getLaneItemLabel(lane, position - 1)"
                            :title="getLaneItem(lane, position - 1)?.name || undefined"
                            @pointerenter="showMaintenanceCellTooltip($event, lane, position - 1)"
                            @pointerleave="hideMaintenanceCellTooltip"
                          >
                            {{ getMaintenanceCellDisplayName(getLaneItem(lane, position - 1)) }}
                          </div>
                        </div>
                      </div>
                      <footer class="maintenance-lane__label" :title="lane.name">{{ lane.name }}</footer>
                    </template>
                    <template v-else>
                      <div class="maintenance-lane__items" aria-hidden="true">
                        <div class="maintenance-lane__grid" :style="{ '--cell-count': MAX_LANE_CELL_ROWS }">
                          <div v-for="position in MAX_LANE_CELL_ROWS" :key="position" class="maintenance-cell is-empty"></div>
                        </div>
                      </div>
                      <footer class="maintenance-lane__label" aria-hidden="true">&nbsp;</footer>
                    </template>
                  </article>
                </div>
              </div>
              <!-- 自绘 range 轨道常驻，避免系统的原生叠加滚动条在停止操作后自动隐藏。 -->
              <input
                v-if="maintenanceLanes.length > MAX_VISIBLE_EQUIPMENT_LINES"
                class="maintenance-matrix-scrollbar"
                type="range"
                aria-label="横向滚动线体列表"
                min="0"
                :max="maintenanceMatrixScrollMax"
                step="1"
                :value="maintenanceMatrixScrollLeft"
                :style="{ '--maintenance-thumb-width': maintenanceMatrixThumbWidth }"
                @input="handleMaintenanceMatrixRangeInput"
              />
            </div>
          </div>
        </section>
      </main>
    </div>
    <Teleport :to="tooltipTeleportTarget ?? 'body'">
      <div
        v-if="maintenanceCellTooltip.visible"
        class="maintenance-cell-tooltip"
        role="tooltip"
        :style="{ left: `${maintenanceCellTooltip.x}px`, top: `${maintenanceCellTooltip.y}px` }"
      >
        <span>线体名称：{{ maintenanceCellTooltip.lineName }}</span>
        <span>点检设备：{{ maintenanceCellTooltip.deviceName }}</span>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.tech-dashboard {
  --dash-font-title: 40px;
  --dash-font-header: 24px;
  --dash-font-filter: 18px;
  --dash-font-filter-btn: 16px;
  --dash-font-filter-legend: 15px;
  --dash-font-panel: 22px;
  --dash-font-kpi: 20px;
  --dash-font-kpi-value: 40px;
  --dash-font-matrix: 18px;
  /* 静态回退值，color-mix 原值见本块之后的 @supports 覆盖 ——
     自定义属性里写 color-mix() 时，构建期「同属性写两遍」的回退无效。
     完整原因见 src/views/Portal.vue 的 .portal-container 注释。
     `color-mix(in srgb, C p%, transparent)` 按规范是**预乘插值**，恒等于 rgba(C, p/100)，
     故 46% 的等价静态值为 rgba(..., 0.46)（与 PasteHeadUsageDashboard.vue 同一写法）。
     `--refresh-line-rgb` 未定义时退回字面量 —— 见 dashboard-refresh.css 的
     `--refresh-line: var(--ui-card-border, #06679f)`。 */
  --maintenance-grid-line: rgba(var(--refresh-line-rgb, 6, 103, 159), 0.46);
  --maintenance-status-pending: #ffff33;
  --maintenance-status-inspection-ok: #19ff3b;
  --maintenance-status-inspection-ng: #ffbdbd;
  --maintenance-status-audit-ok: #12803c;
  --maintenance-status-audit-ng: #ff2020;
  /* 不能套用「取末色」规则：末色是 #ffffff，照搬会让表格文字变白消失。
     精确求值 0.8×0 + 0.2×255 = 51 → #333333。 */
  --maintenance-cell-text: #333333;
  /* 月季年「周期计划总览」表的行高（唯一真源）——
     下面写声明的四条规则与尾部「确定性高特异性」块全部读这四个 token，改行高只改这里。
     值来自原型：表头两行 38 / 32，正文 42，表尾「保养达成率」行 40。 */
  --periodic-plan-head-height: 38px;
  --periodic-plan-head-sub-height: 32px;
  --periodic-plan-row-height: 42px;
  --periodic-plan-foot-height: 40px;
  /*
  月季年表的字号（客户 2026-09-30 第二句：「字体太小了…在空间允许的情况，不超出单元格，
  不隐藏，不换行，美观的情况下，尽可能调大表格相关字体」）。

  ⚠️ 这四个值不是拍脑袋的，是**在 2K 画布上按「单元格必须不溢出」拟合出来的上限**
     （拟合方法：注入客户形态的最长取值 + 逐单元格量 `scrollWidth ≤ clientWidth` /
     `scrollHeight ≤ clientHeight`，见 `scripts/acceptance/r75-kbn09-periodic-table.mjs` 的 E/F 两条）：
       · 行高 38/32/42/40 − 上下 padding 12px − 上下边框 2px = 内容盒 24/18/28/26；行高 1.2 →
         纵向天花板 = 20 / 15 / 23.3 / 21.6 px
       · **表尾 18px 是被宽度（而不是高度）卡住的**：左下标头「保养达成率」5 个汉字落在
         `112px` 的线体列里 → 5×F + 16 padding ≤ 112 − 2 border → F ≤ 19.2。
         实测 20px 时该单元格溢出 2px，因此取 18px（留 6px 余量）。
       · 实测：正文 24px → 行高被擑到 43px（超出 42 的契约），23.3px 是理论天花板；
         表头 20px / 子表头 16px 同行道理（16px 会把 32px 行擑到 33px）。
       · 因此取 **20 / 15 / 22 / 18**：每一项都留 1~6px 余量（跨字体与浏览器舍入的安全边界），
         且都是「再大一档就溢出/擑高」的临界值。
         （客户原字号：11/11/11/11 —— 正文 11→22 翻了一倍。）
     ⚠️ 改这四个值后必须重跑 `npm run test:kbn09-periodic-table`（dev + dist 两档）——
        字体一旦超出单元格，F 两条会当场报红。
  */
  /*
  月季年「保养汇总」3 张 KPI 卡的字号（客户 2026-09-30 第三句：「上的 3 个 kpi 卡片中文字的字体
  也根据刚才的思路调大，注意 3 个 KPI 要统一」）。

  为什么之前只能给到 13/9/22/9/10/12：卡片 86px 高，上下 padding 12×2 + 边框 2 = 26px，
  留给文字的只有 **60px**；本案两行内容（标题 + 区间 / 达成率）按原型字号需要 ≈ 70px。
  治法：把卡片的**纵向 padding 12 → 6**（横向 14 不动）→ 文字可用 74px，
  再把字号按原型比例抬到下表 → 内容 ≈ 69px，仍装在 112px 的「保养汇总」条带里，
  **面板高度不变 = 下方表格区与明细表零位移**（门禁 r75 的 C 组卡住）。

  取值依据（原型：标题 20 / 区间 15.5 / 数值 31 / 单位 15.5 / 达成率标签 17 / 数值 20，
  按 2560 画布换算），此处按“尽可能大但不超卡片”收一档，三张卡同模板 → 天然统一：
  */
  --periodic-summary-font-title: 18px;
  --periodic-summary-font-range: 13px;
  --periodic-summary-font-count: 32px;
  --periodic-summary-font-unit: 13px;
  --periodic-summary-font-rate-label: 14px;
  --periodic-summary-font-rate: 20px;
  --periodic-plan-font-head: 20px;
  --periodic-plan-font-head-sub: 15px;
  --periodic-plan-font-body: 22px;
  --periodic-plan-font-foot: 18px;
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  font-size: var(--dash-font-body, 20px);
}

/* 同特异度靠**源码顺序**决胜，故本块必须写在上面那个定义块之后。
   chrome70 支持 @supports 但不支持 color-mix → 条件为假 → 整块跳过，用上面的静态值。
   条件刻意不写 color-mix()：`npm run verify:chrome70` 的配对扫描会把 @supports
   条件里的 color-mix( 当成一条未配到回退的声明而判失败。
   块内保留静态声明是为了满足同一道门禁的「同属性前一条为静态值」判据。 */
@supports (color: color(display-p3 1 1 1)) {
  .tech-dashboard {
    --maintenance-grid-line: rgba(var(--refresh-line-rgb, 6, 103, 159), 0.46);
    --maintenance-grid-line: color-mix(in srgb, var(--refresh-line) 46%, transparent);
    --maintenance-cell-text: #333333;
    --maintenance-cell-text: color-mix(in srgb, #000000 80%, #ffffff 20%);
  }
}

.dashboard-container {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-sizing: border-box;
}

.tech-dashboard :deep(.tech-title) {
  font-size: var(--dash-font-title) !important;
}

:global([data-ui-version='industrial-v2'] .tech-dashboard .tech-title) {
  font-size: var(--dash-font-title) !important;
}

.tech-dashboard :deep(.section-title) {
  font-size: var(--dash-font-panel) !important;
  min-height: 46px;
}

:global([data-ui-version='industrial-v2'] .tech-dashboard .section-title) {
  font-size: var(--dash-font-panel) !important;
  min-height: 46px;
  line-height: 1.2;
}

:deep(.tech-card) {
  border: 1px solid var(--refresh-line);
  background: var(--refresh-surface-raised) !important;
  box-shadow: var(--ui-panel-shadow);
  cursor: default;
}

:deep(.tech-title) {
  flex: 2;
  text-align: center;
  font-size: var(--dash-font-title);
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
:global(html [data-dashboard-kind='equipment-maintenance'] .tech-title) {
  font-size: 40px !important;
  font-weight: 700 !important;
  line-height: 1.2 !important;
  letter-spacing: 3px !important;
}

:global(html [data-dashboard-kind='equipment-maintenance'] .tech-header-wrapper.header-reference-contract .header-right) {
  color: #d4e3f2;
  font-size: 24px !important;
  line-height: 1.35;
  overflow: visible;
}

:global(
  html [data-dashboard-kind='equipment-maintenance']
    .tech-header-wrapper.header-reference-contract
    .header-right
    .header-time__date,
  html [data-dashboard-kind='equipment-maintenance']
    .tech-header-wrapper.header-reference-contract
    .header-right
    .header-time__load time
) {
  font-size: 1em !important;
  font-weight: 600;
}

:global(
  html [data-dashboard-kind='equipment-maintenance']
    .tech-header-wrapper.header-reference-contract
    .header-right
    .header-time__label
) {
  font-size: 0.8125em !important;
  font-weight: 500;
}

.filter-bar {
  flex: 0 0 auto;
  min-width: 0;
  min-height: 48px;
  padding: 8px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  border: 1px solid var(--refresh-line);
  background: var(--refresh-surface-raised);
  box-sizing: border-box;
  font-size: var(--dash-font-filter);
}

.date-selector {
  display: flex;
  align-items: center;
  gap: 10px;
}

.filter-label {
  color: #ffffff;
  font-size: var(--dash-font-filter);
  font-weight: 600;
  white-space: nowrap;
}

.section-count {
  flex: 1 1 auto;
  min-width: 0;
  color: var(--text-secondary);
  font-size: 15px !important;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: left;
  white-space: nowrap;
}

/* 全选线体时统计文案会很长，标题仍需保持横向单行，不能被 flex 挤成竖排。 */
.section-title__label {
  flex: 0 0 auto;
  min-width: max-content;
  white-space: nowrap;
}

.date-buttons {
  display: flex;
  gap: 10px;
}

.date-btn {
  min-width: 96px;
  min-height: 36px;
  padding: 6px 14px;
  border: 1px solid var(--refresh-line);
  border-radius: 4px;
  color: var(--text-secondary);
  background: var(--refresh-surface);
  cursor: pointer;
  font-size: var(--dash-font-filter-btn);
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
  transition:
    border-color 0.15s ease,
    color 0.15s ease,
    background 0.15s ease,
    box-shadow 0.15s ease;
}

.date-btn:hover:not(.active) {
  border-color: color-mix(in srgb, var(--accent-cyan) 65%, var(--refresh-line));
  color: var(--accent-cyan);
  background: color-mix(in srgb, var(--refresh-blue) 14%, var(--refresh-surface));
}

.date-btn.active,
.date-btn.active:hover,
.date-btn.active:focus-visible {
  border-color: var(--accent-cyan);
  color: #ffffff;
  background: color-mix(in srgb, var(--accent-cyan) 24%, var(--refresh-blue) 76%);
  box-shadow:
    inset 0 0 0 1px color-mix(in srgb, var(--accent-cyan) 45%, transparent),
    0 0 10px color-mix(in srgb, var(--accent-cyan) 18%, transparent);
  font-weight: 700;
}

.date-btn.active:hover,
.date-btn.active:focus-visible {
  background: color-mix(in srgb, var(--accent-cyan) 30%, var(--refresh-blue) 70%);
  box-shadow:
    inset 0 0 0 1px color-mix(in srgb, var(--accent-cyan) 55%, transparent),
    0 0 12px color-mix(in srgb, var(--accent-cyan) 24%, transparent);
}

.inspection-summary {
  flex: 0 0 auto;
  min-width: 0;
  min-height: 112px;
  padding: 12px 16px;
  display: grid;
  grid-template-columns: 148px minmax(0, 1fr);
  align-items: stretch;
  gap: 16px;
  box-sizing: border-box;
  font-size: var(--dash-font-kpi);
}

.inspection-summary__heading {
  display: flex;
  align-items: center;
  justify-content: center;
  border-right: 1px solid var(--ui-divider);
  color: var(--refresh-ink);
  font-size: var(--dash-font-panel) !important;
  font-weight: 700;
  line-height: 1.2;
  text-align: center;
}

.summary-metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(150px, 1fr));
  gap: 10px;
  min-width: 0;
}

.summary-metric,
.periodic-summary-card {
  min-width: 0;
  padding: 12px 14px;
  border: 1px solid var(--ui-divider);
  background: color-mix(in srgb, var(--refresh-surface) 82%, transparent);
  box-sizing: border-box;
}

.periodic-summary-card {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 8px;
  /* 行高写死 1.2：默认继承的 1.5 会把两行内容撑到 74px 以上，字号就抬不上去。
     数值行（`b` / 达成率 strong）自己另外写 `line-height: 1`。 */
  line-height: 1.2;
  /* 纵向 padding 12 → 6（见 `--periodic-summary-font-*` 注释：把空间留给字号，横向 14 不变）。
     卡片是 `justify-content: center`，收紧纵向 padding 不会让文字贴边。 */
  padding: 6px 14px;
  /* `min-height` 而不是 `height`：它是**下限**，字号再涨时卡片会跟着长（不会截断），
     但今天的内容（69.2px）小于它 → 卡片高度 = 86px，与收紧 padding 之前**逐像素相同**，
     于是 112px 的「保养汇总」条带、以及下方表格区都不动。
     ⚠️ 这里必须能给「条带高度不变」作证：门禁 r75 的 G4 量的是 `inspection-summary` 的 h。 */
  min-height: 86px;
}

.summary-metric {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  overflow: hidden;
}

.summary-metric::before {
  position: absolute;
  /* 原为 `inset: 0 auto 0 0` —— 简写需 Chrome 87，故改长写 */
  top: 0;
  right: auto;
  bottom: 0;
  left: 0;
  width: 3px;
  background: var(--accent-cyan);
  content: '';
}

.summary-metric.is-success::before {
  background: var(--maintenance-status-inspection-ok);
}

.summary-metric.is-pending::before {
  background: var(--maintenance-status-pending);
}

.summary-metric__label {
  color: #ffffff;
  font-size: var(--dash-font-kpi) !important;
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
}

.summary-metric strong {
  color: var(--refresh-ink);
  font-size: var(--dash-font-kpi-value) !important;
  font-weight: 700;
  line-height: 1;
}

.summary-metric__unit {
  color: #ffffff;
  font-size: calc(var(--dash-font-kpi) - 2px) !important;
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
}

.summary-metric.is-success strong {
  color: var(--maintenance-status-inspection-ok);
}

.summary-metric.is-pending strong {
  color: var(--maintenance-status-pending);
}

.periodic-summary-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(180px, 1fr));
  gap: 8px;
  min-width: 0;
}

.periodic-summary-card__title {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 0;
}

.periodic-summary-card__title > div {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
}

.periodic-summary-card__title strong {
  color: var(--refresh-ink);
  font-size: var(--periodic-summary-font-title, 18px);
}

.periodic-summary-card__title > div span {
  color: var(--text-muted);
  font-size: var(--periodic-summary-font-range, 13px);
  white-space: nowrap;
}

.periodic-summary-card__title > b {
  flex: 0 0 auto;
  color: var(--refresh-ink);
  font-size: var(--periodic-summary-font-count, 32px);
  line-height: 1;
}

.periodic-summary-card__title > b small {
  margin-left: 3px;
  color: var(--text-muted);
  font-size: var(--periodic-summary-font-unit, 13px);
  font-weight: 500;
}

.periodic-summary-card__rate {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.periodic-summary-card__rate > span {
  color: var(--text-muted);
  font-size: var(--periodic-summary-font-rate-label, 14px);
  white-space: nowrap;
}

.periodic-summary-card__rate-track {
  height: 6px;
  min-width: 0;
  overflow: hidden;
  border-radius: 999px;
  background: var(--refresh-surface-raised);
}

.periodic-summary-card__rate-track > span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--maintenance-status-inspection-ok);
}

.periodic-summary-card__rate strong {
  color: var(--maintenance-status-inspection-ok);
  font-size: var(--periodic-summary-font-rate, 20px);
  line-height: 1;
}

.status-legend {
  display: flex;
  align-items: center;
  gap: 7px 10px;
  flex-wrap: wrap;
}

.summary-state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--text-secondary);
  font-size: var(--dash-font-filter-legend);
  line-height: 1.2;
  white-space: nowrap;
}

.summary-state i {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: currentColor;
  box-shadow: 0 0 5px color-mix(in srgb, currentColor 35%, transparent);
}

.summary-state.is-pending {
  color: var(--maintenance-status-pending);
}

.summary-state.is-inspection-ok {
  color: var(--maintenance-status-inspection-ok);
}

.summary-state.is-inspection-ng {
  color: var(--maintenance-status-inspection-ng);
}

.summary-state.is-audit-ok {
  color: var(--maintenance-status-audit-ok);
}

.summary-state.is-audit-ng {
  color: var(--maintenance-status-audit-ng);
}

.status-legend {
  max-width: 380px;
  align-content: center;
  justify-content: flex-end;
}

.main-content {
  flex: 1;
  display: flex;
  min-width: 0;
  min-height: 0;
}

.equipment-matrix-container {
  width: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.section-title {
  flex: 0 0 auto;
  min-height: 46px;
  margin: 0 14px 8px;
  padding: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  border-bottom: 1px solid var(--ui-divider);
  color: var(--refresh-ink);
  font-size: var(--dash-font-panel) !important;
  font-weight: 700;
  line-height: 1.2;
}

.section-title :deep(svg) {
  color: var(--accent-cyan);
  width: 22px;
  height: 22px;
}

.section-count {
  margin-left: auto;
  color: var(--text-muted);
  font-size: 15px !important;
  font-weight: 600;
  line-height: 1.2;
}

.matrix-wrapper {
  flex: 1;
  min-width: 0;
  min-height: 0;
  padding: 8px 14px 12px;
  overflow: hidden;
}

.maintenance-matrix {
  --maintenance-lane-gap: 6px;
  display: grid;
  grid-template-columns: repeat(var(--line-count), minmax(0, 1fr));
  align-items: stretch;
  gap: var(--maintenance-lane-gap);
  width: var(--matrix-width);
  height: 100%;
  min-width: 100%;
  min-height: 0;
}

.maintenance-matrix-area {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
}

.maintenance-matrix-scroll {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior: contain;
  scrollbar-width: none;
}

.maintenance-lane {
  --maintenance-lane-label-height: 40px;
  --maintenance-visible-rows: 25;
  --maintenance-row-gap: 1px;
  display: grid;
  grid-template-rows: minmax(0, 1fr) var(--maintenance-lane-label-height);
  min-width: 0;
  min-height: 0;
}

.maintenance-lane__items {
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  border: 1px solid var(--maintenance-grid-line);
  background: transparent;
  box-sizing: border-box;
  user-select: none;
  -webkit-user-select: none;
  cursor: grab;
}

.maintenance-lane__grid {
  display: grid;
  grid-template-rows: repeat(var(--cell-count), minmax(0, 1fr));
  align-content: end;
  gap: var(--maintenance-row-gap);
  /* chrome70 回退：`max()` 需 Chrome 79，旧内核整条丢弃 → 退回 auto（栅格塌成内容高）。
     取 100% —— 即原式两项中可静态表达的那一项（「至少铺满车道」）。 */
  min-height: 100%;
  min-height: max(
    100%,
    calc(
      (100% - (var(--maintenance-visible-rows) - 1) * var(--maintenance-row-gap))
        * var(--cell-count)
        / var(--maintenance-visible-rows)
        + (var(--cell-count) - 1) * var(--maintenance-row-gap)
    )
  );
  min-width: 0;
  padding: 1px;
  box-sizing: border-box;
}

.maintenance-lane__items.is-dragging {
  cursor: grabbing;
}

.maintenance-lane.is-placeholder .maintenance-lane__items {
  cursor: default;
}

.maintenance-lane__items::-webkit-scrollbar {
  width: 6px;
}

.maintenance-lane__items::-webkit-scrollbar-track {
  background: color-mix(in srgb, var(--refresh-surface) 84%, transparent);
}

.maintenance-lane__items::-webkit-scrollbar-thumb {
  border-radius: 3px;
  background: color-mix(in srgb, var(--accent-cyan) 46%, transparent);
}

.maintenance-lane__items::-webkit-scrollbar-thumb:hover {
  background: color-mix(in srgb, var(--accent-cyan) 70%, transparent);
}

.maintenance-cell {
  display: grid;
  min-width: 0;
  min-height: 0;
  place-items: center;
  padding: 0 2px;
  /* --maintenance-grid-line 的基础透明度为 0.46，再乘原混色比例 0.86。 */
  border: 1px solid rgba(var(--refresh-line-rgb, 6, 103, 159), 0.3956);
  color: var(--maintenance-cell-text);
  font-size: var(--dash-font-matrix);
  font-weight: 700;
  line-height: 1.05;
  overflow: hidden;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
  box-sizing: border-box;
  cursor: pointer;
  -webkit-user-drag: none;
}

@supports (color: color(display-p3 1 1 1)) {
  .maintenance-cell {
    border: 1px solid color-mix(in srgb, var(--maintenance-grid-line) 86%, transparent);
  }
}

.maintenance-cell-tooltip {
  position: fixed;
  z-index: 10000;
  display: grid;
  gap: 4px;
  width: max-content;
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  max-width: 520px;
  max-width: min(520px, calc(100vw - 24px));
  padding: 12px 16px;
  border: 1px solid rgba(84, 220, 255, 0.9);
  border-radius: 6px;
  color: #f5fbff;
  background: rgba(2, 15, 36, 0.98);
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.48);
  font-size: 18px;
  font-weight: 600;
  line-height: 1.35;
  pointer-events: none;
  white-space: normal;
  transform: translateY(-50%);
}

.maintenance-cell.is-empty {
  color: transparent;
  background: rgba(2, 20, 43, 0.9624);
  border-color: rgba(var(--refresh-line-rgb, 6, 103, 159), 0.4048);
}

@supports (color: color(display-p3 1 1 1)) {
  .maintenance-cell.is-empty {
    background: color-mix(in srgb, var(--refresh-surface) 94%, var(--refresh-blue));
    border-color: color-mix(in srgb, var(--maintenance-grid-line) 88%, transparent);
  }
}

.maintenance-cell.is-pending {
  background: var(--maintenance-status-pending);
}

.maintenance-cell.is-inspection-ok {
  background: var(--maintenance-status-inspection-ok);
}

.maintenance-cell.is-inspection-ng {
  background: var(--maintenance-status-inspection-ng);
}

.maintenance-cell.is-audit-ok {
  background: var(--maintenance-status-audit-ok);
}

.maintenance-cell.is-audit-ng {
  background: var(--maintenance-status-audit-ng);
}

.maintenance-lane__label {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: var(--maintenance-lane-label-height, 40px);
  height: 100%;
  padding: 0 4px;
  overflow: hidden;
  border: 1px solid var(--maintenance-grid-line);
  border-top: 0;
  color: var(--text-primary);
  background: color-mix(in srgb, var(--refresh-blue) 12%, var(--refresh-surface-raised));
  font-size: 18px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: 0.02em;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
  box-sizing: border-box;
}

.matrix-empty {
  height: 100%;
  display: grid;
  place-items: center;
  color: var(--text-muted);
  font-size: 12px;
}

/* 无效制程段提示（见模板 matrix-notice 说明）：只是说明性横幅，不抢视觉。
   用长写属性 + 既有 token，避免内联 style / 新语法在 Chrome 70 上受限。 */
.matrix-notice {
  margin: 0 0 8px;
  padding: 6px 10px;
  border: 1px solid var(--refresh-line, #06679f);
  border-radius: 4px;
  background: var(--refresh-surface-raised, #1b2436);
  color: var(--refresh-ink, #cfe0f0);
  font-size: 12px;
  line-height: 1.5;
}

.maintenance-matrix-scroll::-webkit-scrollbar {
  display: none;
  height: 0;
}

.maintenance-matrix-scrollbar {
  flex: 0 0 12px;
  width: 100%;
  height: 12px;
  margin: 6px 0 0;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: var(--refresh-surface-raised, #1b2436);
  cursor: pointer;
  appearance: none;
  -webkit-appearance: none;
}

.maintenance-matrix-scrollbar::-webkit-slider-thumb {
  width: var(--maintenance-thumb-width);
  height: 12px;
  border: 0;
  border-radius: 6px;
  background: var(--accent-cyan, #00d4ff);
  -webkit-appearance: none;
}

.maintenance-matrix-scrollbar::-moz-range-thumb {
  width: var(--maintenance-thumb-width);
  height: 12px;
  border: 0;
  border-radius: 6px;
  background: var(--accent-cyan, #00d4ff);
}

.maintenance-matrix-scrollbar::-moz-range-track {
  background: transparent;
}

.periodic-plan-overview {
  min-width: 100%;
  min-height: 100%;
  overflow: auto;
  border: 1px solid var(--refresh-line);
  background: var(--refresh-surface);
  box-sizing: border-box;
}

.periodic-plan-table {
  width: 100%;
  min-width: 1120px;
  table-layout: fixed;
  border-collapse: collapse;
  color: var(--text-secondary);
  /* 字号与行高都走 token：行高 1.2 是「大字号还能装进 38/32/42/40」的前提
     （不写就落到 1.5，正文只能用到 20px）。 */
  font-size: var(--periodic-plan-font-body, 22px);
  line-height: 1.2;
}

.periodic-plan-table__line-column {
  width: 112px;
}

.periodic-plan-table th,
.periodic-plan-table td {
  height: var(--periodic-plan-row-height, 42px);
  padding: 6px 8px;
  border: 1px solid var(--maintenance-grid-line);
  box-sizing: border-box;
  text-align: center;
  white-space: nowrap;
}

.periodic-plan-table thead th {
  height: var(--periodic-plan-head-height, 38px);
  color: var(--text-primary);
  background: color-mix(in srgb, var(--refresh-blue) 14%, var(--refresh-surface));
  font-size: var(--periodic-plan-font-head, 20px);
  font-weight: 700;
}

.periodic-plan-table thead tr:nth-child(2) th {
  height: var(--periodic-plan-head-sub-height, 32px);
  color: var(--text-secondary);
  font-size: var(--periodic-plan-font-head-sub, 15px);
  font-weight: 600;
}

.periodic-plan-table tbody th {
  color: var(--text-primary);
  background: color-mix(in srgb, var(--refresh-blue) 10%, var(--refresh-surface));
  font-size: var(--periodic-plan-font-body, 22px);
}

.periodic-plan-table tbody td {
  background: var(--refresh-surface);
}

.periodic-plan-table .periodic-plan-state {
  color: var(--accent-green);
  /* 状态文字跟正文同号：它是这张表里最重要的信号，没理由比日期小。 */
  font-size: var(--periodic-plan-font-body, 22px);
  font-weight: 600;
}

.periodic-plan-table .periodic-plan-state.status-pending,
.periodic-plan-table .periodic-plan-state.status-inspecting {
  color: var(--accent-orange);
}

.periodic-plan-table .periodic-plan-state.status-error {
  color: var(--accent-red);
}

.periodic-plan-table .periodic-plan-state.status-inspection-ng {
  color: var(--maintenance-status-inspection-ng);
}

.periodic-plan-table .periodic-plan-state.status-audit-ng {
  color: var(--maintenance-status-audit-ng);
}

.periodic-plan-table .periodic-plan-state.status-inspection-ok {
  color: var(--maintenance-status-inspection-ok);
}

.periodic-plan-table .periodic-plan-state.status-audit-ok,
.periodic-plan-table .periodic-plan-state.status-approved {
  color: var(--maintenance-status-audit-ok);
}

.periodic-plan-table .periodic-plan-state.status-reviewing {
  color: var(--accent-blue);
}

.periodic-plan-table tfoot th,
.periodic-plan-table tfoot td {
  height: var(--periodic-plan-foot-height, 40px);
  color: var(--text-primary);
  background: color-mix(in srgb, var(--accent-orange) 22%, var(--refresh-surface));
  /* ⚠️ 表尾必须显式给字号：不写就继承表体的 24px，
     而左下角「保养达成率」5 个汉字落在 112px 的线体列里，24px 必然溢出（实测需 F ≤ 19.2）。 */
  font-size: var(--periodic-plan-font-foot, 18px);
  font-weight: 700;
}

/*
 * ⚠️ 把周期计划表的行高/内边距**确定性再钉一次** —— 全局表格规则会把它压成 30px。
 *
 * ── 客户报的症状（2026-09-30）────────────────────────────────────
 *   「月季年点检中下方的这个表没有铺满屏幕」= 期望每行 42px，实际每行 30px：
 *   一条 N 行的表比原型矮 `N × 12px`，而容器`.periodic-plan-overview` 是 `min-height: 100%`
 *   （高度由 grid 行高决定、不随内容收缩），于是剩下的高度全部空着。
 *
 * ── 根因（可复算）────────────────────────────────────────────────
 *   `src/styles/dashboard-refresh.css` 有一条全局默认：
 *     html [data-ui-version="industrial-v2"] table:not(.summary-table):not(.reference-table) :is(th, td) {
 *       height: 30px; padding: 0 10px; white-space: nowrap; border-bottom: 1px solid var(--refresh-divider);
 *     }
 *   · 它的源选择器特异性就是 (0,3,3)，**已经**高于本组件 scoped 的
 *     `.periodic-plan-table th[data-v-x]` = (0,2,1) —— 所以上面那几条 38/32/42/40 声明一直没生效；
 *   · 2026-09-27 a0a014d（修 HMI-在制工单两张汇总表的留白）给这条全局规则加了
 *     `:not(.summary-table):not(.reference-table)`，把上游那版 `table :is(th, td)`（(0,1,3)）
 *     提到 (0,3,3) —— 同一类问题从此不再只是「压缩构建里才复现」。
 *   · 压缩构建里 lightningcss 把 `:is()` 额外再输出一份 `:-webkit-any()`：
 *     实测（dist + Chromium，同 `scripts/acceptance/r75-kbn09-periodic-table.mjs`）
 *     该规则对**单元格高度**的生效特异性 = **(0,4,3)**。
 *
 * ── 修法与特异性校准 ─────────────────────────────────────────────
 *   沿用 R61（中控「项目参数」表）/ R69（中控明细表第 9 行半行）的「确定性写死行高」做法，
 *   但特异性不能照抄它们的 (0,4,1)，实测：(0,4,1) ❌ / (0,4,2) ❌ / **(0,5,2) ✅**
 *   —— 所以这里多带一层 `.periodic-plan-overview`。
 *   四种表格部位（表头两行 / 正文 / 表尾）都要各写一条，否则会被上面那条
 *   正文规则（(0,5,1)）盖成 42px（因为它已经高于原声明的 thead/tfoot 规则）。
 *
 *   ⚠️ 下次若又有“表格变矮/下方留白”的提单，先量 `getComputedStyle(td).height` 与
 *      `.tech-dashboard[data-ui-version]` 上那四个 `--periodic-plan-*-height` 是否一致。
 *   ⚠️ 不要靠 `!important` 绕过：本仓库的可重复验收靠的是可解释的特异性层级（见 R61/R69 注释）。
 */
.tech-dashboard[data-ui-version='industrial-v2'] .periodic-plan-overview .periodic-plan-table th,
.tech-dashboard[data-ui-version='industrial-v2'] .periodic-plan-overview .periodic-plan-table td {
  height: var(--periodic-plan-row-height, 42px);
  padding: 6px 8px;
  /* 字号也必须写在这一层：全局 `html [data-ui-version] :is(.dashboard-table,.tech-table,table)`
     的 `font-size: 12px` 特异性 (0,2,2) 高于本组件 `.periodic-plan-table[data-v-x]` (0,2,0)，
     不在这里重写的话**正文日期会退回 12px**（实测：th 拿到 token、td 却是 12px）。 */
  font-size: var(--periodic-plan-font-body, 22px);
  line-height: 1.2;
}

.tech-dashboard[data-ui-version='industrial-v2'] .periodic-plan-overview .periodic-plan-table thead th {
  height: var(--periodic-plan-head-height, 38px);
  font-size: var(--periodic-plan-font-head, 20px);
}

.tech-dashboard[data-ui-version='industrial-v2'] .periodic-plan-overview .periodic-plan-table thead tr:nth-child(2) th {
  height: var(--periodic-plan-head-sub-height, 32px);
  font-size: var(--periodic-plan-font-head-sub, 15px);
}

.tech-dashboard[data-ui-version='industrial-v2'] .periodic-plan-overview .periodic-plan-table tfoot th,
.tech-dashboard[data-ui-version='industrial-v2'] .periodic-plan-overview .periodic-plan-table tfoot td {
  height: var(--periodic-plan-foot-height, 40px);
  font-size: var(--periodic-plan-font-foot, 18px);
}

.periodic-plan-rate {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.periodic-plan-rate__label {
  color: var(--text-secondary);
  /* 比表尾数字小 3px：它是说明性标签，与右侧数字形成层级。
     用 calc 而不是嵌套 token —— calc 在 Chrome 70 上没问题（禁用清单里是 clamp）。 */
  font-size: calc(var(--periodic-plan-font-foot, 18px) - 3px);
  white-space: nowrap;
}

.periodic-plan-rate__track {
  height: 7px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--refresh-surface-raised);
}

.periodic-plan-rate__track > span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--accent-green);
}

.periodic-plan-rate strong {
  color: var(--accent-green);
  font-size: var(--periodic-plan-font-foot, 18px);
}
</style>
