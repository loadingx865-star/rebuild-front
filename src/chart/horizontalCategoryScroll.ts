/**
 * 横向滚动类目轴柱图（`HorizontalScrollingChart.vue` 外壳）的**纯计算层**。
 *
 * 用户口径（2026-10-21，两块看板同一句要求）：
 *   「滚动条左右拖动时是将显示不全的图表柱图拖动出来，不是要做成范围滚动条，
 *     需要实现的效果类似 CSS 的 `overflow: auto` 的那种滚动条，Y 轴需要始终保持在当前位置」。
 * 即：**不用** ECharts `dataZoom`（范围滑块只改数据窗口），而是
 *   ① 画布按全部类目一次画完并撑宽；
 *   ② 外侧视口 `overflow-x: auto`，拖动只平移 `scrollLeft`；
 *   ③ Y 轴单独一张固定画布，两张画布共用同一组 min/max/interval。
 *
 * 这些函数被两个看板共用（KBN-01 主要工站产能 / KBN-08 人力堆叠分析），
 * 放在这里是为了能在 node 里直接断言，不必起浏览器。
 */

/** 一屏内容对应的画布宽度。 */
export interface CategoryCanvasMetrics {
  /** 一屏内类目绘图区的宽度（= 视口宽 − 画布左侧留白）。 */
  plotWidth: number
  /** 单个类目的 band 宽（柱宽百分比就是相对它算的）。 */
  bandWidth: number
  /** 整张画布宽度（含左侧留白）。 */
  canvasWidth: number
  /** 可滚动量：0 表示一屏放得下、不需要滚动条（自绘滚动条据此隐藏轨道）。 */
  maxScroll: number
}

export function resolveCategoryCanvasMetrics(
  viewportWidthPx: number,
  itemCount: number,
  visibleCount: number,
  gridLeftPx = 0,
): CategoryCanvasMetrics {
  const viewport = Math.max(0, Number(viewportWidthPx) || 0)
  const left = Math.min(Math.max(0, Number(gridLeftPx) || 0), viewport)
  const plotWidth = Math.max(0, viewport - left)
  const perScreen = Math.max(1, Math.trunc(Number(visibleCount)) || 1)
  const count = Math.max(0, Math.trunc(Number(itemCount)) || 0)
  const ratio = Math.max(1, count / perScreen)
  const canvasWidth = left + plotWidth * ratio
  // ECharts 把画布绘图区按「类目数」均分 band：类目少于一屏时按类目数分，否则按每屏数分。
  const bandDivisor = count === 0 ? perScreen : Math.min(perScreen, count)
  const bandWidth = count === 0 ? 0 : plotWidth / bandDivisor
  return {
    plotWidth,
    bandWidth,
    canvasWidth,
    maxScroll: Math.max(0, canvasWidth - viewport),
  }
}

/** 系列里一个数据点可能是裸数字，也可能是 `{ value: number }`（带 itemStyle/label 的写法）。 */
function numericValueOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (value && typeof value === 'object' && 'value' in value) {
    const inner = (value as { value?: unknown }).value
    return typeof inner === 'number' && Number.isFinite(inner) ? inner : null
  }
  return null
}

/**
 * Y 轴需要覆盖的最大值。
 *
 * ⚠️ 堆叠柱不能只取「单系列最大值」：ECharts 里 `stack` 相同的系列会在同一根柱上累加，
 * 刻度必须按**每个类目的堆叠合计**算，否则柱子会顶出绘图区（KBN-08 人力堆叠就是这种情况）。
 */
export function resolveSeriesAxisMaximum(series: readonly unknown[]): number {
  let plainMaximum = 0
  const stackedTotals = new Map<string, number[]>()
  for (const item of series as Array<Record<string, unknown>>) {
    if (!item || !Array.isArray(item.data)) continue
    const stackKey = typeof item.stack === 'string' && item.stack ? item.stack : null
    item.data.forEach((raw, index) => {
      const value = numericValueOf(raw)
      if (value === null) return
      if (!stackKey) {
        plainMaximum = Math.max(plainMaximum, value)
        return
      }
      const totals = stackedTotals.get(stackKey) ?? []
      totals[index] = (totals[index] ?? 0) + value
      stackedTotals.set(stackKey, totals)
    })
  }
  for (const totals of stackedTotals.values()) {
    for (const total of totals) {
      if (typeof total === 'number' && Number.isFinite(total)) plainMaximum = Math.max(plainMaximum, total)
    }
  }
  return plainMaximum
}

