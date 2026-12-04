<script setup lang="ts">
/**
 * 生产工序WIP看板
 *
 * 布局结构：
 * - 顶部：标题、更新时间
 * - 上部分（1:2左右布局）：
 *   - 左侧：S2502线WIP柱状图
 *   - 右侧：每站WIP与订单数量分析柱状图
 * - 下部分：项目信息表格
 */

import { ref, reactive, computed, nextTick, onMounted, onUnmounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from '@/store'
import type { YAXisComponentOption } from 'echarts'
import type { ECharts, EChartsOptionType } from '@/plugins/echarts'
import BaseChart from '@/components/chart/BaseChart.vue'
import HorizontalScrollingChart from '@/components/chart/HorizontalScrollingChart.vue'
import DashboardChartFrame from '@/components/dashboard/DashboardChartFrame.vue'
import IndustrialIcon from '@/components/dashboard/IndustrialIcon.vue'
import DashboardSnapshotStatusBanner from '@/components/dashboard/DashboardSnapshotStatusBanner.vue'
import { globalWSManager } from '@/websocket/globalManager'
import { isDashboardApiMode } from '@/api/dashboardMode'
import { buildDashboardQuery } from '@/api/dashboardQuery'
import { applyDashboardSourceUpdatedAt, useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'
import { buildDashboardSnapshotScopeKey, dashboardSnapshotAuthScopeFrom } from '@/api/dashboardSnapshotScope'
import { fetchProductionProcessWipSnapshot } from '@/api/kbn05ProductionProcessWipSnapshot'
import {
  fetchKbn05OperationDetail,
  type Kbn05OperationDetailRow,
} from '@/api/kbn05ProductProcessWipOperationDetail'
import {
  productionProcessWipLineMatches,
  buildStationWipForWorkOrder,
  buildWorkOrderStationTitle,
  resolveWorkOrderLine,
} from '@/api/kbn05ProductionProcessWipStationWip'
import {
  fetchKbn05OperationMaintenance,
  replaceKbn05OperationMaintenance,
  mergeKbn05OperationMaintenance,
  updateKbn05OperationMaintenance,
  deleteKbn05OperationMaintenance,
  fetchKbn05OperationMaintenanceBases,
  fetchKbn05OperationMaintenanceDepartments,
  fetchKbn05OperationMaintenanceProcessSections,
  type Kbn05OperationMaintenanceRow,
  type Kbn05OperationMaintenanceInput,
  type Kbn05OperationMaintenanceBaseOption,
  type Kbn05OperationMaintenanceDepartmentOption,
  type Kbn05OperationMaintenanceProcessSectionOption,
} from '@/api/kbn05OperationMaintenance'
import {
  OPERATION_MAINTENANCE_EXCEL_COLUMNS,
  OPERATION_MAINTENANCE_EXCEL_HEADERS,
  OPERATION_MAINTENANCE_MAX_SORT_NO,
  operationMaintenanceInputFromRow,
  operationMaintenanceAccountSetName,
  validateOperationMaintenanceInputs,
  parseOperationMaintenanceSortNo,
  parseOperationMaintenanceExcelRows,
  operationMaintenanceExcelRowsForExport,
  formatOperationMaintenanceImportResult,
  type Kbn05OperationMaintenanceImportMode,
  type Kbn05OperationMaintenanceExcelImport,
} from '@/api/kbn05OperationMaintenanceData'
import { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'
import { useDashboardSnapshotDisplay } from '@/composables/useDashboardSnapshotDisplay'
import { releaseDetailTableRowSnapForElement } from '@/composables/useDetailTableRowSnap'
import TechHeader from '@/components/common/TechHeader.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import { chartColors, lineChartPalette } from '@/config/chartColors'
import {
  createCategoryAxis,
  createDashboardBarSeries,
  createDashboardGrid,
  createDashboardTooltip,
  createLinearGradient,
  hexToRgba,
  createValueAxis,
} from '@/chart/dashboardTheme'
import { resolveNiceValueAxis } from '@/chart/horizontalCategoryScroll'
import { computeExcelColumnWidths, forceExcelTextColumns } from '@/utils/excelColumnWidths'

const dataLoadedAt = ref<string | null>(null)


type LineWIPData = {
  title: string
  categories: string[]
  values: Array<number | null>
}

type LineWIPAnalysisData = {
  categories: string[]
  wipValues: number[]
  orderValues: number[]
}

type ProjectInfoRow = {
  rowKey?: string
  project: string
  partNumber: string
  workOrder: string
  plannedQuantity: number
  line: string
  operationValues: Record<string, number | null>
  wip: number | null
}

type OperationColumn = {
  columnKey?: string
  opCode: string
  opUnifiedName: string
  sortNo: number
  colNum: number | null
}

type VerticalBarSeries = {
  name: string
  values: Array<number | null>
  startColor: string
  endColor: string
  yAxisIndex?: number
}

/**
 * 产线大屏柱体保持高饱和、低透明度，避免被深色面板和室外环境稀释。
 * 仅应用于本看板，不改变存量页面的 business-dark 预设。
 */
const createHighContrastBarStyle = (startColor: string, endColor: string) => ({
  color: createLinearGradient(startColor, endColor, 0.98, 0.78),
  borderColor: hexToRgba(startColor, 0.82),
  borderWidth: 1,
  borderRadius: [3, 3, 0, 0],
})

/** 本看板统一在工业大屏基准上放大 6px，保证远距离可读性。 */
const WIP_CHART_FONT_SIZE = {
  tooltip: 19,
  legend: 18,
  axis: 17,
  label: 17,
} as const

/**
 * 自适应 Y 轴刻度（用户 2026-10-23：「柱状图自适应功能」）。
 *
 * 改前是 `getAxisMax(values, 2000)`：不管数据多大，y 轴都按 **2000 的整数倍**取整 ——
 * 现场截图里工站WIP 最大值只有 197，y 轴却画到 2,000，柱子被压成贴着轴的一条细线，
 * 「柱高比例」等于没意义。右侧「线体WIP数与订单数」也吃了一样的 2000/5 固定档。
 *
 * 改后交给共享的 `resolveNiceValueAxis()`（KBN-01 工站产能图同一个函数，1/2/5×10ⁿ 取「好看」步长）：
 *   197 → 0~200 / 间隔 50；12,684 → 0~15,000 / 间隔 5,000；860 → 0~1,000 / 间隔 200。
 * 显式给 `interval` 后 ECharts 不再自己猜刻度，数据刷新时刻度不会跳来跳去。
 *
 * 轴数据全为 0 / 无数据时退回 0~100 的兜底刻度（`resolveNiceValueAxis` 的既有约定），
 * 不会因为除零或空数组把图画崩。
 */
const resolveWipAxisExtent = (
  values: Array<number | null | undefined>,
  options: { integer?: boolean } = {},
) =>
  resolveNiceValueAxis(
    Math.max(0, ...values.map((value) => (typeof value === 'number' && Number.isFinite(value) ? value : 0))),
    options,
  )

/** 图表窗口最多展示的分类数量，超过后使用底部滚动条查看。 */
const MAX_VISIBLE_STATIONS = 8

/** 标签宽度按 2K 画布布局像素限定，超出后单行省略并通过轴 tooltip 查看全文。 */
const X_AXIS_LABEL_MAX_WIDTH = 64
const X_AXIS_LABEL_FONT_FAMILY = "'Microsoft YaHei', 'PingFang SC', sans-serif"

const createValueYAxis = (overrides: Record<string, unknown> = {}): YAXisComponentOption =>
  createValueAxis({ textPrimary: chartColors.textLight, textSecondary: chartColors.textLight }, {
    axisLabel: {
      color: chartColors.textLight,
      fontSize: WIP_CHART_FONT_SIZE.axis,
      margin: 10,
    },
    ...overrides,
  }) as YAXisComponentOption

const createVerticalBarOption = (
  categories: string[],
  series: VerticalBarSeries[],
  yAxis: YAXisComponentOption | YAXisComponentOption[],
): EChartsOptionType => ({
    backgroundColor: 'transparent',
    tooltip: {
      ...createDashboardTooltip(undefined, 'axis'),
      textStyle: {
        color: chartColors.textLight,
        fontSize: WIP_CHART_FONT_SIZE.tooltip,
        fontFamily: "'Microsoft YaHei', 'PingFang SC', sans-serif",
      },
    },
    legend: {
      top: 0,
      left: 'center',
      itemWidth: 12,
      itemHeight: 8,
      itemGap: 16,
      textStyle: {
        color: chartColors.textLight,
        fontSize: WIP_CHART_FONT_SIZE.legend,
      },
    },
    grid: createDashboardGrid({
      left: 12,
      right: 12,
      // 图例下方另外预留柱顶数值的一行高度，包括数值恰好到达 Y 轴上界时。
      top: 64,
      bottom: 12,
      containLabel: true,
    }),
    xAxis: createCategoryAxis(categories, {
      textPrimary: chartColors.textLight,
      textSecondary: chartColors.textLight,
    }, {
      tooltip: { show: true },
      axisLabel: {
        color: chartColors.textLight,
        fontSize: WIP_CHART_FONT_SIZE.axis,
        margin: 12,
        width: X_AXIS_LABEL_MAX_WIDTH,
        fontFamily: X_AXIS_LABEL_FONT_FAMILY,
        overflow: 'truncate',
        ellipsis: '…',
        interval: 0,
        hideOverlap: false,
        showMinLabel: true,
        showMaxLabel: true,
      },
    }),
    yAxis,
    series: series.map(({ name, values, startColor, endColor, yAxisIndex }) =>
      createDashboardBarSeries('business-dark', name, values.map((value) => value ?? 0), startColor, endColor, {
        data: values,
        yAxisIndex,
        // 百分比柱宽随类目槽位变化，覆盖主题默认的 18px 上限。
        barWidth: series.length > 1 ? '28%' : '42%',
        barMaxWidth: 80,
        barGap: '24%',
        barCategoryGap: '30%',
        showBackground: false,
        itemStyle: createHighContrastBarStyle(startColor, endColor),
        label: {
          show: true,
          position: 'top',
          distance: 5,
          color: chartColors.textLight,
          fontSize: WIP_CHART_FONT_SIZE.label,
          formatter: ({ value }: { value: unknown }) => (Number(value) === 0 ? '' : String(value)),
        },
        labelLayout: {
          hideOverlap: true,
          moveOverlap: 'shiftY',
        },
      }),
    ) as EChartsOptionType['series'],
})

const lineWIPData = ref<LineWIPData>({
  title: '34S08线（105THZ7L26721D81ZB）工站WIP',
  categories: [
    'SVI',
    'MBT',
    'CAL',
    'FCT',
    'WIFI',
    'PCBA',
    'BLMMI',
    'DJ',
    'BOX',
    'AOI',
    'SPI',
    'PACK',
  ],
  values: [12684, 2840, 1960, 3250, 1780, 2430, 3120, 980, 2140, 1290, 1680, 2360],
})

/**
 * 明细表格「工单」列的级联筛选状态（用户 2026-10-23：
 * 「点击明细表格工单列需要级联筛选对应数据的左上角工站WIP柱状图」）。
 *
 * 口径是**按工单号聚合**：同一个工单号在表里出现多行（换线/拆单/同工单多料号）时，
 * 这些行一起累加成一张图 —— 用户明确「还是要按工单号聚合」。
 * ⚠️ 但工单号**不做选中样式**：工单号会重复，一高亮就是好几行一起亮，看着像误选多行；
 * 当前筛的是哪个工单只由标题栏那枚「工单：xxx」标签（带复位按钮）表达。
 *
 * 只影响**左上角**那张工站WIP 图，不动下方明细表 —— 右侧「线体WIP数与订单数」点线体筛的是
 * 明细表（`selectedDetailLine`），两套筛选互不干扰。再点同一工单即取消，回到线体视图。
 */
const selectedDetailWorkOrder = ref('')

/**
 * 左上角「工站WIP」图当前要画的数据。
 *
 * - 没选工单：原样用线体聚合视图 `lineWIPData`（服务端按当前线体+工单算好的那份）。
 * - 选了工单：用**与明细表同源**的行（`filteredProjectInfoData`）按工单号纵向求和，
 *   工序列顺序/数量保持不变（横向滚动条长度因此不会跳）；
 *   标题里的工单号跟着换，若这些行同属一条线体则线体号也一并换。
 * - 工序列还没下发（API 首帧）或该工单已不在当前筛选里（换线/数据刷新）→ 回退线体视图，
 *   不把图清空、也不留一张空图。
 */
const stationChartView = computed<LineWIPData>(() => {
  const workOrder = selectedDetailWorkOrder.value.trim()
  if (!workOrder || operationColumns.value.length === 0) return lineWIPData.value
  const aggregated = buildStationWipForWorkOrder(
    filteredProjectInfoData.value,
    workOrder,
    operationColumns.value,
  )
  if (!aggregated) return lineWIPData.value
  return {
    title: buildWorkOrderStationTitle(
      lineWIPData.value.title,
      workOrder,
      filteredProjectInfoData.value.map((row) => row.workOrder),
      {
        line: resolveWorkOrderLine(filteredProjectInfoData.value, workOrder),
        knownLines: lineWIPAnalysisData.value.categories,
      },
    ),
    categories: aggregated.categories,
    values: aggregated.values,
  }
})

const lineWIPOption = computed<EChartsOptionType>(() =>
  createVerticalBarOption(
    stationChartView.value.categories,
    [
      {
        name: 'WIP',
        values: stationChartView.value.values,
        startColor: lineChartPalette.primary,
        endColor: lineChartPalette.primary,
      },
    ],
    // 上界与步长都由当前工站WIP 数据算出（不再固定 2000 一档）。
    createValueYAxis({ ...resolveWipAxisExtent(stationChartView.value.values) }),
  ),
)

/** 外套固定层图例：单系列 WIP，色值与柱子取色同一来源（`lineChartPalette.primary`）。 */
const stationChartLegendItems = [{ name: 'WIP', color: lineChartPalette.primary }]

/**
 * 左上角图的重建 key：换工单或换线体后整块重建外套，
 * 横向滚动位置回到最左（不重建的话会停在上一次的偏移上）。
 */
const stationChartKey = computed(() => `${selectedDetailWorkOrder.value}::${lineWIPData.value.title}`)

const lineWIPAnalysisData = ref<LineWIPAnalysisData>({
  categories: [
    '34S01',
    '34S02',
    '34S03',
    '34S04',
    '34S05',
    '34S08',
    '34T01',
    '34T02',
    '34T04',
    '34T05',
    '34T06',
    '34T07A',
    '34T08',
    '34T09',
    '34T10',
  ],
  wipValues: [860, 1420, 1180, 2840, 760, 12684, 2100, 3240, 1860, 920, 4680, 2720, 3480, 5120, 2360],
  orderValues: [6, 8, 7, 12, 9, 14, 11, 13, 10, 8, 16, 12, 15, 18, 11],
})

const lineWIPAnalysisOption = computed<EChartsOptionType>(() =>
  createVerticalBarOption(
    lineWIPAnalysisData.value.categories,
    [
      {
        name: 'WIP',
        values: lineWIPAnalysisData.value.wipValues,
        startColor: lineChartPalette.primary,
        endColor: lineChartPalette.primary,
      },
      {
        name: '工单数量',
        values: lineWIPAnalysisData.value.orderValues,
        startColor: lineChartPalette.accent,
        endColor: lineChartPalette.primary,
        yAxisIndex: 1,
      },
    ],
    [
      createValueYAxis({ ...resolveWipAxisExtent(lineWIPAnalysisData.value.wipValues) }),
      createValueYAxis({
        ...resolveWipAxisExtent(lineWIPAnalysisData.value.orderValues, { integer: true }),
        position: 'right',
        splitLine: { show: false },
      }),
    ],
  ),
)

const projectInfoData = ref<ProjectInfoRow[]>([])
const selectedDetailLine = ref('')
const filteredProjectInfoData = computed(() => selectedDetailLine.value
  ? projectInfoData.value.filter((row) => productionProcessWipLineMatches(row.line, selectedDetailLine.value))
  : projectInfoData.value,
)

const operationColumns = ref<OperationColumn[]>([])
const productionDetailTableRef = ref<HTMLElement | null>(null)

/**
 * 点击线体柱子，只筛选当前页的明细表；再次点击同一线体恢复全部明细。
 */
const lineWIPAnalysisChartRef = ref<unknown>(null)

interface LineChartHandle {
  getInstance: () => ECharts | null
}

const chartInstanceOf = (target: unknown): ECharts | null => {
  if (!target || typeof target !== 'object') return null
  const handle = target as LineChartHandle
  return typeof handle.getInstance === 'function' ? handle.getInstance() : null
}

const selectLineFromChart = (params: unknown): void => {
  if (!params || typeof params !== 'object') return
  const event = params as { componentType?: unknown; dataIndex?: unknown }
  if (event.componentType !== 'series' || typeof event.dataIndex !== 'number') return
  const lineCode = lineWIPAnalysisData.value.categories[event.dataIndex]
  if (!lineCode) return
  selectedDetailLine.value = productionProcessWipLineMatches(selectedDetailLine.value, lineCode) ? '' : lineCode
}

watch(selectedDetailLine, () => {
  if (productionDetailTableRef.value) productionDetailTableRef.value.scrollTop = 0
})

/** 该工单号是否就是当前级联的工单（空工单号永远不算选中）。 */
const isSelectedWorkOrder = (workOrder: string): boolean => {
  const target = workOrder.trim()
  return target !== '' && productionProcessWipLineMatches(selectedDetailWorkOrder.value, target)
}

/**
 * 点工单单元格：选中 → 左上角图切到该工单（同号的多行一起累加）；再点一次 → 取消，回到线体视图。
 * 只改**数据口径**，不给工单号/行加选中样式（工单号会重复，一高亮就是好几行一起亮）。
 */
const toggleDetailWorkOrder = (workOrder: string): void => {
  const target = workOrder.trim()
  if (!target) return
  selectedDetailWorkOrder.value = isSelectedWorkOrder(target) ? '' : target
}

// 数据刷新 / 换线体后，选中的工单可能已经不在表里：这时静默回退到线体视图。
watch(filteredProjectInfoData, (rows) => {
  const workOrder = selectedDetailWorkOrder.value
  if (!workOrder) return
  if (!rows.some((row) => productionProcessWipLineMatches(row.workOrder, workOrder))) {
    selectedDetailWorkOrder.value = ''
  }
})

/**
 * 选中工序WIP数值弹窗（用户 2026-10-26）：
 * 点明细表任一工序列的 WIP 数字 → 弹窗展示该「线体 + 工单 + 料号 + 工序」的当日最新班次
 * 过站明细（后端按需查询，不进快照），支持上一页/下一页和导出。
 */
const WIP_DETAIL_PAGE_SIZE = 20
const wipDetailOpen = ref(false)
const wipDetailLoading = ref(false)
const wipDetailExporting = ref(false)
const wipDetailError = ref('')
const wipDetailFeedback = ref('')
const wipDetailRows = ref<Kbn05OperationDetailRow[]>([])
const wipDetailEmptyRowCount = computed(() => Math.max(0, WIP_DETAIL_PAGE_SIZE - wipDetailRows.value.length))
const wipDetailPage = ref(1)
const wipDetailTotalRows = ref(0)
const wipDetailTotalPages = ref(1)
const wipDetailReportDate = ref('')
const wipDetailShiftCode = ref('')
const wipDetailOpCodes = ref<string[]>([])
const wipDetailTarget = ref<{
  lineCode: string
  moCode: string
  productCode: string
  operation: string
  opSeq: number
  wip: number | null
} | null>(null)
let wipDetailRequestToken = 0

const operationCellKey = (column: OperationColumn): string => column.columnKey ?? column.opUnifiedName

const operationCellValue = (item: ProjectInfoRow, column: OperationColumn): number | null => {
  const value = item.operationValues[operationCellKey(column)]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

const wipDetailRouteId = (): string => typeof portalQuery.value.routeId === 'string'
  ? portalQuery.value.routeId.trim()
  : ''

async function loadWipDetailPage(page: number): Promise<void> {
  const target = wipDetailTarget.value
  const routeId = wipDetailRouteId()
  if (!target || !routeId) return
  const token = ++wipDetailRequestToken
  wipDetailLoading.value = true
  wipDetailError.value = ''
  try {
    const detail = await fetchKbn05OperationDetail(routeId, {
      lineCode: target.lineCode,
      moCode: target.moCode,
      productCode: target.productCode,
      operation: target.operation,
      opSeq: target.opSeq,
      page,
      size: WIP_DETAIL_PAGE_SIZE,
    })
    if (token !== wipDetailRequestToken) return
    if (detail.rows.length === 0 && page > 1) {
      // 数据刷新后页码可能越界：回到第一页重新取，不在空页停留。
      wipDetailLoading.value = false
      await loadWipDetailPage(1)
      return
    }
    wipDetailRows.value = detail.rows
    wipDetailPage.value = detail.page
    wipDetailTotalRows.value = detail.totalRows
    wipDetailTotalPages.value = Math.max(1, detail.totalPages)
    wipDetailReportDate.value = detail.reportDate
    wipDetailShiftCode.value = detail.shiftCode
    wipDetailOpCodes.value = detail.opCodes
  } catch (error) {
    if (token !== wipDetailRequestToken) return
    wipDetailError.value = error instanceof Error ? error.message : '工序WIP明细加载失败，请稍后重试'
  } finally {
    if (token === wipDetailRequestToken) wipDetailLoading.value = false
  }
}

function openWipDetail(item: ProjectInfoRow, column: OperationColumn): void {
  const routeId = wipDetailRouteId()
  wipDetailRequestToken += 1
  wipDetailOpen.value = true
  wipDetailTarget.value = {
    lineCode: item.line,
    moCode: item.workOrder,
    productCode: item.partNumber,
    operation: column.opUnifiedName,
    opSeq: column.sortNo,
    wip: operationCellValue(item, column),
  }
  wipDetailRows.value = []
  wipDetailPage.value = 1
  wipDetailTotalRows.value = 0
  wipDetailTotalPages.value = 1
  wipDetailReportDate.value = ''
  wipDetailShiftCode.value = ''
  wipDetailOpCodes.value = []
  wipDetailFeedback.value = ''
  wipDetailError.value = routeId ? '' : '缺少 routeId，请从 Portal 重新选择筛选条件'
  wipDetailLoading.value = Boolean(routeId)
  if (routeId) void loadWipDetailPage(1)
}

function closeWipDetail(): void {
  wipDetailRequestToken += 1
  wipDetailOpen.value = false
  wipDetailLoading.value = false
  wipDetailExporting.value = false
  wipDetailError.value = ''
  wipDetailFeedback.value = ''
  wipDetailRows.value = []
  wipDetailTarget.value = null
}

function changeWipDetailPage(delta: number): void {
  const next = wipDetailPage.value + delta
  if (next < 1 || next > wipDetailTotalPages.value) return
  void loadWipDetailPage(next)
}

const WIP_DETAIL_EXPORT_HEADER = ['序号', '时间', '间隔(分钟)', '条码', '线体', '工单', '料号', '工序', '状态', '班次', '送修备注'] as const

/**
 * 明细导出里必须按**文本**写出的列（时间/条码/线体/工单/料号/工序/状态/班次/送修备注）。
 *
 * 序号、间隔(分钟) 是真数值，保持数值单元格；其余是标识/枚举，写成文本才不会出现
 * 「纯数字料号变 9.01004E+12」「前导 0 被吃掉」「时间被本地化后显示 #######」。
 */
const WIP_DETAIL_EXPORT_TEXT_COLUMNS = [1, 3, 4, 5, 6, 7, 8, 9, 10]

/** 「送修备注」内容偏长，其余列最短 6 字宽即可。 */
const WIP_DETAIL_EXPORT_MIN_WIDTHS: Record<number, number> = { 3: 26, 5: 22, 6: 26, 10: 12 }

async function exportWipDetail(): Promise<void> {
  const target = wipDetailTarget.value
  const routeId = wipDetailRouteId()
  if (!target || !routeId || wipDetailExporting.value) return
  wipDetailExporting.value = true
  wipDetailFeedback.value = ''
  try {
    const detail = await fetchKbn05OperationDetail(routeId, {
      lineCode: target.lineCode,
      moCode: target.moCode,
      productCode: target.productCode,
      operation: target.operation,
      opSeq: target.opSeq,
      export: true,
    })
    const header = [...WIP_DETAIL_EXPORT_HEADER]
    const body = detail.rows.map((row) => [
      row.rowNumber,
      row.dateTime,
      row.intervalMinutes ?? '',
      row.rcard,
      row.lineCode,
      row.moCode,
      row.itemCode,
      row.opCode,
      row.status,
      row.shiftCode,
      row.repairMemo,
    ])
    // xlsx 约 460KB，只在点导出时动态加载（与本看板工序填报的模板/导出一致，不拖首屏 chunk）。
    const XLSX = await import('xlsx')
    const sheet = XLSX.utils.aoa_to_sheet([header, ...body])
    forceExcelTextColumns(sheet, WIP_DETAIL_EXPORT_TEXT_COLUMNS, body.length, XLSX.utils.encode_cell)
    // 列宽按「表头 + 这批数据的实际内容」现算：时间 19 字符、条码 16 字符、备注不定长都不会爆格，
    // 也不会再出现 `#######`（CSV 带不了列宽，这是改成真 xlsx 的关键原因）。
    sheet['!cols'] = computeExcelColumnWidths(header, body, { minByColumn: WIP_DETAIL_EXPORT_MIN_WIDTHS })
      .map((wch) => ({ wch }))
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, sheet, '工序WIP明细')
    const fileName = `工序WIP明细_${target.operation}_${target.lineCode}_${target.moCode}`
      .replace(/[\\/:*?"<>|\s]+/g, '_')
    XLSX.writeFile(workbook, `${fileName}.xlsx`, { compression: true })
    wipDetailFeedback.value = detail.truncated
      ? `已导出前 ${detail.rows.length} 条（共 ${detail.totalRows} 条，超过导出上限）`
      : `已导出 ${detail.rows.length} 条`
  } catch (error) {
    wipDetailFeedback.value = error instanceof Error ? error.message : '工序WIP明细导出失败，请稍后重试'
  } finally {
    wipDetailExporting.value = false
  }
}

let lineWIPAnalysisClickHandler: ((params: unknown) => void) | null = null

const bindLineWIPAnalysisClick = (): void => {
  const chart = chartInstanceOf(lineWIPAnalysisChartRef.value)
  if (!chart) return
  if (lineWIPAnalysisClickHandler) chart.off('click', lineWIPAnalysisClickHandler)
  lineWIPAnalysisClickHandler = selectLineFromChart
  chart.on('click', selectLineFromChart)
}

watch(lineWIPAnalysisData, () => {
  void nextTick(bindLineWIPAnalysisClick)
})

/** 明细详情固定显示 20 个完整数据行，表头不计入该数量。 */
const PRODUCTION_DETAIL_VISIBLE_ROWS = 20
let productionDetailTableResizeObserver: ResizeObserver | null = null
let productionDetailTableLayoutFrame: number | null = null

function syncProductionDetailTableRows() {
  const wrapper = productionDetailTableRef.value
  if (!wrapper) return

  const header = wrapper.querySelector('.production-detail-table thead')
  const headerHeight = header instanceof HTMLElement
    ? Math.max(52, Math.ceil(header.getBoundingClientRect().height))
    : 52
  // clientHeight 已排除横向滚动条。向下取整，确保第 21 行不会露出半截。
  const availableBodyHeight = Math.max(PRODUCTION_DETAIL_VISIBLE_ROWS, wrapper.clientHeight - headerHeight)
  const rowHeight = Math.max(42, Math.floor(availableBodyHeight / PRODUCTION_DETAIL_VISIBLE_ROWS))

  wrapper.style.setProperty('--production-detail-table-header-height', `${headerHeight}px`)
  wrapper.style.setProperty('--production-detail-table-row-height', `${rowHeight}px`)
}

function scheduleProductionDetailTableRows() {
  if (typeof window === 'undefined') return
  if (productionDetailTableLayoutFrame !== null) window.cancelAnimationFrame(productionDetailTableLayoutFrame)
  productionDetailTableLayoutFrame = window.requestAnimationFrame(() => {
    productionDetailTableLayoutFrame = null
    syncProductionDetailTableRows()
  })
}
const showOperationMaintenance = ref(false)
const showOperationMaintenanceHelp = ref(false)
const operationMaintenanceTableRef = ref<HTMLElement | null>(null)
const operationMaintenanceImportInput = ref<HTMLInputElement | null>(null)
const operationMaintenanceImportMode = ref<Kbn05OperationMaintenanceImportMode | null>(null)
const operationMaintenanceImporting = ref(false)
const operationMaintenanceRows = ref<Kbn05OperationMaintenanceRow[]>([])
const operationMaintenanceLoading = ref(false)
const operationMaintenanceSaving = ref(false)
const operationMaintenanceLoadFailed = ref(false)
const operationMaintenanceFeedback = ref('')
const operationMaintenanceSelectedIds = ref<string[]>([])
const operationMaintenanceEditing = ref<Kbn05OperationMaintenanceRow | null>(null)
const operationMaintenanceEditingFactoryCode = ref('')
const operationMaintenanceEditLoading = ref(false)
let operationMaintenanceEditRequest = 0

/** 查询维度：关键字命中「工序 / 关联工序」，其余按列独立取子串匹配。 */
const operationMaintenanceQuery = ref('')
const operationMaintenanceBaseFilter = ref('')
const operationMaintenanceAccountFilter = ref('')
const operationMaintenanceDepartmentFilter = ref('')
const operationMaintenanceCustomerFilter = ref('')
const operationMaintenanceSectionFilter = ref('')

/** 新增填报表单（下拉级联：基地 → 制造部[账套] → 制程段；客户与关联工序可空）。 */
const operationMaintenanceEntryVisible = ref(false)
const operationMaintenanceEntryError = ref('')
const operationMaintenanceBases = ref<Kbn05OperationMaintenanceBaseOption[]>([])
const operationMaintenanceDepartments = ref<Kbn05OperationMaintenanceDepartmentOption[]>([])
const operationMaintenanceProcessSections = ref<Kbn05OperationMaintenanceProcessSectionOption[]>([])
const operationMaintenanceEntry = reactive({
  baseCode: '',
  factoryCode: '',
  processSection: '',
  customerName: '',
  sortNo: '' as string | number,
  sortno: '' as string | number,
  opUnifiedName: '',
  opCode: '',
})

const handleDataUpdate = (data: any) => {
  if (data.lineWIP) lineWIPData.value = data.lineWIP
  if (data.lineWIPAnalysis || data.stationWIP) lineWIPAnalysisData.value = data.lineWIPAnalysis ?? data.stationWIP
  if (data.projectInfo) projectInfoData.value = data.projectInfo
  if (data.operationColumns) operationColumns.value = data.operationColumns
  applyDashboardSourceUpdatedAt(
    dataLoadedAt,
    typeof data?.sourceUpdatedAt === 'string' ? data.sourceUpdatedAt : undefined,
  )
}

const route = useRoute()
const authStore = useAuthStore()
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
const portalQuery = computed(() => buildDashboardQuery(route.query, props.previewQuery))
const snapshotScopeKey = computed(() => buildDashboardSnapshotScopeKey({
  dashboardCode: 'PRODUCTION_PROCESS_WIP',
  routeId: String(portalQuery.value.routeId ?? '').trim(),
  query: portalQuery.value,
  authScope: dashboardSnapshotAuthScopeFrom(authStore.activeScope, props.previewScope),
}))
watch(snapshotScopeKey, () => {
  selectedDetailLine.value = ''
  selectedDetailWorkOrder.value = ''
})
const apiMode = isDashboardApiMode()
if (apiMode) {
  lineWIPData.value = { title: '工站WIP', categories: [], values: [] }
  lineWIPAnalysisData.value = { categories: [], wipValues: [], orderValues: [] }
  projectInfoData.value = []
  operationColumns.value = []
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
    return fetchProductionProcessWipSnapshot(
      { ...portalQuery.value, routeId },
      refreshOptions,
    )
  },
  {
    enabled: apiMode,
    scopeKey: snapshotScopeKey,
    // KBN-05 首次快照需要查询工序轴与当日过站明细；预热期间保持同一路由轮询，
    // 不将可恢复的 503/队列等待提前显示成加载失败。
    maxWarmingRetries: 300,
    maxRetryElapsedMs: 10 * 60_000,
    getSourceUpdatedAt: (data) => data.sourceUpdatedAt,
  },
)
const apiDisplay = useDashboardSnapshotDisplay(apiSnapshot, {
  enabled: apiMode,
  warmingGiveUpRetries: 300,
  hasRows: () => (apiSnapshot.data.value?.projectInfo.length ?? 0) > 0
    || (apiSnapshot.data.value?.lineWIP.categories.length ?? 0) > 0,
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
  lineWIPData.value = data.lineWIP
  lineWIPAnalysisData.value = data.lineWIPAnalysis
  projectInfoData.value = data.projectInfo
  operationColumns.value = data.operationColumns
})

watch(projectInfoData, () => {
  void nextTick(scheduleProductionDetailTableRows)
}, { flush: 'post' })

onMounted(() => {
  if (productionDetailTableRef.value) {
    // Portal 的通用行吸附器会根据外层画布回写固定高度；本表自行管理 20 行视口。
    releaseDetailTableRowSnapForElement(productionDetailTableRef.value)
    productionDetailTableRef.value.dataset.detailRowSnap = 'managed'
    productionDetailTableRef.value.style.removeProperty('height')
    productionDetailTableRef.value.style.removeProperty('min-height')
    productionDetailTableRef.value.style.removeProperty('max-height')
    productionDetailTableRef.value.style.removeProperty('flex')
    productionDetailTableResizeObserver = new ResizeObserver(scheduleProductionDetailTableRows)
    productionDetailTableResizeObserver.observe(productionDetailTableRef.value)
    scheduleProductionDetailTableRows()
  }

  void nextTick(bindLineWIPAnalysisClick)

  if (apiMode) return

  globalWSManager.subscribe('dashboard:production_process_wip:data', handleDataUpdate)
  globalWSManager.send({
    type: 'subscribe',
    subscriptionKeys: ['dashboard:production_process_wip:data'],
  })
})

onUnmounted(() => {
  productionDetailTableResizeObserver?.disconnect()
  productionDetailTableResizeObserver = null
  if (productionDetailTableLayoutFrame !== null) window.cancelAnimationFrame(productionDetailTableLayoutFrame)
  productionDetailTableLayoutFrame = null

  if (lineWIPAnalysisClickHandler) {
    const chart = chartInstanceOf(lineWIPAnalysisChartRef.value)
    if (chart) chart.off('click', lineWIPAnalysisClickHandler)
    lineWIPAnalysisClickHandler = null
  }

  globalWSManager.unsubscribe('dashboard:production_process_wip:data', handleDataUpdate)
})

function openOperationMaintenance(): void {
  showOperationMaintenance.value = true
  resetOperationMaintenanceFilters()
  resetOperationMaintenanceEntryForm()
  void loadOperationMaintenanceBases()
  void reloadOperationMaintenance()
}

function closeOperationMaintenance(): void {
  operationMaintenanceEditRequest++
  showOperationMaintenance.value = false
  showOperationMaintenanceHelp.value = false
  cancelOperationMaintenanceImport()
}

function toggleOperationMaintenanceHelp(): void {
  showOperationMaintenanceHelp.value = !showOperationMaintenanceHelp.value
}

function dismissOperationMaintenanceHelp(): void {
  showOperationMaintenanceHelp.value = false
}

function resetOperationMaintenanceFilters(): void {
  operationMaintenanceQuery.value = ''
  operationMaintenanceBaseFilter.value = ''
  operationMaintenanceAccountFilter.value = ''
  operationMaintenanceDepartmentFilter.value = ''
  operationMaintenanceCustomerFilter.value = ''
  operationMaintenanceSectionFilter.value = ''
}

async function reloadOperationMaintenance(): Promise<void> {
  if (operationMaintenanceBusy.value) return
  resetOperationMaintenanceFilters()
  operationMaintenanceLoading.value = true
  operationMaintenanceLoadFailed.value = false
  operationMaintenanceFeedback.value = '正在读取已保存的工序维护记录…'
  try {
    operationMaintenanceRows.value = await fetchKbn05OperationMaintenance()
    operationMaintenanceSelectedIds.value = []
    resetOperationMaintenanceEntryForm()
    operationMaintenanceFeedback.value = `已重新读取 ${operationMaintenanceRows.value.length} 条工序维护记录。`
  } catch (error) {
    operationMaintenanceLoadFailed.value = true
    operationMaintenanceFeedback.value = error instanceof Error ? error.message : '读取工序维护记录失败。'
  } finally {
    operationMaintenanceLoading.value = false
  }
}

// ---------------------------------------------------------------------------
// 工序填报表单 / Excel 8 列口径（兼容旧 7 列）
// ---------------------------------------------------------------------------

const OPERATION_MAINTENANCE_EXCEL_COLUMN_WIDTHS = OPERATION_MAINTENANCE_EXCEL_COLUMNS.map((column) => ({
  wch: Math.max(12, column.label.length * 4),
}))

async function saveOperationMaintenanceInputs(
  inputs: Kbn05OperationMaintenanceInput[],
  successMessage: (count: number, warmupQueued: number) => string,
  mode: Kbn05OperationMaintenanceImportMode = 'replace',
): Promise<boolean> {
  if (operationMaintenanceSaving.value || operationMaintenanceLoading.value) return false
  operationMaintenanceSaving.value = true
  operationMaintenanceFeedback.value = mode === 'incremental'
    ? '正在增量保存工序维护记录，文件外记录保留…'
    : '正在整表保存工序维护记录…'
  try {
    validateOperationMaintenanceInputs(inputs)
    const saved = mode === 'incremental'
      ? await mergeKbn05OperationMaintenance(inputs)
      : await replaceKbn05OperationMaintenance(inputs)
    operationMaintenanceRows.value = saved.operations
    operationMaintenanceFeedback.value = successMessage(saved.operations.length, saved.warmupQueued)
    if (apiMode) void apiSnapshot.refresh({ bypassCache: true })
    return true
  } catch (error) {
    const action = mode === 'incremental' ? '增量保存失败' : '整表保存失败'
    operationMaintenanceFeedback.value = `${action}：${error instanceof Error ? error.message : '保存工序维护记录失败。'}`
    return false
  } finally {
    operationMaintenanceSaving.value = false
  }
}

function toggleOperationMaintenanceEntry(): void {
  if (operationMaintenanceWriteBlocked.value) return
  if (operationMaintenanceEditing.value) resetOperationMaintenanceEntryForm()
  operationMaintenanceEntryVisible.value = !operationMaintenanceEntryVisible.value
  operationMaintenanceEntryError.value = ''
  if (operationMaintenanceEntryVisible.value && operationMaintenanceBases.value.length === 0) {
    void loadOperationMaintenanceBases()
  }
}

function resetOperationMaintenanceEntryForm(): void {
  operationMaintenanceEditRequest++
  operationMaintenanceEditing.value = null
  operationMaintenanceEditingFactoryCode.value = ''
  operationMaintenanceEditLoading.value = false
  operationMaintenanceEntry.baseCode = ''
  operationMaintenanceEntry.factoryCode = ''
  operationMaintenanceEntry.processSection = ''
  operationMaintenanceEntry.customerName = ''
  operationMaintenanceEntry.sortNo = ''
  operationMaintenanceEntry.sortno = ''
  operationMaintenanceEntry.opUnifiedName = ''
  operationMaintenanceEntry.opCode = ''
  operationMaintenanceDepartments.value = []
  operationMaintenanceProcessSections.value = []
  operationMaintenanceEntryError.value = ''
}

async function loadOperationMaintenanceBases(): Promise<void> {
  try {
    operationMaintenanceBases.value = await fetchKbn05OperationMaintenanceBases()
  } catch (error) {
    operationMaintenanceEntryError.value = error instanceof Error ? error.message : '读取基地候选失败。'
  }
}

async function handleOperationMaintenanceEntryBaseChange(): Promise<void> {
  const request = ++operationMaintenanceEditRequest
  operationMaintenanceEditLoading.value = false
  operationMaintenanceEntry.factoryCode = ''
  operationMaintenanceEntry.processSection = ''
  operationMaintenanceDepartments.value = []
  operationMaintenanceProcessSections.value = []
  operationMaintenanceEntryError.value = ''
  if (!operationMaintenanceEntry.baseCode) return
  try {
    const departments = await fetchKbn05OperationMaintenanceDepartments(
      operationMaintenanceEntry.baseCode,
    )
    if (request === operationMaintenanceEditRequest) operationMaintenanceDepartments.value = departments
  } catch (error) {
    if (request === operationMaintenanceEditRequest) {
      operationMaintenanceEntryError.value = error instanceof Error ? error.message : '读取制造部候选失败。'
    }
  }
}

async function handleOperationMaintenanceEntryFactoryChange(): Promise<void> {
  const request = ++operationMaintenanceEditRequest
  operationMaintenanceEditLoading.value = false
  operationMaintenanceEntry.processSection = ''
  operationMaintenanceProcessSections.value = []
  operationMaintenanceEntryError.value = ''
  if (!operationMaintenanceEntry.factoryCode) return
  try {
    const sections = await fetchKbn05OperationMaintenanceProcessSections(
      operationMaintenanceEntry.factoryCode,
    )
    if (request === operationMaintenanceEditRequest) operationMaintenanceProcessSections.value = sections
  } catch (error) {
    if (request === operationMaintenanceEditRequest) {
      operationMaintenanceEntryError.value = error instanceof Error ? error.message : '读取制程段候选失败。'
    }
  }
}

async function submitOperationMaintenanceEntry(): Promise<void> {
  if (operationMaintenanceWriteBlocked.value) return
  operationMaintenanceEntryError.value = ''
  const department = operationMaintenanceDepartments.value.find(
    (item) => item.factoryCode === operationMaintenanceEntry.factoryCode,
  )
  if (!operationMaintenanceEntry.baseCode) {
    operationMaintenanceEntryError.value = '请选择基地。'
    return
  }
  if (!department) {
    operationMaintenanceEntryError.value = '请选择制造部（同时确定账套）。'
    return
  }
  let sortNo: number | undefined
  let sortno: number
  try {
    sortno = parseOperationMaintenanceSortNo(operationMaintenanceEntry.sortno)
    if (String(operationMaintenanceEntry.sortNo).trim()) {
      sortNo = parseOperationMaintenanceSortNo(operationMaintenanceEntry.sortNo)
    }
  } catch (error) {
    operationMaintenanceEntryError.value = error instanceof Error ? error.message : '工序顺序号校验失败。'
    return
  }
  const editing = operationMaintenanceEditing.value
  const preservesScope = editing && editing.baseCode === operationMaintenanceEntry.baseCode
    && operationMaintenanceEditingFactoryCode.value === department.factoryCode
  const input: Kbn05OperationMaintenanceInput = {
    ...(sortNo === undefined ? {} : { sortNo }),
    sortno,
    baseCode: operationMaintenanceEntry.baseCode.trim(),
    accountSet: preservesScope ? editing.accountSet : operationMaintenanceAccountSetName(department.factoryCode, department.displayName).trim(),
    departmentName: preservesScope ? editing.departmentName : department.displayName.trim(),
    customerName: operationMaintenanceEntry.customerName.trim(),
    processSection: operationMaintenanceEntry.processSection.trim(),
    opUnifiedName: operationMaintenanceEntry.opUnifiedName.trim(),
    opCode: operationMaintenanceEntry.opCode.trim(),
  }
  const inputs = [...operationMaintenanceRows.value.filter((row) => !editing || row.id !== editing.id)
    .map(operationMaintenanceInputFromRow), input]
  try {
    validateOperationMaintenanceInputs(inputs)
  } catch (error) {
    operationMaintenanceEntryError.value = error instanceof Error ? error.message : '校验失败。'
    return
  }
  const saved = editing
    ? await mutateOperationMaintenance(() => updateKbn05OperationMaintenance(editing, input), '已修改 1 条工序记录。')
    : await saveOperationMaintenanceInputs([input], (count) => `已新增 1 条工序记录，当前共 ${count} 条。`, 'incremental')
  if (saved) {
    resetOperationMaintenanceEntryForm()
    void revealOperationMaintenanceEntry(input)
  }
}

/**
 * 2026-11-04 用户反馈「填报表新增记录无显示」：整表保存后新行落在表格末尾，
 * 弹窗里的表格不会自动跟随滚动，看起来就像没新增成功。保存成功后把这条记录滚进可视区。
 * 按可见行（筛选后的顺序）定位，避免筛选条件造成索引错位。
 */
async function revealOperationMaintenanceEntry(input: Kbn05OperationMaintenanceInput): Promise<void> {
  await nextTick()
  const wrapper = operationMaintenanceTableRef.value
  if (!wrapper) return
  const index = filteredOperationMaintenanceRows.value.findIndex((row) =>
    row.baseCode === input.baseCode
    && row.accountSet === input.accountSet
    && row.departmentName === input.departmentName
    && (row.customerName ?? '') === (input.customerName ?? '')
    && row.processSection === input.processSection
    && row.opUnifiedName === input.opUnifiedName
    && (row.opCode ?? '') === (input.opCode ?? ''),
  )
  if (index < 0) return
  const row = wrapper.querySelectorAll<HTMLElement>('tbody tr')[index]
  row?.scrollIntoView({ block: 'nearest' })
}

async function removeOperationMaintenanceRow(row: Kbn05OperationMaintenanceRow): Promise<void> {
  await removeOperationMaintenanceRows([row])
}

const selectedOperationMaintenanceRows = computed(() => filteredOperationMaintenanceRows.value
  .filter((row) => row.id && operationMaintenanceSelectedIds.value.includes(row.id)))
const allOperationMaintenanceRowsSelected = computed(() => filteredOperationMaintenanceRows.value.length > 0
  && selectedOperationMaintenanceRows.value.length === filteredOperationMaintenanceRows.value.length)

function toggleOperationMaintenanceSelection(): void {
  operationMaintenanceSelectedIds.value = allOperationMaintenanceRowsSelected.value ? []
    : filteredOperationMaintenanceRows.value.flatMap((row) => row.id ? [row.id] : [])
}

async function editOperationMaintenanceRow(row: Kbn05OperationMaintenanceRow): Promise<void> {
  if (operationMaintenanceWriteBlocked.value || !row.id) return
  resetOperationMaintenanceEntryForm()
  const request = ++operationMaintenanceEditRequest
  operationMaintenanceEditing.value = { ...row }
  operationMaintenanceEditLoading.value = true
  operationMaintenanceEntryVisible.value = true
  if (!operationMaintenanceBases.value.some((base) => base.baseCode === row.baseCode)) {
    operationMaintenanceBases.value.push({ baseCode: row.baseCode, displayName: row.baseCode })
  }
  Object.assign(operationMaintenanceEntry, {
    ...operationMaintenanceInputFromRow(row), factoryCode: '',
  })
  try {
    const departments = await fetchKbn05OperationMaintenanceDepartments(row.baseCode)
    if (request !== operationMaintenanceEditRequest) return
    const department = departments.find((item) => operationMaintenanceAccountSetName(item.factoryCode, item.displayName)
      === operationMaintenanceAccountSetName(row.accountSet) && item.displayName === row.departmentName)
    // Preserve historical values even if the current directory no longer lists them.
    const factoryCode = department?.factoryCode ?? row.accountSet
    operationMaintenanceEditingFactoryCode.value = factoryCode
    operationMaintenanceDepartments.value = department ? departments : [...departments, {
      factoryCode, displayName: row.departmentName, baseCode: row.baseCode,
    }]
    operationMaintenanceEntry.factoryCode = factoryCode
    const sections = await fetchKbn05OperationMaintenanceProcessSections(factoryCode)
    if (request !== operationMaintenanceEditRequest) return
    operationMaintenanceProcessSections.value = sections.some((item) => item.processSection === row.processSection)
      || !row.processSection ? sections : [...sections, { processSection: row.processSection }]
  } catch (error) {
    if (request === operationMaintenanceEditRequest) {
      operationMaintenanceEntryError.value = error instanceof Error ? error.message : '读取编辑候选失败。'
    }
  } finally {
    if (request === operationMaintenanceEditRequest) operationMaintenanceEditLoading.value = false
  }
}

async function mutateOperationMaintenance(
  mutation: () => Promise<{ operations: Kbn05OperationMaintenanceRow[]; warmupQueued: number }>, message: string,
): Promise<boolean> {
  if (operationMaintenanceWriteBlocked.value) return false
  operationMaintenanceSaving.value = true
  try {
    const saved = await mutation()
    operationMaintenanceRows.value = saved.operations
    operationMaintenanceSelectedIds.value = []
    operationMaintenanceFeedback.value = `${message}已提交 ${saved.warmupQueued} 个刷新任务。`
    if (apiMode) void apiSnapshot.refresh({ bypassCache: true })
    return true
  } catch (error) {
    operationMaintenanceFeedback.value = `操作失败：${error instanceof Error ? error.message : '请重新读取后重试。'}`
    return false
  } finally {
    operationMaintenanceSaving.value = false
  }
}

async function removeOperationMaintenanceRows(rows: Kbn05OperationMaintenanceRow[]): Promise<void> {
  if (operationMaintenanceWriteBlocked.value) return
  if (rows.length === 0) return
  operationMaintenanceEntryError.value = ''
  if (rows.length >= operationMaintenanceRows.value.length) {
    operationMaintenanceFeedback.value = '至少需要保留 1 条工序记录（服务端要求 1–500 条），不能清空全部填报。'
    return
  }
  const scope = rows.map((row) => `${row.baseCode} / ${row.accountSet} / ${row.departmentName} / ${row.processSection} / ${row.opUnifiedName}`).join('\n')
  if (!window.confirm(`确认删除以下 ${rows.length} 条工序记录？\n${scope}\n删除后不可恢复。`)) return
  if (await mutateOperationMaintenance(() => deleteKbn05OperationMaintenance(rows), `已删除 ${rows.length} 条工序记录。`)) {
    if (rows.some((row) => row.id === operationMaintenanceEditing.value?.id)) resetOperationMaintenanceEntryForm()
  }
}

function parseOperationMaintenanceExcel(file: File): Promise<Kbn05OperationMaintenanceExcelImport> {
  // xlsx 约 459KB（压缩后），只在导入/导出动作发生时动态加载，不拖首屏 chunk。
  return file.arrayBuffer().then(async (buffer) => {
    const XLSX = await import('xlsx')
    const workbook = XLSX.read(buffer, { type: 'array' })
    const firstSheetName = workbook.SheetNames[0]
    if (!firstSheetName) throw new Error('Excel 中未找到工作表。')

    const worksheet = workbook.Sheets[firstSheetName]
    if (!worksheet) throw new Error('Excel 工作表读取失败。')
    const rows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
      header: 1,
      defval: '',
      blankrows: true,
      raw: false,
    })
    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
      header: 1,
      defval: '',
      blankrows: true,
      raw: true,
    })
    return parseOperationMaintenanceExcelRows(rows, rawRows)
  })
}

