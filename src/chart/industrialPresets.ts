import type { EChartsOption } from 'echarts'
import { chartColors, chartRgba, lineChartPalette } from '@/config/chartColors'
import {
  createDashboardEmptyGraphic,
  createDashboardGrid,
  createDashboardTooltip,
  createHorizontalGradient,
  createLinearGradient,
  createPersonnelGaugeOption as createThemePersonnelGaugeOption,
  createValueXAxis,
  dashboardTheme,
  type DashboardTheme,
} from '@/chart/dashboardTheme'

export type IndustrialStatus = 'normal' | 'success' | 'warning' | 'danger' | 'empty'

export interface TargetActualDatum {
  name: string
  target: number
  actual: number
}

export interface TargetActualOptionConfig {
  unit?: string
  max?: number
  targetName?: string
  actualName?: string
  /** 默认沿用线体看板的蓝青数据层；仅在确有状态排序需求时显式设为 status。 */
  palette?: 'line' | 'status'
  emptyText?: string
}

export interface StatusDistributionDatum {
  name: string
  value: number
  status: IndustrialStatus
}

export interface StatusDistributionOptionConfig {
  centerLabel?: string
  showTotal?: boolean
  emptyText?: string
}

export interface RankingBarDatum {
  name: string
  value: number
  status?: IndustrialStatus
}

export interface RankingBarOptionConfig {
  name?: string
  unit?: string
  sort?: 'asc' | 'desc' | 'none'
  maxItems?: number
  labelWidth?: number
  palette?: 'line' | 'status' | 'repair'
  emptyText?: string
}

export interface MaintenanceAgingDatum {
  name: string
  remaining: number
  dueSoon: number
  overdue: number
}

export interface MaintenanceAgingOptionConfig {
  remainingName?: string
  dueSoonName?: string
  overdueName?: string
  labelWidth?: number
  emptyText?: string
}

export interface CompactSparklineData {
  values: readonly number[]
  categories?: readonly string[]
}

export type CompactSparklineTone = 'primary' | 'accent' | 'success' | 'warning' | 'danger'

export interface CompactSparklineOptionConfig {
  name?: string
  tone?: CompactSparklineTone
  smooth?: boolean
  showArea?: boolean
  showTooltip?: boolean
  emptyText?: string
}

export interface IndustrialPersonnelGaugeOptionConfig {
  min?: number
  max?: number
  name?: string
  unit?: string
  showName?: boolean
  emptyText?: string
  theme?: DashboardTheme
}

type PlainRecord = Record<string, unknown>

const FONT_FAMILY = "'Microsoft YaHei', 'PingFang SC', sans-serif"

const isPlainRecord = (value: unknown): value is PlainRecord =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const toFiniteNumber = (value: unknown): number => {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : 0
}

const toNonNegativeNumber = (value: unknown): number => Math.max(0, toFiniteNumber(value))

const toText = (value: unknown, fallback: string): string => {
  const text = String(value ?? '').trim()
  return text || fallback
}

const truncateText = (value: unknown, maxLength: number, fallback: string): string => {
  const text = toText(value, fallback)
  return text.length > maxLength ? `${text.slice(0, Math.max(1, maxLength - 1))}…` : text
}

const createBaseOption = (): EChartsOption => ({
  backgroundColor: 'transparent',
  animation: true,
  animationDuration: 320,
  animationDurationUpdate: 260,
  animationEasing: 'cubicOut',
  animationEasingUpdate: 'cubicOut',
  textStyle: {
    color: chartColors.textLight,
    fontFamily: FONT_FAMILY,
    fontSize: 12,
  },
})

const createContainedTooltip = (trigger: 'axis' | 'item', show = true): EChartsOption['tooltip'] => {
  const baseTooltip = createDashboardTooltip(undefined, trigger)
  const tooltipRecord = isPlainRecord(baseTooltip) ? baseTooltip : {}

  return {
    ...tooltipRecord,
    show,
    confine: true,
    appendToBody: false,
    transitionDuration: 0,
  } as EChartsOption['tooltip']
}

const createScrollableLegend = (position: 'top' | 'bottom'): EChartsOption['legend'] =>
  ({
    type: 'scroll',
    left: 'center',
    right: 12,
    [position]: 0,
    itemWidth: 12,
    itemHeight: 7,
    itemGap: 14,
    pageButtonGap: 6,
    pageButtonItemGap: 3,
    pageIconSize: 9,
    pageIconColor: chartColors.primaryLight,
    pageIconInactiveColor: chartColors.textMuted,
    pageTextStyle: {
      color: chartColors.textMuted,
      fontFamily: FONT_FAMILY,
      fontSize: 10,
    },
    textStyle: {
      color: chartColors.textSecondary,
      fontFamily: FONT_FAMILY,
      fontSize: 11,
      width: 104,
      overflow: 'truncate',
      ellipsis: '…',
    },
  }) as EChartsOption['legend']

