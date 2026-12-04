<script setup lang="ts">
/**
 * SMT主板维修看板
 *
 * 功能：
 * - 顶部：标题和基本信息
 * - 左上角：每日维修进出趋势图
 * - 右上角：KPI数据监控表格
 * - 左列：每日维修进出趋势图、24H/8H（南昌）及时维修率趋势图
 * - 右下角：时效项目分布表格
 */

import { computed, ref, shallowRef, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { useRoute } from 'vue-router'
import type { EChartsOptionType } from '@/plugins/echarts'
import BaseChart from '@/components/chart/BaseChart.vue'
import { globalWSManager } from '@/websocket/globalManager'
import TechHeader from '@/components/common/TechHeader.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import DashboardChartFrame from '@/components/dashboard/DashboardChartFrame.vue'
import DashboardMetricCell from '@/components/dashboard/DashboardMetricCell.vue'
import IndustrialIcon from '@/components/dashboard/IndustrialIcon.vue'
import DashboardSnapshotStatusBanner from '@/components/dashboard/DashboardSnapshotStatusBanner.vue'
import { chartColors, chartRgba } from '@/config/chartColors'
import { isDashboardApiMode } from '@/api/dashboardMode'
import { fetchMotherboardRepairSnapshot } from '@/api/legacyDashboardSnapshots'
import { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'
import { useDashboardSnapshotDisplay } from '@/composables/useDashboardSnapshotDisplay'
import { buildDashboardQuery } from '@/api/dashboardQuery'
import { normalizeDashboardSnapshotQuery } from '@/api/dashboardSnapshotScope'
import { applyDashboardSourceUpdatedAt, useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'
import {
  mainboardRepairLatest8hDayLabels,
  type MainboardRepairViewModel,
} from '@/api/kbn16MainboardRepairMapping'
import { isMainboardRepairAllProject } from '@/api/kbn16MainboardRepairPortalSnapshot'
import {
  fetchMainboardRepairWorkshops,
} from '@/api/kbn16MainboardRepairDiscovery'
import { resolveMainboardRepairFactoryCode } from '@/api/kbn16MainboardRepairPortal'
import {
  MOTHERBOARD_REPAIR_TABLE_BODY_ROWS,
  useMotherboardRepairTableLayout,
} from '@/composables/useMotherboardRepairTableLayout'

const kpiTableWrapRef = ref<HTMLElement | null>(null)
const wipTableWrapRef = ref<HTMLElement | null>(null)
const { refreshLayout: refreshKpiTableLayout } = useMotherboardRepairTableLayout(kpiTableWrapRef)
const { refreshLayout: refreshWipTableLayout } = useMotherboardRepairTableLayout(wipTableWrapRef)

const CHART_LABEL_WHITE = chartColors.textLight

function formatRepairRateLabel(value: unknown): string {
  const numeric = Number(value)
  return `${Number.isFinite(numeric) ? numeric.toFixed(1) : '0.0'}%`
}

/** 对齐 C# GetDayRepairData / Get24HRepairData 的百分比轴：按数据 min/max 外扩 5。 */
function percentAxisRange(values: number[]): { min: number; max: number } {
  const nums = values.filter((value) => Number.isFinite(value))
  if (nums.length === 0) return { min: 0, max: 100 }
  let min = Math.floor(Math.min(...nums))
  let max = Math.ceil(Math.max(...nums))
  if (min !== max) {
    const remainder = (max - min) % 5
    if (remainder > 0) min -= 5 - remainder
  }
  min -= 5
  max += 5
  if (min < 0) min = 0
  if (max <= min) max = min + 10
  return { min, max }
}

/**
 * 数量轴：按柱状数据 max 向上取整到「随量级自适应的整数步长」，最小值固定为 0。
 *
 * 顶部按量级预留空间，避免最高柱贴住绘图区顶部。
 */
function countAxisRange(values: number[]): { min: number; max: number } {
  const nums = values.filter((value) => Number.isFinite(value))
  if (nums.length === 0) return { min: 0, max: 100 }
  const rawMax = Math.ceil(Math.max(...nums))
  if (rawMax <= 0) return { min: 0, max: 10 }
  const step = rawMax <= 200 ? 10 : rawMax <= 1000 ? 50 : 100
  // 顶部预留约 15% 空间。
  const withHeadroom = Math.ceil((rawMax * 1.15) / step) * step
  return { min: 0, max: Math.max(withHeadroom, rawMax + step) }
}

function applyPercentAxis(option: EChartsOptionType, rates: number[]): void {
  const yAxis = option.yAxis
  if (!Array.isArray(yAxis) || !yAxis[1]) return
  const range = percentAxisRange(rates)
  yAxis[1].min = range.min
  yAxis[1].max = range.max
}

function applyCountAxis(option: EChartsOptionType, counts: number[]): void {
  const yAxis = option.yAxis
  if (!Array.isArray(yAxis) || !yAxis[0]) return
  const range = countAxisRange(counts)
  yAxis[0].min = range.min
  yAxis[0].max = range.max
}

/** 柱值沿各自柱底纵向显示，短柱和零值也保留数值。 */
const BAR_VALUE_LABEL_FONT_SIZE = 26
const barValueLabel = {
  show: true,
  position: 'insideBottom' as const,
  rotate: 90,
  distance: 8,
  color: CHART_LABEL_WHITE,
  fontSize: BAR_VALUE_LABEL_FONT_SIZE,
  fontWeight: 400 as const,
  verticalAlign: 'middle' as const,
  align: 'left' as const,
}

/** 竖排标签的像素长度：字号 26 时单字符约 14px（实测「1660」57px、「0」16px）。 */
function verticalLabelSpan(text: string): number {
  return Math.max(16, (text?.length || 1) * 14 + 4)
}

/** 标签与折线数据点之间留出的净空（px）。折线 3px 粗、数据点直径 7px。 */
const BAR_LABEL_POINT_CLEARANCE = 9

/**
 * 柱值标签布局：按各自柱底竖排，并把标签**抬离折线（修复率）与其数据点**。
 *
 * 2026-11-05 现场反馈（红框）：「11/03 的 `3` 被压成 `8`」。
 * 柱值标签贴在柱底、竖排向上，而折线是**后插入的系列**，ECharts 的 label 没有独立 z，
 * 所以折线笔迹和 7px 数据点会直接盖在后画的标签上 —— 修复率掉到个位数时折线正好贴着基线，
 * 数据点整整压在「3」的中间，`3` 就读成了 `8`/`ω`。
 *
 * 只靠 `hideOverlap` 解决不了：那是「标签 vs 标签」的判重，管不到「标签 vs 折线笔迹」。
 * 所以这里做两件事：
 *   ① 几何反解折线位置：柱高 / (值 - 数量轴下限) = 绘图区高 / (数量轴上限 - 数量轴下限)，
 *      任何一个非零柱都能反解出绘图区像素高，再按百分比轴把修复率换算成 y；
 *   ② 按柱高选排布：柱子装得下一整条竖排标签就照旧贴柱底竖排，装不下（短柱/零值）就改横排
 *      贴柱顶上方 —— 竖排数字必须转 90°，在短柱区又正好被折线压住，`8` 会被读成 `ω/3`；
 *      横排数字即使被折线擦过也还是 `8`。
 * 两种排布都会在折线笔迹落进标签盒子时，把标签整体抬到折线上方
 * （让出 `BAR_LABEL_POINT_CLEARANCE`）；修复率正常（~100%）时折线远在标签上方，位置完全不变。
 */
function createBarValueLabelLayout(
  getOption: () => EChartsOptionType | null | undefined,
  barSeriesIndex: number,
  rateSeriesIndex: number,
) {
  return (params: {
    rect?: { x: number; y: number; width: number; height: number }
    dataIndex?: number
    text?: string
  }) => {
    const rect = params.rect
    // 柱值标签必须同样声明 hideOverlap，否则 ECharts 的判重只在「自己这一份」标签集合内进行，
    // 跨系列（柱 vs 折线）的重叠永远发现不了。详见下方 valueLabelLayout。
    if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) {
      return { hideOverlap: true }
    }

    const option = getOption()
    const seriesList = Array.isArray(option?.series) ? (option.series as any[]) : []
    const axisList = Array.isArray(option?.yAxis) ? (option.yAxis as any[]) : []
    const countAxis = axisList[0] ?? {}
    const rateAxis = axisList[1] ?? {}
    const countMin = Number(countAxis.min ?? 0)
    const countMax = Number(countAxis.max ?? 0)
    const rateMin = Number(rateAxis.min ?? 0)
    const rateMax = Number(rateAxis.max ?? 0)
    const index = params.dataIndex ?? -1
    const value = Number((seriesList[barSeriesIndex]?.data as unknown[] | undefined)?.[index])
    const rate = Number((seriesList[rateSeriesIndex]?.data as unknown[] | undefined)?.[index])

    const baseline = rect.y + rect.height

    // 折线在本类目处的像素 y：先用「柱高 / 柱值」反解绘图区像素高，再按百分比轴换算。
    let curveY: number | null = null
    if (value > countMin && countMax > countMin && Number.isFinite(rate) && rateMax > rateMin) {
      const plotHeight = (rect.height * (countMax - countMin)) / (value - countMin)
      curveY = baseline - ((rate - rateMin) / (rateMax - rateMin)) * plotHeight
    }

    const span = verticalLabelSpan(params.text ?? '')

    // ① 柱子装得下一整条竖排标签：沿用「贴柱底竖排、向上长」，额外让开折线笔迹。
    if (rect.height >= span + 12) {
      let anchorY = baseline - 8
      if (curveY !== null) {
        const labelTop = anchorY - span
        if (curveY >= labelTop - BAR_LABEL_POINT_CLEARANCE && curveY <= anchorY + BAR_LABEL_POINT_CLEARANCE) {
          anchorY = curveY - BAR_LABEL_POINT_CLEARANCE
        }
      }
      return {
        x: rect.x + rect.width / 2,
        y: anchorY,
        rotate: 90,
        align: 'left' as const,
        verticalAlign: 'middle' as const,
        hideOverlap: true,
      }
    }

    // ② 短柱 / 零值：柱子装不下竖排标签 → 改成横排贴在柱顶上方。
    //    竖排数字必然要转 90°，短柱区又刚好是折线贴基线的位置，红框里「8」被看成「ω/3」就是这么来的；
    //    横排数字即使被折线擦过也仍然是「8」，可读性优先。
    const horizontalBoxHeight = BAR_VALUE_LABEL_FONT_SIZE * 1.2
    let anchorY = rect.y - 6
    if (curveY !== null) {
      const boxTop = anchorY - horizontalBoxHeight
      if (curveY >= boxTop - BAR_LABEL_POINT_CLEARANCE && curveY <= anchorY + BAR_LABEL_POINT_CLEARANCE) {
        anchorY = curveY - BAR_LABEL_POINT_CLEARANCE
      }
    }
    return {
      x: rect.x + rect.width / 2,
      y: anchorY,
      rotate: 0,
      align: 'center' as const,
      verticalAlign: 'bottom' as const,
      hideOverlap: true,
    }
  }
}

/** 第 `barSeriesIndex` 根柱的标签配置（折线固定是第 `rateSeriesIndex` 个系列）。 */
function verticalBarLabelFor(
  getOption: () => EChartsOptionType | null | undefined,
  barSeriesIndex: number,
  rateSeriesIndex: number,
) {
  return { label: barValueLabel, labelLayout: createBarValueLabelLayout(getOption, barSeriesIndex, rateSeriesIndex) }
}

/**
 * 折线（修复率）标签布局 —— 数值很小时修复率标签会整条压进「柱值标签带」。
 *
 * ⚠️ 前提：`src/plugins/echarts.ts` 必须 `use([LabelLayout])`；ECharts 5+ 的 tree-shaking
 * 构建里那是一个独立 feature，不注册时传了也不报错、只是**静默无效**（2026-09-28 之前本仓未注册）。
 *
 * 现场现象（2026-11-05 截图红框）：柱值标签统一贴在柱底、竖排向上，所以每个类目基线附近
 * 有一段被柱值占满的带子；修复率掉到个位数/三成时折线点几乎贴基线，
 * `position: 'top'` 的百分比标签（水平 20px）正好落在这条带上 → 与柱值标签互相压字。
 *
 * 查证（`node_modules/echarts/lib/label/LabelManager.js` + `labelLayoutHelper.js`）：
 *   · `moveOverlap` 只错开**同样声明 moveOverlap** 的标签（`shiftLayoutOnXY(subset)`），
 *     而且只会把标签往**下**推（`rect.y -= delta`），在基线附近反而会压到类目轴文字；
 *   · `hideOverlap` 同样只和**同样声明 hideOverlap** 的标签判重（`hideOverlap(subset)`）。
 * 所以跨系列避让的前提是**柱值标签和修复率标签都声明 hideOverlap**（已一并改）。
 *
 * 判重优先级 = 宿主元素面积（`priority = hostRect.width * hostRect.height`），大者先占位：
 *   · 高柱（面积大）先占位 → 冲突时让位的是修复率百分比；
 *   · 零值/极矮柱（面积≈0）排在后面 → 让位的是柱值「0」，修复率反而保留
 *     （这也是期望行为：高度为 0 的柱子本身就说明了 0，掉到 3 折的修复率更需要读出来）。
 * 实测（本地按现场数据复现 10/31 全零、11/05 小值）：10/31 只保留「0.3%」、两根 0 值柱的
 * 标签让位；11/05 的 707/83/21 与 11.7% 全部保留（彼此不重叠，无需让位）。
 * 任何被让位的数值仍可用 axis tooltip 精确查看（视觉降级 + 交互补足）。
 */
const valueLabelLayout = { moveOverlap: 'shiftY' as const, hideOverlap: true }

const rateLineLabel = {
  show: true,
  position: 'top' as const,
  distance: 10,
  color: CHART_LABEL_WHITE,
  fontSize: 20,
  fontWeight: 500 as const,
  formatter: (params: { value?: unknown }) => formatRepairRateLabel(params.value),
}

const repairChartDateAxisLabel = {
  color: chartColors.textPrimary,
  fontSize: 20,
  fontWeight: 500 as const,
  margin: 12,
}

/** ECharts 内图例在 compact 卡片中易被裁切，改用卡片 footer 的 HTML 图例。 */
/**
 * 每张图的系列名（= 图例项），顺序与模板里的图例一致。
 *
 * 2026-11-05 用户要求：「把每日维修进出数趋势图和 24H主板及时维修率的图例做成可与图表交互的图例」。
 */
const REPAIR_CHART_SERIES_NAMES: Record<RepairChartKey, readonly string[]> = {
  daily: ['进板数', '出板数', '待修数', '修复率'],
  hourly: ['进板数', '维修数', '修复率'],
  hourly8h: ['进板数', '维修数', '修复率'],
}

/** 被图例点掉的系列名（按图表记）。重建 option 时要回填 `legend.selected`，否则数据刷新会把隐藏的系列又打开。 */
const hiddenRepairChartSeries = ref<Record<RepairChartKey, string[]>>({ daily: [], hourly: [], hourly8h: [] })

/**
 * 图例配置。
 *
 * `show: false` 只关掉 **ECharts 自带图例的绘制**，图例**组件**仍然存在 —— 这点是关键：
 * `src/plugins/echarts.ts` 里注册的 `legendFilter` 处理器会按 `legendModel.isSelected(name)` 过滤系列，
 * 而它执行的前提就是「存在图例组件」。于是我们就能用自己画的 HTML 图例（在卡片标题栏里）
 * 调 `dispatchAction({ type: 'legendToggleSelect', name })` 来控制系列显隐。
 *
 * 之所以不自己清空 `series.data`：数量轴/百分比轴的范围是本看板按**全量数据**算好后写死的，
 * 走图例过滤时系列数据不动，隐藏任一图例项都不会让坐标轴跳变。
 */
function repairMixedChartLegend(chartKey: RepairChartKey) {
  const hidden = hiddenRepairChartSeries.value[chartKey]
  const selected: Record<string, boolean> = {}
  for (const name of REPAIR_CHART_SERIES_NAMES[chartKey]) selected[name] = !hidden.includes(name)
  return { show: false, selected }
}

/** 图例交互用的图表实例入口（`BaseChart` 暴露 `getInstance`）。 */
const dailyRepairTrendChartRef = ref<unknown>(null)
const hourlyRepairRateChartRef = ref<unknown>(null)
const hourlyRepair8hChartRef = ref<unknown>(null)

interface RepairChartHandler {
  getInstance: () => RepairChartDispatchTarget | null
}

interface RepairChartDispatchTarget {
  dispatchAction: (payload: { type: string; name?: string }) => void
  /** 同尺寸重跑一整趟渲染管线（ECharts 内部 `duration: 0`，不会重放入场动画）。 */
  resize: () => void
}

function repairChartInstance(chartKey: RepairChartKey): RepairChartDispatchTarget | null {
  const target = chartKey === 'daily'
    ? dailyRepairTrendChartRef.value
    : chartKey === 'hourly' ? hourlyRepairRateChartRef.value : hourlyRepair8hChartRef.value
  if (!target || typeof target !== 'object') return null
  const handle = target as RepairChartHandler
  return typeof handle.getInstance === 'function' ? handle.getInstance() : null
}

const isRepairSeriesHidden = (chartKey: RepairChartKey, seriesName: string): boolean =>
  hiddenRepairChartSeries.value[chartKey].includes(seriesName)

/**
 * 点图例项：切换该系列的显隐。
 *
 * 1. 先更新内存里的隐藏集合（模板据此渲染「已关闭」态与 `aria-pressed`）；
 * 2. 再把 `legend.selected` 同步进已存在的 option 对象 —— **只改字段、不换对象**，
 *    这样不会触发重渲染（视觉已由 dispatchAction 完成），但下一次数据刷新重建 option 时会带上当前状态；
 * 3. 最后让图表实例执行一次 `legendToggleSelect`。
 */
function toggleRepairChartSeries(chartKey: RepairChartKey, seriesName: string): void {
  const current = hiddenRepairChartSeries.value[chartKey]
  const next = current.includes(seriesName)
    ? current.filter((name) => name !== seriesName)
    : [...current, seriesName]
  hiddenRepairChartSeries.value = { ...hiddenRepairChartSeries.value, [chartKey]: next }
  const option = readRepairChartOption(chartKey)
  if (option) option.legend = repairMixedChartLegend(chartKey)
  const chart = repairChartInstance(chartKey)
  if (!chart) return
  chart.dispatchAction({ type: 'legendToggleSelect', name: seriesName })
  /**
   * 必须再重跑一整趟渲染管线，否则被隐藏的标签会「粘住」。
   *
   * 现场现象（2026-11-05 用户截图）：只剩修复率折线时，12:00 / 17:00 / 19:00 三个低谷节点的
   * 百分比标签仍然不显示 —— 而柱值标签明明已经被图例移除了。
   *
   * 原因：`hideOverlap` 会按宿主元素面积排序后把「撞车」的标签 `.ignore = true`。
   * 图例移除系列的那一趟里，标签布局可能先于系列元素移除执行，于是低谷标签仍被（马上要被删掉的）
   * 高大柱值标签压掉；随后柱元素虽然没了，但那个 `ignore` 没人再恢复 ——
   * 也就是说「谁能让位」是按上一帧的可见标签算的，隐藏系列后需要重算一次。
   *
   * 修法是再跑一趟：同尺寸 `resize()` 会以 `animation.duration = 0` 完整重跑渲染管线，
   * `hideOverlap` 按**当前可见标签**重新判定，低谷标签就回来了（不会重放入场动画）。
   * 复现/验证：`artifacts/kbn16-repair-legend-interactive-20261105/说明.md`。
   */
  chart.resize()
}

/** 两张图的图例项定义（与 `REPAIR_CHART_SERIES_NAMES` 一一对应）。 */
const DAILY_REPAIR_LEGEND_ITEMS = [
  { name: '进板数', swatch: 'repair-chart-legend__swatch--in' },
  { name: '出板数', swatch: 'repair-chart-legend__swatch--out' },
  { name: '待修数', swatch: 'repair-chart-legend__swatch--wait' },
  { name: '修复率', swatch: 'repair-chart-legend__swatch--rate' },
] as const

const HOURLY_REPAIR_LEGEND_ITEMS = [
  { name: '进板数', swatch: 'repair-chart-legend__swatch--in' },
  { name: '维修数', swatch: 'repair-chart-legend__swatch--repair' },
  { name: '修复率', swatch: 'repair-chart-legend__swatch--rate repair-chart-legend__swatch--timely-rate' },
] as const

/** business-dark 默认 barMaxWidth=18 会压细柱子，此处显式放宽。 */
const dailyRepairBarStyle = {
  barWidth: '26%',
  barMaxWidth: 54,
  barGap: '12%',
  barCategoryGap: '14%',
} as const

const hourlyRepairBarStyle = {
  barWidth: '34%',
  barMaxWidth: 56,
  barGap: '12%',
  barCategoryGap: '14%',
} as const

type HourlyRepairTrendPayload = {
  categories?: string[]
  inbound?: number[]
  repairing?: number[]
  repairCount?: number[]
  repairRate?: number[]
  rates?: number[]
}

function createHourlyRepairRateOption(chartKey: RepairChartKey, seed?: {
  categories?: string[]
  inbound?: number[]
  repairing?: number[]
  repairRate?: number[]
}): EChartsOptionType {
  const rateColor = chartKey === 'hourly' ? chartColors.warning : chartColors.danger
  return {
    backgroundColor: 'transparent',
    animationDuration: 420,
    animationDurationUpdate: 300,
    animationEasing: 'cubicOut',
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow', shadowStyle: { color: chartRgba.accentSoft } },
      backgroundColor: chartRgba.cardBg,
      borderColor: chartRgba.cardBorder,
      textStyle: { color: chartColors.textLight, fontSize: 14 },
      formatter: (params: any) => {
        const items = Array.isArray(params) ? params : [params]
        const category = items[0]?.axisValue ?? ''
        return [
          String(category),
          ...items.map((item: any) => {
            const value = Number(item.value)
            return `${item.marker ?? ''}${item.seriesName}：${item.seriesName === '修复率' ? formatRepairRateLabel(value) : value}`
          }),
        ].join('<br/>')
      },
    },
    legend: repairMixedChartLegend(chartKey),
    grid: {
      left: '3%',
      right: '7%',
      bottom: '6%',
      top: '12%',
      containLabel: true,
    },
    xAxis: {
      type: 'category',
      data: seed?.categories ?? [],
      axisLine: { lineStyle: { color: chartRgba.axisLine } },
      axisTick: { show: false },
      axisLabel: repairChartDateAxisLabel,
    },
    yAxis: [
      {
        type: 'value',
        name: '数量',
        min: 0,
        nameTextStyle: { color: chartColors.textPrimary, fontSize: 18, align: 'right', padding: [0, 8, 0, 0] },
        axisLine: { show: false, lineStyle: { color: chartRgba.axisLine } },
        axisTick: { show: false },
        axisLabel: { color: chartColors.textPrimary, fontSize: 20 },
        splitLine: { lineStyle: { color: chartRgba.splitLine, type: 'dashed' } },
      },
      {
        type: 'value',
        name: '百分比',
        max: 300,
        nameTextStyle: { color: chartColors.textPrimary, fontSize: 18, align: 'left', padding: [0, 0, 0, 8] },
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: chartColors.textPrimary, fontSize: 20, formatter: '{value}%' },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: '进板数',
        type: 'bar',
        data: seed?.inbound ?? [],
        ...hourlyRepairBarStyle,
        itemStyle: { color: chartColors.primary, borderRadius: [3, 3, 0, 0] },
        ...verticalBarLabelFor(() => readRepairChartOption(chartKey), 0, 2),
        yAxisIndex: 0,
      },
      {
        name: '维修数',
        type: 'bar',
        data: seed?.repairing ?? [],
        ...hourlyRepairBarStyle,
        itemStyle: { color: chartColors.accent, borderRadius: [3, 3, 0, 0] },
        ...verticalBarLabelFor(() => readRepairChartOption(chartKey), 1, 2),
        yAxisIndex: 0,
      },
      {
        name: '修复率',
        type: 'line',
        data: seed?.repairRate ?? [],
        yAxisIndex: 1,
        smooth: true,
        symbol: 'circle',
        symbolSize: 7,
        showSymbol: true,
        itemStyle: { color: rateColor },
        lineStyle: { width: 3, color: rateColor },
        label: rateLineLabel,
        labelLayout: valueLabelLayout,
        emphasis: { focus: 'series', itemStyle: { borderColor: chartColors.white, borderWidth: 2 } },
      },
    ],
  }
}