function cancelOperationMaintenanceImport(): void {
  operationMaintenanceImportMode.value = null
  if (operationMaintenanceImportInput.value) operationMaintenanceImportInput.value.value = ''
}

function requestOperationMaintenanceImport(mode: Kbn05OperationMaintenanceImportMode): void {
  if (operationMaintenanceWriteBlocked.value) return
  cancelOperationMaintenanceImport()
  operationMaintenanceFeedback.value = ''
  if (mode === 'replace') {
    const accepted = window.confirm(
      '全量覆盖导入 Excel 会以文件内容整表替换已保存的全部工序记录（不只是当前筛选出的行），文件里没有的范围会被删除。'
        + '请先用“导出全部记录”备份，再确认导入。',
    )
    if (!accepted) return
  }
  operationMaintenanceImportMode.value = mode
  operationMaintenanceImportInput.value?.click()
}

async function importOperationMaintenanceExcel(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  const mode = operationMaintenanceImportMode.value
  cancelOperationMaintenanceImport()
  input.value = ''
  if (!file || !mode || operationMaintenanceWriteBlocked.value) return
  operationMaintenanceImporting.value = true
  operationMaintenanceFeedback.value = mode === 'incremental' ? '正在解析增量导入 Excel…' : '正在解析全量覆盖导入 Excel…'
  try {
    const imported = await parseOperationMaintenanceExcel(file)
    const saved = await saveOperationMaintenanceInputs(
      imported.operations,
      (count, warmupQueued) => formatOperationMaintenanceImportResult(
        mode, imported.operations.length, count, warmupQueued, imported.legacyFormat,
      ),
      mode,
    )
    if (saved) resetOperationMaintenanceFilters()
  } catch (error) {
    const action = mode === 'incremental' ? '增量导入失败' : '全量覆盖导入失败'
    operationMaintenanceFeedback.value = `${action}：${error instanceof Error ? error.message : '请检查 Excel 文件。'}`
  } finally {
    operationMaintenanceImporting.value = false
    operationMaintenanceImportMode.value = null
    input.value = ''
  }
}