const createEmptyGraphic = (label: string): EChartsOption['graphic'] =>
  [createDashboardEmptyGraphic(label)] as EChartsOption['graphic']

const createDonutCenterGraphic = (value: number, label: string): EChartsOption['graphic'] =>
  [
    {
      type: 'group',
      left: 'center',
      top: '34%',
      silent: true,
      children: [
        {
          type: 'text',
          x: 0,
          y: 0,
          style: {
            text: String(value),
            fill: chartColors.textLight,
            font: `700 24px ${FONT_FAMILY}`,
            align: 'center',
            verticalAlign: 'middle',
          },
        },
        {
          type: 'text',
          x: 0,
          y: 27,
          style: {
            text: label,
            fill: chartColors.textMuted,
            font: `10px ${FONT_FAMILY}`,
            align: 'center',
            verticalAlign: 'middle',
          },
        },
      ],
    },
  ] as EChartsOption['graphic']

const colorForStatus = (status: IndustrialStatus | undefined): string => {
  switch (status) {
    case 'normal':
    case 'success':
      return chartColors.success
    case 'warning':
      return chartColors.warning
    case 'danger':
      return chartColors.danger
    case 'empty':
      return chartColors.empty
    default:
      return chartColors.primary
  }
}

const createStatusGradient = (status: IndustrialStatus | undefined) => {
  const statusColor = colorForStatus(status)
  // 所有运营柱先从同一品牌蓝进入，再以低透明度落到状态色。
  // 这样保留正常/预警/异常语义，同时避免不同看板出现大块高饱和色带。
  return createHorizontalGradient(chartColors.primaryLight, statusColor, 0.8, 0.3)
}

/** 线体看板的主数据层：从品牌蓝到高亮青，不能混入状态色。 */
const createLineDataGradient = () =>
  createHorizontalGradient(lineChartPalette.primary, lineChartPalette.accent, 0.96, 0.8)

/** SMT维修工单排名沿用趋势图的“亮青 → 深蓝”数据层，避免单独出现一套蓝色。 */
const createRepairDataGradient = () =>
  createHorizontalGradient(lineChartPalette.accent, lineChartPalette.primary, 0.98, 0.72)

const createCategoryYAxis = (categories: string[], labelWidth: number, inverse = false): EChartsOption['yAxis'] =>
  ({
    type: 'category',
    data: categories,
    inverse,
    axisLine: {
      show: true,
      lineStyle: { color: chartRgba.axisLine, width: 1 },
    },
    axisTick: { show: false },
    axisLabel: {
      color: chartColors.textSecondary,
      fontFamily: FONT_FAMILY,
      fontSize: 11,
      margin: 10,
      width: labelWidth,
      overflow: 'truncate',
      ellipsis: '…',
      hideOverlap: true,
    },
  }) as EChartsOption['yAxis']

const normalizeTargetActualData = (input: TargetActualDatum | readonly TargetActualDatum[]): TargetActualDatum[] => {
  const source = Array.isArray(input) ? input : [input]
  return source.map((item, index) => ({
    name: toText(item?.name, `项目 ${index + 1}`),
    target: toNonNegativeNumber(item?.target),
    actual: toNonNegativeNumber(item?.actual),
  }))
}

const actualStatus = (actual: number, target: number): IndustrialStatus | undefined => {
  if (target <= 0) return undefined
  const rate = actual / target
  if (rate >= 1) return 'success'
  if (rate >= 0.9) return 'warning'
  return 'danger'
}

/**
 * 目标 / 实际子弹图。输入顺序保持不变，不修改调用方数组。
 */
