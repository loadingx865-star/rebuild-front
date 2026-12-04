import type { EChartsOptionType } from '@/plugins/echarts'

type OptionRecord = Record<string, unknown>

/** Scale gauge decorations from a 100px reference radius, before the screen's CSS transform. */
export function fitProportionalGauge(option: EChartsOptionType, width: number, height: number): EChartsOptionType {
  if (width <= 0 || height <= 0) return option
  const source = option as OptionRecord
  const series = Array.isArray(source.series) ? source.series : source.series ? [source.series] : []
  return {
    ...source,
    series: series.map((item: OptionRecord) => {
      if (item.type !== 'gauge') return item
      const radius = item.radius ?? '75%'
      const radiusPx = typeof radius === 'number' ? radius
        : typeof radius === 'string' && radius.endsWith('%')
          ? Math.min(width, height) * Number.parseFloat(radius) / 200 : NaN
      if (!Number.isFinite(radiusPx) || radiusPx <= 0) return item
      // Reserve room beside the arc for end labels in narrow, tall cards.
      const fittedRadius = Math.min(radiusPx, width * 0.44)
      const scale = fittedRadius / 100
      const scaleFields = (value: unknown, fields: string[]): OptionRecord => {
        const record = (value ?? {}) as OptionRecord
        const result = { ...record }
        for (const field of fields) {
          if (typeof record[field] === 'number') result[field] = record[field] * scale
        }
        return result
      }
      const scaleLine = (value: unknown, fields: string[]): OptionRecord => {
        const result = scaleFields(value, fields)
        if (result.lineStyle) result.lineStyle = scaleFields(result.lineStyle, ['width'])
        return result
      }
      const scaleText = (value: unknown): OptionRecord => {
        const result = scaleFields(value, ['fontSize'])
        if (result.rich && typeof result.rich === 'object') {
          const rich: OptionRecord = {}
          for (const [name, style] of Object.entries(result.rich)) {
            rich[name] = scaleFields(style, ['fontSize'])
          }
          result.rich = rich
        }
        return result
      }
      return {
        ...item,
        radius: fittedRadius,
        axisLine: scaleLine(item.axisLine, []),
        axisTick: scaleLine(item.axisTick, ['distance', 'length']),
        splitLine: scaleLine(item.splitLine, ['distance', 'length']),
        axisLabel: scaleFields(item.axisLabel, ['distance', 'fontSize']),
        pointer: scaleFields(item.pointer, ['width']),
        detail: scaleText(item.detail),
        title: scaleText(item.title),
      }
    }),
  } as EChartsOptionType
}
