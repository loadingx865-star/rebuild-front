import type { EChartsOption } from 'echarts'
import { chartMap, type ChartOptionBuilder } from '@/chart/chartMap'
import {
  applyDashboardChartVisualPreset,
  type DashboardChartVisualPreset,
  type DashboardTheme,
} from '@/chart/dashboardTheme'

export interface ChartEngineInput {
  type: string
  data: unknown
  config?: EChartsOption
  /** 可选视觉预设；不传时保留调用方原有 option 行为。 */
  visualPreset?: DashboardChartVisualPreset
  theme?: DashboardTheme
}

export interface ConfigDrivenChartConfig extends Record<string, unknown> {
  categoryField?: string
  xField?: string
  yField?: string
  zField?: string
  nameField?: string
  valueField?: string
  rowsField?: string
  colsField?: string
  option?: EChartsOption
  visualPreset?: DashboardChartVisualPreset
  theme?: DashboardTheme
}

export interface ConfigDrivenChartInput {
  type: string
  data: unknown
  config?: ConfigDrivenChartConfig
}

export interface ConfigParserResult {
  data: unknown
  option?: EChartsOption
}

export type ChartConfigParser = (input: ConfigDrivenChartInput) => ConfigParserResult

const RESERVED_CONFIG_KEYS = new Set([
  'categoryField',
  'xField',
  'yField',
  'zField',
  'nameField',
  'valueField',
  'rowsField',
  'colsField',
  'option',
  'visualPreset',
  'theme',
])
const FALLBACK_CARTESIAN_DATA = {
  categories: ['N/A'],
  values: [0],
}
const FALLBACK_PIE_DATA = [{ name: 'N/A', value: 0 }]

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function cloneOption<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value
  }

  const cloneValue = (source: unknown, cache: WeakMap<object, unknown>): unknown => {
    if (source === null || typeof source !== 'object') return source

    const cached = cache.get(source)
    if (cached) return cached

    if (source instanceof Date) return new Date(source.getTime())
    if (source instanceof RegExp) return new RegExp(source.source, source.flags)

    const target: unknown = Array.isArray(source) ? [] : {}
    cache.set(source, target)
    Object.keys(source as Record<string, unknown>).forEach((key) => {
      ;(target as Record<string, unknown>)[key] = cloneValue((source as Record<string, unknown>)[key], cache)
    })
    return target
  }

  return cloneValue(value, new WeakMap<object, unknown>()) as T
}

function toFiniteNumber(value: unknown): number {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : 0
}

function extractOptionTemplate(config?: ConfigDrivenChartConfig): EChartsOption | undefined {
  if (!config) {
    return undefined
  }

  const inlineOption: Record<string, unknown> = {}
  Object.entries(config).forEach(([key, value]) => {
    if (!RESERVED_CONFIG_KEYS.has(key)) {
      inlineOption[key] = value
    }
  })

  const hasInlineOption = Object.keys(inlineOption).length > 0
  const nestedOption = isRecord(config.option) ? (cloneOption(config.option) as EChartsOption) : undefined

  if (hasInlineOption && nestedOption) {
    return mergeOptionRecords(inlineOption, nestedOption as Record<string, unknown>) as EChartsOption
  }

  if (hasInlineOption) {
    return inlineOption as EChartsOption
  }

  return nestedOption
}

function mergeOptionRecords(base: Record<string, unknown>, override: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base }

  Object.entries(override).forEach(([key, value]) => {
    const currentValue = result[key]
    const canMerge = isRecord(currentValue) && isRecord(value)
    result[key] = canMerge ? mergeOptionRecords(currentValue, value) : value
  })

  return result
}

