import type { EChartsOption, GaugeSeriesOption, LinearGradientObject } from 'echarts'
import { chartColors, seriesPalette } from '@/config/chartColors'

export type DashboardChartVisualPreset = 'default' | 'business-dark'

export interface DashboardTheme {
  primary?: string
  secondary?: string
  accent?: string
  background?: string
  surface?: string
  card?: string
  border?: string
  textPrimary?: string
  textSecondary?: string
  textMuted?: string
  success?: string
  warning?: string
  danger?: string
}

export const dashboardTheme: Required<DashboardTheme> = {
  primary: chartColors.primary,
  secondary: chartColors.primaryLight,
  accent: chartColors.accent,
  background: chartColors.background,
  surface: chartColors.surface,
  card: chartColors.surface,
  border: chartColors.border,
  textPrimary: chartColors.textLight,
  textSecondary: chartColors.textSecondary,
  textMuted: chartColors.textMuted,
  success: chartColors.success,
  warning: chartColors.warning,
  danger: chartColors.danger,
}

const color = (theme: DashboardTheme | undefined, key: keyof Required<DashboardTheme>): string =>
  theme?.[key] ?? dashboardTheme[key]

export function hexToRgba(hex: string, alpha: number): string {
  const value = hex.replace('#', '')
  if (value.length !== 6) return hex
  const bigint = Number.parseInt(value, 16)
  const r = (bigint >> 16) & 255
  const g = (bigint >> 8) & 255
  const b = bigint & 255
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

/** 根据序列峰值计算可读 Y 轴上限（含顶部留白，无硬编码业务阈值）。 */
export function resolveValueAxisMaximum(
  values: readonly number[],
  options: { paddingRatio?: number; min?: number } = {},
): number {
  const paddingRatio = options.paddingRatio ?? 0.12
  const minFloor = options.min ?? 1
  const peak = values.reduce((maximum, value) => {
    const numberValue = Number(value)
    return Number.isFinite(numberValue) ? Math.max(maximum, numberValue) : maximum
  }, 0)
  if (peak <= 0) return minFloor

  const padded = peak * (1 + paddingRatio)
  const magnitude = 10 ** Math.floor(Math.log10(padded))
  const normalized = padded / magnitude
  const niceUnit = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10
  return Math.max(minFloor, niceUnit * magnitude)
}

export function createDashboardTooltip(
  theme?: DashboardTheme,
  trigger: 'axis' | 'item' = 'axis',
): EChartsOption['tooltip'] {
  return {
    trigger,
    axisPointer:
      trigger === 'axis'
        ? {
            type: 'line',
            snap: true,
            lineStyle: {
              color: hexToRgba(color(theme, 'secondary'), 0.48),
              width: 1,
            },
          }
        : { show: false },
    backgroundColor: hexToRgba(color(theme, 'background'), 0.94),
    borderColor: hexToRgba(color(theme, 'secondary'), 0.42),
    borderWidth: 1,
    padding: [9, 12],
    extraCssText: `box-shadow: 0 10px 28px ${hexToRgba(color(theme, 'background'), 0.5)}; border-radius: 6px;`,
    textStyle: {
      color: color(theme, 'textPrimary'),
      fontSize: 13,
      fontFamily: "'Microsoft YaHei', 'PingFang SC', sans-serif",
    },
  }
}

export function createDashboardGrid(overrides: Record<string, unknown> = {}): EChartsOption['grid'] {
  return {
    left: 42,
    right: 18,
    bottom: 30,
    top: 38,
    containLabel: true,
    ...overrides,
  }
}

export function createCategoryAxis(
  data: string[],
  theme?: DashboardTheme,
  overrides: Record<string, unknown> = {},
): EChartsOption['xAxis'] {
  return {
    type: 'category',
    data,
    boundaryGap: true,
    axisLine: {
      show: true,
      lineStyle: { color: hexToRgba(color(theme, 'secondary'), 0.3), width: 1 },
    },
    axisTick: { show: false },
    axisLabel: {
      color: color(theme, 'textSecondary'),
      fontSize: 11,
      margin: 11,
      hideOverlap: true,
      overflow: 'truncate',
      ellipsis: '…',
    },
    ...overrides,
  }
}

export function createValueXAxis(
  theme?: DashboardTheme,
  overrides: Record<string, unknown> = {},
): EChartsOption['xAxis'] {
  return {
    type: 'value',
    axisLine: { show: false, lineStyle: { color: hexToRgba(color(theme, 'primary'), 0.18) } },
    axisTick: { show: false },
    axisLabel: {
      color: color(theme, 'textSecondary'),
      fontSize: 11,
      margin: 8,
    },
    splitLine: {
      show: true,
      lineStyle: {
        color: hexToRgba(color(theme, 'secondary'), 0.12),
        type: 'dashed',
      },
    },
    ...overrides,
  }
}

export function createValueAxis(
  theme?: DashboardTheme,
  overrides: Record<string, unknown> = {},
): EChartsOption['yAxis'] {
  return {
    type: 'value',
    axisLine: { show: false, lineStyle: { color: hexToRgba(color(theme, 'primary'), 0.18) } },
    axisTick: { show: false },
    axisLabel: {
      color: color(theme, 'textSecondary'),
      fontSize: 11,
      margin: 8,
    },
    splitLine: {
      show: true,
      lineStyle: {
        color: hexToRgba(color(theme, 'secondary'), 0.12),
        type: 'dashed',
      },
    },
    ...overrides,
  }
}

export function createLinearGradient(
  start: string,
  end: string,
  alphaStart = 0.95,
  alphaEnd = 0.55,
): LinearGradientObject {
  return {
    type: 'linear',
    x: 0,
    y: 0,
    x2: 0,
    y2: 1,
    colorStops: [
      { offset: 0, color: hexToRgba(start, alphaStart) },
      { offset: 1, color: hexToRgba(end, alphaEnd) },
    ],
  }
}

export function createHorizontalGradient(
  start: string,
  end: string,
  alphaStart = 0.95,
  alphaEnd = 0.42,
): LinearGradientObject {
  return {
    type: 'linear',
    x: 0,
    y: 0,
    x2: 1,
    y2: 0,
    colorStops: [
      { offset: 0, color: hexToRgba(start, alphaStart) },
      { offset: 1, color: hexToRgba(end, alphaEnd) },
    ],
  }
}

const hasStack = (series: Record<string, unknown>): boolean =>
  series.stack !== undefined && series.stack !== null && series.stack !== ''

const hasNegativeBarGap = (value: unknown): boolean => {
  if (typeof value === 'number') return value < 0
  return typeof value === 'string' && value.trim().startsWith('-')
}

/**
 * business-dark 的柱状图基础间距。
 *
 * 仅修正非堆叠柱状系列的负间距；堆叠图保留页面明确传入的 barGap，避免改变既有堆叠语义。
 * 目标标记场景不要依赖负间距叠加多个状态系列，应使用单一 bar series 配合逐项 itemStyle，
 * 让目标标记与实际柱共享同一个 category 槽位。
 */
const applyBusinessBarDefaults = (series: Record<string, unknown>): Record<string, unknown> => {
  const stacked = hasStack(series)
  const explicitBarGap = series.barGap

  return {
    ...series,
    barGap: !stacked && hasNegativeBarGap(explicitBarGap) ? '18%' : (explicitBarGap ?? '18%'),
    barCategoryGap: series.barCategoryGap ?? '28%',
    barMaxWidth: series.barMaxWidth ?? 18,
  }
}

export function createBarSeries(
  name: string,
  data: number[],
  startColor: string,
  endColor: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    name,
    type: 'bar',
    barWidth: 12,
    data,
    itemStyle: {
      color: createLinearGradient(startColor, endColor),
      borderRadius: [5, 5, 1, 1],
    },
    emphasis: {
      focus: 'series',
      itemStyle: {
        shadowBlur: 12,
        shadowColor: hexToRgba(startColor, 0.28),
      },
    },
    ...overrides,
  }
}