export function createTargetActualOption(
  input: TargetActualDatum | readonly TargetActualDatum[],
  config: TargetActualOptionConfig = {},
): EChartsOption {
  const data = normalizeTargetActualData(input)
  const targetName = truncateText(config.targetName, 18, '目标')
  const actualName = truncateText(config.actualName, 18, '实际')
  const unit = truncateText(config.unit, 8, '')
  const configuredMax = toNonNegativeNumber(config.max)
  const dataMax = data.reduce((maximum, item) => Math.max(maximum, item.target, item.actual), 0)
  const axisMax = configuredMax > 0 ? Math.max(configuredMax, dataMax) : Math.max(1, dataMax * 1.12)
  const baseOption = createBaseOption()

  return {
    ...baseOption,
    tooltip: createContainedTooltip('axis'),
    legend: createScrollableLegend('top'),
    grid: createDashboardGrid({ left: 12, right: 42, top: 34, bottom: 10, containLabel: true }),
    xAxis: createValueXAxis(undefined, {
      max: axisMax,
      splitNumber: 4,
      axisLabel: {
        color: chartColors.textMuted,
        fontFamily: FONT_FAMILY,
        fontSize: 10,
        hideOverlap: true,
        ...(unit ? { formatter: `{value}${unit}` } : {}),
      },
    }),
    yAxis: createCategoryYAxis(
      data.map((item) => item.name),
      128,
    ),
    series: [
      {
        name: targetName,
        type: 'bar',
        data: data.map((item) => item.target),
        barWidth: 8,
        barGap: '28%',
        silent: false,
        z: 1,
        itemStyle: {
          color: chartRgba.barTrack,
          borderColor: chartRgba.cardBorder,
          borderWidth: 1,
          borderRadius: [0, 4, 4, 0],
        },
      },
      {
        name: actualName,
        type: 'bar',
        data: data.map((item) => ({
          value: item.actual,
          itemStyle: {
            color:
              config.palette === 'status'
                ? createStatusGradient(actualStatus(item.actual, item.target))
                : createLineDataGradient(),
            borderRadius: [0, 4, 4, 0],
          },
        })),
        barWidth: 12,
        barGap: '28%',
        z: 3,
        label: {
          show: true,
          position: 'right',
          distance: 6,
          color: chartColors.textLight,
          fontFamily: FONT_FAMILY,
          fontSize: 11,
          ...(unit ? { formatter: `{c}${unit}` } : {}),
        },
      },
    ],
    ...(data.length === 0 ? { graphic: createEmptyGraphic(toText(config.emptyText, '暂无目标与实际数据')) } : {}),
  }
}

/**
 * 正常 / 预警 / 异常状态分布环图。
 */
export function createStatusDistributionOption(
  input: readonly StatusDistributionDatum[],
  config: StatusDistributionOptionConfig = {},
): EChartsOption {
  const data = input.map((item, index) => ({
    name: toText(item?.name, `状态 ${index + 1}`),
    value: toNonNegativeNumber(item?.value),
    itemStyle: { color: colorForStatus(item?.status) },
  }))
  const total = data.reduce((sum, item) => sum + item.value, 0)
  const showTotal = config.showTotal !== false
  const baseOption = createBaseOption()

  return {
    ...baseOption,
    tooltip: createContainedTooltip('item'),
    legend: createScrollableLegend('bottom'),
    graphic:
      data.length === 0
        ? createEmptyGraphic(toText(config.emptyText, '暂无状态数据'))
        : showTotal
          ? createDonutCenterGraphic(total, truncateText(config.centerLabel, 10, '总计'))
          : undefined,
    series: [
      {
        name: truncateText(config.centerLabel, 18, '状态分布'),
        type: 'pie',
        radius: ['54%', '72%'],
        center: ['50%', '44%'],
        minAngle: 2,
        padAngle: 2,
        avoidLabelOverlap: true,
        stillShowZeroSum: false,
        label: { show: false },
        labelLine: { show: false },
        itemStyle: {
          borderColor: chartColors.background,
          borderWidth: 2,
          borderRadius: 3,
        },
        emphasis: {
          scale: true,
          scaleSize: 3,
        },
        data,
      },
    ],
  }
}

const normalizeRankingData = (
  input: readonly RankingBarDatum[],
  sort: RankingBarOptionConfig['sort'],
  maxItems: number | undefined,
): RankingBarDatum[] => {
  const data = input.map((item, index) => ({
    name: toText(item?.name, `项目 ${index + 1}`),
    value: toFiniteNumber(item?.value),
    status: item?.status,
    originalIndex: index,
  }))

  if (sort !== 'none') {
    const direction = sort === 'asc' ? 1 : -1
    data.sort((left, right) => {
      const difference = (left.value - right.value) * direction
      return difference || left.originalIndex - right.originalIndex
    })
  }

  const normalizedLimit = Math.max(0, Math.floor(toFiniteNumber(maxItems)))
  const selected = normalizedLimit > 0 ? data.slice(0, normalizedLimit) : data
  return selected.map(({ originalIndex: _originalIndex, ...item }) => item)
}