async function downloadOperationMaintenanceTemplate(): Promise<void> {
  const XLSX = await import('xlsx')
  const workbook = XLSX.utils.book_new()
  const worksheet = XLSX.utils.aoa_to_sheet([OPERATION_MAINTENANCE_EXCEL_HEADERS])
  worksheet['!cols'] = OPERATION_MAINTENANCE_EXCEL_COLUMN_WIDTHS
  XLSX.utils.book_append_sheet(workbook, worksheet, '工序填报')
  XLSX.writeFile(workbook, '生产工序WIP工序填报模板.xlsx', { compression: true })
}

function operationMaintenanceMatchesFilter(value: string, filter: string): boolean {
  const keyword = filter.trim().toLocaleLowerCase()
  return !keyword || value.toLocaleLowerCase().includes(keyword)
}

const filteredOperationMaintenanceRows = computed(() => {
  const keyword = operationMaintenanceQuery.value.trim().toLocaleLowerCase()
  return operationMaintenanceRows.value.filter((row) => {
    const keywordHit = !keyword
      || row.opUnifiedName.toLocaleLowerCase().includes(keyword)
      || row.opCode.toLocaleLowerCase().includes(keyword)
    return keywordHit
      && operationMaintenanceMatchesFilter(row.baseCode, operationMaintenanceBaseFilter.value)
      && operationMaintenanceMatchesFilter(operationMaintenanceAccountSetName(row.accountSet), operationMaintenanceAccountFilter.value)
      && operationMaintenanceMatchesFilter(row.departmentName, operationMaintenanceDepartmentFilter.value)
      && operationMaintenanceMatchesFilter(row.customerName, operationMaintenanceCustomerFilter.value)
      && operationMaintenanceMatchesFilter(row.processSection, operationMaintenanceSectionFilter.value)
  })
})