/**
 * 商务深色柱状图序列。
 *
 * 与默认序列分开导出，避免一次视觉升级影响所有存量看板；后续看板可按需接入。
 */
export function createBusinessBarSeries(
  name: string,
  data: number[],
  startColor: string,
  endColor: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return applyBusinessBarDefaults({
    name,
    type: 'bar',
    barWidth: 11,
    barMaxWidth: 18,
    data,
    showBackground: true,
    backgroundStyle: {
      color: hexToRgba(dashboardTheme.textSecondary, 0.055),
      borderRadius: [3, 3, 0, 0],
    },
    itemStyle: {
      color: createLinearGradient(startColor, endColor, 0.84, 0.3),
      borderColor: hexToRgba(startColor, 0.28),
      borderWidth: 1,
      borderRadius: [3, 3, 0, 0],
    },
    emphasis: {
      focus: 'series',
      itemStyle: {
        opacity: 1,
        shadowBlur: 6,
        shadowColor: hexToRgba(startColor, 0.2),
      },
    },
    ...overrides,
  })
}

/**
 * 根据视觉预设选择柱状图序列，业务页面只提供数据，不重复维护两套样式。
 */
export function createDashboardBarSeries(
  preset: DashboardChartVisualPreset,
  name: string,
  data: number[],
  startColor: string,
  endColor: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return preset === 'business-dark'
    ? createBusinessBarSeries(name, data, startColor, endColor, overrides)
    : createBarSeries(name, data, startColor, endColor, overrides)
}