/**
 * 工站、线体或缺陷的稳定横向排名图。相同值以原输入顺序作为固定次序。
 */
export function createRankingBarOption(
  input: readonly RankingBarDatum[],
  config: RankingBarOptionConfig = {},
): EChartsOption {
  const data = normalizeRankingData(input, config.sort ?? 'desc', config.maxItems)
  const unit = truncateText(config.unit, 8, '')
  const labelWidth = Math.max(72, Math.min(180, toFiniteNumber(config.labelWidth) || 124))
  const baseOption = createBaseOption()

  return {
    ...baseOption,
    tooltip: createContainedTooltip('axis'),
    grid: createDashboardGrid({ left: 12, right: 48, top: 10, bottom: 18, containLabel: true }),
    xAxis: createValueXAxis(undefined, {
      scale: true,
      splitNumber: 4,
      axisLabel: {
        color: chartColors.textMuted,
        fontFamily: FONT_FAMILY,
        fontSize: 10,
        hideOverlap: true,
        ...(unit ? { formatter: `{value}${unit}` } : {}),
      },
    }),
    yAxis: createCategoryYAxis(
      data.map((item) => item.name),
      labelWidth,
      true,
    ),
    series: [
      {
        name: truncateText(config.name, 20, '排名'),
        type: 'bar',
        data: data.map((item) => ({
          name: item.name,
          value: item.value,
          itemStyle: {
            color:
              config.palette === 'status'
                ? createStatusGradient(item.status)
                : config.palette === 'repair'
                  ? createRepairDataGradient()
                  : createLineDataGradient(),
            borderRadius: [0, 4, 4, 0],
          },
        })),
        barWidth: 10,
        barMaxWidth: 14,
        showBackground: true,
        backgroundStyle: {
          color: chartRgba.barTrack,
          borderRadius: [0, 4, 4, 0],
        },
        label: {
          show: true,
          position: 'right',
          distance: 6,
          color: chartColors.textLight,
          fontFamily: FONT_FAMILY,
          fontSize: 11,
          ...(unit ? { formatter: `{c}${unit}` } : {}),
        },
        clip: true,
        realtimeSort: false,
      },
    ],
    ...(data.length === 0 ? { graphic: createEmptyGraphic(toText(config.emptyText, '暂无排名数据')) } : {}),
  }
}

/**
 * 设备保养余量 / 临期 / 逾期堆叠图。
 */
export function createMaintenanceAgingOption(
  input: readonly MaintenanceAgingDatum[],
  config: MaintenanceAgingOptionConfig = {},
): EChartsOption {
  const data = input.map((item, index) => ({
    name: toText(item?.name, `设备 ${index + 1}`),
    remaining: toNonNegativeNumber(item?.remaining),
    dueSoon: toNonNegativeNumber(item?.dueSoon),
    overdue: toNonNegativeNumber(item?.overdue),
  }))
  const remainingName = truncateText(config.remainingName, 18, '正常余量')
  const dueSoonName = truncateText(config.dueSoonName, 18, '临期')
  const overdueName = truncateText(config.overdueName, 18, '逾期')
  const labelWidth = Math.max(72, Math.min(180, toFiniteNumber(config.labelWidth) || 124))
  const baseOption = createBaseOption()

  return {
    ...baseOption,
    tooltip: createContainedTooltip('axis'),
    legend: createScrollableLegend('top'),
    grid: createDashboardGrid({ left: 12, right: 24, top: 36, bottom: 18, containLabel: true }),
    xAxis: createValueXAxis(undefined, {
      minInterval: 1,
      splitNumber: 4,
      axisLabel: {
        color: chartColors.textMuted,
        fontFamily: FONT_FAMILY,
        fontSize: 10,
        hideOverlap: true,
      },
    }),
    yAxis: createCategoryYAxis(
      data.map((item) => item.name),
      labelWidth,
      true,
    ),
    series: [
      {
        name: remainingName,
        type: 'bar',
        stack: 'maintenance-aging',
        data: data.map((item) => item.remaining),
        barWidth: 11,
        itemStyle: {
          color: createHorizontalGradient(chartColors.primaryLight, chartColors.success, 0.78, 0.3),
          borderRadius: [3, 0, 0, 3],
        },
      },
      {
        name: dueSoonName,
        type: 'bar',
        stack: 'maintenance-aging',
        data: data.map((item) => item.dueSoon),
        barWidth: 11,
        itemStyle: {
          color: createHorizontalGradient(chartColors.primaryLight, chartColors.warning, 0.78, 0.3),
        },
      },
      {
        name: overdueName,
        type: 'bar',
        stack: 'maintenance-aging',
        data: data.map((item) => item.overdue),
        barWidth: 11,
        itemStyle: {
          color: createHorizontalGradient(chartColors.primaryLight, chartColors.danger, 0.78, 0.32),
          borderRadius: [0, 3, 3, 0],
        },
      },
    ],
    ...(data.length === 0 ? { graphic: createEmptyGraphic(toText(config.emptyText, '暂无保养老化数据')) } : {}),
  }
}

