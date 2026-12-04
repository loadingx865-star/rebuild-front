<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, toRaw, useId, watch } from 'vue'
import { useRoute } from 'vue-router'
import { echarts, type ECharts, type EChartsOptionType } from '@/plugins/echarts'
import TechHeader from '@/components/common/TechHeader.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import { chartColors, chartRgba } from '@/config/chartColors'
import BaseChart from '@/components/chart/BaseChart.vue'
import { createLinearGradient, resolveValueAxisMaximum } from '@/chart/dashboardTheme'
import { resolveComparisonChartLayout } from '@/chart/workOrderComparisonBar'
import { globalWSManager } from '@/websocket/globalManager'
import { isDashboardApiMode } from '@/api/dashboardMode'
import { fetchWorkOrderQuerySnapshot, resolveWorkOrderQueryLoadTime, type WorkOrderQueryViewModel } from '@/api/legacyDashboardSnapshots'
import { buildWorkOrderStatusMatrix } from '@/api/kbn02WorkOrderStatusFlags'
import { releaseDetailTableRowSnapForElement } from '@/composables/useDetailTableRowSnap'
import { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'
import { useDashboardSnapshotDisplay } from '@/composables/useDashboardSnapshotDisplay'
import DashboardSnapshotStatusBanner from '@/components/dashboard/DashboardSnapshotStatusBanner.vue'
import { buildDashboardQuery } from '@/api/dashboardQuery'
import { applyDashboardSourceUpdatedAt, useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'
import WorkOrderWipPopups from '@/components/dashboard/WorkOrderWipPopups.vue'
import { useWorkOrderWipPopups } from '@/composables/useWorkOrderWipPopups'

/** 看板整体字号相对原稿 +8px */
const DASHBOARD_FONT_BUMP = 8
const chartFont = (base: number) => base + DASHBOARD_FONT_BUMP

const props = withDefaults(
  defineProps<{
    previewQuery?: Record<string, string>
  }>(),
  {
    previewQuery: () => ({}),
  },
)
const route = useRoute()
const customer = computed(() => {
  const value = props.previewQuery.customer ?? route.query.customer
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '')
})
const isFeaturedCustomer = computed(() => customer.value === '示例客户')

const dataLoadedAt = ref<string | null>(null)

const headerInfo = ref({
  department: '惠州惠州五部',
  workshop: '',
  processSection: '',
  line: '',
  leader: '',
  project: '',
  partNumber: '',
  workOrder: '',
  executionTimeRange: '1 - 1000',
})

const kpiData = ref({
  inProgressCount: 323,
  warningCount: 17,
  overdueCount: 144,
})

const workOrderTotal = computed(
  () => kpiData.value.inProgressCount + kpiData.value.warningCount + kpiData.value.overdueCount,
)
const normalRate = computed(() =>
  workOrderTotal.value ? Number(((kpiData.value.inProgressCount / workOrderTotal.value) * 100).toFixed(1)) : 0,
)

const pieChartOption = computed<EChartsOptionType>(() => ({
  backgroundColor: 'transparent',
  animationDuration: 320,
  animationDurationUpdate: 360,
  tooltip: {
    trigger: 'item',
    confine: true,
    formatter: '{b}: {c} ({d}%)',
    backgroundColor: chartRgba.cardBg,
    borderColor: chartRgba.cardBorder,
    textStyle: { color: chartColors.textLight, fontSize: chartFont(12) },
  },
  series: [
    {
      name: '工单状态',
      type: 'pie',
      radius: ['58%', '80%'],
      center: ['50%', '50%'],
      minAngle: 2,
      padAngle: 2,
      avoidLabelOverlap: true,
      label: {
        show: true,
        position: 'center',
        formatter: `{value|${normalRate.value}%}\n{name|正常}\n{count|${kpiData.value.inProgressCount}}`,
        rich: {
          value: {
            color: chartColors.textLight,
            fontSize: chartFont(24),
            fontWeight: 'bold',
            lineHeight: chartFont(30),
          },
          name: { color: chartColors.textPrimary, fontSize: chartFont(12), fontWeight: 600, lineHeight: chartFont(17) },
          count: { color: chartColors.textPrimary, fontSize: chartFont(14), fontWeight: 700, lineHeight: chartFont(19) },
        },
      },
      labelLine: { show: false },
      itemStyle: {
        borderColor: chartColors.background,
        borderWidth: 2,
        borderRadius: 3,
      },
      emphasis: {
        scale: true,
        scaleSize: 3,
        label: { show: true },
      },
      data: [
        {
          value: kpiData.value.inProgressCount,
          name: '正常',
          itemStyle: {
            color: createLinearGradient(chartColors.primaryLight, chartColors.primary, 0.72, 0.28),
          },
        },
        {
          value: kpiData.value.warningCount,
          name: '预警',
          itemStyle: {
            color: createLinearGradient(chartColors.warning, chartColors.warning, 0.78, 0.45),
          },
        },
        {
          value: kpiData.value.overdueCount,
          name: '超期',
          itemStyle: {
            color: createLinearGradient(chartColors.danger, chartColors.danger, 0.78, 0.45),
          },
        },
      ],
    },
  ],
}))

const workOrderComparisonData = ref([
  { type: 'M318', orderCount: 491, productCount: 8881 },
  { type: 'M318 M2', orderCount: 348, productCount: 23 },
  { type: 'M73', orderCount: 6937, productCount: 23 },
  { type: 'P754', orderCount: 4642, productCount: 754 },
  { type: 'M152', orderCount: 6835, productCount: 152 },
  { type: 'M513', orderCount: 4615, productCount: 3 },
  { type: 'M519', orderCount: 395, productCount: 14 },
  { type: 'M514', orderCount: 6052, productCount: 17 },
  { type: 'M157', orderCount: 8032, productCount: 157 },
  { type: 'M763', orderCount: 9073, productCount: 69 },
  { type: 'M513', orderCount: 9073, productCount: 69 },
  { type: 'M164', orderCount: 13073, productCount: 13 },
  { type: 'M518', orderCount: 3993, productCount: 7 },
  { type: 'M187', orderCount: 578, productCount: 5 },
])

/** 图表点选的项目（type）过滤；null 表示不过滤。点击同一项目或空白处取消。 */
const selectedComparisonType = ref<string | null>(null)

/** 全量图表撑开宽度，外层视口只负责原生滚动，不改变数据范围和坐标轴比例。 */
const barChartHostRef = ref<HTMLElement | null>(null)
const comparisonViewportId = useId()
const barChartHostWidth = ref(0)
const barChartHostHeight = ref(0)
let barChartHostObserver: ResizeObserver | null = null
const comparisonSeriesVisible = ref({ 工单数: true, 产品数: true })

const measureBarChartHost = () => {
  barChartHostWidth.value = barChartHostRef.value?.clientWidth ?? 0
  barChartHostHeight.value = barChartHostRef.value?.clientHeight ?? 0
}

watch(barChartHostRef, (host) => {
  barChartHostObserver?.disconnect()
  barChartHostObserver = null
  measureBarChartHost()
  if (host && typeof ResizeObserver !== 'undefined') {
    barChartHostObserver = new ResizeObserver(measureBarChartHost)
    barChartHostObserver.observe(host)
  }
}, { flush: 'post' })

const comparisonChartLayout = computed(() =>
  resolveComparisonChartLayout(
    barChartHostWidth.value,
    workOrderComparisonData.value,
    (text) => echarts.format.getTextRect(text, `${chartFont(10)}px 'Microsoft YaHei', 'PingFang SC', sans-serif`).width,
  ),
)
const comparisonBarWidth = computed(() => comparisonChartLayout.value.barWidth)
const comparisonPlotWidth = computed(() => comparisonChartLayout.value.width - comparisonChartLayout.value.gridLeft - comparisonChartLayout.value.gridRight)
const comparisonAxisMaximums = computed(() => ({
  product: resolveValueAxisMaximum(workOrderComparisonData.value.map((item) => item.productCount), { paddingRatio: 0.15 }),
  order: Math.max(5, resolveValueAxisMaximum(workOrderComparisonData.value.map((item) => item.orderCount), { paddingRatio: 0.15 })),
}))

const comparisonFixedAxisOption = (side: 'left' | 'right'): EChartsOptionType => {
  const maximum = side === 'left' ? comparisonAxisMaximums.value.product : comparisonAxisMaximums.value.order
  return {
    animation: false,
    grid: { top: 48, bottom: 32, left: side === 'left' ? comparisonChartLayout.value.gridLeft - 1 : 0, right: side === 'right' ? comparisonChartLayout.value.gridRight - 1 : 0, containLabel: false },
    xAxis: { type: 'category', show: false, data: [''] },
    yAxis: {
      type: 'value', position: side, min: 0, max: maximum, interval: maximum / 5,
      name: side === 'left' ? '产品数' : '工单数',
      nameTextStyle: { color: chartColors.textMuted, fontSize: chartFont(10), align: side === 'left' ? 'right' : 'left', padding: side === 'left' ? [0, 8, 0, 0] : [0, 0, 0, 8] },
      axisLine: { show: false }, axisTick: { show: false }, splitLine: { show: false },
      axisLabel: { color: chartColors.textMuted, fontSize: chartFont(10) },
    },
    series: [],
    suppressEmptyGraphic: true,
  } as EChartsOptionType
}
const comparisonLeftAxisOption = computed(() => comparisonFixedAxisOption('left'))
const comparisonRightAxisOption = computed(() => comparisonFixedAxisOption('right'))

const workOrderComparisonOption = computed<EChartsOptionType>(() => {
  const data = workOrderComparisonData.value

  return {
    backgroundColor: 'transparent',
    animationDuration: 320,
    animationDurationUpdate: 360,
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: chartRgba.cardBg,
      borderColor: chartRgba.cardBorder,
      textStyle: { color: chartColors.textLight, fontSize: chartFont(12) },
      formatter: (params: any) => {
        const items = Array.isArray(params) ? params : [params]
        const category = items[0]?.axisValue ?? ''
        return [
          String(category),
          ...items.map((item: any) => `${item.marker ?? ''}${item.seriesName}：${Number(item.value).toLocaleString()}`),
        ].join('<br/>')
      },
    },
    legend: {
      show: false,
      selected: comparisonSeriesVisible.value,
    },
    grid: {
      // 给图例和双 Y 轴标题留出独立空间，避免最高柱/数值贴到图表顶边。
      // 坐标绘图区整体下移，柱顶指标不会再压到「工单数 / 产品数」标题。
      top: 48,
      right: 0,
      bottom: 32,
      left: 0,
      containLabel: false,
    },
    xAxis: {
      type: 'category',
      data: data.map((item) => item.type),
      triggerEvent: true,
      axisLine: { lineStyle: { color: chartRgba.axisLine } },
      axisTick: { show: false },
      axisLabel: {
        color: chartColors.textSecondary,
        fontSize: chartFont(10),
        interval: 0,
        hideOverlap: false,
      },
    },
    yAxis: [
      {
        type: 'value',
        name: '',
        position: 'left',
        min: 0,
        max: comparisonAxisMaximums.value.product,
        interval: comparisonAxisMaximums.value.product / 5,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { show: false },
        splitLine: { lineStyle: { color: chartRgba.splitLine, type: 'dashed' } },
      },
      {
        type: 'value',
        name: '',
        position: 'right',
        min: 0,
        max: comparisonAxisMaximums.value.order,
        interval: comparisonAxisMaximums.value.order / 5,
        // 工单数是整数，右轴刻度最小间隔固定为 1，避免小数据量时出现 0.2/0.5 等小数刻度。
        minInterval: 1,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { show: false },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: '工单数',
        type: 'pictorialBar',
        data: data.map((item) => item.orderCount),
        yAxisIndex: 1,
        barWidth: comparisonBarWidth.value,
        // ⚠️ 必须显式给 barMaxWidth：business-dark 预设（dashboardTheme.ts applyBusinessBarDefaults）
        // 会给缺少该字段的柱系列兜底成 18px，不比出来的自适应柱宽会被它默默砍到 18px。
        barMaxWidth: comparisonBarWidth.value,
        barGap: `${comparisonChartLayout.value.barGapPercent}%`,
        symbol: 'triangle',
        symbolSize: [comparisonBarWidth.value, '100%'],
        symbolPosition: 'end',
        symbolClip: true,
        z: 3,
        itemStyle: { color: createLinearGradient(chartColors.warning, chartColors.warning, 0.9, 0.45) },
        label: { show: true, position: 'top', align: 'center', color: chartColors.textLight, fontSize: chartFont(10) },
      },
      {
        name: '产品数',
        // 与工单数使用同一布局，按 barGap 自动并排；产品数仍呈矩形柱。
        type: 'pictorialBar',
        data: data.map((item) => item.productCount),
        yAxisIndex: 0,
        barWidth: comparisonBarWidth.value,
        barMaxWidth: comparisonBarWidth.value,
        barGap: `${comparisonChartLayout.value.barGapPercent}%`,
        symbol: 'rect',
        symbolSize: [comparisonBarWidth.value, '100%'],
        symbolPosition: 'end',
        symbolClip: true,
        itemStyle: { color: createLinearGradient(chartColors.primaryLight, chartColors.primary, 0.94, 0.52) },
        label: { show: true, position: 'top', align: 'center', color: chartColors.textLight, fontSize: chartFont(10) },
      },
    ],
  }
})