type EChartsComponentRecord = Record<string, unknown>

const isComponentRecord = (value: unknown): value is EChartsComponentRecord =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const mergeBusinessAxis = (axis: unknown, theme: DashboardTheme): unknown => {
  if (Array.isArray(axis)) {
    return axis.map((item) => mergeBusinessAxis(item, theme))
  }
  const axisRecord: EChartsComponentRecord = isComponentRecord(axis) ? axis : {}
  const axisType = typeof axisRecord.type === 'string' ? axisRecord.type : 'value'
  const isCategoryAxis = axisType === 'category' || axisType === 'time'
  const axisLine = isComponentRecord(axisRecord.axisLine) ? axisRecord.axisLine : {}
  const axisLineStyle = isComponentRecord(axisLine.lineStyle) ? axisLine.lineStyle : {}
  const axisLabel = isComponentRecord(axisRecord.axisLabel) ? axisRecord.axisLabel : {}
  const splitLine = isComponentRecord(axisRecord.splitLine) ? axisRecord.splitLine : {}
  const splitLineStyle = isComponentRecord(splitLine.lineStyle) ? splitLine.lineStyle : {}

  return {
    ...axisRecord,
    axisLine: {
      show: axisLine.show ?? isCategoryAxis,
      ...axisLine,
      lineStyle: {
        color: hexToRgba(color(theme, 'secondary'), 0.3),
        width: 1,
        ...axisLineStyle,
      },
    },
    axisTick: {
      show: false,
      ...(isComponentRecord(axisRecord.axisTick) ? axisRecord.axisTick : {}),
    },
    axisLabel: {
      color: color(theme, 'textSecondary'),
      fontSize: 11,
      hideOverlap: true,
      overflow: 'truncate',
      ellipsis: '…',
      ...axisLabel,
    },
    splitLine: {
      show: splitLine.show ?? !isCategoryAxis,
      ...splitLine,
      lineStyle: {
        color: hexToRgba(color(theme, 'secondary'), 0.12),
        type: 'dashed',
        ...splitLineStyle,
      },
    },
  }
}

const mergeBusinessLegend = (legend: unknown, theme: DashboardTheme): unknown => {
  if (Array.isArray(legend)) {
    return legend.map((item) => mergeBusinessLegend(item, theme))
  }
  const legendRecord: EChartsComponentRecord = isComponentRecord(legend) ? legend : {}
  const richLegendData = Array.isArray(legendRecord.data)
    && legendRecord.data.some((entry) => isComponentRecord(entry) && entry.icon !== undefined)
  const legendIcon = legendRecord.icon

  const merged: EChartsComponentRecord = {
    itemWidth: 12,
    itemHeight: 7,
    itemGap: 16,
    ...legendRecord,
    textStyle: {
      color: color(theme, 'textPrimary'),
      fontSize: 12,
      ...(isComponentRecord(legendRecord.textStyle) ? legendRecord.textStyle : {}),
    },
  }

  if (richLegendData) {
    delete merged.icon
  } else if (legendIcon !== undefined) {
    merged.icon = legendIcon
  } else {
    merged.icon = 'roundRect'
  }

  return merged
}

