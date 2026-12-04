import type { EChartsOption } from 'echarts'
import { chartColors, chartRgba, seriesPalette } from '@/config/chartColors'
import { createDashboardEmptyGraphic, createDashboardTooltip, createLinearGradient } from '@/chart/dashboardTheme'

export type ChartType = 'line' | 'bar' | 'pie' | 'gauge' | 'bubble' | 'gridHeatmap'

export type ChartOptionBuilder = (data: unknown, config?: EChartsOption) => EChartsOption

interface CartesianSourceData {
  categories: string[]
  values: number[]
}

interface PieSourceDataItem {
  name: string
  value: number
}

interface GaugeSourceData {
  value: number
  name?: string
}

const deepClone = <T>(value: T, cache = new WeakMap<object, unknown>()): T => {
  if (value === null || typeof value !== 'object') {
    return value
  }

  const cached = cache.get(value as object)
  if (cached) {
    return cached as T
  }

  if (value instanceof Date) {
    return new Date(value.getTime()) as T
  }

  if (value instanceof RegExp) {
    return new RegExp(value.source, value.flags) as T
  }

  const target: unknown = Array.isArray(value) ? [] : {}
  cache.set(value as object, target)

  Object.keys(value as Record<string, unknown>).forEach((key) => {
    ;(target as Record<string, unknown>)[key] = deepClone((value as Record<string, unknown>)[key], cache)
  })

  return target as T
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const toFiniteNumber = (value: unknown): number => {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : 0
}

const normalizeCartesianData = (sourceData: unknown): CartesianSourceData => {
  const fallback: CartesianSourceData = {
    categories: ['N/A'],
    values: [0],
  }

  if (!sourceData || typeof sourceData !== 'object') {
    return fallback
  }

  const data = sourceData as Partial<CartesianSourceData>
  if (!Array.isArray(data.categories) || !Array.isArray(data.values)) {
    return fallback
  }

  const length = Math.min(data.categories.length, data.values.length)
  if (length === 0) {
    return fallback
  }

  return {
    categories: data.categories.slice(0, length).map((item) => String(item)),
    values: data.values.slice(0, length).map(toFiniteNumber),
  }
}

const normalizePieData = (sourceData: unknown): PieSourceDataItem[] => {
  if (!Array.isArray(sourceData)) {
    return [{ name: 'N/A', value: 0 }]
  }

  const pieData = sourceData.filter(
    (item): item is PieSourceDataItem =>
      !!item &&
      typeof item === 'object' &&
      'name' in item &&
      'value' in item &&
      typeof (item as PieSourceDataItem).name === 'string' &&
      typeof (item as PieSourceDataItem).value === 'number',
  )

  return pieData.length > 0 ? pieData : [{ name: 'N/A', value: 0 }]
}

const hasCartesianData = (sourceData: unknown): boolean => {
  if (!isRecord(sourceData)) return false
  return (
    Array.isArray(sourceData.categories) &&
    Array.isArray(sourceData.values) &&
    sourceData.categories.length > 0 &&
    sourceData.values.length > 0
  )
}

const hasPieData = (sourceData: unknown): boolean => {
  if (!Array.isArray(sourceData)) return false
  return sourceData.some(
    (item) =>
      isRecord(item) && typeof item.name === 'string' && typeof item.value === 'number' && Number.isFinite(item.value),
  )
}

const hasGaugeData = (sourceData: unknown): boolean => {
  if (typeof sourceData === 'number') return Number.isFinite(sourceData)
  return isRecord(sourceData) && Number.isFinite(Number(sourceData.value))
}

const createVisualDefaults = (option: EChartsOption, type: ChartType, isEmpty: boolean): EChartsOption => {
  const tooltipTrigger: 'axis' | 'item' = ['pie', 'gauge', 'bubble', 'gridHeatmap'].includes(type) ? 'item' : 'axis'
  const textStyle = isRecord(option.textStyle) ? option.textStyle : {}
  const visualOption: EChartsOption = {
    ...option,
    backgroundColor: 'transparent',
    color: option.color ?? [...seriesPalette],
    animation: option.animation ?? true,
    animationDuration: option.animationDuration ?? 320,
    animationDurationUpdate: option.animationDurationUpdate ?? 260,
    animationEasing: option.animationEasing ?? 'cubicOut',
    animationEasingUpdate: option.animationEasingUpdate ?? 'cubicOut',
    textStyle: {
      color: chartColors.textLight,
      fontFamily: "'Microsoft YaHei', 'PingFang SC', sans-serif",
      fontSize: 12,
      ...textStyle,
    },
    tooltip: option.tooltip ?? createDashboardTooltip(undefined, tooltipTrigger),
  }

  if (isEmpty && option.graphic === undefined) {
    visualOption.graphic = [createDashboardEmptyGraphic()]
  }

  return visualOption
}

const mergeSeriesTemplate = (
  defaults: Record<string, unknown>,
  template: Record<string, unknown>,
  data: unknown,
  type: string,
): Record<string, unknown> => ({
  ...mergeOptionRecords(defaults, template),
  type,
  data,
})

const toSeriesTemplate = (option: EChartsOption): Record<string, unknown> => {
  const series = Array.isArray(option.series) ? option.series[0] : option.series
  return (series ?? {}) as Record<string, unknown>
}

const isMergeableRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const mergeOptionRecords = (
  base: Record<string, unknown>,
  override: Record<string, unknown>,
): Record<string, unknown> => {
  const result: Record<string, unknown> = { ...base }

  Object.entries(override).forEach(([key, value]) => {
    const currentValue = result[key]
    result[key] =
      isMergeableRecord(currentValue) && isMergeableRecord(value) ? mergeOptionRecords(currentValue, value) : value
  })

  return result
}
const toXAxisTemplate = (option: EChartsOption): Record<string, unknown> => {
  const xAxis = Array.isArray(option.xAxis) ? option.xAxis[0] : option.xAxis
  return (xAxis ?? {}) as Record<string, unknown>
}

export const createLineOption: ChartOptionBuilder = (data, config = {}) => {
  const option = deepClone(config)
  const cartesianData = normalizeCartesianData(data)
  const seriesTemplate = toSeriesTemplate(option)
  const xAxisTemplate = toXAxisTemplate(option)

  return createVisualDefaults(
    {
      ...option,
      xAxis: {
        type: 'category',
        ...xAxisTemplate,
        data: cartesianData.categories,
      },
      yAxis: option.yAxis ?? { type: 'value' },
      series: [
        mergeSeriesTemplate(
          {
            type: 'line',
            smooth: true,
            showSymbol: false,
            symbol: 'circle',
            symbolSize: 5,
            lineStyle: { width: 2, color: chartColors.primary },
            itemStyle: { color: chartColors.primary },
            areaStyle: {
              color: createLinearGradient(chartColors.primary, chartColors.primaryLight, 0.2, 0),
            },
          },
          seriesTemplate,
          cartesianData.values,
          'line',
        ),
      ],
    },
    'line',
    !hasCartesianData(data),
  )
}

export const createBarOption: ChartOptionBuilder = (data, config = {}) => {
  const option = deepClone(config)
  const cartesianData = normalizeCartesianData(data)
  const seriesTemplate = toSeriesTemplate(option)
  const xAxisTemplate = toXAxisTemplate(option)

  return createVisualDefaults(
    {
      ...option,
      xAxis: {
        type: 'category',
        ...xAxisTemplate,
        data: cartesianData.categories,
      },
      yAxis: option.yAxis ?? { type: 'value' },
      series: [
        mergeSeriesTemplate(
          {
            type: 'bar',
            barWidth: 12,
            barMaxWidth: 18,
            showBackground: true,
            backgroundStyle: { color: chartRgba.barTrack, borderRadius: [4, 4, 0, 0] },
            itemStyle: {
              color: createLinearGradient(chartColors.primary, chartColors.primaryLight, 0.92, 0.46),
              borderRadius: [4, 4, 1, 1],
            },
            emphasis: {
              focus: 'series',
              itemStyle: {
                shadowBlur: 8,
                shadowColor: chartRgba.crosshair,
              },
            },
          },
          seriesTemplate,
          cartesianData.values,
          'bar',
        ),
      ],
    },
    'bar',
    !hasCartesianData(data),
  )
}

export const createPieOption: ChartOptionBuilder = (data, config = {}) => {
  const option = deepClone(config)
  const pieData = normalizePieData(data)
  const seriesTemplate = toSeriesTemplate(option)

  return createVisualDefaults(
    {
      ...option,
      series: [
        mergeSeriesTemplate(
          {
            type: 'pie',
            avoidLabelOverlap: true,
            itemStyle: {
              borderColor: chartColors.background,
              borderWidth: 1,
              borderRadius: 3,
            },
            emphasis: { scale: true, scaleSize: 3 },
          },
          seriesTemplate,
          pieData,
          'pie',
        ),
      ],
    },
    'pie',
    !hasPieData(data),
  )
}

export const createGaugeOption: ChartOptionBuilder = (data, config = {}) => {
  const option = deepClone(config)
  const seriesTemplate = toSeriesTemplate(option)

  const sourceData = data as GaugeSourceData
  const value = typeof sourceData?.value === 'number' ? sourceData.value : 0
  const name = typeof sourceData?.name === 'string' ? sourceData.name : undefined
  const defaultSeries: Record<string, unknown> = {
    type: 'gauge',
    startAngle: 180,
    endAngle: 0,
    center: ['50%', '92%'],
    radius: 'auto',
    min: 0,
    max: 100,
    axisLine: {
      lineStyle: {
        width: 6,
        color: [[1, 'transparent']],
      },
    },
    pointer: {
      length: '70%',
      width: 4,
    },
    axisTick: { show: false },
    splitLine: {
      length: 12,
      lineStyle: {
        color: chartColors.textLight,
        width: 2,
      },
    },
    axisLabel: {
      distance: 8,
      color: chartColors.textSecondary,
    },
    title: {
      show: false,
    },
    detail: {
      show: true,
      fontSize: 14,
      fontWeight: 'bold',
      color: chartColors.textLight,
      offsetCenter: [0, -50],
      formatter: '{value}%',
    },
  }

  const gaugeOption: EChartsOption = {
    ...option,
    series: [
      {
        ...mergeOptionRecords(defaultSeries, seriesTemplate),
        data: [{ value, ...(name ? { name } : {}) }],
      },
    ],
  }

  return createVisualDefaults(gaugeOption, 'gauge', !hasGaugeData(data))
}
export const createBubbleOption: ChartOptionBuilder = (data, config = {}) => {
  const option = deepClone(config)
  const seriesTemplate = toSeriesTemplate(option)

  const sourceData = Array.isArray(data) ? data : []

  const bubbleData = sourceData.flatMap((item) => {
    if (Array.isArray(item)) {
      return [[toFiniteNumber(item[0]), toFiniteNumber(item[1]), Math.max(1, toFiniteNumber(item[2]))]]
    }
    if (!isRecord(item)) return []
    return [[toFiniteNumber(item.x), toFiniteNumber(item.y), Math.max(1, toFiniteNumber(item.z))]]
  })

  return createVisualDefaults(
    {
      ...option,
      xAxis: {
        type: 'value',
        ...(option.xAxis as Record<string, unknown>),
      },
      yAxis: {
        type: 'value',
        ...(option.yAxis as Record<string, unknown>),
      },
      series: [
        mergeSeriesTemplate(
          {
            type: 'scatter',
            itemStyle: { color: chartColors.accent, opacity: 0.78 },
            emphasis: {
              focus: 'series',
              itemStyle: { opacity: 1, shadowBlur: 10, shadowColor: chartRgba.accentSoft },
            },
          },
          seriesTemplate,
          bubbleData,
          'scatter',
        ),
      ],
    },
    'bubble',
    bubbleData.length === 0,
  )
}

interface GridHeatmapSourceData {
  x: number
  y: number
  value: number | boolean
}

export const createGridHeatmapOption: ChartOptionBuilder = (data, config = {}) => {
  const option = deepClone(config)
  const seriesTemplate = toSeriesTemplate(option)

  const sourceData = Array.isArray(data) ? data : []

  const normalizedSourceData = sourceData.flatMap((item): GridHeatmapSourceData[] => {
    if (!isRecord(item)) return []
    const value = typeof item.value === 'boolean' ? (item.value ? 1 : 0) : toFiniteNumber(item.value)
    return [{ x: toFiniteNumber(item.x), y: toFiniteNumber(item.y), value }]
  })

  const heatmapData = normalizedSourceData.map((item) => [item.x, item.y, item.value])

  const xCategories = Array.from(new Set(normalizedSourceData.map((d) => d.x))).sort((a, b) => a - b)
  const yCategories = Array.from(new Set(normalizedSourceData.map((d) => d.y))).sort((a, b) => a - b)

  return createVisualDefaults(
    {
      ...option,
      xAxis: {
        type: 'category',
        data: xCategories.map(String),
        splitArea: { show: true },
        ...((option.xAxis as Record<string, unknown>) || {}),
      },
      yAxis: {
        type: 'category',
        data: yCategories.map(String),
        splitArea: { show: true },
        ...((option.yAxis as Record<string, unknown>) || {}),
      },
      series: [
        mergeSeriesTemplate(
          {
            type: 'heatmap',
            itemStyle: { borderColor: chartColors.surface, borderWidth: 1 },
            emphasis: { itemStyle: { shadowBlur: 8, shadowColor: chartRgba.crosshair } },
          },
          seriesTemplate,
          heatmapData,
          'heatmap',
        ),
      ],
    },
    'gridHeatmap',
    normalizedSourceData.length === 0,
  )
}

export const chartMap: Record<ChartType, ChartOptionBuilder> = {
  line: createLineOption,
  bar: createBarOption,
  pie: createPieOption,
  gauge: createGaugeOption,
  bubble: createBubbleOption,
  gridHeatmap: createGridHeatmapOption,
}