function updateHourlyRepairChart(
  optionRef: { value: EChartsOptionType },
  payload: HourlyRepairTrendPayload,
): void {
  const currentSeries = optionRef.value.series as any[]
  optionRef.value = {
    ...optionRef.value,
    xAxis: {
      ...optionRef.value.xAxis,
      data: payload.categories ?? (optionRef.value.xAxis as { data?: string[] })?.data ?? [],
    },
    series: [
      {
        ...currentSeries[0],
        data: payload.inbound ?? currentSeries[0]?.data ?? [],
      },
      {
        ...currentSeries[1],
        data: payload.repairing ?? payload.repairCount ?? currentSeries[1]?.data ?? [],
      },
      {
        ...currentSeries[2],
        data: payload.repairRate ?? payload.rates ?? currentSeries[2]?.data ?? [],
      },
    ],
  }
  applyPercentAxis(optionRef.value, rateSeriesData(optionRef.value))
  applyCountAxis(optionRef.value, countValuesFromHourlyTrend(payload))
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
const apiMode = isDashboardApiMode()
const portalQuery = computed(() => buildDashboardQuery(route.query, props.previewQuery))
const dataLoadedAt = ref<string | null>(null)


const headerInfo = ref({
  workshopCode: apiMode ? '' : 'SMT贴片车间',
  attendance: 0,
  avgRepairCount: apiMode ? 0 : 48,
  totalRepairCount: 0,
  projectCode: 'ALL',
})

/**
 * 图表 option 取值器表。
 *
 * 柱值标签布局要在**渲染时**读当前序列数据与坐标轴范围（折线压着标签时要抬标签），
 * 但不能在 `shallowRef({...})` 的初始化表达式里直接引用该 ref 自身 —— TS 会把它判成
 * 自引用（TS7022/TS7024）。所以先建一张表，option 建好之后再登记取值器。
 */
type RepairChartKey = 'daily' | 'hourly' | 'hourly8h'
const repairChartOptionGetters: Partial<Record<RepairChartKey, () => EChartsOptionType | null>> = {}

function readRepairChartOption(key: RepairChartKey): EChartsOptionType | null {
  return repairChartOptionGetters[key]?.() ?? null
}

const dailyRepairTrendOption = shallowRef<EChartsOptionType>({
  backgroundColor: 'transparent',
  animationDuration: 420,
  animationDurationUpdate: 300,
  animationEasing: 'cubicOut',
  tooltip: {
    trigger: 'axis',
    axisPointer: { type: 'shadow', shadowStyle: { color: chartRgba.accentSoft } },
    backgroundColor: chartRgba.cardBg,
    borderColor: chartRgba.cardBorder,
    textStyle: { color: chartColors.textLight, fontSize: 14 },
    formatter: (params: any) => {
      const items = Array.isArray(params) ? params : [params]
      const category = items[0]?.axisValue ?? ''
      return [
        String(category),
        ...items.map((item: any) => {
          const value = Number(item.value)
          return `${item.marker ?? ''}${item.seriesName}：${item.seriesName === '修复率' ? formatRepairRateLabel(value) : value}`
        }),
      ].join('<br/>')
    },
  },
  legend: repairMixedChartLegend('daily'),
  grid: {
    left: '3%',
    right: '7%',
    bottom: '6%',
    top: '12%',
    containLabel: true,
  },
  xAxis: {
    type: 'category',
    data: [],
    axisLine: { lineStyle: { color: chartRgba.axisLine } },
    axisTick: { show: false },
    axisLabel: repairChartDateAxisLabel,
  },
  yAxis: [
    {
      type: 'value',
      name: '数量',
      min: 0,
      nameTextStyle: { color: chartColors.textPrimary, fontSize: 18, align: 'right', padding: [0, 8, 0, 0] },
      axisLine: { show: false, lineStyle: { color: chartRgba.axisLine } },
      axisTick: { show: false },
      axisLabel: { color: chartColors.textPrimary, fontSize: 20 },
      splitLine: { lineStyle: { color: chartRgba.splitLine, type: 'dashed' } },
    },
    {
      type: 'value',
      name: '百分比',
      min: 0,
      max: 120,
      nameTextStyle: { color: chartColors.textPrimary, fontSize: 18, align: 'left', padding: [0, 0, 0, 8] },
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: chartColors.textPrimary, fontSize: 20, formatter: '{value}%' },
      splitLine: { show: false },
    },
  ],
  series: [
    {
      name: '进板数',
      type: 'bar',
      data: [],
      ...dailyRepairBarStyle,
      itemStyle: { color: chartColors.primary, borderRadius: [3, 3, 0, 0] },
      ...verticalBarLabelFor(() => readRepairChartOption('daily'), 0, 3),
      yAxisIndex: 0,
    },
    {
      name: '出板数',
      type: 'bar',
      data: [],
      ...dailyRepairBarStyle,
      itemStyle: { color: chartColors.accent, borderRadius: [3, 3, 0, 0] },
      ...verticalBarLabelFor(() => readRepairChartOption('daily'), 1, 3),
      yAxisIndex: 0,
    },
    {
      name: '待修数',
      type: 'bar',
      data: [],
      ...dailyRepairBarStyle,
      itemStyle: { color: chartColors.warning, borderRadius: [3, 3, 0, 0] },
      ...verticalBarLabelFor(() => readRepairChartOption('daily'), 2, 3),
      yAxisIndex: 0,
    },
    {
      name: '修复率',
      type: 'line',
      data: [],
      yAxisIndex: 1,
      smooth: true,
      symbol: 'circle',
      symbolSize: 7,
      showSymbol: true,
      itemStyle: { color: chartColors.danger },
      lineStyle: { width: 3, color: chartColors.danger },
      label: rateLineLabel,
      labelLayout: valueLabelLayout,
      emphasis: { focus: 'series', itemStyle: { borderColor: chartColors.white, borderWidth: 2 } },
    },
  ],
})

