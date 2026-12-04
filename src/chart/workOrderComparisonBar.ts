/** KBN-02 全量柱图布局：按标签预留类目宽度，超出面板的部分交给原生横向滚动。 */
export const COMPARISON_BAR_GAP_PERCENT = 10
export const COMPARISON_BAR_MIN_PX = 10
export const COMPARISON_BAR_MAX_PX = 46
export const COMPARISON_GRID_LEFT_PX = 70
export const COMPARISON_GRID_RIGHT_PX = 70
const CATEGORY_FILL_RATIO = 0.78
const MIN_CATEGORY_WIDTH_PX = 100

export interface ComparisonChartRow {
  type: string
  orderCount: number
  productCount: number
}

/** hostWidthPx 是完整图表宽度，categoryCount 是全部项目数。 */
export function resolveComparisonBarWidth(
  hostWidthPx: number,
  categoryCount: number,
  fallbackWidthPx = 14,
): number {
  const count = Math.max(Math.trunc(categoryCount) || 1, 1)
  if (!(hostWidthPx > 0)) return fallbackWidthPx

  const plotWidth = Math.max(60, hostWidthPx - COMPARISON_GRID_LEFT_PX - COMPARISON_GRID_RIGHT_PX)
  const raw = ((plotWidth / count) * CATEGORY_FILL_RATIO) / (2 + COMPARISON_BAR_GAP_PERCENT / 100)
  return Math.min(COMPARISON_BAR_MAX_PX, Math.max(COMPARISON_BAR_MIN_PX, Math.round(raw)))
}

export function resolveComparisonChartLayout(
  viewportWidthPx: number,
  rows: readonly ComparisonChartRow[],
  measureText: (text: string) => number,
) {
  let valueWidth = 0
  let pairLabelWidth = 0
  let categoryWidth = 0
  let productPeak = 0
  let orderPeak = 0
  for (const row of rows) {
    const orderLabelWidth = measureText(String(row.orderCount))
    const productLabelWidth = measureText(String(row.productCount))
    valueWidth = Math.max(valueWidth, orderLabelWidth, productLabelWidth)
    pairLabelWidth = Math.max(pairLabelWidth, (orderLabelWidth + productLabelWidth) / 2)
    categoryWidth = Math.max(categoryWidth, measureText(row.type))
    productPeak = Math.max(productPeak, row.productCount)
    orderPeak = Math.max(orderPeak, row.orderCount)
  }

  // 双轴标题至少70px；按顶部留白后向上取整的数量级预留千分位刻度宽度。
  const axisLabelWidth = (peak: number) => {
    const upperBound = 10 ** Math.ceil(Math.log10(Math.max(1, peak * 1.15)))
    return Math.ceil(measureText(upperBound.toLocaleString())) + 18
  }
  const gridLeft = Math.max(COMPARISON_GRID_LEFT_PX, axisLabelWidth(productPeak))
  const gridRight = Math.max(COMPARISON_GRID_RIGHT_PX, axisLabelWidth(orderPeak))
  // 数值居中于各自柱顶，预留同项目和相邻项目的标签宽度及少量留白。
  const bandWidth = Math.ceil(Math.max(MIN_CATEGORY_WIDTH_PX, categoryWidth + 16, valueWidth * 2 + 24))
  const width = Math.max(viewportWidthPx || 0, rows.length * bandWidth) + gridLeft + gridRight
  const barWidth = resolveComparisonBarWidth(
    width - gridLeft - gridRight + COMPARISON_GRID_LEFT_PX + COMPARISON_GRID_RIGHT_PX,
    rows.length,
  )
  const barGapPercent = Math.max(COMPARISON_BAR_GAP_PERCENT, Math.ceil(((pairLabelWidth + 8) / barWidth - 1) * 100))
  return { width, barWidth, barGapPercent, gridLeft, gridRight, bandWidth }
}
