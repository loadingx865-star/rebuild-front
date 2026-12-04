import * as echarts from 'echarts/core'
import type { EChartsOption } from 'echarts'
import { BarChart, LineChart, PieChart, GaugeChart, ScatterChart, HeatmapChart, PictorialBarChart } from 'echarts/charts'
import {
  DatasetComponent,
  DataZoomComponent,
  GridComponent,
  GraphicComponent,
  LegendComponent,
  TooltipComponent,
  TransformComponent,
} from 'echarts/components'
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers'
/**
 * ⚠️ **必须显式注册，否则 `series.labelLayout` 全部哑掉**。
 *
 * ECharts 5+ 的 tree-shaking 构建里，`labelLayout`（`hideOverlap` / `moveOverlap`…）
 * 是一个独立的 feature；不 `use([LabelLayout])` 时传了也不会报错，只是**静默无效**。
 * 本项目 2026-09-28 前就没注册，因此 KBN-08 的 `hideOverlap: true` 一直是死代码，
 * KBN-16 主板维修的数值标签防重叠也只能靠硬写 position 错开。
 */
import { LabelLayout } from 'echarts/features'

echarts.use([
  LineChart,
  BarChart,
  PieChart,
  GaugeChart,
  ScatterChart,
  HeatmapChart,
  PictorialBarChart,
  DatasetComponent,
  DataZoomComponent,
  TransformComponent,
  GridComponent,
  GraphicComponent,
  TooltipComponent,
  LegendComponent,
  LabelLayout,
  CanvasRenderer,
  SVGRenderer,
])

export { echarts }
export type ECharts = ReturnType<typeof echarts.init>
export type EChartsOptionType = EChartsOption

export function initEChart(
  dom: HTMLElement,
  theme?: Parameters<typeof echarts.init>[1],
  opts?: Parameters<typeof echarts.init>[2],
): ECharts {
  return echarts.init(dom, theme, {
    ...opts,
    renderer: opts?.renderer ?? 'canvas',
  })
}