// 三个趋势图 option 建好之后再登记取值器（见 repairChartOptionGetters 说明）。
repairChartOptionGetters.daily = () => dailyRepairTrendOption.value
repairChartOptionGetters.hourly = () => hourlyRepairRateOption.value
repairChartOptionGetters.hourly8h = () => hourlyRepair8hOption.value

const kpiMonitorData = ref(apiMode ? [] : [
  { employeeId: 'ALL', repairer: '维修员', inputCount: 2302, outputCount: 2217, stationMip: 112, repairCount: 101, repairRate: '5%', kpi: 100 },
  { employeeId: '25152060', repairer: '江广湖', inputCount: 500, outputCount: 499, stationMip: 1, repairCount: 18, repairRate: '4%', kpi: 100 },
  { employeeId: '24047629', repairer: '张汉方', inputCount: 411, outputCount: 409, stationMip: 9, repairCount: 9, repairRate: '2%', kpi: 100 },
  { employeeId: '21323969', repairer: '薛选科', inputCount: 361, outputCount: 327, stationMip: 40, repairCount: 19, repairRate: '5%', kpi: 100 },
  { employeeId: '21318736', repairer: '何长春', inputCount: 343, outputCount: 313, stationMip: 37, repairCount: 24, repairRate: '7%', kpi: 98 },
  { employeeId: '23396020', repairer: '杨双全', inputCount: 238, outputCount: 222, stationMip: 16, repairCount: 12, repairRate: '5%', kpi: 100 },
  { employeeId: '23310143', repairer: '肖体政', inputCount: 230, outputCount: 230, stationMip: 0, repairCount: 15, repairRate: '7%', kpi: 98 },
  { employeeId: '24014702', repairer: '黄东', inputCount: 219, outputCount: 217, stationMip: 9, repairCount: 4, repairRate: '2%', kpi: 100 },
])