// KBN-02 replaces this complete immutable snapshot on each refresh.  Keeping the 10,000
// row list shallow avoids a second deep Vue proxy pass without changing rendered values.
const workOrderList = shallowRef<WorkOrderQueryViewModel['workOrderList']>([
  {
    project: 'P754',
    line: '14F03',
    leader: '段复兴',
    partNumber: '6810M13384',
    processSection: '组装',
    orderNo: '12STL2612647060622',
    status: '生产中',
    planQty: 500,
    inputQty: 500,
    notInputQty: 0,
    wipComplete: 453,
    erpComplete: 662,
    wip: 0,
    executedHours: 75.05,
    standardHours: 96.0,
  },
  {
    project: 'M517',
    line: '14F03',
    leader: '段复兴',
    partNumber: '6070M04739T',
    processSection: '组装',
    orderNo: '12STL2612647050622',
    status: '生产中',
    planQty: 500,
    inputQty: 500,
    notInputQty: 0,
    wipComplete: 492,
    erpComplete: 0,
    wip: 8,
    executedHours: 75.07,
    standardHours: 60.0,
  },
  {
    project: 'P754',
    line: '14F03',
    leader: '段复兴',
    partNumber: '6810M13384',
    processSection: '组装',
    orderNo: '12STL2612647060622',
    status: '生产中',
    planQty: 600,
    inputQty: 600,
    notInputQty: 0,
    wipComplete: 518,
    erpComplete: 0,
    wip: 82,
    executedHours: 69.78,
    standardHours: 72.0,
  },
  {
    project: 'P754',
    line: '14F03',
    leader: '段复兴',
    partNumber: '6810M13384',
    processSection: '组装',
    orderNo: '12STL2612647060622',
    status: '生产中',
    planQty: 600,
    inputQty: 600,
    notInputQty: 0,
    wipComplete: 532,
    erpComplete: 0,
    wip: 68,
    executedHours: 66.03,
    standardHours: 72.0,
  },
  {
    project: 'M73',
    line: '12P02',
    leader: '王绍华',
    partNumber: '6830M04218',
    processSection: '组装',
    orderNo: '12STL2612647070722',
    status: '生产中',
    planQty: 2390,
    inputQty: 2390,
    notInputQty: 0,
    wipComplete: 2270,
    erpComplete: 0,
    wip: 120,
    executedHours: 62.28,
    standardHours: 72.0,
  },
  {
    project: 'M73',
    line: '12P02',
    leader: '王绍华',
    partNumber: '6830M04218',
    processSection: '组装',
    orderNo: '12STL2612647070722',
    status: '生产中',
    planQty: 2390,
    inputQty: 2390,
    notInputQty: 0,
    wipComplete: 2236,
    erpComplete: 0,
    wip: 154,
    executedHours: 62.87,
    standardHours: 72.0,
  },
  {
    project: 'M519',
    line: '14G01',
    leader: '谢军成',
    partNumber: '5070M04564',
    processSection: '模组',
    orderNo: '12STL2612647080822',
    status: '生产中',
    planQty: 641,
    inputQty: 641,
    notInputQty: 0,
    wipComplete: 148,
    erpComplete: 0,
    wip: 493,
    executedHours: 52.87,
    standardHours: 72.0,
  },
  {
    project: 'M73',
    line: '12P02',
    leader: '王绍华',
    partNumber: '6830M04520',
    processSection: '组装',
    orderNo: '12STL2612647090922',
    status: '生产中',
    planQty: 2390,
    inputQty: 2390,
    notInputQty: 0,
    wipComplete: 2246,
    erpComplete: 0,
    wip: 144,
    executedHours: 66.6,
    standardHours: 72.0,
  },
  {
    project: 'M73',
    line: '12P02',
    leader: '王绍华',
    partNumber: '6830M04520',
    processSection: '组装',
    orderNo: '12STL2612647090922',
    status: '生产中',
    planQty: 2390,
    inputQty: 2390,
    notInputQty: 0,
    wipComplete: 2217,
    erpComplete: 0,
    wip: 173,
    executedHours: 65.31,
    standardHours: 72.0,
  },
  {
    project: 'M73',
    line: '12P03',
    leader: '何永墙',
    partNumber: '6830M04508',
    processSection: '组装',
    orderNo: '12STL2612647101022',
    status: '生产中',
    planQty: 2190,
    inputQty: 2190,
    notInputQty: 0,
    wipComplete: 2126,
    erpComplete: 0,
    wip: 64,
    executedHours: 62.88,
    standardHours: 72.0,
  },
  {
    project: 'M73',
    line: '12P03',
    leader: '何永墙',
    partNumber: '6830M04508',
    processSection: '组装',
    orderNo: '12STL2612647101022',
    status: '生产中',
    planQty: 2190,
    inputQty: 2190,
    notInputQty: 0,
    wipComplete: 2076,
    erpComplete: 0,
    wip: 114,
    executedHours: 61.4,
    standardHours: 72.0,
  },
  {
    project: 'M73',
    line: '12P03',
    leader: '何永墙',
    partNumber: '6830M04508',
    processSection: '组装',
    orderNo: '12STL2612647101022',
    status: '生产中',
    planQty: 2190,
    inputQty: 2190,
    notInputQty: 0,
    wipComplete: 2127,
    erpComplete: 0,
    wip: 63,
    executedHours: 61.78,
    standardHours: 72.0,
  },
  {
    project: 'M519',
    line: '14G01',
    leader: '吴峰',
    partNumber: '5070M04564',
    processSection: '模组',
    orderNo: '12STL2612647111122',
    status: '生产中',
    planQty: 610,
    inputQty: 610,
    notInputQty: 0,
    wipComplete: 73,
    erpComplete: 0,
    wip: 537,
    executedHours: 46.75,
    standardHours: 72.0,
  },
  {
    project: 'P754',
    line: '14F03',
    leader: '李会',
    partNumber: '6810M26262',
    processSection: '组装',
    orderNo: '12STL2612647121222',
    status: '生产中',
    planQty: 2500,
    inputQty: 2500,
    notInputQty: 0,
    wipComplete: 2465,
    erpComplete: 0,
    wip: 35,
    executedHours: 53.62,
    standardHours: 72.0,
  },
  {
    project: 'P754',
    line: '14F03',
    leader: '段复兴',
    partNumber: '6810M16464',
    processSection: '组装',
    orderNo: '12STL2612647131322',
    status: '生产中',
    planQty: 2600,
    inputQty: 2600,
    notInputQty: 0,
    wipComplete: 2457,
    erpComplete: 0,
    wip: 143,
    executedHours: 49.43,
    standardHours: 72.0,
  },
])