const mergeBusinessTooltip = (
  tooltip: unknown,
  theme: DashboardTheme,
  fallbackTrigger: 'axis' | 'item' = 'axis',
): unknown => {
  if (Array.isArray(tooltip)) {
    return tooltip.map((item) => mergeBusinessTooltip(item, theme, fallbackTrigger))
  }
  const tooltipRecord: EChartsComponentRecord = isComponentRecord(tooltip) ? tooltip : {}
  const trigger = tooltipRecord.trigger === 'item' ? 'item' : fallbackTrigger

  return {
    trigger,
    axisPointer:
      trigger === 'axis'
        ? {
            type: 'line',
            snap: true,
            lineStyle: { color: hexToRgba(color(theme, 'secondary'), 0.48), width: 1 },
          }
        : { show: false },
    ...tooltipRecord,
    backgroundColor: hexToRgba(color(theme, 'background'), 0.97),
    borderColor: hexToRgba(color(theme, 'secondary'), 0.38),
    borderWidth: 1,
    padding: [9, 12],
    extraCssText: `box-shadow: 0 8px 24px ${hexToRgba(color(theme, 'background'), 0.52)}; border-radius: 6px;`,
    textStyle: {
      color: color(theme, 'textPrimary'),
      fontSize: 13,
      ...(isComponentRecord(tooltipRecord.textStyle) ? tooltipRecord.textStyle : {}),
    },
  }
}

const getSeriesTypes = (option: EChartsOption): string[] => {
  const series = Array.isArray(option.series) ? option.series : option.series ? [option.series] : []
  return series.flatMap((item) => {
    if (!isComponentRecord(item) || typeof item.type !== 'string') return []
    return [item.type]
  })
}

const getTooltipTrigger = (option: EChartsOption): 'axis' | 'item' => {
  const seriesTypes = getSeriesTypes(option)
  return seriesTypes.some((type) => ['pie', 'gauge', 'scatter', 'heatmap'].includes(type)) ? 'item' : 'axis'
}

const isGaugeSeries = (series: EChartsComponentRecord): boolean => series.type === 'gauge'

const isPersonnelGaugeSeries = (series: EChartsComponentRecord): boolean =>
  isGaugeSeries(series) && series.startAngle === 180 && series.endAngle === 0

const createPersonnelGaugeSeriesVisual = (theme: DashboardTheme = dashboardTheme): GaugeSeriesOption => ({
  type: 'gauge',
  startAngle: 180,
  endAngle: 0,
  center: ['50%', '76%'],
  radius: '88%',
  axisLine: {
    show: true,
    roundCap: true,
    lineStyle: {
      width: 7,
      color: [
        [0.34, hexToRgba(color(theme, 'primary'), 0.72)],
        [0.68, hexToRgba(color(theme, 'secondary'), 0.92)],
        [0.86, color(theme, 'accent')],
        [1, color(theme, 'warning')],
      ],
    },
  },
  // The reference uses a segmented track and a single pointer as the reading path.
  progress: { show: false },
  pointer: {
    show: true,
    showAbove: true,
    length: '64%',
    width: 2,
    itemStyle: {
      color: color(theme, 'warning'),
      shadowBlur: 0,
    },
  },
  anchor: {
    show: true,
    showAbove: true,
    size: 9,
    itemStyle: {
      color: color(theme, 'primary'),
      borderColor: hexToRgba(color(theme, 'secondary'), 0.55),
      borderWidth: 1,
    },
  },
  axisTick: {
    show: true,
    splitNumber: 2,
    distance: -8,
    length: 3,
    lineStyle: {
      color: hexToRgba(color(theme, 'textSecondary'), 0.58),
      width: 1,
    },
  },
  splitLine: {
    show: true,
    distance: -9,
    length: 7,
    lineStyle: {
      color: hexToRgba(color(theme, 'textPrimary'), 0.82),
      width: 1,
    },
  },
  axisLabel: {
    distance: 9,
    color: color(theme, 'textSecondary'),
    fontSize: 9,
  },
  detail: {
    show: true,
    valueAnimation: true,
    color: color(theme, 'accent'),
    fontSize: 22,
    fontWeight: 800,
    offsetCenter: [0, '-25%'],
    formatter: '{value}%',
  },
  title: { show: false },
})