function parseCartesianConfig(input: ConfigDrivenChartInput): ConfigParserResult {
  const sourceData = input.data
  const xField = typeof input.config?.xField === 'string' ? input.config.xField : 'time'
  const yField = typeof input.config?.yField === 'string' ? input.config.yField : 'value'

  if (Array.isArray(sourceData)) {
    const categories: string[] = []
    const values: number[] = []

    sourceData.forEach((item, index) => {
      if (!isRecord(item)) {
        return
      }

      const xValue = item[xField] ?? item.name ?? item.x ?? index
      const yValue = item[yField] ?? item.value ?? item.y ?? 0

      categories.push(String(xValue))
      values.push(toFiniteNumber(yValue))
    })

    return {
      data: categories.length > 0 ? { categories, values } : FALLBACK_CARTESIAN_DATA,
      option: extractOptionTemplate(input.config),
    }
  }

  if (isRecord(sourceData)) {
    if (Array.isArray(sourceData.categories) && Array.isArray(sourceData.values)) {
      return {
        data: sourceData,
        option: extractOptionTemplate(input.config),
      }
    }

    if (Array.isArray(sourceData[xField]) && Array.isArray(sourceData[yField])) {
      const categories = (sourceData[xField] as unknown[]).map((item) => String(item))
      const values = (sourceData[yField] as unknown[]).map((item) => toFiniteNumber(item))
      return {
        data: { categories, values },
        option: extractOptionTemplate(input.config),
      }
    }

    const entries = Object.entries(sourceData).filter(([, value]) => Number.isFinite(Number(value)))
    if (entries.length > 0) {
      return {
        data: {
          categories: entries.map(([key]) => key),
          values: entries.map(([, value]) => toFiniteNumber(value)),
        },
        option: extractOptionTemplate(input.config),
      }
    }
  }

  return {
    data: FALLBACK_CARTESIAN_DATA,
    option: extractOptionTemplate(input.config),
  }
}

function parsePieConfig(input: ConfigDrivenChartInput): ConfigParserResult {
  const sourceData = input.data
  const nameField = typeof input.config?.nameField === 'string' ? input.config.nameField : 'name'
  const valueField = typeof input.config?.valueField === 'string' ? input.config.valueField : 'value'

  if (Array.isArray(sourceData)) {
    const pieData = sourceData
      .map((item, index) => {
        if (!isRecord(item)) {
          return null
        }

        const name = item[nameField] ?? item.name ?? `item-${index}`
        const value = item[valueField] ?? item.value ?? 0

        return {
          name: String(name),
          value: toFiniteNumber(value),
        }
      })
      .filter((item): item is { name: string; value: number } => item !== null)

    return {
      data: pieData.length > 0 ? pieData : FALLBACK_PIE_DATA,
      option: extractOptionTemplate(input.config),
    }
  }

  if (isRecord(sourceData)) {
    const entries = Object.entries(sourceData).filter(([, value]) => Number.isFinite(Number(value)))
    if (entries.length > 0) {
      return {
        data: entries.map(([name, value]) => ({
          name,
          value: toFiniteNumber(value),
        })),
        option: extractOptionTemplate(input.config),
      }
    }
  }

  return {
    data: FALLBACK_PIE_DATA,
    option: extractOptionTemplate(input.config),
  }
}

function passthroughConfigParser(input: ConfigDrivenChartInput): ConfigParserResult {
  return {
    data: input.data,
    option: extractOptionTemplate(input.config),
  }
}

function parseGaugeConfig(input: ConfigDrivenChartInput): ConfigParserResult {
  const sourceData = input.data

  if (isRecord(sourceData) && 'value' in sourceData) {
    const name = typeof sourceData.name === 'string' ? { name: sourceData.name } : {}
    return {
      data: { value: toFiniteNumber(sourceData.value), ...name },
      option: extractOptionTemplate(input.config),
    }
  }

  if (typeof sourceData === 'number') {
    return {
      data: { value: toFiniteNumber(sourceData) },
      option: extractOptionTemplate(input.config),
    }
  }

  return {
    data: { value: 0 },
    option: extractOptionTemplate(input.config),
  }
}

function parseBubbleConfig(input: ConfigDrivenChartInput): ConfigParserResult {
  const sourceData = input.data
  const xField = typeof input.config?.xField === 'string' ? input.config.xField : 'x'
  const yField = typeof input.config?.yField === 'string' ? input.config.yField : 'y'
  const zField = typeof input.config?.zField === 'string' ? input.config.zField : 'z'
  const nameField = typeof input.config?.nameField === 'string' ? input.config.nameField : 'name'

  if (Array.isArray(sourceData)) {
    const bubbleData = sourceData
      .map((item, index) => {
        if (!isRecord(item)) {
          return null
        }

        const x = toFiniteNumber(item[xField] ?? item.x ?? 0)
        const y = toFiniteNumber(item[yField] ?? item.y ?? 0)
        const z = toFiniteNumber(item[zField] ?? item.z ?? 10)
        const name = String(item[nameField] ?? item.name ?? `item-${index}`)

        return { x, y, z, name }
      })
      .filter((item): item is { x: number; y: number; z: number; name: string } => item !== null)

    return {
      data: bubbleData.length > 0 ? bubbleData : [{ x: 0, y: 0, z: 1, name: 'N/A' }],
      option: extractOptionTemplate(input.config),
    }
  }

  return {
    data: [{ x: 0, y: 0, z: 1, name: 'N/A' }],
    option: extractOptionTemplate(input.config),
  }
}