/**
 * 「好看的」刻度：1/2/5 × 10ⁿ 的步长，5 等分，从 0 起。
 *
 * 两张画布（滚动柱图 / 固定 Y 轴）都吃这一份 min/max/interval，所以柱高与刻度必然对齐；
 * 也正因为区间是显式给定的，滚动、隐藏系列都不会让刻度跳动。
 *
 * `integer: true`（KBN-05 生产工序WIP看板的「工单数量」轴）：离散计数轴不允许出现
 * 0.2 一档的刻度 —— 步长抬到 ≥1 的整数（最大值 3 人/单时是 0~3 间隔 1，而不是
 * 0~1 间隔 0.2）。不传时行为与历史版本逐位相同（KBN-01 / KBN-08 都在用默认分支）。
 */
export function resolveNiceValueAxis(
  maximumValue: number,
  options: { integer?: boolean } = {},
): { min: number; max: number; interval: number } {
  const maximum = Number.isFinite(maximumValue) && maximumValue > 0 ? maximumValue : 100
  const rawStep = maximum / 5
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)))
  const niceStep = ([1, 2, 5, 10].find((step) => step * magnitude >= rawStep) ?? 10) * magnitude
  const interval = options.integer ? Math.max(1, Math.ceil(niceStep)) : niceStep
  return { min: 0, max: Math.ceil(maximum / interval) * interval, interval }
}

/**
 * 旋转的横轴标签在画布左侧需要的留白。
 *
 * 为什么需要：类目标签 `rotate: 35` 时，文字从刻度点**向左下**伸出，横向占
 * `文字宽 × cos(35°)`。在不滚动的老实现里 ECharts 的 `grid.containLabel` 会自动补这段留白；
 * 换成原生滚动后绘图区从画布 x=0 起，首条标签会被视口左边界裁掉半截 —— 所以显式留出来。
 * （滚动之后这条留白会跟着滚出视口，属于横向滚动的正常表现。）
 */
export function resolveRotatedLabelPad(
  labels: readonly unknown[],
  rotateDeg: number,
  measureText: (text: string) => number,
  maxPadPx = 150,
): number {
  let widest = 0
  for (const label of labels) {
    if (label === null || label === undefined) continue
    const width = measureText(String(label))
    if (Number.isFinite(width)) widest = Math.max(widest, width)
  }
  if (widest <= 0) return 0
  const radians = (Math.max(0, Math.min(90, rotateDeg)) * Math.PI) / 180
  return Math.min(maxPadPx, Math.ceil(widest * Math.cos(radians)))
}

/**
 * 旋转的横轴标签在绘图区**底部**需要的高度。
 *
 * 旋转 θ 后文字外包高 = 宽 × sin θ + 行高 × cos θ（行高按 ECharts 常规 1.2 × 字号估），
 * 再加轴标签与轴线之间的 `margin`。旧实现靠 `grid.containLabel: true` 自动让位，
 * 原生滚动下没有这种自动让位，底部空间给少了标签会被画布下边缘裁掉。
 */
export function resolveRotatedLabelSpace(
  labels: readonly unknown[],
  rotateDeg: number,
  fontSizePx: number,
  measureText: (text: string) => number,
  marginPx = 14,
): number {
  let widest = 0
  for (const label of labels) {
    if (label === null || label === undefined) continue
    const width = measureText(String(label))
    if (Number.isFinite(width)) widest = Math.max(widest, width)
  }
  const radians = (Math.max(0, Math.min(90, rotateDeg)) * Math.PI) / 180
  const fontSize = Number.isFinite(fontSizePx) && fontSizePx > 0 ? fontSizePx : 12
  const tallest = widest * Math.sin(radians) + fontSize * 1.2 * Math.cos(radians)
  return Math.ceil(Math.max(0, marginPx) + tallest)
}

/**
 * 固定 Y 轴栏宽度：刻度文字与轴名里更宽的那个 + 一点余量。
 *
 * 固定轴画布是独立窄栏（`overflow: hidden`），宽度不够会把刻度或轴名裁掉，
 * 因此这里按真实文字宽度算，而不是写死一个常数。
 */
export function resolveValueAxisColumnWidth(
  axisMaximumValue: number,
  axisName: string,
  measureText: (text: string) => number,
  paddingPx = 14,
  minWidthPx = 56,
): number {
  const extent = resolveNiceValueAxis(axisMaximumValue)
  const ticks: string[] = []
  for (let value = extent.min; value <= extent.max + 1e-9; value += extent.interval) {
    ticks.push(String(Math.round(value)))
  }
  let widest = measureText(String(axisName ?? ''))
  for (const tick of ticks) widest = Math.max(widest, measureText(tick))
  return Math.ceil(Math.max(minWidthPx, widest + paddingPx))
}