/** 柱状图点选后的明细过滤：按项目(type)匹配，保留原有顺序。 */
const filteredWorkOrderList = computed(() => {
  const type = selectedComparisonType.value
  if (!type) return workOrderList.value
  return workOrderList.value.filter((item) => item.project === type)
})

const WORK_ORDER_PAGE_SIZE = 15
const currentWorkOrderPage = ref(1)
const pageInput = ref('1')
const workOrderTotalPages = computed(() => Math.max(1, Math.ceil(filteredWorkOrderList.value.length / WORK_ORDER_PAGE_SIZE)))
const pagedWorkOrderList = computed(() => {
  const start = (currentWorkOrderPage.value - 1) * WORK_ORDER_PAGE_SIZE
  return filteredWorkOrderList.value.slice(start, start + WORK_ORDER_PAGE_SIZE)
})

const workOrderPadRowCount = computed(() => WORK_ORDER_PAGE_SIZE - pagedWorkOrderList.value.length)

function goToWorkOrderPage(page: number) {
  currentWorkOrderPage.value = Math.min(workOrderTotalPages.value, Math.max(1, page))
}

watch(currentWorkOrderPage, (page) => {
  pageInput.value = String(page)
}, { immediate: true })

function submitPageInput() {
  const value = pageInput.value.trim()
  const page = /^\d+$/.test(value) ? Number(value) : Number.NaN
  if (!Number.isFinite(page)) {
    pageInput.value = String(currentWorkOrderPage.value)
    return
  }
  goToWorkOrderPage(page)
  pageInput.value = String(currentWorkOrderPage.value)
}

const workOrderExportColumns = [
  ['项目', 'project'],
  ['线体', 'line'],
  ['组长', 'leader'],
  ['料号', 'partNumber'],
  ['制程段', 'processSection'],
  ['工单', 'orderNo'],
  ['工单状态', 'status'],
  ['工单计划数', 'planQty'],
  ['投入数', 'inputQty'],
  ['未投入数', 'notInputQty'],
  ['MES完工数', 'wipComplete'],
  ['ERP完工数', 'erpComplete'],
  ['WIP', 'wip'],
  ['工单已执行时长(h)', 'executedHours'],
  ['标准执行时长(h)', 'standardHours'],
] as const

/**
 * 标识列按**文本**写出。
 *
 * 2026-11-04 用户反馈「导出表格全部是数值时会出现截图中的情况」：料号/工单里凡是**纯数字**的值，
 * 导出的 CSV 被 Excel/WPS 当数字 → 显示成 `9.01004E+12`，只留 6 位有效数字，另存即丢精度，
 * 前导 0 也会被吃掉（CSV 里的双引号**不是**文本标记，Excel 照样按内容猜类型）。
 * 现在改为导出真正的 xlsx，并把下列列强制 `t: 's'` + `z: '@'`，Excel 里显示原值、不做数值解释。
 */
const WORK_ORDER_TEXT_COLUMNS = new Set(['project', 'line', 'leader', 'partNumber', 'processSection', 'orderNo', 'status'])

const WORK_ORDER_EXPORT_COLUMN_WIDTHS = [
  12, 10, 10, 22, 10, 24, 10, 12, 10, 10, 12, 12, 8, 18, 18,
].map((wch) => ({ wch }))

async function exportWorkOrderList() {
  const rows = filteredWorkOrderList.value
  if (rows.length === 0) return
  // xlsx 约 460KB，只在点导出时动态加载，不拖首屏 chunk（与生产工序WIP看板的模板/导出同一做法）。
  const XLSX = await import('xlsx')
  const header = workOrderExportColumns.map(([label]) => label)
  const body = rows.map((item) => workOrderExportColumns.map(([, key]) => {
    const value = item[key]
    return key === 'standardHours' && value === 0 ? '未维护' : value
  }))
  const sheet = XLSX.utils.aoa_to_sheet([header, ...body])
  workOrderExportColumns.forEach(([, key], columnIndex) => {
    if (!WORK_ORDER_TEXT_COLUMNS.has(key)) return
    for (let rowIndex = 1; rowIndex <= body.length; rowIndex++) {
      const cell = sheet[XLSX.utils.encode_cell({ r: rowIndex, c: columnIndex })]
      if (!cell) continue
      cell.t = 's'
      cell.z = '@'
      cell.v = cell.v == null ? '' : String(cell.v)
    }
  })
  sheet['!cols'] = WORK_ORDER_EXPORT_COLUMN_WIDTHS
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheet, '在制工单')
  const now = new Date()
  const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
  XLSX.writeFile(workbook, `在制工单_${date}.xlsx`, { compression: true })
}

/** 独立的常驻滚动条只操作视口 scrollLeft，避免系统浮动滚动条覆盖 X 轴标签。 */
const comparisonScrollLeft = ref(0)
const comparisonScrollMax = computed(() => Math.max(0, comparisonPlotWidth.value - barChartHostWidth.value))
const comparisonThumbWidth = computed(() => Math.min(barChartHostWidth.value, Math.max(32, barChartHostWidth.value ** 2 / Math.max(1, comparisonPlotWidth.value))))
const comparisonThumbLeft = computed(() => comparisonScrollMax.value > 0
  ? comparisonScrollLeft.value / comparisonScrollMax.value * (barChartHostWidth.value - comparisonThumbWidth.value)
  : 0)
let comparisonScrollPointer: number | null = null
let comparisonThumbGrabOffset = 0