function parseGridHeatmapConfig(input: ConfigDrivenChartInput): ConfigParserResult {
  const sourceData = input.data

  if (Array.isArray(sourceData)) {
    const heatmapData = sourceData
      .map((item, index) => {
        if (!isRecord(item)) {
          return null
        }

        const x = toFiniteNumber(item.x ?? index % 20)
        const y = toFiniteNumber(item.y ?? Math.floor(index / 20))
        const value = typeof item.value === 'boolean' ? (item.value ? 1 : 0) : toFiniteNumber(item.value)

        return { x, y, value }
      })
      .filter((item): item is { x: number; y: number; value: number } => item !== null)

    return {
      data: heatmapData.length > 0 ? heatmapData : [{ x: 0, y: 0, value: 0 }],
      option: extractOptionTemplate(input.config),
    }
  }

  return {
    data: [{ x: 0, y: 0, value: 0 }],
    option: extractOptionTemplate(input.config),
  }
}

const defaultConfigParsers: Record<string, ChartConfigParser> = {
  line: parseCartesianConfig,
  bar: parseCartesianConfig,
  pie: parsePieConfig,
  gauge: parseGaugeConfig,
  bubble: parseBubbleConfig,
  gridHeatmap: parseGridHeatmapConfig,
}

export class ChartEngine {
  private readonly builders: Record<string, ChartOptionBuilder>
  private readonly configParsers: Record<string, ChartConfigParser>

  constructor(
    initialBuilders: Record<string, ChartOptionBuilder> = chartMap,
    initialConfigParsers: Record<string, ChartConfigParser> = defaultConfigParsers,
  ) {
    this.builders = { ...initialBuilders }
    this.configParsers = { ...initialConfigParsers }
  }

  register(type: string, builder: ChartOptionBuilder): void {
    this.builders[type] = builder
  }

  registerConfigParser(type: string, parser: ChartConfigParser): void {
    this.configParsers[type] = parser
  }

  generate(input: ChartEngineInput): EChartsOption {
    const builder = this.builders[input.type]
    if (!builder) {
      throw new Error(`[ChartEngine] Unsupported chart type: ${input.type}`)
    }

    const option = builder(input.data, input.config)
    return input.visualPreset ? applyDashboardChartVisualPreset(option, input.visualPreset, input.theme) : option
  }

  generateByConfig(input: ConfigDrivenChartInput): EChartsOption {
    const parser = this.configParsers[input.type] ?? passthroughConfigParser
    const parsed = parser(input)

    return this.generate({
      type: input.type,
      data: parsed.data,
      config: parsed.option,
      visualPreset: input.config?.visualPreset,
      theme: input.config?.theme,
    })
  }

  getSupportedTypes(): string[] {
    return Object.keys(this.builders)
  }
}

export const chartEngine = new ChartEngine(chartMap, defaultConfigParsers)

export const createChartOption = (input: ChartEngineInput): EChartsOption => chartEngine.generate(input)

export const createChartOptionByConfig = (input: ConfigDrivenChartInput): EChartsOption =>
  chartEngine.generateByConfig(input)

export const registerChartType = (type: string, builder: ChartOptionBuilder, parser?: ChartConfigParser): void => {
  chartEngine.register(type, builder)
  if (parser) {
    chartEngine.registerConfigParser(type, parser)
  }
}

export const registerChartConfigParser = (type: string, parser: ChartConfigParser): void => {
  chartEngine.registerConfigParser(type, parser)
}

export const defaultCartesianConfigParser = parseCartesianConfig
export const defaultPieConfigParser = parsePieConfig