const hourlyRepairRateOption = shallowRef<EChartsOptionType>(createHourlyRepairRateOption('hourly'))
const hourlyRepair8hOption = shallowRef<EChartsOptionType>(createHourlyRepairRateOption(
  'hourly8h',
  apiMode
    ? { categories: mainboardRepairLatest8hDayLabels() }
    : {
        categories: mainboardRepairLatest8hDayLabels(),
        inbound: [58, 210, 280, 410, 295, 198, 302, 118],
        repairing: [52, 198, 260, 390, 270, 180, 280, 96],
        repairRate: [89.7, 94.3, 92.9, 95.1, 91.5, 90.9, 92.7, 81.4],
      },
))

const timeProjectDistribution = ref(apiMode ? [] : [
  { projectName: 'ALL', totalCount: 113, time0_12h: 96, time12_24h: 1, time1_3d: 3, time3_7d: 5, time7dPlus: 8 },
  { projectName: 'M153', totalCount: 62, time0_12h: 54, time12_24h: 1, time1_3d: 1, time3_7d: 2, time7dPlus: 4 },
  { projectName: 'M163', totalCount: 13, time0_12h: 13, time12_24h: 0, time1_3d: 0, time3_7d: 0, time7dPlus: 0 },
  { projectName: 'P754', totalCount: 11, time0_12h: 5, time12_24h: 0, time1_3d: 2, time3_7d: 1, time7dPlus: 3 },
  { projectName: 'B994', totalCount: 9, time0_12h: 8, time12_24h: 0, time1_3d: 0, time3_7d: 0, time7dPlus: 1 },
  { projectName: 'M164', totalCount: 7, time0_12h: 7, time12_24h: 0, time1_3d: 0, time3_7d: 0, time7dPlus: 0 },
  { projectName: 'M187', totalCount: 7, time0_12h: 7, time12_24h: 0, time1_3d: 0, time3_7d: 0, time7dPlus: 0 },
  { projectName: 'M852', totalCount: 3, time0_12h: 2, time12_24h: 0, time1_3d: 0, time3_7d: 1, time7dPlus: 0 },
])