watch(filteredOperationMaintenanceRows, () => { operationMaintenanceSelectedIds.value = [] })

/** 导出**总是全量**：全量覆盖导入会整表替换，不能用筛选子集覆盖其它范围。 */
async function exportOperationMaintenanceRows(): Promise<void> {
  const rows = operationMaintenanceRows.value
  if (rows.length === 0) {
    operationMaintenanceFeedback.value = '没有可导出的工序记录。'
    return
  }
  const XLSX = await import('xlsx')
  const workbook = XLSX.utils.book_new()
  const worksheet = XLSX.utils.aoa_to_sheet(operationMaintenanceExcelRowsForExport(rows))
  worksheet['!cols'] = OPERATION_MAINTENANCE_EXCEL_COLUMN_WIDTHS
  XLSX.utils.book_append_sheet(workbook, worksheet, '工序填报')
  XLSX.writeFile(workbook, '生产工序WIP工序填报导出.xlsx', { compression: true })
  operationMaintenanceFeedback.value = `已导出全部 ${rows.length} 条记录（含工序顺序号；全量覆盖导入会替换全部记录，增量导入保留文件外记录）。`
}

const operationMaintenanceBusy = computed(() => operationMaintenanceLoading.value
  || operationMaintenanceSaving.value || operationMaintenanceImporting.value)