const setComparisonScroll = (value: number) => {
  const host = barChartHostRef.value
  if (!host) return
  host.scrollLeft = Math.min(comparisonScrollMax.value, Math.max(0, value))
  comparisonScrollLeft.value = host.scrollLeft
}
const syncComparisonScroll = () => {
  comparisonScrollLeft.value = barChartHostRef.value?.scrollLeft ?? 0
}
const moveComparisonThumb = (event: PointerEvent) => {
  if (comparisonScrollPointer !== event.pointerId) return
  const track = event.currentTarget as HTMLElement
  const rect = track.getBoundingClientRect()
  const localX = (event.clientX - rect.left) * track.clientWidth / Math.max(1, rect.width)
  const travel = track.clientWidth - comparisonThumbWidth.value
  if (travel > 0) setComparisonScroll((localX - comparisonThumbGrabOffset) / travel * comparisonScrollMax.value)
}
const startComparisonThumb = (event: PointerEvent) => {
  if (event.button !== 0) return
  event.preventDefault()
  const track = event.currentTarget as HTMLElement
  const rect = track.getBoundingClientRect()
  const localX = (event.clientX - rect.left) * track.clientWidth / Math.max(1, rect.width)
  comparisonThumbGrabOffset = (event.target as HTMLElement).classList.contains('comparison-scrollbar-thumb')
    ? localX - comparisonThumbLeft.value : comparisonThumbWidth.value / 2
  comparisonScrollPointer = event.pointerId
  track.setPointerCapture(event.pointerId)
  moveComparisonThumb(event)
}
const stopComparisonThumb = (event: PointerEvent) => {
  if (comparisonScrollPointer === event.pointerId) comparisonScrollPointer = null
}
const handleComparisonScrollKey = (event: KeyboardEvent) => {
  const targets: Record<string, number> = {
    ArrowLeft: comparisonScrollLeft.value - comparisonChartLayout.value.bandWidth,
    ArrowRight: comparisonScrollLeft.value + comparisonChartLayout.value.bandWidth,
    PageUp: comparisonScrollLeft.value - barChartHostWidth.value,
    PageDown: comparisonScrollLeft.value + barChartHostWidth.value,
    Home: 0, End: comparisonScrollMax.value,
  }
  if (!(event.key in targets)) return
  event.preventDefault()
  setComparisonScroll(targets[event.key]!)
}
const handleComparisonWheel = (event: WheelEvent) => {
  if (!comparisonScrollMax.value) return
  const delta = event.deltaX || event.deltaY
  if (!delta) return
  event.preventDefault()
  setComparisonScroll(comparisonScrollLeft.value + delta * (event.deltaMode === 1 ? 20 : event.deltaMode === 2 ? barChartHostWidth.value : 1))
}
watch(comparisonScrollMax, () => {
  void nextTick(() => setComparisonScroll(comparisonScrollLeft.value))
})

/** BaseChart 只暴露 getInstance()；按既有看板（中控/工序WIP）口径安全取值，避免依赖 SFC 实例类型。 */
interface ComparisonChartHandle {
  getInstance: () => ECharts | null
}
const barChartRef = ref<unknown>(null)

const chartInstanceOf = (target: unknown): ECharts | null => {
  if (!target || typeof target !== 'object') return null
  const handle = target as ComparisonChartHandle
  return typeof handle.getInstance === 'function' ? handle.getInstance() : null
}

/** 点击柱体或 x 轴项目标签筛选下方明细；再点同一项目取消筛选。 */
const handleComparisonBarClick = (params: any) => {
  if (!params) return
  const isSeriesClick = params.componentType === 'series' && ['bar', 'pictorialBar'].includes(params.seriesType)
  const isXAxisLabelClick = params.componentType === 'xAxis' && params.targetType === 'axisLabel'
  if (!isSeriesClick && !isXAxisLabelClick) return
  const type = isXAxisLabelClick ? params.value : params.name
  if (typeof type !== 'string' || !type) return
  selectedComparisonType.value = selectedComparisonType.value === type ? null : type
}

/** zrender 级点击：点到空白处（无 target）取消过滤。 */
const handleComparisonBlankClick = (event: any) => {
  if (!event || !event.target) selectedComparisonType.value = null
}

/** 给柱状图 ECharts 实例挂点击/空白点击监听（off 后 on，避免重复绑定）。 */
const attachComparisonBarClick = () => {
  const instance = chartInstanceOf(barChartRef.value)
  if (!instance) return
  instance.off('click', handleComparisonBarClick)
  instance.on('click', handleComparisonBarClick)
  const zr = instance.getZr()
  if (zr) {
    zr.off('click', handleComparisonBlankClick)
    zr.on('click', handleComparisonBlankClick)
  }
}

/*
 * 工单状态投入明细：第一张「在制工单数」卡按用户 2026-10-20 口径展示**当前筛选下全部工单**
 * 及其**全部投入合计**；预警/超期卡仍按各自徽标行统计，是全部工单的子集。
 * 环形图保持三档互补（正常 + 预警 + 超期 = 行数），其合计与第一张卡的计数一致。
 */
const workOrderStatusMatrix = computed(() => buildWorkOrderStatusMatrix(workOrderList.value))

const formatStatusMatrixMetric = (value: number): string => {
  // 工单状态投入明细展示完整数量，精确到个位数，不再缩写为 k/万。
  return Math.round(value).toLocaleString()
}

/** 标准执行时长为 0 表示后端尚未维护该工单的标准时长。 */
const formatStandardHours = (value: number): string | number =>
  value === 0 ? '未维护' : value

const apiMode = isDashboardApiMode()
// A KBN-02 snapshot miss schedules a backend warmup.  The Portal writes routeId only
// after the user has confirmed a complete, registered filter selection, so never read
// the snapshot while the filter panel is still being edited (or when restoring an old
// preview session that did not persist a route).
const confirmedWorkOrderSnapshotQuery = computed(() =>
  buildDashboardQuery(route.query, props.previewQuery),
)
const wipPopups = useWorkOrderWipPopups(() => confirmedWorkOrderSnapshotQuery.value)
const hasConfirmedWorkOrderRoute = computed(() =>
  Boolean(String(confirmedWorkOrderSnapshotQuery.value.routeId ?? '').trim()),
)
const workOrderSnapshotEnabled = computed(() => apiMode && hasConfirmedWorkOrderRoute.value)
const apiSnapshot = useDashboardSnapshot(
  (refreshOptions) => fetchWorkOrderQuerySnapshot(confirmedWorkOrderSnapshotQuery.value, refreshOptions),
  {
    enabled: workOrderSnapshotEnabled,
    scopeKey: () => JSON.stringify(confirmedWorkOrderSnapshotQuery.value),
    // 后端每个「基地/制造部/车间/制程段/线体」组合是独立预热键：冷组合首次访问返回
    // 503 DATA_WARMING_UP（retryAfterMs=2000），实测要 32s~90s+ 才有数据（2026-09-27 实测）。
    maxWarmingRetries: 150,
    maxRetryElapsedMs: 10 * 60_000,
    getSourceUpdatedAt: (data) => resolveWorkOrderQueryLoadTime(data),
  },
)
const showWorkshopEnrichmentHint = computed(() => {
  const data = apiSnapshot.data.value
  if (!apiMode || !data?.workshopFilterActive) return false
  return (data.totalSnapshotRows ?? 0) > 0 && data.workOrderList.length === 0
})
/*
 * 后端按上限截断开明细时为 true —— 此时卡片/环图的计数与投入只覆盖已下发的行，
 * 与后端全量口径必然偏小。以前前端静默忽略 rowsTruncated，用户会把“偏小”当成 bug，
 * 现在明写到界面上（也只在这个 hint 上花了 8px 高）。
 */