// 处理WebSocket数据更新
const handleDataUpdate = (data: any) => {
  // 更新头部信息
  if (data.headerInfo) {
    headerInfo.value = data.headerInfo
  }

  // 更新每日维修进出趋势
  if (data.dailyRepairTrend) {
    const currentSeries = dailyRepairTrendOption.value.series as any[]
    dailyRepairTrendOption.value = {
      ...dailyRepairTrendOption.value,
      xAxis: {
        ...dailyRepairTrendOption.value.xAxis,
        data: data.dailyRepairTrend.categories,
      },
      series: [
        {
          ...currentSeries[0],
          data: data.dailyRepairTrend.inbound,
        },
        {
          ...currentSeries[1],
          data: data.dailyRepairTrend.outbound,
        },
        {
          ...currentSeries[2],
          data: data.dailyRepairTrend.waiting ?? currentSeries[2]?.data ?? [],
        },
        {
          ...currentSeries[3],
          data: data.dailyRepairTrend.repairRate ?? currentSeries[3]?.data ?? [],
        },
      ],
    }
  }

  // 更新KPI数据监控
  if (data.kpiMonitor) {
    kpiMonitorData.value = data.kpiMonitor
  }

  // 更新24小时及时维修率趋势
  if (data.hourlyRepairRate) {
    updateHourlyRepairChart(hourlyRepairRateOption, data.hourlyRepairRate)
  }

  // 更新8小时及时维修率趋势（南昌基地）
  if (data.hourlyRepair8h) {
    updateHourlyRepairChart(hourlyRepair8hOption, data.hourlyRepair8h)
  }

  // 更新时效项目分布
  if (data.timeProjectDistribution) {
    timeProjectDistribution.value = data.timeProjectDistribution
  }
  if (data.dailyRepairTrend) {
    applyPercentAxis(dailyRepairTrendOption.value, rateSeriesData(dailyRepairTrendOption.value))
    applyCountAxis(dailyRepairTrendOption.value, countValuesFromDailyTrend(data.dailyRepairTrend))
  }
  if (data.hourlyRepairRate) {
    applyPercentAxis(hourlyRepairRateOption.value, rateSeriesData(hourlyRepairRateOption.value))
    applyCountAxis(hourlyRepairRateOption.value, countValuesFromHourlyTrend(data.hourlyRepairRate))
  }
  if (data.hourlyRepair8h) {
    applyPercentAxis(hourlyRepair8hOption.value, rateSeriesData(hourlyRepair8hOption.value))
    applyCountAxis(hourlyRepair8hOption.value, countValuesFromHourlyTrend(data.hourlyRepair8h))
  }
  applyDashboardSourceUpdatedAt(
    dataLoadedAt,
    typeof data?.sourceUpdatedAt === 'string' ? data.sourceUpdatedAt : undefined,
  )
}

function rateSeriesData(option: EChartsOptionType): number[] {
  const series = option.series
  if (!Array.isArray(series)) return []
  const rate = series.find((item) => item && typeof item === 'object' && (item as { name?: string }).name === '修复率') as
    | { data?: unknown[] }
    | undefined
  return Array.isArray(rate?.data) ? rate.data.map((value) => Number(value)) : []
}

function countSeriesData(option: EChartsOptionType): number[] {
  const series = option.series
  if (!Array.isArray(series)) return []
  return series
    .filter((item) => item && typeof item === 'object' && (item as { type?: string }).type === 'bar')
    .flatMap((item) => {
      const data = (item as { data?: unknown[] }).data
      return Array.isArray(data) ? data.map((value) => Number(value)) : []
    })
    .filter((value) => Number.isFinite(value))
}

function countValuesFromDailyTrend(trend: {
  inbound?: number[]
  outbound?: number[]
  waiting?: number[]
}): number[] {
  return [...(trend.inbound ?? []), ...(trend.outbound ?? []), ...(trend.waiting ?? [])]
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value))
}

function countValuesFromHourlyTrend(trend: {
  inbound?: number[]
  repairing?: number[]
  repairCount?: number[]
}): number[] {
  return [...(trend.inbound ?? []), ...(trend.repairing ?? trend.repairCount ?? [])]
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value))
}

function applySnapshot(data: MainboardRepairViewModel): void {
  handleDataUpdate({
    headerInfo: data.headerInfo,
    dailyRepairTrend: data.dailyTrend,
    kpiMonitor: data.kpiMonitor,
    hourlyRepairRate: data.hourlyRepair,
    hourlyRepair8h: data.hourlyRepair8h ?? undefined,
    timeProjectDistribution: data.wipRows,
  })
  applyPercentAxis(dailyRepairTrendOption.value, data.dailyTrend.repairRate)
  applyPercentAxis(hourlyRepairRateOption.value, data.hourlyRepair.repairRate)
  if (data.hourlyRepair8h) {
    applyPercentAxis(hourlyRepair8hOption.value, data.hourlyRepair8h.repairRate)
  }
  applyCountAxis(dailyRepairTrendOption.value, countValuesFromDailyTrend(data.dailyTrend))
  applyCountAxis(hourlyRepairRateOption.value, countValuesFromHourlyTrend(data.hourlyRepair))
  if (data.hourlyRepair8h) {
    applyCountAxis(hourlyRepair8hOption.value, countValuesFromHourlyTrend(data.hourlyRepair8h))
  }
}

applyPercentAxis(dailyRepairTrendOption.value, rateSeriesData(dailyRepairTrendOption.value))
applyPercentAxis(hourlyRepairRateOption.value, rateSeriesData(hourlyRepairRateOption.value))
applyPercentAxis(hourlyRepair8hOption.value, rateSeriesData(hourlyRepair8hOption.value))
applyCountAxis(dailyRepairTrendOption.value, countSeriesData(dailyRepairTrendOption.value))
applyCountAxis(hourlyRepairRateOption.value, countSeriesData(hourlyRepairRateOption.value))
applyCountAxis(hourlyRepair8hOption.value, countSeriesData(hourlyRepair8hOption.value))