const operationMaintenanceWriteBlocked = computed(() => operationMaintenanceBusy.value
  || operationMaintenanceLoadFailed.value || operationMaintenanceEditLoading.value)

const operationMaintenanceWaiting = computed(() => {
  return operationMaintenanceLoading.value
})

const operationMaintenanceError = computed(() =>
  !operationMaintenanceWaiting.value && operationMaintenanceLoadFailed.value && operationMaintenanceFeedback.value
    ? operationMaintenanceFeedback.value
    : '',
)
</script>

<template>
  <div class="tech-dashboard dashboard-bg production-wip-dashboard" data-ui-version="industrial-v2" data-dashboard-visual="operations-v2">
    <div class="dashboard-container">
      <TechHeader
        height="88px"
        side-width="320px"
        right-width="560px"
        tech-title="生产工序WIP看板"
        :show-brand="false"
        left-slot-position="left"
        reference-contract
      >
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
          >
            <template #leading>
              <button
                type="button"
                class="operation-maintenance-entry"
                @click="openOperationMaintenance"
              >
                工序填报
              </button>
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

      <div class="main-content">
        <div class="top-section">
          <div class="left-chart">
            <DashboardChartFrame class="section-card" :title="stationChartView.title" title-tooltip surface="panel" compact>
              <template #icon><IndustrialIcon name="production" decorative /></template>
              <!-- 点了明细表「工单」列之后，这里给出当前级联的工单与一键复位（用户 2026-10-23）。 -->
              <template #actions>
                <div v-if="selectedDetailWorkOrder" class="station-chart-workorder-filter" role="status">
                  <span class="station-chart-workorder-filter__label" :title="`工单：${selectedDetailWorkOrder}`">工单：{{ selectedDetailWorkOrder }}</span>
                  <button type="button" @click="selectedDetailWorkOrder = ''">显示全部工站</button>
                </div>
              </template>
              <!--
                横向滚动交给共用外套 `HorizontalScrollingChart`（用户 2026-10-23：
                「左上角表格y轴不要跟着一起滚动」）：左侧 Y 轴是**独立画布**、不在滚动容器里，
                所以拖滚动条时只有柱图画布平移，刻度始终留在原位；两张画布共用同一组
                min/max/interval（见 lineWIPOption 的 Y 轴），柱高与刻度严格对齐。
                换工单/换线体时整块重建（`:key`），滚动位置回到最左。
              -->
              <div class="station-chart-shell">
                <HorizontalScrollingChart
                  :key="stationChartKey"
                  :option="lineWIPOption"
                  :item-count="stationChartView.categories.length"
                  :visible-count="MAX_VISIBLE_STATIONS"
                  :axis-width="76"
                  :grid-top="50"
                  :grid-bottom="48"
                  :trailing-inset="26"
                  :legend-items="stationChartLegendItems"
                  visual-preset="business-dark"
                  title="工站WIP"
                  item-unit="个工站"
                />
              </div>
            </DashboardChartFrame>
          </div>
          <div class="right-chart">
            <DashboardChartFrame class="section-card" title="线体WIP数与订单数量分析" surface="panel" compact>
              <template #icon><IndustrialIcon name="trend" decorative /></template>
              <div class="chart-container">
                <BaseChart
                  ref="lineWIPAnalysisChartRef"
                  visual-preset="business-dark"
                  :option="lineWIPAnalysisOption"
                  :style="{ width: '100%', height: '100%' }"
                />
              </div>
            </DashboardChartFrame>
          </div>
        </div>

        <div class="bottom-section">
          <div class="section-card table-panel production-detail-panel" data-surface="table">
            <div class="section-title">
              <IndustrialIcon name="database" decorative />
              <span>明细详情</span>
              <div v-if="selectedDetailLine" class="detail-line-filter" role="status">
                <span>线体：{{ selectedDetailLine }}</span>
                <button type="button" @click="selectedDetailLine = ''">显示全部</button>
              </div>
            </div>
            <div
              ref="productionDetailTableRef"
              class="table-wrapper production-detail-table-wrapper"
              data-detail-row-snap="managed"
            >
              <table class="tech-table production-detail-table">
                <thead>
                  <tr>
                    <th>项目</th>
                    <th>料号</th>
                    <th>工单</th>
                    <th>工单计划数</th>
                    <th>线体</th>
                    <th
                      v-for="column in operationColumns"
                      :key="column.columnKey ?? column.opUnifiedName"
                      :title="column.opUnifiedName"
                    >
                      {{ column.opUnifiedName }}
                    </th>
                    <th>WIP</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="item in filteredProjectInfoData"
                    :key="item.rowKey || item.project + item.partNumber + item.line"
                  >
                    <td class="cell-ellipsis project-name" :title="item.project">{{ item.project }}</td>
                    <td class="cell-ellipsis part-number" :title="item.partNumber">{{ item.partNumber }}</td>
                    <!--
                      工单列可点：按工单号级联筛选左上角工站WIP 图（同号多行累加，再点一次取消）。
                      刻意**不做选中态**：工单号会重复，给被点的号加高亮会让同号的多行一起亮。
                      当前筛的是哪个工单，只由左上角标题栏那枚「工单：xxx」标签表达。
                    -->
                    <td class="cell-ellipsis work-order" :title="`${item.workOrder}（点击筛选该工单的工站WIP）`">
                      <button
                        type="button"
                        class="work-order-cascade"
                        :aria-pressed="isSelectedWorkOrder(item.workOrder)"
                        :disabled="!item.workOrder"
                        @click="toggleDetailWorkOrder(item.workOrder)"
                      >
                        {{ item.workOrder }}
                      </button>
                    </td>
                    <td>{{ item.plannedQuantity }}</td>
                    <td>{{ item.line }}</td>
                    <!-- 工序列 WIP 数字可点：弹窗展示该工序当日最新班次的过站明细（可翻页/导出）。 -->
                    <td v-for="column in operationColumns" :key="column.columnKey ?? column.opUnifiedName">
                      <button
                        type="button"
                        class="wip-detail-trigger"
                        :class="{ 'is-zero': !operationCellValue(item, column) }"
                        :title="`查看 ${column.opUnifiedName} 工序WIP明细`"
                        @click="openWipDetail(item, column)"
                      >
                        {{ operationCellValue(item, column) ?? 0 }}
                      </button>
                    </td>
                    <td>{{ item.wip ?? 0 }}</td>
                  </tr>
                  <tr v-if="selectedDetailLine && filteredProjectInfoData.length === 0">
                    <td :colspan="operationColumns.length + 6">该线体暂无明细数据</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <div
        v-if="showOperationMaintenance"
        class="operation-maintenance-mask"
        @click.self="closeOperationMaintenance"
      >
        <section
          class="operation-maintenance-panel"
          role="dialog"
          aria-modal="true"
          aria-labelledby="operation-maintenance-title"
          @click="dismissOperationMaintenanceHelp"
        >
          <header class="operation-maintenance-header">
            <div>
              <div class="operation-maintenance-title-row">
                <h2 id="operation-maintenance-title">工序填报</h2>
                <div class="operation-maintenance-help-wrap" @click.stop>
                  <button
                    type="button"
                    class="operation-maintenance-help"
                    aria-label="填报说明"
                    :aria-expanded="showOperationMaintenanceHelp"
                    aria-controls="operation-maintenance-help-content"
                    @click="toggleOperationMaintenanceHelp"
                  >
                    ?
                  </button>
                  <div
                    v-if="showOperationMaintenanceHelp"
                    id="operation-maintenance-help-content"
                    class="operation-maintenance-help-content"
                    role="tooltip"
                  >
                    Excel 依次填写「基地、账套、制造部、客户、制程段、序号、工序顺序号、工序、关联工序」9 列；序号保留，工序顺序号独立填写，为 1–2147483647 的正整数。客户、制程段与关联工序可留空；工序匹配源代码，关联工序作为显示名称，留空保持空名称。账套填写筛选显示名。兼容旧 7/8 列表头。全量覆盖导入会替换全部已保存记录；增量导入更新同范围同工序、新增新项并保留文件外记录，同范围指基地、账套、制造部、客户、制程段。维护人和维护时间由服务端写入。
                  </div>
                </div>
              </div>
            </div>
            <div class="operation-maintenance-actions">
              <button type="button" class="operation-maintenance-button secondary" @click="closeOperationMaintenance">
                返回看板
              </button>
              <button
                type="button"
                class="operation-maintenance-button primary"
                :disabled="operationMaintenanceBusy"
                @click="reloadOperationMaintenance"
              >
                {{ operationMaintenanceWaiting ? '读取中…' : '重新读取' }}
              </button>
            </div>
          </header>

          <input
            ref="operationMaintenanceImportInput"
            class="operation-maintenance-file-input"
            type="file"
            accept=".xlsx,.xls"
            :disabled="operationMaintenanceWriteBlocked"
            @change="importOperationMaintenanceExcel"
            @cancel="cancelOperationMaintenanceImport"
          >
          <div class="operation-maintenance-toolbar">
            <div class="operation-maintenance-toolbar-actions">
              <button type="button" class="operation-maintenance-button secondary" @click="downloadOperationMaintenanceTemplate">
                下载 Excel 模板
              </button>
              <button type="button" class="operation-maintenance-button secondary" :disabled="operationMaintenanceBusy" @click="exportOperationMaintenanceRows">
                导出全部记录
              </button>
              <button type="button" class="operation-maintenance-button secondary" :disabled="operationMaintenanceWriteBlocked" @click="requestOperationMaintenanceImport('replace')">
                全量覆盖导入 Excel
              </button>
              <button type="button" class="operation-maintenance-button secondary" :disabled="operationMaintenanceWriteBlocked" @click="requestOperationMaintenanceImport('incremental')">
                增量导入 Excel
              </button>
              <button
                type="button"
                class="operation-maintenance-button secondary"
                :disabled="operationMaintenanceWriteBlocked"
                @click="toggleOperationMaintenanceEntry"
              >
                {{ operationMaintenanceEditing ? '取消修改' : operationMaintenanceEntryVisible ? '收起新增' : '新增填报' }}
              </button>
              <button type="button" class="operation-maintenance-button danger"
                :disabled="operationMaintenanceWriteBlocked || selectedOperationMaintenanceRows.length === 0"
                @click="removeOperationMaintenanceRows(selectedOperationMaintenanceRows)">
                批量删除（{{ selectedOperationMaintenanceRows.length }}）
              </button>
            </div>
          </div>

          <form
            v-if="operationMaintenanceEntryVisible"
            class="operation-maintenance-entry-form"
            @submit.prevent="submitOperationMaintenanceEntry"
          >
            <label class="operation-maintenance-field">
              <span>基地</span>
              <select v-model="operationMaintenanceEntry.baseCode" @change="handleOperationMaintenanceEntryBaseChange">
                <option value="">请选择基地</option>
                <option v-for="base in operationMaintenanceBases" :key="base.baseCode" :value="base.baseCode">
                  {{ base.displayName }}
                </option>
              </select>
            </label>
            <label class="operation-maintenance-field">
              <span>制造部（账套）</span>
              <select
                v-model="operationMaintenanceEntry.factoryCode"
                :disabled="!operationMaintenanceEntry.baseCode"
                @change="handleOperationMaintenanceEntryFactoryChange"
              >
                <option value="">请选择制造部</option>
                <option
                  v-for="department in operationMaintenanceDepartments"
                  :key="department.factoryCode"
                  :value="department.factoryCode"
                >
                  {{ operationMaintenanceAccountSetName(department.factoryCode, department.displayName) }}
                </option>
              </select>
            </label>
            <label class="operation-maintenance-field">
              <span>制程段（可空）</span>
              <select v-model="operationMaintenanceEntry.processSection" :disabled="!operationMaintenanceEntry.factoryCode">
                <option value="">不限制程段</option>
                <option
                  v-for="section in operationMaintenanceProcessSections"
                  :key="section.processSection"
                  :value="section.processSection"
                >
                  {{ section.processSection }}
                </option>
              </select>
            </label>
            <label class="operation-maintenance-field">
              <span>客户（可空）</span>
              <input v-model="operationMaintenanceEntry.customerName" type="text" maxlength="128" placeholder="留空表示通用">
            </label>
            <label class="operation-maintenance-field">
              <span>序号（可空自动编号）</span>
              <input v-model="operationMaintenanceEntry.sortNo" type="number" min="1" :max="OPERATION_MAINTENANCE_MAX_SORT_NO" step="1" inputmode="numeric" placeholder="保留序号">
            </label>
            <label class="operation-maintenance-field">
              <span>工序顺序号</span>
              <input v-model="operationMaintenanceEntry.sortno" type="number" min="1" :max="OPERATION_MAINTENANCE_MAX_SORT_NO" step="1" inputmode="numeric" placeholder="必填正整数" required>
            </label>
            <label class="operation-maintenance-field">
              <span>工序</span>
              <input v-model="operationMaintenanceEntry.opUnifiedName" type="text" maxlength="255" placeholder="必填">
            </label>
            <label class="operation-maintenance-field">
              <span>关联工序（可空）</span>
              <input v-model="operationMaintenanceEntry.opCode" type="text" maxlength="255" placeholder="显示工序名称，可留空">
            </label>
            <div class="operation-maintenance-entry-actions">
              <button
                type="submit"
                class="operation-maintenance-button primary"
                :disabled="operationMaintenanceWriteBlocked"
              >
                {{ operationMaintenanceSaving ? '保存中…' : operationMaintenanceEditing ? '保存修改' : '新增并保存' }}
              </button>
              <button v-if="operationMaintenanceEditing" type="button" class="operation-maintenance-button secondary"
                :disabled="operationMaintenanceBusy" @click="resetOperationMaintenanceEntryForm">取消修改</button>
            </div>
          </form>
          <p v-if="operationMaintenanceEntryError" class="operation-maintenance-entry-error" role="alert">
            {{ operationMaintenanceEntryError }}
          </p>

          <div class="operation-maintenance-filters">
            <label class="operation-maintenance-field">
              <span>工序/关联工序</span>
              <input v-model="operationMaintenanceQuery" type="search" placeholder="输入工序或关联工序查询">
            </label>
            <label class="operation-maintenance-field">
              <span>基地</span>
              <input v-model="operationMaintenanceBaseFilter" type="search" placeholder="如 HZ">
            </label>
            <label class="operation-maintenance-field">
              <span>账套</span>
              <input v-model="operationMaintenanceAccountFilter" type="search" placeholder="如 惠州SMT">
            </label>
            <label class="operation-maintenance-field">
              <span>制造部</span>
              <input v-model="operationMaintenanceDepartmentFilter" type="search" placeholder="如 惠州SMT">
            </label>
            <label class="operation-maintenance-field">
              <span>客户</span>
              <input v-model="operationMaintenanceCustomerFilter" type="search" placeholder="如 示例客户">
            </label>
            <label class="operation-maintenance-field">
              <span>制程段</span>
              <input v-model="operationMaintenanceSectionFilter" type="search" placeholder="如 贴片">
            </label>
            <button type="button" class="operation-maintenance-button secondary" @click="resetOperationMaintenanceFilters">
              重置筛选
            </button>
          </div>

          <p v-if="operationMaintenanceFeedback" class="operation-maintenance-feedback" role="status">
            {{ operationMaintenanceFeedback }}
          </p>

          <p v-if="operationMaintenanceWaiting" class="operation-maintenance-state" role="status">
            正在等待看板首个快照，首次加载可能需要更长时间，请保持此页面打开。
          </p>
          <p v-else-if="operationMaintenanceError" class="operation-maintenance-state is-error" role="alert">
            {{ operationMaintenanceError }}
          </p>
          <!--
            `data-detail-row-snap="managed"`：声明本容器的行高由布局自己管，
            让 `useDetailTableRowSnapAll` 的自动吸附跳过它。否则弹窗里的表格会被写死
            `height/maxHeight = 全表高度`（实测 933px），弹窗只显示前几条、余下被裁掉且无法滚动。
          -->
          <div v-else ref="operationMaintenanceTableRef" class="operation-maintenance-table-wrapper" data-detail-row-snap="managed">
            <table class="operation-maintenance-table">
              <thead>
                <tr>
                  <th>序号</th>
                  <th>工序顺序号</th>
                  <th>基地</th>
                  <th>账套</th>
                  <th>制造部</th>
                  <th>客户</th>
                  <th>制程段</th>
                  <th>工序</th>
                  <th>关联工序</th>
                  <th>维护人</th>
                  <th>维护时间</th>
                  <th>
                    <input type="checkbox" aria-label="选择当前筛选全部记录"
                      :checked="allOperationMaintenanceRowsSelected" :disabled="operationMaintenanceWriteBlocked"
                      @change="toggleOperationMaintenanceSelection">操作
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="row in filteredOperationMaintenanceRows"
                  :key="`${row.sortNo}|${row.baseCode}|${row.accountSet}|${row.departmentName}|${row.customerName}|${row.processSection}|${row.opUnifiedName}|${row.opCode}`"
                >
                  <td>{{ row.sortNo }}</td>
                  <td>{{ row.sortno ?? row.sortNo }}</td>
                  <td>{{ row.baseCode }}</td>
                  <td>{{ operationMaintenanceAccountSetName(row.accountSet) }}</td>
                  <td>{{ row.departmentName }}</td>
                  <td>{{ row.customerName || '—' }}</td>
                  <td>{{ row.processSection }}</td>
                  <td>{{ row.opUnifiedName }}</td>
                  <td>{{ row.opCode || '—' }}</td>
                  <td :class="{ 'operation-maintenance-muted': row.maintainer === '源表未提供' }">{{ row.maintainer }}</td>
                  <td :class="{ 'operation-maintenance-muted': row.maintainedAt === '源表未提供' }">{{ row.maintainedAt }}</td>
                  <td>
                    <input v-model="operationMaintenanceSelectedIds" type="checkbox" :value="row.id"
                      :aria-label="`选择工序 ${row.opUnifiedName}`" :disabled="operationMaintenanceWriteBlocked || !row.id">
                    <button type="button" class="operation-maintenance-button secondary"
                      :disabled="operationMaintenanceWriteBlocked || !row.id" @click="editOperationMaintenanceRow(row)">修改</button>
                    <button
                      type="button"
                      class="operation-maintenance-button danger"
                      :disabled="operationMaintenanceWriteBlocked"
                      @click="removeOperationMaintenanceRow(row)"
                    >
                      删除
                    </button>
                  </td>
                </tr>
                <tr v-if="filteredOperationMaintenanceRows.length === 0">
                  <td colspan="12" class="operation-maintenance-empty">
                    {{ operationMaintenanceRows.length === 0 ? '当前未读取到工序配置。' : '未找到匹配的工序记录，请调整筛选条件。' }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div v-if="wipDetailOpen" class="wip-detail-mask" @click.self="closeWipDetail">
        <section
          class="wip-detail-panel"
          role="dialog"
          aria-modal="true"
          aria-labelledby="wip-detail-title"
        >
          <header class="wip-detail-header">
            <div class="wip-detail-heading">
              <h2 id="wip-detail-title">工序WIP明细</h2>
              <p v-if="wipDetailTarget" class="wip-detail-subtitle">
                <span class="wip-detail-wip">WIP {{ wipDetailTarget.wip ?? 0 }}</span>
                <span>工序 {{ wipDetailTarget.operation }}</span>
                <span>线体 {{ wipDetailTarget.lineCode }}</span>
                <span>工单 {{ wipDetailTarget.moCode }}</span>
                <span>料号 {{ wipDetailTarget.productCode }}</span>
                <span v-if="wipDetailReportDate">
                  数据日期 {{ wipDetailReportDate }}<template v-if="wipDetailShiftCode"> · 班次 {{ wipDetailShiftCode }}</template>
                </span>
                <span v-if="wipDetailOpCodes.length > 0">源工序 {{ wipDetailOpCodes.join('、') }}</span>
              </p>
            </div>
            <div class="wip-detail-actions">
              <button
                type="button"
                class="operation-maintenance-button secondary"
                :disabled="wipDetailExporting || wipDetailLoading || wipDetailRows.length === 0"
                @click="exportWipDetail"
              >
                {{ wipDetailExporting ? '导出中…' : '导出' }}
              </button>
              <button type="button" class="operation-maintenance-button secondary" @click="closeWipDetail">
                关闭
              </button>
            </div>
          </header>

          <div class="wip-detail-body">
            <p v-if="wipDetailLoading && wipDetailRows.length === 0" class="wip-detail-state">正在加载工序WIP明细…</p>
            <p v-else-if="wipDetailError && wipDetailRows.length === 0" class="wip-detail-state is-error">{{ wipDetailError }}</p>
            <p v-else-if="wipDetailRows.length === 0" class="wip-detail-state">当前班次该工序暂无明细</p>
            <div v-else class="wip-detail-table-wrapper" :aria-busy="wipDetailLoading" data-detail-row-snap="managed">
              <!-- 翻页保留表格占位，避免加载提示替换整表后居中弹窗先收缩再撑开。 -->
              <div v-if="wipDetailLoading || wipDetailError" class="wip-detail-page-state" role="status">
                <p class="wip-detail-state" :class="{ 'is-error': wipDetailError }">
                  {{ wipDetailError || '正在加载工序WIP明细…' }}
                </p>
              </div>
              <table class="wip-detail-table">
                <thead>
                  <tr>
                    <th>序号</th>
                    <th>时间</th>
                    <th>间隔(分钟)</th>
                    <th>条码</th>
                    <th>线体</th>
                    <th>工单</th>
                    <th>料号</th>
                    <th>工序</th>
                    <th>状态</th>
                    <th>班次</th>
                    <th>送修备注</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in wipDetailRows" :key="`${row.rowNumber}-${row.rcard}-${row.opCode}`">
                    <td>{{ row.rowNumber }}</td>
                    <td>{{ row.dateTime }}</td>
                    <td>{{ row.intervalMinutes ?? '—' }}</td>
                    <td :title="row.rcard">{{ row.rcard }}</td>
                    <td>{{ row.lineCode }}</td>
                    <td>{{ row.moCode }}</td>
                    <td>{{ row.itemCode }}</td>
                    <td>{{ row.opCode }}</td>
                    <td>{{ row.status }}</td>
                    <td>{{ row.shiftCode }}</td>
                    <td :title="row.repairMemo">{{ row.repairMemo || '—' }}</td>
                  </tr>
                  <tr v-for="index in wipDetailEmptyRowCount" :key="`wip-empty-${index}`" aria-hidden="true">
                    <td v-for="column in 11" :key="column">&nbsp;</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-if="wipDetailFeedback" class="wip-detail-feedback">{{ wipDetailFeedback }}</p>
          </div>

          <footer class="wip-detail-footer">
            <button type="button" :disabled="wipDetailPage <= 1 || wipDetailLoading" @click="changeWipDetailPage(-1)">
              上一页
            </button>
            <span>第 {{ wipDetailPage }} / {{ wipDetailTotalPages }} 页 · 共 {{ wipDetailTotalRows }} 条</span>
            <button
              type="button"
              :disabled="wipDetailPage >= wipDetailTotalPages || wipDetailLoading"
              @click="changeWipDetailPage(1)"
            >
              下一页
            </button>
          </footer>
        </section>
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

/* 全局 industrial-v2 用 background 简写覆盖了 dashboard-bg，需恢复底图，
   同时只对本看板撤去图表、表体填充色，固定表头保留遮挡底色。 */
.tech-dashboard.production-wip-dashboard {
  background: #010913 url('/dashboard-bg.png') center / cover no-repeat !important;
}

:global(html [data-ui-version='industrial-v2'].production-wip-dashboard .section-card),
:global(html [data-ui-version='industrial-v2'].production-wip-dashboard .production-detail-table),
:global(html [data-ui-version='industrial-v2'].production-wip-dashboard .production-detail-table thead),
:global(html [data-ui-version='industrial-v2'].production-wip-dashboard .production-detail-table tbody),
:global(html [data-ui-version='industrial-v2'].production-wip-dashboard .production-detail-table tr),
:global(html [data-ui-version='industrial-v2'].production-wip-dashboard .production-detail-table td) {
  background: transparent !important;
}

/* 固定表头必须遮住滚动到其下方的数据，并覆盖全局主题的背景简写。 */
:global(html [data-ui-version='industrial-v2'].production-wip-dashboard .production-detail-table th) {
  background: rgb(2, 13, 30) !important;
}

.dashboard-container {
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: var(--space-lg);
  display: flex;
  flex-direction: column;
  gap: var(--space-lg);
  box-sizing: border-box;
}

.brand-logo {
  /* #7：尺寸取自全局 LOGO 令牌。 */
  width: var(--brand-logo-width, 192px);
  height: var(--brand-logo-height, 38.4px);
  object-fit: contain;
  display: block;
  flex: 0 0 auto;
  transform: translateY(20%);
}

:deep(.tech-title) {
  flex: 2;
  min-width: 0;
  text-align: center;
  font-size: 40px;
  line-height: 1.2;
  letter-spacing: 2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.operation-maintenance-entry {
  flex: 0 0 auto;
  white-space: nowrap;
  min-height: 34px;
  padding: 0 var(--space-md);
  color: #dff7ff;
  border: 1px solid rgba(105, 231, 255, .7);
  border-radius: 4px;
  background: rgba(21, 89, 136, .42);
  font: inherit;
  font-size: 16px;
  font-weight: 700;
  cursor: pointer;
  transform: translateY(20%);
}

.operation-maintenance-entry:hover,
.operation-maintenance-entry:focus-visible {
  color: #fff;
  background: rgba(20, 150, 210, .62);
}

/* 工序WIP弹窗：工序列数字可点，弹窗展示当日最新班次过站明细（可翻页/导出）。 */
.wip-detail-trigger {
  min-width: 48px;
  padding: 2px 10px;
  border: 1px solid transparent;
  border-radius: 4px;
  color: inherit;
  background: transparent;
  font: inherit;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.wip-detail-trigger:hover,
.wip-detail-trigger:focus-visible {
  color: #69e7ff;
  border-color: rgba(105, 231, 255, .55);
  background: rgba(16, 90, 139, .3);
}

.wip-detail-trigger.is-zero {
  color: #7d95ab;
}

.wip-detail-mask {
  position: absolute;
  z-index: 25;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  background: rgba(2, 10, 24, .78);
}

.wip-detail-panel {
  display: flex;
  flex-direction: column;
  width: 100%;
  /* 明细行包含条码、工单、料号等长字段，使用更宽的工作区避免常规数据被迫横向滚动。 */
  max-width: 2400px;
  height: 80%;
  max-height: 84%;
  overflow: hidden;
  color: #eef8ff;
  border: 1px solid rgba(105, 231, 255, .55);
  border-radius: 10px;
  background: linear-gradient(145deg, rgba(12, 37, 66, .98), rgba(7, 22, 43, .98));
  box-shadow: 0 24px 80px rgba(0, 0, 0, .45);
}

.wip-detail-header {
  display: flex;
  flex: 0 0 auto;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24px;
  padding: 24px 30px 18px;
  border-bottom: 1px solid rgba(105, 231, 255, .22);
}

.wip-detail-header h2 {
  margin: 0;
  color: #fff;
  font-size: 34px;
  line-height: 1.2;
}

.wip-detail-subtitle {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 20px;
  margin: 10px 0 0;
  color: #b8cadd;
  font-size: 17px;
  line-height: 1.5;
}

.wip-detail-wip {
  color: #69e7ff;
  font-weight: 700;
}

.wip-detail-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 12px;
}

.wip-detail-body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  padding: 16px 30px;
  overflow: hidden;
}

.wip-detail-state {
  margin: 24px 0;
  color: #b8cadd;
  font-size: 19px;
}

.wip-detail-state.is-error {
  color: #ffb4a4;
}

.wip-detail-table-wrapper {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  border: 1px solid rgba(105, 231, 255, .18);
  border-radius: 6px;
}

.wip-detail-page-state {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(2, 13, 30, .94);
}

.wip-detail-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 26px;
  line-height: 1.25;
  white-space: nowrap;
}