const showSnapshotTruncatedHint = computed(() => {
  const data = apiSnapshot.data.value
  return Boolean(apiMode && data?.rowsTruncated)
})
const snapshotTruncatedHint = computed(() => {
  const data = apiSnapshot.data.value
  if (!data?.rowsTruncated) return ''
  const shown = data.totalSnapshotRows ?? 0
  const cap = data.maxDisplayRows ?? 0
  return `后端快照已按上限截断：当前仅返回 ${shown} 条在制工单${cap > 0 ? `（上限 ${cap}）` : ''}，下方「在制/预警/超期」三档与各卡投入只统计这部分工单，与后端全量会偏小。`
})
const apiDisplay = useDashboardSnapshotDisplay(apiSnapshot, {
  enabled: apiMode,
  // A non-null snapshot can still be empty after applying the confirmed Portal filters.
  // Keep the loading state while the backend reports that its replacement snapshot is running.
  hasRows: () => (apiSnapshot.data.value?.workOrderList.length ?? 0) > 0,
  // 与 maxWarmingRetries 同值：准备中就一直显示「数据准备中」，不要提前 10 倍变「加载失败」。
  warmingGiveUpRetries: 150,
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
  headerInfo.value = {
    department: '',
    workshop: '',
    processSection: '',
    line: '',
    leader: '',
    project: '',
    partNumber: '',
    workOrder: '',
    executionTimeRange: '',
  }
  kpiData.value = { inProgressCount: 0, warningCount: 0, overdueCount: 0 }
  workOrderComparisonData.value = []
  workOrderList.value = []
}

watch(apiSnapshot.data, (data) => {
  if (!data) return
  applyDashboardSourceUpdatedAt(dataLoadedAt, resolveWorkOrderQueryLoadTime(data))
  headerInfo.value = data.headerInfo
  kpiData.value = data.kpiData
  workOrderComparisonData.value = data.workOrderComparisonData
  workOrderList.value = toRaw(data.workOrderList)
  // 0929 C2：新快照落地时清空柱图筛选，避免上一个快照选中的项目在新数据里不存在，
  // 明细表被卡在「暂无该项目」空态（审计指出）。
  selectedComparisonType.value = null
})
const tableContainerRef = ref<HTMLElement | null>(null)
// 每页固定 15 行（含补空行），按当前表格可用高度均分，翻页不自动滚动。
let tableLayoutFrame: number | null = null
let tableLayoutObserver: ResizeObserver | null = null

const fitWorkOrderTableRows = () => {
  const container = tableContainerRef.value
  const header = container?.querySelector('thead')
  if (!container || !header) return
  const scale = container.offsetWidth > 0
    ? container.getBoundingClientRect().width / container.offsetWidth
    : 1
  const headerHeight = header.getBoundingClientRect().height / (scale || 1)
  const bodyHeight = container.clientHeight - headerHeight
  if (bodyHeight <= 0) return
  // CSS 布局以 1/64px 取整，向下取整避免第 15 行多出亚像素而出现纵向滚动。
  const rowHeight = Math.floor(bodyHeight / WORK_ORDER_PAGE_SIZE * 64) / 64
  container.style.setProperty('--woq-page-row-height', `${rowHeight}px`)
  container.scrollTop = 0
}

const scheduleWorkOrderTableLayout = () => {
  if (tableLayoutFrame !== null) window.cancelAnimationFrame(tableLayoutFrame)
  tableLayoutFrame = window.requestAnimationFrame(() => {
    tableLayoutFrame = null
    fitWorkOrderTableRows()
  })
}

const takeOverWorkOrderTableCellLayout = () => {
  const container = tableContainerRef.value
  if (!container) return
  releaseDetailTableRowSnapForElement(container)
  container.dataset.detailRowSnap = 'managed'
  container.style.maxHeight = ''
  container.style.minHeight = ''
}

const observeWorkOrderTableLayout = () => {
  if (tableLayoutObserver || typeof ResizeObserver === 'undefined') return
  const container = tableContainerRef.value
  const header = container?.querySelector('thead')
  if (!container || !header) return
  tableLayoutObserver = new ResizeObserver(scheduleWorkOrderTableLayout)
  tableLayoutObserver.observe(container)
  tableLayoutObserver.observe(header)
}

watch(workOrderList, () => { void nextTick(scheduleWorkOrderTableLayout) })
watch(selectedComparisonType, () => {
  currentWorkOrderPage.value = 1
  void nextTick(scheduleWorkOrderTableLayout)
})
watch(workOrderTotalPages, () => {
  goToWorkOrderPage(currentWorkOrderPage.value)
})
watch(currentWorkOrderPage, () => { void nextTick(scheduleWorkOrderTableLayout) })

// 柱图数据变化 → 类目数变化 → 柱宽重算（同时重量宿主宽度，防御首次隐藏渲染宽为 0）。
watch(workOrderComparisonData, () => {
  void nextTick(measureBarChartHost)
})

type WorkOrderRow = WorkOrderQueryViewModel['workOrderList'][number]

const isOverdueWorkOrder = (item: WorkOrderRow) =>
  item.standardHours > 0 && (item.overdue === true || item.executedHours > item.standardHours)

const isWarningWorkOrder = (item: WorkOrderRow) =>
  item.standardHours > 0 && (
    item.warning === true || (
      !isOverdueWorkOrder(item)
      && item.executedHours >= 48
      && item.executedHours < Math.min(item.standardHours, 60)
    )
  )

const getStatusClass = (item: WorkOrderRow) => {
  if (item.status === '异常') return 'status-error'
  // 标准执行时长未维护（0）时没有超期/预警基准，保持正常颜色。
  if (!(item.standardHours > 0)) return 'status-normal'
  if (isOverdueWorkOrder(item)) return 'status-error'
  // 超期与上方「超期工单数」卡同用 danger（红）色系：见 workOrderStatusMatrix tone:'danger'。
  if (item.status === '超期') return 'status-error'
  // 预警与上方「预警工单数」卡同用 warning（橙）色系：见 workOrderStatusMatrix tone:'warning'。
  if (item.status === '预警' || isWarningWorkOrder(item)) return 'status-warning'
  return 'status-normal'
}

const getRowClass = (item: WorkOrderRow) => {
  if (isOverdueWorkOrder(item)) return 'overtime-row'
  if (getStatusClass(item) === 'status-warning') return 'warning-row'
  return ''
}

const handleDataUpdate = (data: any) => {
  if (data.headerInfo) {
    headerInfo.value = data.headerInfo
  }

  if (data.kpiData) {
    kpiData.value = data.kpiData
  }

  if (data.workOrderComparison) {
    workOrderComparisonData.value = data.workOrderComparison
  }

  if (data.workOrderList) {
    workOrderList.value = data.workOrderList
  }
  applyDashboardSourceUpdatedAt(
    dataLoadedAt,
    typeof data?.sourceUpdatedAt === 'string' ? data.sourceUpdatedAt : undefined,
  )
}

onMounted(() => {
  // 视口/全屏/缩放变化后重算柱宽和每页 15 行的高度。
  window.addEventListener('resize', scheduleWorkOrderTableLayout)
  window.addEventListener('dashboard:scaleChange', scheduleWorkOrderTableLayout)
  window.addEventListener('resize', measureBarChartHost)
  window.addEventListener('dashboard:scaleChange', measureBarChartHost)

  void nextTick(() => {
    measureBarChartHost()
    takeOverWorkOrderTableCellLayout()
    scheduleWorkOrderTableLayout()
    observeWorkOrderTableLayout()
    attachComparisonBarClick()
  })

  if (!apiMode) {
    globalWSManager.subscribe('dashboard:work_order_query:data', handleDataUpdate)
    globalWSManager.send({
      type: 'subscribe',
      subscriptionKeys: ['dashboard:work_order_query:data'],
    })
  }
})

// 真实 API 模式下主体内容延迟挂载：柱图实例在 showMainContent 变 true 后才存在，需重挂点击监听。
watch(apiDisplay.showMainContent, (visible) => {
  if (!visible) return
  void nextTick(() => {
    measureBarChartHost()
    takeOverWorkOrderTableCellLayout()
    scheduleWorkOrderTableLayout()
    observeWorkOrderTableLayout()
    attachComparisonBarClick()
  })
})

onUnmounted(() => {
  barChartHostObserver?.disconnect()
  barChartHostObserver = null
  if (tableLayoutFrame !== null) window.cancelAnimationFrame(tableLayoutFrame)
  tableLayoutFrame = null
  tableLayoutObserver?.disconnect()
  tableLayoutObserver = null
  window.removeEventListener('resize', scheduleWorkOrderTableLayout)
  window.removeEventListener('dashboard:scaleChange', scheduleWorkOrderTableLayout)
  window.removeEventListener('resize', measureBarChartHost)
  window.removeEventListener('dashboard:scaleChange', measureBarChartHost)
  if (!apiMode) globalWSManager.unsubscribe('dashboard:work_order_query:data', handleDataUpdate)
})
</script>

<template>
  <div
    class="tech-dashboard dashboard-bg"
    data-ui-version="industrial-v2"
    data-dashboard-kind="work-order-query"
    data-dashboard-visual="operations-v2"
  >
    <div class="dashboard-container">
      <TechHeader height="88px" side-width="320px" right-width="340px" tech-title="在制工单查询看板" reference-contract>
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
            <template #trailing>
              <img v-if="isFeaturedCustomer" src="/customer-mark.svg" alt="示例客户" class="customer-logo" />
            </template>
          </DashboardHeaderChrome>
        </template>
      </TechHeader>

      <DashboardSnapshotStatusBanner v-if="apiDisplay.showBanner.value" :status="apiDisplay.status.value" :refresh-count="apiSnapshot.refreshCount.value" :warming-retry-count="apiSnapshot.warmingRetryCount.value" :last-updated-at="apiSnapshot.lastUpdatedAt.value" @retry="apiDisplay.retryLoading" @cancel="apiDisplay.cancelLoading" @close="apiDisplay.closeLoading" />

      <template v-if="!apiMode || apiDisplay.showMainContent.value">
      <p v-if="showWorkshopEnrichmentHint" class="workshop-enrichment-hint" role="status">
        当前车间维度的工单明细仍在同步（MES onWip enrichment 未完成）。请清空 Portal「车间」筛选查看全部工单，或等待后台 refresh 完成后重试。
      </p>
      <p v-else-if="showSnapshotTruncatedHint" class="workshop-enrichment-hint" role="status">
        {{ snapshotTruncatedHint }}
      </p>

      <div class="info-section">
        <div class="info-row">
          <!--
            2026-09-30 #1/#2（用户）：
            ① 每一项只显示**筛选面板里真正选过的值**（取自快照 query，见 legacyDashboardSnapshots），
               未筛选的显示 '-'，不再拿快照首行值冒充。
            ② 容器宽度按值长加权（见 .info-row）；被 ellipsis 截断时靠 title 悬浮显示完整值。
          -->
          <div class="info-item">
            <span class="info-label">制造部:</span>
            <span class="info-value" :title="`制造部: ${headerInfo.department || '-'}`">{{ headerInfo.department || '-' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">车间:</span>
            <span class="info-value" :title="`车间: ${headerInfo.workshop || '-'}`">{{ headerInfo.workshop || '-' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">制程段:</span>
            <span class="info-value" :title="`制程段: ${headerInfo.processSection || '-'}`">{{ headerInfo.processSection || '-' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">线体:</span>
            <span class="info-value" :title="`线体: ${headerInfo.line || '-'}`">{{ headerInfo.line || '-' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">组长:</span>
            <span class="info-value" :title="`组长: ${headerInfo.leader || '-'}`">{{ headerInfo.leader || '-' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">项目:</span>
            <span class="info-value" :title="`项目: ${headerInfo.project || '-'}`">{{ headerInfo.project || '-' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">料号:</span>
            <span class="info-value" :title="`料号: ${headerInfo.partNumber || '-'}`">{{ headerInfo.partNumber || '-' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">工单:</span>
            <span class="info-value" :title="`工单: ${headerInfo.workOrder || '-'}`">{{ headerInfo.workOrder || '-' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">执行时长(h):</span>
            <span class="info-value" :title="`执行时长(h): ${headerInfo.executionTimeRange || '-'}`">{{ headerInfo.executionTimeRange || '-' }}</span>
          </div>
        </div>
      </div>

      <div class="main-content">
        <div class="top-section">
          <div class="left-panel">
            <section class="analysis-panel pie-chart-card" aria-label="工单状态环形图">
              <!--
                data-pie-* 是**验收钩子**（不是样式）：环形图的分段值画在 canvas 上、DOM 读不到。
                「在制工单数」卡现在展示全部工单，其计数应等于环形图合计；分段值仍暴露给
                验收脚本比对预警/超期卡（见 scripts/acceptance/r68-*.mjs）。
              -->
              <div
                class="chart-container pie-chart-host"
                :data-pie-normal-count="kpiData.inProgressCount"
                :data-pie-warning-count="kpiData.warningCount"
                :data-pie-overdue-count="kpiData.overdueCount"
                :data-pie-total-count="workOrderTotal"
              >
                <BaseChart
                  visual-preset="business-dark"
                  :option="pieChartOption"
                  :style="{ width: '100%', height: '100%' }"
                />
              </div>
            </section>

            <section class="status-matrix-panel" aria-label="工单状态投入明细">
              <article
                v-for="status in workOrderStatusMatrix"
                :key="status.key"
                class="status-matrix-group"
                :class="`is-${status.tone}`"
                :title="`${status.label}：${status.hint}`"
              >
                <div class="status-matrix-summary">
                  <strong>{{ status.label }}</strong>
                  <span>{{ status.count.toLocaleString() }}</span>
                </div>
                <div class="status-matrix-metrics" :class="{ 'is-single': status.metrics.length === 1 }">
                  <div v-for="metric in status.metrics" :key="metric.label" class="status-matrix-metric">
                    <span>{{ metric.label }}</span>
                    <strong>{{ formatStatusMatrixMetric(metric.value) }}</strong>
                  </div>
                </div>
              </article>
            </section>
          </div>

          <div class="right-panel">
            <section class="analysis-panel bar-chart-card" aria-label="线体工单数与产品数对比图">
              <div class="comparison-legend" aria-label="图例">
                <button
                  v-for="(_, name) in comparisonSeriesVisible"
                  :key="name"
                  type="button"
                  :aria-pressed="comparisonSeriesVisible[name]"
                  :class="{ 'is-muted': !comparisonSeriesVisible[name] }"
                  @click="comparisonSeriesVisible[name] = !comparisonSeriesVisible[name]"
                >
                  <i :class="name === '工单数' ? 'order-swatch' : 'product-swatch'" aria-hidden="true" />{{ name }}
                </button>
              </div>
              <div class="comparison-chart-shell">
                <div class="comparison-fixed-axis" :style="{ width: `${comparisonChartLayout.gridLeft}px` }">
                  <BaseChart :option="comparisonLeftAxisOption" :height="barChartHostHeight || '100%'" />
                </div>
                <div :id="comparisonViewportId" ref="barChartHostRef" class="chart-container comparison-chart-viewport" tabindex="0" aria-label="工单与产品数量图，超出部分可横向滚动查看" @scroll="syncComparisonScroll" @wheel="handleComparisonWheel" @keydown="handleComparisonScrollKey">
                  <BaseChart
                    ref="barChartRef"
                    renderer="svg"
                    visual-preset="business-dark"
                    :option="workOrderComparisonOption"
                    :width="comparisonPlotWidth || '100%'"
                    :height="barChartHostHeight || '100%'"
                  />
                </div>
                <div class="comparison-fixed-axis" :style="{ width: `${comparisonChartLayout.gridRight}px` }">
                  <BaseChart :option="comparisonRightAxisOption" :height="barChartHostHeight || '100%'" />
                </div>
              </div>
              <div v-if="comparisonScrollMax > 1" class="comparison-scrollbar-row" :style="{ marginLeft: `${comparisonChartLayout.gridLeft}px`, marginRight: `${comparisonChartLayout.gridRight}px` }">
                <div
                  class="comparison-scrollbar"
                  role="scrollbar"
                  tabindex="0"
                  aria-label="横向查看全部项目"
                  aria-orientation="horizontal"
                  :aria-controls="comparisonViewportId"
                  :aria-valuenow="Math.round(comparisonScrollLeft)"
                  :aria-valuemin="0"
                  :aria-valuemax="Math.round(comparisonScrollMax)"
                  @pointerdown="startComparisonThumb"
                  @pointermove="moveComparisonThumb"
                  @pointerup="stopComparisonThumb"
                  @pointercancel="stopComparisonThumb"
                  @lostpointercapture="stopComparisonThumb"
                  @keydown="handleComparisonScrollKey"
                  @wheel="handleComparisonWheel"
                >
                  <div class="comparison-scrollbar-thumb" :style="{ width: `${comparisonThumbWidth}px`, transform: `translateX(${comparisonThumbLeft}px)` }" />
                </div>
              </div>
            </section>
          </div>
        </div>

        <div class="bottom-section">
          <div class="table-card" data-surface="table">
            <div
              ref="tableContainerRef"
              class="table-container work-order-page-viewport"
              data-detail-row-snap="managed"
              :data-fixed-body-rows="WORK_ORDER_PAGE_SIZE"
              tabindex="0"
              aria-label="工单列表，每页15条，不足时补空白行"
            >
              <table class="tech-table work-order-table">
                <thead>
                  <tr>
                    <th>项目</th>
                    <th>线体</th>
                    <th>组长</th>
                    <th>料号</th>
                    <th>制程段</th>
                    <th>工单</th>
                    <th>工单状态</th>
                    <th>工单计划数</th>
                    <th>投入数</th>
                    <th>未投入数</th>
                    <th>MES完工数</th>
                    <th>ERP完工数</th>
                    <th>WIP</th>
                    <th>工单已执行时长(h)</th>
                    <th>标准执行时长(h)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="item in pagedWorkOrderList"
                    :key="item.rowKey || item.orderNo"
                    :class="getRowClass(item)"
                  >
                    <td>{{ item.project }}</td>
                    <td>{{ item.line }}</td>
                    <td>{{ item.leader }}</td>
                    <td>{{ item.partNumber }}</td>
                    <td>{{ item.processSection }}</td>
                    <td>{{ item.orderNo }}</td>
                    <td>
                      <span class="status-badge" :class="getStatusClass(item)">{{ item.status }}</span>
                    </td>
                    <td>{{ item.planQty }}</td>
                    <td>{{ item.inputQty }}</td>
                    <td>{{ item.notInputQty }}</td>
                    <td>{{ item.wipComplete }}</td>
                    <td>{{ item.erpComplete }}</td>
                    <td
                      :role="apiMode ? 'button' : undefined"
                      :tabindex="apiMode ? 0 : undefined"
                      :aria-label="apiMode ? `查看 ${item.orderNo} 工单WIP` : undefined"
                      @click="apiMode && wipPopups.openOperations(item.orderNo)"
                      @keydown.enter.prevent="apiMode && wipPopups.openOperations(item.orderNo)"
                      @keydown.space.prevent="apiMode && wipPopups.openOperations(item.orderNo)"
                    >{{ item.wip }}</td>
                    <td class="highlight-cell">{{ item.executionTime || item.executedHours }}</td>
                    <td>{{ formatStandardHours(item.standardHours) }}</td>
                  </tr>
                  <tr v-for="index in workOrderPadRowCount" :key="`empty-${index}`" class="work-order-pad-row" aria-hidden="true">
                    <td v-for="column in 15" :key="column">&nbsp;</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <footer class="work-order-table-footer" aria-label="工单列表分页与导出">
              <span class="work-order-table-count" role="status"><template v-if="filteredWorkOrderList.length === 0">暂无在制工单数据 · </template>共 {{ filteredWorkOrderList.length }} 条，每页 {{ WORK_ORDER_PAGE_SIZE }} 条</span>
              <nav class="work-order-pagination" aria-label="工单列表分页">
                <button type="button" :disabled="currentWorkOrderPage === 1" @click="goToWorkOrderPage(1)">首页</button>
                <button type="button" :disabled="currentWorkOrderPage === 1" @click="goToWorkOrderPage(currentWorkOrderPage - 1)">上一页</button>
                <span aria-live="polite">第 {{ currentWorkOrderPage }} / {{ workOrderTotalPages }} 页</span>
                <button type="button" :disabled="currentWorkOrderPage === workOrderTotalPages" @click="goToWorkOrderPage(currentWorkOrderPage + 1)">下一页</button>
                <button type="button" :disabled="currentWorkOrderPage === workOrderTotalPages" @click="goToWorkOrderPage(workOrderTotalPages)">末页</button>
                <label class="work-order-page-jump">
                  <span>跳转</span>
                  <input
                    v-model="pageInput"
                    type="text"
                    pattern="[0-9]*"
                    inputmode="numeric"
                    aria-label="输入页码"
                    @change="submitPageInput"
                    @keyup.enter.prevent="submitPageInput"
                  />
                  <span>页</span>
                </label>
                <button type="button" @click="submitPageInput">确定</button>
              </nav>
              <button type="button" class="work-order-export" :disabled="filteredWorkOrderList.length === 0" title="导出当前筛选条件下的全部工单明细" @click="exportWorkOrderList">导出 Excel</button>
            </footer>
          </div>
        </div>
      </div>
      </template>
    </div>
    <WorkOrderWipPopups :popups="wipPopups" />
  </div>
</template>

<style scoped>
.tech-dashboard {
  --woq-font-title: 40px;
  --woq-font-header: 24px;
  --woq-font-info-label: 19px;
  --woq-font-info-value: 20px;
  --woq-font-hint: 21px;
  --woq-font-matrix-label: 28px;
  --woq-font-matrix-value: 36px;
  /* 0929 C4（用户裁定）：下方指标文字调大，但**不得超过卡片标题「在制工单数/预警工单数/超期工单数」的
     字号**（--woq-font-matrix-label = 28px）。 */
  --woq-font-matrix-metric-label: 26px;
  --woq-font-matrix-metric-value: 28px;
  --woq-font-table: 19px;
  --woq-font-table-head: 19px;
  --woq-font-badge: 18px;
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  font-variant-numeric: tabular-nums;
  font-size: var(--woq-font-table);
}

.dashboard-container {
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-sizing: border-box;
}

.tech-dashboard :deep(.tech-title) {
  font-size: var(--woq-font-title) !important;
}

:global([data-ui-version='industrial-v2'] .tech-dashboard[data-dashboard-kind='work-order-query'] .tech-title) {
  font-size: var(--woq-font-title) !important;
}

.customer-logo {
  width: 46px;
  height: 46px;
  object-fit: contain;
  flex: 0 0 auto;
}

.workshop-enrichment-hint {
  margin: 0 0 12px;
  padding: 10px 14px;
  border: 1px solid rgba(255, 176, 32, 0.45);
  border-radius: 10px;
  background: rgba(255, 176, 32, 0.08);
  color: rgba(255, 220, 160, 0.95);
  font-size: var(--woq-font-hint);
  line-height: 1.5;
}

.info-section {
  flex: 0 0 auto;
  padding: 8px 12px;
  background: linear-gradient(90deg, rgba(5, 31, 63, 0.9), rgba(2, 13, 30, 0.96));
  border: 1px solid rgba(6, 103, 159, 0.74);
  border-radius: 8px;
  box-sizing: border-box;
}

.info-row {
  display: grid;
  /*
   * 2026-09-30 #2（用户）：制造部/料号/工单 是长值（如「惠州-制造-制造三部【二期】」/
   * 「106EHZ3B26905A05ZS」），平均分格会让它们被截断；而 制程段/线体/组长/项目 都是短值（04 字）。
   * 按「值长」权重分配：制造部 1.9 / 车间 1.1 / 制程段 0.85 / 线体 0.95 / 组长 0.85 / 项目 0.9 /
   * 料号 1.5 / 工单 2.05 / 执行时长 1.0（合计 11.1 份）。
   * ⚠️ 只用 `fr`（Chrome 70 支持）；不用 grid-template-areas/auto-fit 等新语法；
   * 9 列在四档视口（1280~2560）都保持同一行，不换行不变高。
   */
  grid-template-columns:
    minmax(0, 1.9fr) minmax(0, 1.1fr) minmax(0, 0.85fr) minmax(0, 0.95fr) minmax(0, 0.85fr)
    minmax(0, 0.9fr) minmax(0, 1.5fr) minmax(0, 2.05fr) minmax(0, 1fr);
  gap: 0;
}

.info-item {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 28px;
  min-width: 0;
  padding: 0 10px;
  border-right: 1px solid var(--ui-divider);
}

.info-item:first-child {
  padding-left: 10px;
}

.info-item:last-child {
  border-right: 0;
}

.info-label {
  flex: 0 0 auto;
  font-size: var(--woq-font-info-label);
  color: var(--text-secondary);
  font-weight: 500;
  white-space: nowrap;
}

.info-value {
  min-width: 0;
  font-size: var(--woq-font-info-value);
  color: var(--text-primary);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.main-content {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow: hidden;
}

.top-section {
  flex: 0 0 35%;
  display: flex;
  gap: 8px;
  min-height: 0;
}

.left-panel {
  flex: 0 0 51%;
  display: flex;
  flex-direction: row;
  gap: 8px;
  min-height: 0;
}

.right-panel {
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.pie-chart-card {
  flex: 0 0 30%;
  min-height: 0;
  align-items: center;
  justify-content: center;
  padding: 10px;
}

.analysis-panel {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  padding: var(--space-lg);
  display: flex;
  box-sizing: border-box;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-card);
  background: var(--card-bg-solid);
}

.bar-chart-card {
  width: 100%;
  height: 100%;
  flex-direction: column;
  overflow: hidden;
}

.comparison-legend {
  display: flex;
  flex: 0 0 26px;
  align-items: center;
  justify-content: center;
  gap: 18px;
}

.comparison-legend button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 19px;
  cursor: pointer;
}

.comparison-legend button.is-muted {
  opacity: 0.4;
}

.comparison-legend i {
  width: 12px;
  height: 8px;
  border-radius: 2px;
}

.order-swatch {
  background: linear-gradient(#ffb020, #9c6a13);
}

.product-swatch {
  background: linear-gradient(#02d7e9, #096fa3);
}

.comparison-chart-viewport {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.comparison-chart-shell {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.comparison-fixed-axis {
  flex: 0 0 auto;
  height: 100%;
  overflow: hidden;
}

.comparison-scrollbar-row {
  flex: 0 0 22px;
  box-sizing: border-box;
  padding-top: 6px;
}

.comparison-scrollbar {
  position: relative;
  width: 100%;
  height: 12px;
  border-radius: 6px;
  background: rgba(6, 103, 159, 0.22);
  cursor: pointer;
  touch-action: none;
  user-select: none;
}

.comparison-scrollbar-thumb {
  position: absolute;
  top: 0;
  left: 0;
  height: 12px;
  border-radius: 6px;
  background: rgba(2, 215, 233, 0.6);
  cursor: grab;
}

.comparison-scrollbar:active .comparison-scrollbar-thumb {
  cursor: grabbing;
  background: rgba(2, 215, 233, 0.85);
}

.comparison-scrollbar:focus-visible {
  outline: 1px solid var(--accent-cyan);
  outline-offset: 2px;
}

.status-matrix-panel {
  flex: 1;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  border: 1px solid rgba(6, 103, 159, 0.74);
  border-radius: 8px;
  overflow: hidden;
  background: linear-gradient(145deg, rgba(5, 31, 63, 0.9), rgba(2, 13, 30, 0.96));
}

.status-matrix-group {
  display: grid;
  grid-template-rows: minmax(0, 1fr) minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
  border-right: 1px solid rgba(6, 103, 159, 0.7);
}

.status-matrix-group:last-child {
  border-right: 0;
}

.status-matrix-summary {
  display: grid;
  grid-template-rows: minmax(0, 1fr) minmax(0, 1fr);
  place-items: center;
  min-width: 0;
  border-bottom: 1px solid rgba(6, 103, 159, 0.7);
  font-variant-numeric: tabular-nums;
}

.status-matrix-summary strong {
  min-width: 0;
  color: var(--accent-cyan);
  font-size: var(--woq-font-matrix-label);
  font-weight: 700;
  white-space: nowrap;
}

.status-matrix-summary span {
  color: var(--text-primary);
  font-size: var(--woq-font-matrix-value);
  font-weight: 700;
  line-height: 1;
}

.status-matrix-group.is-warning .status-matrix-summary strong {
  color: var(--accent-orange);
}

.status-matrix-group.is-danger .status-matrix-summary strong {
  color: var(--accent-red);
}

.status-matrix-metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: repeat(2, minmax(0, 1fr));
  min-width: 0;
}

.status-matrix-metrics.is-single {
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
}

.status-matrix-metric {
  display: grid;
  grid-template-rows: minmax(0, 1fr) minmax(0, 1fr);
  place-items: center;
  min-width: 0;
  border-right: 1px solid rgba(6, 103, 159, 0.7);
}

.status-matrix-metric:last-child {
  border-right: 0;
}

.status-matrix-metric span {
  color: var(--accent-cyan);
  font-size: var(--woq-font-matrix-metric-label);
  font-weight: 600;
  white-space: nowrap;
}

.status-matrix-metric strong {
  min-width: 0;
  color: var(--text-primary);
  font-size: var(--woq-font-matrix-metric-value);
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
}

/* 固定分页自行管理行高，关闭全局表格吸附，保留横向滚动。 */
html [data-dashboard-kind='work-order-query'] .work-order-page-viewport {
  scroll-snap-type: none;
  scroll-behavior: auto;
}

html [data-dashboard-kind='work-order-query'] .work-order-page-viewport .work-order-table tbody td {
  height: var(--woq-page-row-height, auto) !important;
  min-height: 0;
  box-sizing: border-box;
  padding-top: 2px !important;
  padding-bottom: 2px !important;
}

.chart-container {
  flex: 1;
  width: 100%;
  min-height: 0;
  overflow: hidden;
}

.chart-container.comparison-chart-viewport {
  overflow: hidden;
}

/*
 * R65「在制工单查询看板」#1：原来这里是**死值 198×198**，而卡片实测可用区是 365×421（2K）——
 * 环图只占卡片宽度的 54%，外径仅 158px，四周一大块空白，用户评价「环形太小、不协调」。
 * 改成吃满卡片：环径交给 ECharts 按 `min(宽, 高)` 自己算（半径仍是 0929 已过审的 58%/80%），
 * 2K 下外径 158 → ~292px，「留白」由半径的 20% 自然给出。
 * ⚠️ 用 `flex: 1 1 auto` + `width/height: 100%`：不用 `aspect-ratio`（需 Chrome 88，现场是 70）。
 * ⚠️ 只动本环图的宿主；旁边的「工单状态投入明细」是它的兄弟节点，宽度不受影响。
 */
.pie-chart-host {
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  max-width: 100%;
  max-height: 100%;
}

.bottom-section {
  flex: 1;
  min-height: 0;
}

.table-card {
  height: 100%;
  padding: 2px 10px 10px;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  background: linear-gradient(145deg, rgba(5, 31, 63, 0.92), rgba(2, 13, 30, 0.95));
  border: 1px solid var(--border-color);
  border-radius: 8px;
}

.table-container {
  flex: 1;
  min-height: 0;
  overflow: auto;
  border-radius: 4px;
}

.work-order-table-footer {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-top: 10px;
  border-top: 1px solid rgba(18, 92, 141, 0.6);
  color: var(--text-secondary);
  font-size: var(--woq-font-table);
  white-space: nowrap;
}

.work-order-pagination {
  display: flex;
  align-items: center;
  gap: 12px;
}

.work-order-page-jump {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.work-order-page-jump input {
  width: 64px;
  min-height: 36px;
  box-sizing: border-box;
  padding: 4px 8px;
  border: 1px solid #06679f;
  border-radius: 4px;
  color: var(--text-primary);
  background: #031b34;
  font: inherit;
  text-align: center;
}

.work-order-page-jump input:focus {
  outline: 1px solid #02d7e9;
  outline-offset: 1px;
}

.work-order-table-footer button {
  min-height: 36px;
  padding: 4px 16px;
  border: 1px solid #06679f;
  border-radius: 4px;
  color: var(--text-primary);
  background: #093259;
  font: inherit;
  cursor: pointer;
}

.work-order-table-footer button:hover:not(:disabled),
.work-order-table-footer button:focus-visible {
  border-color: #02d7e9;
  background: #0b426b;
}

.work-order-table-footer button:disabled {
  opacity: 0.4;
  cursor: default;
}

.work-order-table {
  font-size: var(--woq-font-table);
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
}

.work-order-table th,
.work-order-table td {
  padding: 4px;
  line-height: 1.2;
  white-space: nowrap;
  text-align: center;
  border-bottom: 1px solid rgba(18, 92, 141, 0.34);
}

.work-order-table th {
  position: sticky;
  top: 0;
  background: linear-gradient(180deg, rgba(5, 31, 63, 0.98), rgba(2, 13, 30, 0.98));
  z-index: 2;
  font-size: var(--woq-font-table-head) !important;
  font-weight: 600;
  color: var(--text-secondary);
  border-bottom: 2px solid rgba(8, 125, 240, 0.48);
}

.work-order-table td {
  font-size: var(--woq-font-table) !important;
}

.work-order-table tbody tr {
  transition: background 0.2s ease;
}

.work-order-table tbody tr:hover {
  background: rgba(0, 216, 243, 0.06);
}

.work-order-table tbody tr:hover td {
  color: var(--text-primary);
}

.work-order-table tbody tr.overtime-row td {
  border-bottom-color: rgba(255, 66, 54, 0.28);
}

.work-order-table tbody tr.overtime-row td.highlight-cell {
  color: var(--accent-red);
  font-weight: bold;
}

.work-order-table tbody tr.warning-row td.highlight-cell {
  color: var(--accent-orange);
  font-weight: bold;
}

.status-badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 4px;
  font-size: var(--woq-font-badge);
  font-weight: 500;
}

.status-normal {
  color: var(--accent-green);
  border: 1px solid rgba(68, 226, 113, 0.34);
}

.status-warning {
  color: var(--accent-orange);
  border: 1px solid rgba(255, 178, 26, 0.34);
}

.status-error {
  color: var(--accent-red);
  border: 1px solid rgba(255, 66, 54, 0.34);
}

.highlight-cell {
  font-weight: 500;
}

/* 补空行只保留横向分隔线，与数据行保持一致。 */
.work-order-table .work-order-pad-row td {
  border-left: 0;
  border-right: 0;
}

.table-container::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

.table-container::-webkit-scrollbar-track {
  background: rgba(2, 9, 19, 0.4);
  border-radius: 3px;
}

.table-container::-webkit-scrollbar-thumb {
  background: rgba(8, 125, 240, 0.25);
  border-radius: 3px;
}

.table-container::-webkit-scrollbar-thumb:hover {
  background: rgba(8, 125, 240, 0.4);
}

/* 页面组A视觉护栏：长工单字段保留横向滚动，指标和图表不发生塌陷。 */
.dashboard-container,
.main-content,
.top-section,
.left-panel,
.right-panel,
.pie-chart-card,
.bar-chart-card,
.kpi-breakdown,
.breakdown-grid,
.bottom-section,
.table-card,
.chart-container,
.table-container {
  min-width: 0;
}

.info-section,
.info-row {
  min-width: 0;
}

.info-item,
.info-value {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.info-value {
  white-space: nowrap;
}

.status-badge {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.table-container {
  overscroll-behavior: contain;
}

.table-container .work-order-table {
  min-width: 1260px;
}
</style>