const isNanchangBase = computed(() => {
  const base = String(portalQuery.value.base ?? '').trim()
  return base === '南昌' || base.includes('南昌')
})

const selectedProjectCode = computed(() => {
  const value = String(portalQuery.value.project ?? portalQuery.value.projectCode ?? '').trim()
  return isMainboardRepairAllProject(value) ? '' : value
})

const displayedHeaderInfo = computed(() => {
  if (!selectedProjectCode.value) return headerInfo.value
  return { ...headerInfo.value, projectCode: selectedProjectCode.value }
})

function projectRowMatches(projectName: string, selected: string): boolean {
  const name = projectName.trim()
  if (!name || name === 'ALL' || name === '全部') return false
  const raw = name.includes('(') ? name.slice(0, name.indexOf('(')).trim() : name
  return name === selected || raw === selected || name.includes(selected) || selected.includes(raw)
}

const displayedWipRows = computed(() => {
  const selected = selectedProjectCode.value
  const rows = timeProjectDistribution.value
  if (!selected) return rows
  const matched = rows.filter((row) => projectRowMatches(String(row.projectName ?? ''), selected))
  if (matched.length === 0) return rows
  const totals = matched.reduce(
    (acc, row) => ({
      totalCount: acc.totalCount + Number(row.totalCount || 0),
      time0_12h: acc.time0_12h + Number(row.time0_12h || 0),
      time12_24h: acc.time12_24h + Number(row.time12_24h || 0),
      time1_3d: acc.time1_3d + Number(row.time1_3d || 0),
      time3_7d: acc.time3_7d + Number(row.time3_7d || 0),
      time7dPlus: acc.time7dPlus + Number(row.time7dPlus || 0),
    }),
    { totalCount: 0, time0_12h: 0, time12_24h: 0, time1_3d: 0, time3_7d: 0, time7dPlus: 0 },
  )
  return [{ projectName: 'ALL', ...totals }, ...matched]
})

function refreshRepairTablesLayout() {
  nextTick(() => {
    refreshKpiTableLayout()
    refreshWipTableLayout()
  })
}

watch([kpiMonitorData, displayedWipRows], refreshRepairTablesLayout, { deep: true })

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
    return fetchMotherboardRepairSnapshot({ ...portalQuery.value, routeId }, refreshOptions)
  },
  {
    enabled: apiMode,
    getSourceUpdatedAt: (data) => data.sourceUpdatedAt,
    scopeKey: () => JSON.stringify(normalizeDashboardSnapshotQuery(portalQuery.value)),
  },
)
const apiDisplay = useDashboardSnapshotDisplay(apiSnapshot, {
  enabled: apiMode,
  hasRows: () => (apiSnapshot.data.value?.kpiMonitor.length ?? 0) > 0
    || (apiSnapshot.data.value?.dailyTrend.categories.length ?? 0) > 0
    || (apiSnapshot.data.value?.wipRows.length ?? 0) > 0,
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
  applySnapshot(data)
  refreshRepairTablesLayout()
})

onMounted(() => {
  refreshRepairTablesLayout()
  window.setTimeout(refreshRepairTablesLayout, 250)

  if (apiMode) {
    const factoryCode = resolveMainboardRepairFactoryCode(portalQuery.value)
    if (factoryCode) {
      void fetchMainboardRepairWorkshops(factoryCode).catch(() => undefined)
    }
    return
  }

  globalWSManager.subscribe('dashboard:motherboard_repair:data', handleDataUpdate)
  globalWSManager.send({
    type: 'subscribe',
    subscriptionKeys: ['dashboard:motherboard_repair:data'],
  })
})

onUnmounted(() => {
  globalWSManager.unsubscribe('dashboard:motherboard_repair:data', handleDataUpdate)
})
</script>