const isCompactSparklineData = (input: readonly number[] | CompactSparklineData): input is CompactSparklineData =>
  !Array.isArray(input)

const colorForTone = (tone: CompactSparklineTone): string => chartColors[tone]

/**
 * KPI 和 Portal 预览使用的无可见坐标轴迷你趋势图。
 */
export function createCompactSparklineOption(
  input: readonly number[] | CompactSparklineData,
  config: CompactSparklineOptionConfig = {},
): EChartsOption {
  const sourceValues = isCompactSparklineData(input) ? input.values : input
  const sourceCategories = isCompactSparklineData(input) ? input.categories : undefined
  const values = sourceValues.map(toFiniteNumber)
  const categories = values.map((_, index) => toText(sourceCategories?.[index], String(index + 1)))
  const tone = config.tone ?? 'primary'
  const lineColor = colorForTone(tone)
  const baseOption = createBaseOption()

  return {
    ...baseOption,
    tooltip: createContainedTooltip('axis', config.showTooltip !== false),
    grid: { left: 3, right: 3, top: 4, bottom: 3, containLabel: false },
    xAxis: {
      type: 'category',
      data: categories,
      boundaryGap: false,
      show: false,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { show: false },
      splitLine: { show: false },
    },
    yAxis: {
      type: 'value',
      scale: true,
      show: false,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { show: false },
      splitLine: { show: false },
    },
    series: [
      {
        name: truncateText(config.name, 24, '趋势'),
        type: 'line',
        data: values,
        smooth: config.smooth !== false,
        showSymbol: false,
        symbol: 'circle',
        symbolSize: 4,
        connectNulls: true,
        silent: config.showTooltip === false,
        lineStyle: {
          color: lineColor,
          width: 2,
        },
        itemStyle: { color: lineColor },
        ...(config.showArea === false
          ? {}
          : {
              areaStyle: {
                color: createLinearGradient(lineColor, lineColor, 0.26, 0.02),
              },
            }),
      },
    ],
    ...(values.length === 0 ? { graphic: createEmptyGraphic(toText(config.emptyText, '暂无趋势数据')) } : {}),
  }
}

/**
 * 复用 dashboardTheme 半圆仪表盘视觉，并补充受限 Tooltip 与静态单位。
 */
export function createPersonnelGaugeOption(
  value: number | null | undefined,
  config: IndustrialPersonnelGaugeOptionConfig = {},
): EChartsOption {
  const hasValue = typeof value === 'number' && Number.isFinite(value)
  const safeValue = hasValue ? value : 0
  const name = truncateText(config.name, 18, '')
  const unit = truncateText(config.unit, 8, '%')
  const theme = config.theme ?? dashboardTheme
  const baseOption = createThemePersonnelGaugeOption(safeValue, {
    min: toFiniteNumber(config.min),
    max: toFiniteNumber(config.max) || 100,
    ...(name ? { name } : {}),
    theme,
  })
  const sourceSeries = Array.isArray(baseOption.series)
    ? baseOption.series
    : baseOption.series
      ? [baseOption.series]
      : []
  const gaugeSeries = isPlainRecord(sourceSeries[0]) ? sourceSeries[0] : {}
  const detail = isPlainRecord(gaugeSeries.detail) ? gaugeSeries.detail : {}
  const title = isPlainRecord(gaugeSeries.title) ? gaugeSeries.title : {}

  return {
    ...baseOption,
    tooltip: createContainedTooltip('item'),
    series: [
      {
        ...gaugeSeries,
        detail: {
          ...detail,
          formatter: `{value}${unit}`,
        },
        title: {
          ...title,
          show: config.showName === true && Boolean(name),
          offsetCenter: [0, '13%'],
          color: theme.textSecondary ?? dashboardTheme.textSecondary,
          fontFamily: FONT_FAMILY,
          fontSize: 10,
        },
      },
    ],
    ...(!hasValue ? { graphic: createEmptyGraphic(toText(config.emptyText, '暂无人员数据')) } : {}),
  }
}