export interface PersonnelGaugeOptionConfig {
  min?: number
  max?: number
  name?: string
  theme?: DashboardTheme
}

/**
 * 人员仪表盘专用的纯 Gauge option builder。
 *
 * value 与 max 原样进入 ECharts，故 92、100、118 等值仍由调用方的业务量程解释，
 * 不在视觉层截断为 100，也不改变现有数据语义。
 */
export function createPersonnelGaugeOption(value: number, options: PersonnelGaugeOptionConfig = {}): EChartsOption {
  const theme = options.theme ?? dashboardTheme
  const series: GaugeSeriesOption = {
    ...createPersonnelGaugeSeriesVisual(theme),
    min: options.min ?? 0,
    max: options.max ?? 100,
    data: [{ value: Number.isFinite(value) ? value : 0, ...(options.name ? { name: options.name } : {}) }],
  }

  return {
    backgroundColor: 'transparent',
    animation: true,
    animationDuration: 360,
    animationDurationUpdate: 280,
    animationEasing: 'cubicOut',
    animationEasingUpdate: 'cubicOut',
    tooltip: createDashboardTooltip(theme, 'item'),
    series: [series],
  }
}

const applyPersonnelGaugeVisualBase = (
  series: EChartsComponentRecord,
  theme: DashboardTheme,
): EChartsComponentRecord => {
  if (!isPersonnelGaugeSeries(series)) return series

  const visual = createPersonnelGaugeSeriesVisual(theme)
  const existingAxisLine = isComponentRecord(series.axisLine) ? series.axisLine : {}
  const existingAxisLineStyle = isComponentRecord(existingAxisLine.lineStyle) ? existingAxisLine.lineStyle : {}
  const existingPointer = isComponentRecord(series.pointer) ? series.pointer : {}
  const existingPointerStyle = isComponentRecord(existingPointer.itemStyle) ? existingPointer.itemStyle : {}
  const existingAnchor = isComponentRecord(series.anchor) ? series.anchor : {}
  const existingAnchorStyle = isComponentRecord(existingAnchor.itemStyle) ? existingAnchor.itemStyle : {}
  const existingAxisTick = isComponentRecord(series.axisTick) ? series.axisTick : {}
  const existingAxisTickStyle = isComponentRecord(existingAxisTick.lineStyle) ? existingAxisTick.lineStyle : {}
  const existingSplitLine = isComponentRecord(series.splitLine) ? series.splitLine : {}
  const existingSplitLineStyle = isComponentRecord(existingSplitLine.lineStyle) ? existingSplitLine.lineStyle : {}
  const existingAxisLabel = isComponentRecord(series.axisLabel) ? series.axisLabel : {}
  const existingDetail = isComponentRecord(series.detail) ? series.detail : {}

  return {
    ...visual,
    ...series,
    axisLine: {
      ...visual.axisLine,
      ...existingAxisLine,
      lineStyle: { ...existingAxisLineStyle, ...visual.axisLine?.lineStyle },
    },
    pointer: {
      ...visual.pointer,
      ...existingPointer,
      itemStyle: { ...existingPointerStyle, ...visual.pointer?.itemStyle },
    },
    anchor: {
      ...visual.anchor,
      ...existingAnchor,
      itemStyle: { ...existingAnchorStyle, ...visual.anchor?.itemStyle },
    },
    axisTick: {
      ...visual.axisTick,
      ...existingAxisTick,
      lineStyle: { ...existingAxisTickStyle, ...visual.axisTick?.lineStyle },
    },
    splitLine: {
      ...visual.splitLine,
      ...existingSplitLine,
      lineStyle: { ...existingSplitLineStyle, ...visual.splitLine?.lineStyle },
    },
    axisLabel: { ...existingAxisLabel, ...visual.axisLabel },
    detail: { ...existingDetail, ...visual.detail },
  }
}

