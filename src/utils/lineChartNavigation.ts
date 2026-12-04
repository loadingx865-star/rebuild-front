import type { ECharts } from '@/plugins/echarts'

/** Make the category slot clickable even when the actual/target bars are zero. */
export function bindLineChartNavigation(
  chart: ECharts,
  rows: readonly { lineCode: string }[],
  navigate: (line: string) => void,
): () => void {
  const host = chart.getDom()
  const handler = (event: MouseEvent): void => {
    if (!rows.length) return
    const rect = host.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const x = (event.clientX - rect.left) / rect.width * chart.getWidth()
    const y = (event.clientY - rect.top) / rect.height * chart.getHeight()
    const baseline = Number(chart.convertToPixel({ yAxisIndex: 0 }, 0))
    // Include the line labels below the axis, but exclude legends and Y-axis ticks.
    if (!Number.isFinite(baseline) || !chart.containPixel({ gridIndex: 0 }, [x, Math.min(y, baseline)])) return
    const first = Number(chart.convertToPixel({ xAxisIndex: 0 }, 0))
    const last = Number(chart.convertToPixel({ xAxisIndex: 0 }, rows.length - 1))
    if (!Number.isFinite(first) || !Number.isFinite(last)) return
    const band = rows.length > 1 ? (last - first) / (rows.length - 1) : chart.getWidth()
    if (!Number.isFinite(band) || band <= 0) return
    const index = Math.round((x - first) / band)
    const line = rows[index]?.lineCode.trim()
    if (line) navigate(line)
  }
  host.addEventListener('click', handler)
  host.addEventListener('dblclick', handler)
  return () => {
    host.removeEventListener('click', handler)
    host.removeEventListener('dblclick', handler)
  }
}