<template>
  <div class="tech-dashboard dashboard-bg" data-ui-version="industrial-v2" data-dashboard-kind="motherboard-repair">
    <div class="dashboard-container">
      <TechHeader height="70px" tech-title="SMT主板维修看板" reference-contract>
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
        @retry="apiDisplay.retryLoading" @cancel="apiDisplay.cancelLoading" @close="apiDisplay.closeLoading"
      />

      <div class="info-section" data-surface="overview">
        <DashboardMetricCell label="车间编号" :value="displayedHeaderInfo.workshopCode" align="center">
          <template #leading><IndustrialIcon name="factory" :size="20" decorative /></template>
        </DashboardMetricCell>
        <DashboardMetricCell label="出勤人数" :value="displayedHeaderInfo.attendance" unit="人" align="center" />
        <DashboardMetricCell label="人均维修数" :value="displayedHeaderInfo.avgRepairCount" unit="pcs" align="center" />
        <DashboardMetricCell label="预计总维修数" :value="displayedHeaderInfo.totalRepairCount" unit="pcs" align="center" />
        <DashboardMetricCell label="项目号" :value="displayedHeaderInfo.projectCode" align="center" />
      </div>

      <div class="main-content" data-dashboard-visual="operations-v2">
        <div class="chart-grid" :class="{ 'is-nanchang-base': isNanchangBase }">
          <div class="chart-grid__charts">
            <div class="section-card tech-card" data-surface="analysis" data-visual-region="motherboard-repair-daily-trend">
              <DashboardChartFrame class="repair-chart-frame" title="每日维修进出数趋势图" compact>
                <template #icon><IndustrialIcon name="trend" :size="18" decorative /></template>
                <template #legend>
                  <div class="repair-chart-legend" role="group" aria-label="每日维修进出数趋势图图例（点击可显示/隐藏系列）">
                    <button
                      v-for="item in DAILY_REPAIR_LEGEND_ITEMS"
                      :key="item.name"
                      type="button"
                      class="repair-chart-legend__item"
                      :class="{ 'is-off': isRepairSeriesHidden('daily', item.name) }"
                      :aria-pressed="!isRepairSeriesHidden('daily', item.name)"
                      :title="`${isRepairSeriesHidden('daily', item.name) ? '显示' : '隐藏'}「${item.name}」`"
                      @click="toggleRepairChartSeries('daily', item.name)"
                    >
                      <i class="repair-chart-legend__swatch" :class="item.swatch" />{{ item.name }}
                    </button>
                  </div>
                </template>
                <BaseChart
                  ref="dailyRepairTrendChartRef"
                  visual-preset="business-dark"
                  :option="dailyRepairTrendOption"
                  :style="{ width: '100%', height: '100%' }"
                />
                <template #footer>
                  <small class="chart-data-note">注：今日数据及时刷新，昨日及之前的数据均为锁定</small>
                </template>
              </DashboardChartFrame>
            </div>

            <div class="section-card tech-card" data-surface="analysis" data-visual-region="motherboard-repair-24h-trend">
              <DashboardChartFrame class="repair-chart-frame" title="24H主板及时维修率" compact>
                <template #icon><IndustrialIcon name="activity" :size="18" decorative /></template>
                <template #legend>
                  <div class="repair-chart-legend" role="group" aria-label="24H主板及时维修率图例（点击可显示/隐藏系列）">
                    <button
                      v-for="item in HOURLY_REPAIR_LEGEND_ITEMS"
                      :key="item.name"
                      type="button"
                      class="repair-chart-legend__item"
                      :class="{ 'is-off': isRepairSeriesHidden('hourly', item.name) }"
                      :aria-pressed="!isRepairSeriesHidden('hourly', item.name)"
                      :title="`${isRepairSeriesHidden('hourly', item.name) ? '显示' : '隐藏'}「${item.name}」`"
                      @click="toggleRepairChartSeries('hourly', item.name)"
                    >
                      <i class="repair-chart-legend__swatch" :class="item.swatch" />{{ item.name }}
                    </button>
                  </div>
                </template>
                <BaseChart
                  ref="hourlyRepairRateChartRef"
                  visual-preset="business-dark"
                  :option="hourlyRepairRateOption"
                  :style="{ width: '100%', height: '100%' }"
                />
                <template #footer>
                  <small class="chart-data-note">注：今日数据及时刷新，昨日及之前的数据均为锁定</small>
                </template>
              </DashboardChartFrame>
            </div>

            <div v-if="isNanchangBase" class="section-card tech-card" data-surface="analysis" data-visual-region="motherboard-repair-8h-trend">
              <DashboardChartFrame class="repair-chart-frame" title="8H主板及时维修率" compact>
                <template #icon><IndustrialIcon name="activity" :size="18" decorative /></template>
                <template #legend>
                  <div class="repair-chart-legend" aria-label="8H主板及时维修率图例">
                    <span><i class="repair-chart-legend__swatch repair-chart-legend__swatch--in" />进板数</span>
                    <span><i class="repair-chart-legend__swatch repair-chart-legend__swatch--repair" />维修数</span>
                    <span><i class="repair-chart-legend__swatch repair-chart-legend__swatch--rate" />修复率</span>
                  </div>
                </template>
                <BaseChart
                  ref="hourlyRepair8hChartRef"
                  visual-preset="business-dark"
                  :option="hourlyRepair8hOption"
                  :style="{ width: '100%', height: '100%' }"
                />
                <template #footer>
                  <small class="chart-data-note">注：今日数据及时刷新，昨日及之前的数据均为锁定</small>
                </template>
              </DashboardChartFrame>
            </div>
          </div>

          <div class="chart-grid__tables">
            <div class="section-card tech-card" data-surface="table" data-visual-region="motherboard-repair-kpi-table">
              <div class="section-title">
                <IndustrialIcon name="report" :size="20" decorative /><span>KPI数据监控</span>
              </div>
              <div
                ref="kpiTableWrapRef"
                class="table-wrap"
                :data-fixed-body-rows="MOTHERBOARD_REPAIR_TABLE_BODY_ROWS"
                data-visual-scroll-container="motherboard-repair-kpi-table-scroll"
              >
                <table class="tech-table tech-table--sticky-head">
                  <thead>
                    <tr>
                      <th>工号</th>
                      <th>维修员</th>
                      <th>进板数</th>
                      <th>出板数</th>
                      <th>工站MIP</th>
                      <th>返修数</th>
                      <th>返修率</th>
                      <th>KPI</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="item in kpiMonitorData" :key="item.employeeId">
                      <td>{{ item.employeeId }}</td>
                      <td>{{ item.repairer }}</td>
                      <td>{{ item.inputCount }}</td>
                      <td>{{ item.outputCount }}</td>
                      <td>{{ item.stationMip }}</td>
                      <td>{{ item.repairCount }}</td>
                      <td>{{ item.repairRate }}</td>
                      <td>{{ item.kpi }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div class="section-card tech-card" data-surface="table" data-visual-region="motherboard-repair-wip-table">
              <div class="section-title">
                <IndustrialIcon name="schedule" :size="20" decorative /><span>BY项目WIP分布</span>
              </div>
              <div
                ref="wipTableWrapRef"
                class="table-wrap"
                :data-fixed-body-rows="MOTHERBOARD_REPAIR_TABLE_BODY_ROWS"
                data-visual-scroll-container="motherboard-repair-wip-table-scroll"
              >
                <table class="tech-table tech-table--sticky-head">
                  <thead>
                    <tr>
                      <th>项目</th>
                      <th>总数量</th>
                      <th>0-12H</th>
                      <th>12-24H</th>
                      <th>1-3天</th>
                      <th>3-7天</th>
                      <th>7天以上</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="item in displayedWipRows" :key="item.projectName">
                      <td>{{ item.projectName }}</td>
                      <td>{{ item.totalCount }}</td>
                      <td>{{ item.time0_12h }}</td>
                      <td>{{ item.time12_24h }}</td>
                      <td>{{ item.time1_3d }}</td>
                      <td>{{ item.time3_7d }}</td>
                      <td>{{ item.time7dPlus }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tech-dashboard {
  --dash-font-title: 40px;
  --dash-font-header: 24px;
  --dash-font-panel: 24px;
  --dash-font-table: 24px;
  --repair-table-header-bg: #c77b82;
  --repair-table-summary-bg: #0088c7;
  --dash-font-body: 18px;
  --dash-table-row-h: 36px;
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  font-size: var(--dash-font-body);
}

.tech-dashboard :deep(.tech-title) {
  font-size: var(--dash-font-title) !important;
}

:global([data-ui-version='industrial-v2'] .tech-dashboard .tech-title) {
  font-size: var(--dash-font-title) !important;
}

.dashboard-container {
  width: 100%;
  height: 100%;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  box-sizing: border-box;
}

.tech-title {
  flex: 2;
  margin: 0;
  text-align: center;
  font-size: var(--dash-font-title);
  letter-spacing: 0.04em;
}

.current-time {
  font-size: 16px;
  color: var(--accent-cyan);
  font-weight: 500;
}

:deep(.header-right-actions) {
  flex-shrink: 0;
}

:deep(.header-time__date),
:deep(.header-time__load) {
  overflow: visible;
  text-overflow: clip;
}

:global(html [data-dashboard-kind='motherboard-repair'] .tech-header-wrapper .header-right) {
  color: #d4e3f2;
  font-size: var(--dash-font-header);
  line-height: 1.35;
  overflow: visible;
}

.info-section {
  flex: 0 0 50px;
  display: flex;
  justify-content: center;
  align-items: center;
}

.info-text {
  display: flex;
  align-items: center;
  gap: 20px;
  font-size: 15px;
  color: var(--text-secondary);
}

.info-item {
  white-space: nowrap;
}

.info-divider {
  color: var(--border-color);
}

.main-content {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.chart-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  grid-template-rows: minmax(0, 1fr);
  gap: 12px;
  height: 100%;
  min-height: 0;
}

.chart-grid__charts,
.chart-grid__tables {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  gap: 12px;
}

.chart-grid__charts > .section-card,
.chart-grid__tables > .section-card {
  flex: 1 1 0;
  min-height: 0;
}

.section-card {
  padding: 12px;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  min-height: 0;
  background: var(--card-bg-solid) !important;
  border: 1px solid var(--border-color);
  box-shadow: var(--shadow-card);
  transition: all 0.3s ease;
}

.section-card:hover {
  border-color: var(--border-hover);
  box-shadow: var(--shadow-card-hover);
}

:deep(.tech-card) {
  background: var(--card-bg) !important;
  border: 1px solid var(--border-color);
  box-shadow: var(--shadow-card);
  cursor: pointer;
}

.section-title {
  flex: 0 0 auto;
  font-size: 24px !important;
  font-weight: 700;
  color: var(--text-primary);
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border-color);
  margin-bottom: 8px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.section-title::before {
  content: '';
  display: block;
  width: 3px;
  height: 14px;
  background: linear-gradient(180deg, var(--accent-cyan), var(--accent-blue));
  border-radius: 2px;
}

.chart-container {
  flex: 1;
  min-height: 0;
}

.tech-table {
  flex: 1;
  font-size: var(--dash-font-table);
}

.tech-table th,
.tech-table td {
  padding: 6px 4px;
}

.tech-table::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

.tech-table::-webkit-scrollbar-track {
  background: rgba(3, 20, 43, 0.72);
  border-radius: 3px;
}

.tech-table::-webkit-scrollbar-thumb {
  background: rgba(8, 125, 240, 0.48);
  border-radius: 3px;
}

.tech-table::-webkit-scrollbar-thumb:hover {
  background: rgba(0, 216, 243, 0.58);
}

/* 页面组A视觉护栏：保持固定画布，同时避免窄屏内容被挤压或裁切。 */
.dashboard-container,
.main-content,
.chart-grid,
.section-card,
.chart-container {
  min-width: 0;
}

.info-section {
  max-width: 100%;
  min-width: 0;
  overflow: hidden;
}

.info-text {
  max-width: 100%;
  min-width: 0;
  flex-wrap: wrap;
  justify-content: center;
  row-gap: 6px;
}

.info-item,
.section-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.section-title {
  white-space: nowrap;
}

.chart-container {
  min-height: 140px;
}

.tech-table th,
.tech-table td {
  white-space: nowrap;
}

/* Industrial v2: calm the legacy card grid while preserving the four-panel information architecture. */
.dashboard-container {
  padding: 8px;
  gap: 8px;
}

.info-section {
  flex: 0 0 56px;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 1px;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--refresh-line);
  border-radius: var(--refresh-radius);
  background: rgba(0, 216, 243, 0.08);
}

.info-section :deep(.dashboard-metric-cell) {
  min-height: 56px;
  padding: 8px 12px;
  background: rgba(2, 13, 30, 0.96);
  justify-content: center;
  color: #fff;
}

.info-section :deep(.dashboard-metric-cell__content) {
  flex-wrap: nowrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.info-section :deep(.dashboard-metric-cell__label) {
  flex: 0 0 auto;
  font-size: 20px;
  font-weight: 500;
  color: #fff;
}

.info-section :deep(.dashboard-metric-cell__metric),
.info-section :deep(.dashboard-metric-cell__metric strong),
.info-section :deep(.dashboard-metric-cell__unit),
.info-section :deep(.dashboard-metric-cell__leading) {
  color: #fff;
}

.info-section :deep(.dashboard-metric-cell__metric strong) {
  font-size: 26px;
  font-weight: 700;
}

.info-section :deep(.dashboard-metric-cell__unit) {
  font-size: 20px;
  font-weight: 500;
}

.info-section :deep(.dashboard-metric-cell__leading) {
  margin-right: 2px;
}

.info-text {
  width: 100%;
  justify-content: space-between;
  gap: 14px;
  color: var(--refresh-copy);
  font-size: 12px;
}

.info-divider {
  color: var(--refresh-line-strong);
  opacity: 0.65;
}

.chart-grid {
  gap: 8px;
}

.section-card {
  padding: 0 14px 12px;
  border-radius: var(--refresh-radius);
  background: var(--ui-surface-2) !important;
  border-color: var(--ui-card-border);
  box-shadow: var(--ui-panel-shadow);
}

:deep(.tech-card) {
  cursor: default;
}

.section-title {
  min-height: 46px;
  margin-bottom: 8px;
  padding: 0;
  border-bottom-color: rgba(18, 92, 141, 0.42);
  color: var(--text-primary);
  font-size: 24px !important;
  letter-spacing: 0.04em;
  line-height: 1.2;
}

.section-title::before {
  width: 5px;
  height: 15px;
  background: var(--accent-cyan);
  box-shadow: 0 0 8px rgba(0, 216, 243, 0.24);
}

.chart-container {
  padding: 2px 0 4px;
}

:deep(.repair-chart-frame .dashboard-chart-frame__caption) {
  align-items: center;
  min-height: 44px;
  padding-top: 6px;
  padding-bottom: 6px;
  box-sizing: border-box;
}

:deep(.repair-chart-frame .dashboard-chart-frame__identity) {
  align-items: center;
  align-self: stretch;
  min-height: 28px;
}

:deep(.repair-chart-frame .dashboard-chart-frame__icon) {
  align-self: center;
  flex: 0 0 18px;
  width: 18px;
  height: 18px;
}

:deep(.repair-chart-frame .dashboard-chart-frame__icon svg) {
  width: 18px;
  height: 18px;
}

:deep(.repair-chart-frame .dashboard-chart-frame__heading) {
  display: flex;
  align-items: center;
  align-self: center;
  min-height: 28px;
}

:deep(.repair-chart-frame .dashboard-chart-frame__title) {
  display: block;
  font-size: 26px;
  line-height: 30px;
  padding: 0;
  margin: 0;
}

:deep(.repair-chart-frame .dashboard-chart-frame__legend) {
  justify-content: center;
  width: 100%;
  padding-top: 0;
  padding-bottom: 2px;
}

:deep(.repair-chart-frame .dashboard-chart-frame__body) {
  padding-top: 4px;
}

:deep(.repair-chart-frame .dashboard-chart-frame__footer) {
  padding-top: 3px;
  border-top: 0;
  color: var(--refresh-muted);
  font-size: 14px;
  line-height: 1.25;
}

.repair-chart-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 10px 16px;
  width: 100%;
  color: var(--text-primary);
  font-size: 20px;
  line-height: 26px;
}

.repair-chart-legend span,
.repair-chart-legend__item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}