const hasCartesianAxis = (option: EChartsOption): boolean => {
  if (option.xAxis !== undefined || option.yAxis !== undefined) return true
  return getSeriesTypes(option).some((type) => ['line', 'bar', 'scatter', 'heatmap'].includes(type))
}

const hasEmptySeriesData = (option: EChartsOption): boolean => {
  const series = Array.isArray(option.series) ? option.series : option.series ? [option.series] : []
  if (series.length === 0) return false

  const dataSeries = series.filter((item) => isComponentRecord(item) && Array.isArray(item.data))
  return (
    dataSeries.length > 0 &&
    dataSeries.every((item) => {
      const data = (item as EChartsComponentRecord).data
      return Array.isArray(data) && data.length === 0
    })
  )
}

/** 可复用的空状态图层；只在业务 option 明确没有数据时显示，不替换原有 series。 */
export function createDashboardEmptyGraphic(label = '暂无数据', theme?: DashboardTheme): Record<string, unknown> {
  return {
    type: 'text',
    left: 'center',
    top: 'middle',
    silent: true,
    z: 100,
    style: {
      text: label,
      fill: color(theme, 'textMuted'),
      fontSize: 13,
      fontFamily: "'Microsoft YaHei', 'PingFang SC', sans-serif",
    },
  }
}

/**
 * 为统一 BaseChart 提供可选的视觉预设。
 * 只补充全局调色、字体和更新动效，不覆盖页面已有的业务轴、系列与 tooltip 配置。
 */
export function applyDashboardChartVisualPreset(
  option: EChartsOption,
  preset: DashboardChartVisualPreset,
  theme: DashboardTheme = dashboardTheme,
): EChartsOption {
  if (preset === 'default') return option

  const reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const visualOption: EChartsOption = {
    backgroundColor: 'transparent',
    ...option,
    color: option.color ?? [...seriesPalette],
    animation: reducedMotion ? false : (option.animation ?? true),
    animationDuration: reducedMotion ? 0 : (option.animationDuration ?? 360),
    animationDurationUpdate: reducedMotion ? 0 : (option.animationDurationUpdate ?? 280),
    animationEasing: option.animationEasing ?? 'cubicOut',
    animationEasingUpdate: option.animationEasingUpdate ?? 'cubicOut',
    textStyle: {
      color: color(theme, 'textPrimary'),
      fontFamily: "'Microsoft YaHei', 'PingFang SC', sans-serif",
      fontSize: 12,
      ...(isComponentRecord(option.textStyle) ? option.textStyle : {}),
    },
  }

  if (option.tooltip !== undefined) {
    visualOption.tooltip = mergeBusinessTooltip(
      option.tooltip,
      theme,
      getTooltipTrigger(option),
    ) as EChartsOption['tooltip']
  } else {
    visualOption.tooltip = mergeBusinessTooltip(undefined, theme, getTooltipTrigger(option)) as EChartsOption['tooltip']
  }

  if (option.legend !== undefined) {
    visualOption.legend = mergeBusinessLegend(option.legend, theme) as EChartsOption['legend']
  }

  if (option.series !== undefined) {
    const series = Array.isArray(option.series) ? option.series : [option.series]
    visualOption.series = series.map((item) => {
      if (!isComponentRecord(item)) return item
      if (isPersonnelGaugeSeries(item)) return applyPersonnelGaugeVisualBase(item, theme)
      if (item.type !== 'bar') return item
      return applyBusinessBarDefaults(item)
    }) as EChartsOption['series']
  }

  if (hasCartesianAxis(option)) {
    visualOption.xAxis = mergeBusinessAxis(option.xAxis, theme) as EChartsOption['xAxis']
    visualOption.yAxis = mergeBusinessAxis(option.yAxis, theme) as EChartsOption['yAxis']
  }

  const suppressEmptyGraphic = (option as Record<string, unknown>).suppressEmptyGraphic === true
  if (!suppressEmptyGraphic && option.graphic === undefined && hasEmptySeriesData(option)) {
    visualOption.graphic = [createDashboardEmptyGraphic('暂无数据', theme)] as EChartsOption['graphic']
  }

  // Keep the series-specific overrides intact; this only adds a visual fallback layer.
  return visualOption
}