.wip-detail-table th,
.wip-detail-table td {
  padding: 12px 14px;
  border-bottom: 1px solid rgba(105, 231, 255, .12);
  font-variant-numeric: tabular-nums;
  line-height: 1.25;
  text-align: left;
}

.wip-detail-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  color: #9fe8ff;
  background: rgb(2, 13, 30);
  font-weight: 700;
}

.wip-detail-table td {
  color: #e6f6ff;
}

/* 工业主题的全局表格规则会把弹窗表头压回 11px、行高压回 30px；明细弹窗独立使用大屏字号。 */
.wip-detail-panel .wip-detail-table th,
.wip-detail-panel .wip-detail-table td {
  height: auto !important;
  padding: 12px 14px !important;
  font-size: 26px !important;
  line-height: 1.25 !important;
}

.wip-detail-table tbody tr:hover td {
  background: rgba(20, 150, 210, .16);
}

.wip-detail-feedback {
  margin: 12px 0 0;
  color: #a9eaff;
  font-size: 16px;
}

.wip-detail-footer {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  gap: 20px;
  padding: 14px 30px 18px;
  color: #cce9fa;
  font-size: 17px;
}

.wip-detail-footer button {
  padding: 5px 18px;
  border: 1px solid #1687ce;
  border-radius: 5px;
  color: #e6f6ff;
  background: #123553;
  font: inherit;
  cursor: pointer;
}