/* 2026-11-05：图例改成可点按钮（点一下隐藏/显示对应系列）。
   button 走一遍重置，外观与原来的 span 完全一致：没有背景、边框、内边距，字体继承。 */
.repair-chart-legend__item {
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  line-height: inherit;
  cursor: pointer;
  transition: color 120ms ease, opacity 120ms ease;
}

/* 关闭态：文字与色块一起压暗，一眼能看出这条系列被点掉了（色块同时去色）。 */
.repair-chart-legend__item.is-off {
  color: var(--refresh-muted);
}

.repair-chart-legend__item.is-off .repair-chart-legend__swatch {
  opacity: 0.35;
  filter: grayscale(1);
}

.repair-chart-legend__item:hover {
  color: #ffffff;
}

/* 只给键盘焦点画框：鼠标点完不留下焦点框（`-webkit-focus-ring-color` 在旧内核上不生效也无副作用）。 */
.repair-chart-legend__item:focus-visible {
  outline: 2px solid rgba(255, 255, 255, 0.65);
  outline-offset: 2px;
}

.repair-chart-legend__swatch {
  display: inline-block;
  flex: 0 0 auto;
  width: 18px;
  height: 10px;
  border-radius: 2px;
}

.repair-chart-legend__swatch--in {
  background: #117cff;
}

.repair-chart-legend__swatch--out,
.repair-chart-legend__swatch--repair {
  background: #02d7e9;
}

.repair-chart-legend__swatch--wait {
  background: #ffb21a;
}

.repair-chart-legend__swatch--rate {
  width: 18px;
  height: 0;
  border-radius: 0;
  border-top: 3px solid #ff4236;
  background: transparent;
}

.repair-chart-legend__swatch--timely-rate {
  border-top-color: #ffb21a;
}

.chart-data-note {
  white-space: nowrap;
}

.tech-table th,
.tech-table td {
  height: 30px;
  padding: 0 10px;
  border-bottom-color: rgba(18, 92, 141, 0.36);
}

.main-content[data-dashboard-visual='operations-v2'] .tech-table--sticky-head th,
.main-content[data-dashboard-visual='operations-v2'] .tech-table--sticky-head td {
  height: var(--repair-table-row-height, var(--dash-table-row-h));
  padding: 0 10px;
}

.main-content[data-dashboard-visual='operations-v2'] .tech-table--sticky-head th {
  font-size: var(--dash-font-table);
}

.main-content[data-dashboard-visual='operations-v2'] .tech-table--sticky-head td {
  font-size: var(--dash-font-table);
}

.tech-table th {
  color: var(--refresh-muted);
  font-size: var(--dash-font-table);
  letter-spacing: 0.02em;
}

.tech-table tbody tr:nth-child(even) td {
  background: rgba(5, 31, 63, 0.42);
}

.tech-table tbody tr:hover td {
  background: rgba(0, 216, 243, 0.07);
}

.main-content[data-dashboard-visual='operations-v2'] {
  overflow: hidden;
}

.section-card {
  cursor: default;
}

.section-card:hover {
  border-color: var(--ui-card-border);
  box-shadow: var(--ui-panel-shadow);
}

.section-title {
  min-height: 46px;
  padding: 0;
}

.section-title::before {
  display: none;
}

.section-title :deep(svg) {
  color: var(--accent-cyan);
}

.table-wrap {
  flex: 0 0 auto;
  min-width: 0;
  min-height: 0;
  overflow: auto;
}

.tech-table {
  width: 100%;
  border-collapse: collapse;
}

.section-card[data-surface='table'] {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.section-card[data-surface='table'] .table-wrap {
  flex: 0 0 auto;
  min-height: 0;
}

.section-card[data-surface='table'] :is(.table-wrap, .tech-table) {
  background: transparent !important;
}

</style>