export function createHorizontalBarSeries(
  name: string,
  data: number[],
  startColor: string,
  endColor: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    name,
    type: 'bar',
    barWidth: 14,
    data,
    itemStyle: {
      color: createHorizontalGradient(startColor, endColor, 0.84, 0.3),
      borderRadius: [0, 4, 4, 0],
    },
    emphasis: {
      focus: 'series',
      itemStyle: {
        shadowBlur: 10,
        shadowColor: hexToRgba(startColor, 0.25),
      },
    },
    ...overrides,
  }
}

export function createDonutSeries(options: {
  value: number
  label: string
  activeColor: string
  restColor: string
  textColor: string
  fontSize?: number
  visualPreset?: DashboardChartVisualPreset
}): Record<string, unknown> {
  const value = Math.max(0, Math.min(100, options.value))
  const isBusiness = options.visualPreset === 'business-dark'
  return {
    type: 'pie',
    radius: isBusiness ? ['57%', '74%'] : ['54%', '72%'],
    center: ['50%', '50%'],
    avoidLabelOverlap: true,
    silent: false,
    emphasis: {
      scale: true,
      scaleSize: 3,
    },
    label: {
      show: true,
      position: 'center',
      formatter: `${value}%`,
      fontSize: options.fontSize ?? 18,
      fontWeight: 800,
      color: options.textColor,
    },
    labelLine: { show: false },
    itemStyle: {
      borderColor: hexToRgba(dashboardTheme.background, 0.85),
      borderWidth: isBusiness ? 1 : 2,
      borderRadius: isBusiness ? 2 : 0,
    },
    data: [
      {
        value,
        name: options.label,
        itemStyle: {
          color: createLinearGradient(options.activeColor, options.activeColor, 1, 0.62),
        },
      },
      {
        value: Math.max(0, 100 - value),
        name: 'gap',
        itemStyle: { color: options.restColor },
        emphasis: { disabled: true },
      },
    ],
  }
}

export function createGaugeTheme(theme?: DashboardTheme, colorValue?: string): Record<string, unknown> {
  const activeColor = colorValue ?? color(theme, 'accent')
  return {
    radius: 'auto',
    center: ['50%', '72%'],
    startAngle: 205,
    endAngle: -25,
    splitNumber: 4,
    axisLine: {
      roundCap: true,
      lineStyle: {
        width: 8,
        color: [
          [0.24, color(theme, 'danger')],
          [0.42, color(theme, 'warning')],
          [0.78, color(theme, 'success')],
          [1, color(theme, 'success')],
        ],
      },
    },
    pointer: {
      width: 3,
      length: '56%',
      itemStyle: { color: activeColor },
    },
    axisTick: {
      distance: -9,
      length: 3,
      lineStyle: { color: hexToRgba(color(theme, 'textSecondary'), 0.75), width: 1 },
      show: false,
    },
    splitLine: {
      distance: -10,
      length: 7,
      lineStyle: { color: color(theme, 'textPrimary'), width: 1 },
    },
    axisLabel: {
      distance: -20,
      color: color(theme, 'textSecondary'),
      fontSize: 8,
    },
    detail: {
      valueAnimation: true,
      color: activeColor,
      fontSize: 15,
      fontWeight: 800,
      offsetCenter: [0, '6%'],
    },
    title: {
      show: true,
      offsetCenter: [0, '31%'],
      color: color(theme, 'textPrimary'),
      fontSize: 10,
      fontWeight: 700,
    },
  }
}