.wip-detail-footer button:hover:not(:disabled) {
  background: #1687ce;
}

.wip-detail-footer button:disabled {
  opacity: .4;
  cursor: default;
}

.operation-maintenance-mask {
  position: absolute;
  z-index: 20;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  background: rgba(2, 10, 24, .76);
}

.operation-maintenance-panel {
  display: flex;
  flex-direction: column;
  width: min(1660px, 100%);
  max-height: min(940px, 100%);
  overflow: hidden;
  color: #eef8ff;
  border: 1px solid rgba(105, 231, 255, .55);
  border-radius: 10px;
  background: linear-gradient(145deg, rgba(12, 37, 66, .98), rgba(7, 22, 43, .98));
  box-shadow: 0 24px 80px rgba(0, 0, 0, .45);
}

.operation-maintenance-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 32px;
  padding: 30px 36px 22px;
  border-bottom: 1px solid rgba(105, 231, 255, .22);
}

.operation-maintenance-header h2,
.operation-maintenance-header p {
  margin: 0;
}

.operation-maintenance-title-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.operation-maintenance-header h2 {
  color: #fff;
  font-size: 40px;
}

.operation-maintenance-help-wrap {
  position: relative;
}

.operation-maintenance-help {
  display: inline-grid;
  width: 30px;
  height: 30px;
  place-items: center;
  padding: 0;
  color: #dff7ff;
  border: 1px solid rgba(105, 231, 255, .7);
  border-radius: 50%;
  background: rgba(21, 89, 136, .42);
  font: inherit;
  font-size: 19px;
  font-weight: 700;
  cursor: pointer;
}

.operation-maintenance-help-content {
  position: absolute;
  z-index: 1;
  top: calc(100% + 12px);
  left: -12px;
  width: min(420px, 70vw);
  padding: 14px 16px;
  color: #e6f9ff;
  border: 1px solid rgba(105, 231, 255, .65);
  border-radius: 6px;
  background: rgba(5, 30, 56, .98);
  box-shadow: 0 12px 32px rgba(0, 0, 0, .35);
  font-size: 14px;
  line-height: 1.65;
}

.operation-maintenance-header p:last-child,
.operation-maintenance-notice,
.operation-maintenance-state {
  color: #b8cadd;
  font-size: 17px;
  line-height: 1.65;
}

.operation-maintenance-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 12px;
}

.operation-maintenance-file-input {
  display: none;
}

.operation-maintenance-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  margin: 24px 36px 0;
}

.operation-maintenance-toolbar-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.operation-maintenance-entry-form,
.operation-maintenance-filters {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 14px 18px;
  margin: 20px 36px 0;
  padding: 18px;
  border: 1px solid rgba(105, 231, 255, .22);
  border-radius: 8px;
  background: rgba(6, 26, 48, .55);
}

.operation-maintenance-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 180px;
  color: #b8cadd;
  font-size: 15px;
  white-space: nowrap;
}

.operation-maintenance-field input,
.operation-maintenance-field select {
  height: 42px;
  padding: 0 12px;
  color: #eef8ff;
  border: 1px solid rgba(105, 231, 255, .38);
  border-radius: 5px;
  outline: none;
  background: rgba(3, 20, 40, .74);
  font: inherit;
  font-size: 16px;
}

.operation-maintenance-field input:focus,
.operation-maintenance-field select:focus {
  border-color: #69e7ff;
}

.operation-maintenance-field select:disabled {
  cursor: not-allowed;
  opacity: .5;
}

.operation-maintenance-entry-actions {
  display: flex;
  align-items: flex-end;
  margin-left: auto;
}

.operation-maintenance-entry-error {
  margin: 12px 36px 0;
  color: #ffbd9c;
  font-size: 16px;
  line-height: 1.5;
}

.operation-maintenance-button {
  min-height: 42px;
  padding: 0 18px;
  border-radius: 5px;
  font: inherit;
  font-size: 17px;
  font-weight: 700;
  cursor: pointer;
}

.operation-maintenance-button.primary {
  color: #06233d;
  border: 1px solid #69e7ff;
  background: #69e7ff;
}

.operation-maintenance-button.secondary {
  color: #dff7ff;
  border: 1px solid rgba(105, 231, 255, .6);
  background: rgba(16, 90, 139, .36);
}

.operation-maintenance-button.danger {
  min-height: 34px;
  padding: 0 14px;
  color: #ffe6df;
  border: 1px solid rgba(255, 145, 120, .7);
  background: rgba(150, 52, 34, .38);
  font-size: 15px;
}

.operation-maintenance-button:disabled {
  cursor: wait;
  opacity: .58;
}

.operation-maintenance-feedback {
  margin: 18px 36px 0;
  color: #a9eaff;
  font-size: 17px;
  line-height: 1.55;
}

.operation-maintenance-state {
  flex: 0 0 auto;
  margin: 0;
  padding: 64px 36px;
  text-align: center;
}

.operation-maintenance-state.is-error {
  color: #ffbd9c;
}

.operation-maintenance-table-wrapper {
  position: relative;
  /* 弹窗是 flex 列：容器必须吃掉剩余高度并在内部滚动，
     否则 20+ 条记录会把弹窗撑破（panel 为 overflow: hidden）而截断、且没有滚动条。 */
  flex: 1 1 auto;
  min-height: 0;
  margin: 24px 36px 36px;
  overflow: auto;
  border: 1px solid rgba(105, 231, 255, .2);
}

.operation-maintenance-table {
  width: 100%;
  min-width: 1440px;
  /* 独立边框随固定表头绘制，避免旧内核滚动时表体边线穿过表头。 */
  border-collapse: separate;
  border-spacing: 0;
}

.operation-maintenance-table th,
.operation-maintenance-table td {
  padding: 16px 18px;
  border-bottom: 1px solid rgba(105, 231, 255, .12);
  text-align: left;
  font-size: 19px;
}

.operation-maintenance-table th {
  color: #c8f6ff;
  font-size: 18px;
}

/* 表头必须完全遮挡滚动行；局部规则覆盖工业主题，不能沿用半透明背景。 */
.operation-maintenance-panel .operation-maintenance-table thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  background: rgb(16, 46, 69) !important;
  box-shadow: 0 1px 0 rgb(29, 67, 89);
}

.operation-maintenance-muted {
  color: #829ab0;
}

.operation-maintenance-empty {
  padding: 36px !important;
  color: #b8cadd;
  text-align: center !important;
}

@media (max-width: 900px) {
  .operation-maintenance-header,
  .operation-maintenance-toolbar {
    align-items: stretch;
    flex-direction: column;
  }

  .operation-maintenance-actions {
    justify-content: flex-end;
  }

  .operation-maintenance-entry-form,
  .operation-maintenance-filters {
    align-items: stretch;
    flex-direction: column;
  }

  .operation-maintenance-field {
    width: 100%;
    min-width: 0;
  }

  .operation-maintenance-field input,
  .operation-maintenance-field select {
    width: 100%;
  }

  .operation-maintenance-entry-actions {
    margin-left: 0;
  }
}

.main-content {
  flex: 1;
  min-width: 0;
  display: grid;
  /* 标题栏以下：顶部两张图表共占 1/4，底部明细占 3/4。 */
  grid-template-rows: minmax(0, 1fr) minmax(0, 3fr);
  gap: var(--space-lg);
  min-height: 0;
}

.top-section {
  display: flex;
  gap: var(--space-lg);
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.left-chart {
  flex: 1;
  min-width: 0;
}

.right-chart {
  flex: 2;
  min-width: 0;
}

.bottom-section {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.section-card {
  box-sizing: border-box;
  min-width: 0;
  min-height: 0;
  height: 100%;
}

.table-panel {
  padding: var(--space-lg);
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  overflow: hidden;
  background: var(--ui-surface-2);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-card);
}

.section-title {
  flex: 0 0 auto;
  min-width: 0;
  font-size: 20px;
  font-weight: 700;
  color: var(--text-primary);
  padding-bottom: var(--space-md);
  border-bottom: 1px solid var(--border-color);
  margin-bottom: var(--space-md);
  display: flex;
  align-items: center;
  gap: var(--space-md);
  justify-content: flex-start;
  line-height: 1.35;
  letter-spacing: 0.3px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tech-dashboard .table-panel .section-title,
.tech-dashboard :deep(.dashboard-chart-frame__title) {
  color: #ffffff;
}

.tech-dashboard :deep(.dashboard-chart-frame__title) {
  font-size: 20px;
}

.section-title > span:not(.section-meta) {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail-line-filter {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-left: auto;
  font-size: 16px;
  font-weight: 400;
}

.detail-line-filter button {
  padding: 4px 12px;
  color: var(--text-primary);
  background: var(--ui-surface-2);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  cursor: pointer;
}

.chart-container {
  flex: 1;
  min-height: 0;
  min-width: 0;
}

.station-chart-shell {
  display: grid;
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.table-wrapper {
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow-x: auto;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable both-edges;
}

.production-detail-table-wrapper {
  --production-detail-table-header-height: 52px;
  --production-detail-table-row-height: 42px;
  scroll-snap-type: y mandatory;
  scroll-padding-top: var(--production-detail-table-header-height);
}

.tech-table {
  width: 100%;
  min-width: 1560px;
  table-layout: fixed;
  font-size: 18px;
}

.tech-table th,
.tech-table td {
  box-sizing: border-box;
  padding: 11px 12px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.production-detail-table th {
  position: sticky;
  top: 0;
  z-index: 2;
  height: var(--production-detail-table-header-height);
  min-height: var(--production-detail-table-header-height);
  max-height: var(--production-detail-table-header-height);
  background: rgb(2, 13, 30);
}

.production-detail-table td {
  height: var(--production-detail-table-row-height);
  min-height: var(--production-detail-table-row-height);
  max-height: var(--production-detail-table-row-height);
  vertical-align: middle;
}

.production-detail-table tbody tr {
  scroll-snap-align: start;
  scroll-snap-stop: always;
}

/* 覆盖 industrial-v2 的通用紧凑表格规则：本明细必须以 20 行的大屏字号呈现。 */
:global(html [data-ui-version='industrial-v2'] .production-detail-table) {
  font-size: 20px !important;
}

:global(html [data-ui-version='industrial-v2'] .production-detail-table th) {
  height: var(--production-detail-table-header-height) !important;
  min-height: var(--production-detail-table-header-height) !important;
  max-height: var(--production-detail-table-header-height) !important;
  padding: 0 12px !important;
  font-size: 20px !important;
  line-height: 1.2 !important;
}

:global(html [data-ui-version='industrial-v2'] .production-detail-table td) {
  height: var(--production-detail-table-row-height) !important;
  min-height: var(--production-detail-table-row-height) !important;
  max-height: var(--production-detail-table-row-height) !important;
  padding: 0 12px !important;
  font-size: 20px !important;
  line-height: 1.2 !important;
  font-weight: 400 !important;
}

/* 明细标题按当前渲染尺寸放大 4px，图标与文字保持同一视觉层级。 */
:global(html [data-ui-version='industrial-v2'] .production-detail-panel > .section-title) {
  min-height: 30px !important;
  font-size: 18px !important;
}

:global(html [data-ui-version='industrial-v2'] .production-detail-panel > .section-title .industrial-icon) {
  width: 22px !important;
  height: 22px !important;
}

.tech-dashboard .table-panel .tech-table th,
.tech-dashboard .table-panel .tech-table td,
.tech-dashboard .table-panel .tech-table .part-number {
  color: #ffffff;
}

.tech-dashboard .table-panel .tech-table td {
  font-weight: 500;
}

.tech-table th:nth-child(1),
.tech-table td:nth-child(1) {
  width: 5%;
}

.tech-table th:nth-child(2),
.tech-table td:nth-child(2) {
  width: 10%;
}

.tech-table th:nth-child(3),
.tech-table td:nth-child(3) {
  width: 13%;
}

.tech-table th:nth-child(4),
.tech-table td:nth-child(4) {
  width: 8%;
}

.tech-table th:nth-child(5),
.tech-table td:nth-child(5) {
  width: 6%;
}

/* 工序列（第 6 列起，除最后一列 WIP 外）统一宽度：
   工序列数由后端 operationColumns 动态决定（12 列或更多），不能写死 nth-child(6..15)，
   否则超出 15 列的工序列 + WIP 列会被 table-layout:fixed 挤成 17px（#52 字段重合）。 */
.tech-table th:nth-child(n + 6),
.tech-table td:nth-child(n + 6) {
  width: 5%;
}

/* WIP（永远最后一列）略宽于工序列。 */
.tech-table th:last-child,
.tech-table td:last-child {
  width: 6%;
}

.tech-table th:nth-child(n + 5),
.tech-table td:nth-child(n + 5) {
  text-align: right;
}

.tech-dashboard .table-panel .tech-table :is(th, td) {
  text-align: center;
}

.tech-dashboard .table-panel .tech-table :is(th, td):nth-child(n + 5) {
  text-align: right;
}

/*
 * 用户 2026-11-04（生产工序WIP看板-HMI）：「明细表内容调整为居中显示」。
 * 明细详情整表居中 —— 表头、项目/料号/工单、工单计划数、线体、各工序列、WIP 全部居中，
 * 覆盖上面按列右对齐的两条规则（选择器多一层 `.production-detail-table` 以压过它们）。
 * 只作用于明细详情表：工站图、线体汇总等其它表格不受影响。
 */
.tech-dashboard .table-panel .tech-table.production-detail-table :is(th, td),
.tech-dashboard .table-panel .tech-table.production-detail-table :is(th, td):nth-child(n + 5) {
  text-align: center;
}

.cell-ellipsis {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.part-number {
  font-family: inherit;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}

.work-order {
  font-family: inherit;
  font-variant-numeric: tabular-nums;
}

/* ── 工单列级联筛选（用户 2026-10-23：「点击明细表格工单列需要级联筛选…工站WIP柱状图」）──────
 * 工单号本身保持表格文字的观感：不加主色、不加底色、不加选中态 ——
 * 工单号会重复，一旦按「被点的工单号」上色，同号的多行会一起变色，反而像误选。
 * 只留一点最小可点提示：手型 + hover 下划线 + 键盘聚焦描边。
 */
.work-order-cascade {
  display: block;
  width: 100%;
  padding: 0;
  font: inherit;
  font-variant-numeric: tabular-nums;
  color: inherit;
  /* 明细表整体居中（2026-11-04）：工单号按钮是 100% 宽的块，自身也要居中。 */
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
  overflow: hidden;
  background: transparent;
  border: 0;
  border-radius: 3px;
  cursor: pointer;
}

.work-order-cascade:hover {
  text-decoration: underline;
  text-underline-offset: 4px;
}

.work-order-cascade:focus-visible {
  outline: 2px solid var(--accent-cyan, #02d7e9);
  outline-offset: 2px;
}

/* 空工单号不可点：连手型都不给，避免整个表格亮成一片可点区。 */
.work-order-cascade:disabled {
  cursor: default;
}

/* 左上角图表标题右侧的级联提示 + 复位按钮（走 DashboardChartFrame 的 actions 插槽）。 */
.station-chart-workorder-filter {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 16px;
  font-weight: 400;
  color: var(--text-primary, #eef7ff);
}

.station-chart-workorder-filter__label {
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.station-chart-workorder-filter button {
  padding: 3px 10px;
  font-size: 15px;
  color: var(--text-primary);
  background: var(--ui-surface-2);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  cursor: pointer;
}

.station-chart-workorder-filter button:hover {
  color: var(--accent-cyan, #02d7e9);
}

/*
 * 2026-11-04 用户反馈「滚动条透明度太低，需要调高一点」。
 * 本看板三个可滚动容器（明细详情表、工序填报弹窗表格、工序WIP明细弹窗表格）统一滚动条：
 * - 滑块 48% → 78%，悬停 92%，深色底下一眼可见；
 * - 轨道 72% → 92% 并给滑块加内描边，滚动条不再“融进”面板背景；
 * - 宽度 6px → 10px（画布 2560 按 0.75 缩放后约 7.5 设备像素，仍不挤占表格）。
 *
 * 为什么要带 `.tech-dashboard` 前缀：`dashboard-refresh.css` 里 industrial-v2 的全局规则
 * `html [data-ui-version='industrial-v2'] :is(.dashboard-section, …)::-webkit-scrollbar-thumb`
 * 是 `rgba(85, 225, 233, .34)`（34%，就是“太透明”的元凶），特异度 (0,2,1) 会压过
 * `.table-wrapper[data-v-x]` 的 (0,2,0)。加一层 `.tech-dashboard` 提到 (0,3,0) 才能生效。
 * 两个弹窗表格原本完全没写滚动条样式，用的是浏览器默认（macOS 悬浮式≈看不见 / Windows 灰白）。
 * Chrome 70 支持 ::-webkit-scrollbar，无需 scrollbar-color 降级。
 */
.tech-dashboard .table-wrapper::-webkit-scrollbar,
.tech-dashboard .operation-maintenance-table-wrapper::-webkit-scrollbar,
.tech-dashboard .wip-detail-table-wrapper::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.tech-dashboard .table-wrapper::-webkit-scrollbar-track,
.tech-dashboard .operation-maintenance-table-wrapper::-webkit-scrollbar-track,
.tech-dashboard .wip-detail-table-wrapper::-webkit-scrollbar-track {
  background: rgba(3, 20, 43, 0.92);
  border-radius: 5px;
}

.tech-dashboard .table-wrapper::-webkit-scrollbar-thumb,
.tech-dashboard .operation-maintenance-table-wrapper::-webkit-scrollbar-thumb,
.tech-dashboard .wip-detail-table-wrapper::-webkit-scrollbar-thumb {
  background: rgba(8, 125, 240, 0.78);
  border: 1px solid rgba(105, 231, 255, 0.35);
  border-radius: 5px;
}

.tech-dashboard .table-wrapper::-webkit-scrollbar-thumb:hover,
.tech-dashboard .operation-maintenance-table-wrapper::-webkit-scrollbar-thumb:hover,
.tech-dashboard .wip-detail-table-wrapper::-webkit-scrollbar-thumb:hover {
  background: rgba(0, 216, 243, 0.92);
}

/* 滚动条两端的方角按钮在深色看板上很突兀，去掉。 */
.tech-dashboard .table-wrapper::-webkit-scrollbar-corner,
.tech-dashboard .operation-maintenance-table-wrapper::-webkit-scrollbar-corner,
.tech-dashboard .wip-detail-table-wrapper::-webkit-scrollbar-corner {
  background: transparent;
}
</style>
