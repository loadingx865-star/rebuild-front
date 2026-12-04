/**
 * KBN-08 线体人员出勤看板「人力堆叠分析」横向滚动口径回归（不启动浏览器）。
 *
 * 用户口径（2026-10-21，原话）：
 *   「线体人员出勤看板的人力堆叠分析图表的滚动条也要修改」——沿用当天线体看板同一句裁定：
 *   「滚动条左右拖动时是将**显示不全的图表柱图拖动出来**，不是要做成范围滚动条，
 *     需要实现的效果类似于 CSS 的 `overflow: auto` 的那种滚动条，Y 轴需要始终保持在当前位置」。
 *
 * 改前：ECharts `dataZoom` 滑块（范围滚动条）+ `workforceWindowStart` 改数据窗口；
 * 改后：与线体看板共用 `HorizontalScrollingChart`（左侧固定 Y 轴 + 原生横向滚动视口 + 自绘滚动条）。
 *
 * 追加要求（同一天）：「人力堆叠分析图表底部的类似页码的控件需要去掉 滚动条下移
 *   现在挡住 x 轴的 label 了」→ R33 的 `‹ 1-16 / 20 ›` 翻页按钮**整体删除**，
 *   导航只靠底部滚动条；同时画布底部让出一条 16px 的滚动条带（`scrollbar-band`），
 *   滑块落在画布之外，不再压住旋转 35° 的线体名。
 *
 * 钉住 6 类不变量：
 *   E1 数据面：option 不再有 `dataZoom` / `grid`，横轴与三根堆叠柱都是**全部**线体。
 *   E2 几何：固定 Y 轴栏宽 / 旋转标签左溢出与底部空间都由量测算出（不是写死的魔法数）。
 *   E3 一屏 16 条 + 堆叠刻度：真实 option 做 SSR，全部线体都画出来；第 17 条起必须在首屏之外；
 *      两张画布的 Y 像素严格一致（堆叠合计决定刻度上界，柱子不得顶出绘图区）。
 *   E4 页码控件已删除：DOM / 样式 / 脚本状态都不再存在，导航只靠底部滚动条。
 *   E5 滚动条不压标签：画布底部让出的带高 ≥ 滑块高度，滑块落在画布之外；不滚动时不白占。
 *   E6 模板：面板用外套组件、传参正确。
 *   E7 不残留范围滚动条口径（组件内 `dataZoom: []`、option 内无 slider）。
 *
 * 运行：`npm run test:kbn08-workforce-scroll`
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import postcss from 'postcss'
import ts from 'typescript'
import * as echarts from 'echarts'
import { parse as parseSfc } from '@vue/compiler-sfc'
import { baseParse } from '@vue/compiler-dom'
import { chartColors, chartRgba } from '../src/config/chartColors.ts'
import { applyDashboardChartVisualPreset } from '../src/chart/dashboardTheme.ts'
import {
  resolveCategoryCanvasMetrics,
  resolveNiceValueAxis,
  resolveRotatedLabelPad,
  resolveRotatedLabelSpace,
  resolveSeriesAxisMaximum,
  resolveValueAxisColumnWidth,
} from '../src/chart/horizontalCategoryScroll.ts'

const results: Array<{ name: string; ok: boolean; message?: string }> = []

function test(name: string, fn: () => void): void {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const viewSource = read('src/views/dashboard/KeyPersonnelAttendanceDashboard.vue')
const chartSource = read('src/components/chart/HorizontalScrollingChart.vue')

const sliceBetween = (source: string, startMarker: string, endMarker: string) => {
  const start = source.indexOf(startMarker)
  const end = source.indexOf(endMarker, start)
  assert.ok(start >= 0, `找不到起点：${startMarker}`)
  assert.ok(end > start, `找不到终点：${endMarker}`)
  return source.slice(start, end)
}
/** 去掉行注释、块注释与模板注释，只留可执行代码/模板结构（避免历史注释里的名字造成误报）。 */
const stripComments = (source: string) =>
  source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1')

const toJs = (code: string) => ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value))

/**
 * 与 mock/接口同形状的线体数据。
 *
 * · 线体名长度直接影响旋转标签的留白量测；
 * · **每条线都缺员 18 人**：堆叠合计 = 需求（例如 58），而单系列最大值只有 40 ——
 *   两者差得足够远，「Y 轴上限必须按堆叠合计算」才是可判定的
 *   （若两者只差 1~2 人，会被 nice 取整抹平，测试就白写了）。
 */
const lineRows = (count: number) =>
  Array.from({ length: count }, (_, index) => {
    const required = 40 + (index % 7) * 3
    const actual = Math.max(1, required - 18)
    return {
      lineName: `23S${String(index + 1).padStart(2, '0')}`,
      required,
      actual,
      difference: actual - required,
      attendanceRate: required === 0 ? 0 : (actual / required) * 100,
      processSection: 'SMT',
    }
  })

// ── 视图侧：真实 `workforceStackOption` + `workforceChartLayout` + 滚动状态 ─────────────
const viewCode = toJs(
  `${sliceBetween(viewSource, '/** R33：横轴一屏展示的线体数', 'const handleDataUpdate')}
globalThis.extracted = {
  WORKFORCE_VISIBLE_LINE_COUNT, WORKFORCE_SCROLLBAR_BAND_PX, WORKFORCE_CATEGORY_LABEL_ROTATE,
  workforceLineCount, workforceVisibleCount, workforceScrollable, workforceBarLayout,
  workforceStackOption, workforceChartLayout,
}`,
)

type ViewContext = {
  option: any
  layout: { axisWidth: number; labelPad: number; gridBottom: number }
  visibleCount: number
  scrollBand: number
  rotate: number
}

const runView = (rows: ReturnType<typeof lineRows>): ViewContext & { extracted: any } => {
  const context = vm.createContext({
    computed: (fn: () => unknown) => ({ get value() { return fn() } }),
    ref: (value: unknown) => ({ value }),
    CHART_FONT_SIZE: 22,
    echarts,
    chartColors,
    chartRgba,
    scopedLineAttendanceData: { value: rows },
    lineAttendanceSegments: { value: [] },
    personnelAttendanceSegments: { value: [] },
    formatRate: (value: number) => `${value.toFixed(1)}%`,
    resolveRotatedLabelPad,
    resolveRotatedLabelSpace,
    resolveSeriesAxisMaximum,
    resolveValueAxisColumnWidth,
    resolveNiceValueAxis,
    resolveCategoryCanvasMetrics,
  })
  vm.runInContext(viewCode, context)
  const extracted = (context as unknown as { extracted: any }).extracted
  return {
    extracted,
    option: extracted.workforceStackOption.value,
    layout: extracted.workforceChartLayout.value,
    visibleCount: extracted.WORKFORCE_VISIBLE_LINE_COUNT,
    scrollBand: extracted.WORKFORCE_SCROLLBAR_BAND_PX,
    rotate: extracted.WORKFORCE_CATEGORY_LABEL_ROTATE,
  }
}

// ── 外套组件侧：真实 `barsOption` / `axisOption` / 滚动状态 ─────────────────────────────
const chartCode = toJs(
  `${sliceBetween(chartSource, 'const canvasMetrics = computed', '\n</script>')}
globalThis.extracted = { canvasMetrics, chartStyle, rootStyle, yAxis, barsOption, axisOption, viewportLabel }`,
)

const runChart = (props: Record<string, unknown>, viewportWidth = 1240, viewportHeight = 380) => {
  const context = vm.createContext({
    computed: (fn: () => unknown) => ({ get value() { return fn() } }),
    ref: (value: unknown) => ({ value }),
    props,
    viewportWidth: { value: viewportWidth },
    viewportHeight: { value: viewportHeight },
    resolveCategoryCanvasMetrics,
    resolveNiceValueAxis,
    resolveSeriesAxisMaximum,
  })
  vm.runInContext(chartCode, context)
  return (context as unknown as { extracted: any }).extracted
}

/** 与模板一致的入参（`KeyPersonnelAttendanceDashboard.vue` 里 `HorizontalScrollingChart` 的绑定）。 */
const chartPropsFor = (view: ViewContext & { extracted: any }, viewportWidth = 1240) => {
  void viewportWidth
  return {
    option: view.option,
    itemCount: view.option.xAxis.data.length,
    visibleCount: view.visibleCount,
    axisWidth: view.layout.axisWidth,
    gridTop: 42,
    gridBottom: view.layout.gridBottom,
    gridLeft: view.layout.labelPad,
    trailingInset: 14,
    scrollbarBand: view.extracted.workforceScrollable.value ? view.scrollBand : 0,
    legendItems: [],
    visualPreset: 'business-dark',
    title: '人力堆叠分析',
    itemUnit: '条线体',
  }
}

// ══ E1：数据面（不再是范围滚动条，横轴是全量线体）═════════════════════════════════════
test('E1 workforceStackOption 不得再有 dataZoom / grid（用户口径「不是范围滚动条」）', () => {
  for (const count of [0, 1, 16, 17, 40]) {
    const { option } = runView(lineRows(count))
    assert.equal(option.dataZoom, undefined, `线体数 ${count}：dataZoom 必须不存在`)
    assert.equal(option.grid, undefined, `线体数 ${count}：grid 由外套组件按量测结果统一给`)
    assert.equal(option.xAxis.data.length, count, `线体数 ${count}：横轴必须是全部线体`)
    // 三根堆叠柱（出勤达标 / 不达标 / 富余）都必须是全量数据。
    for (const series of option.series) {
      assert.equal(series.data.length, count, `系列「${series.name}」数据必须全量（不得按窗口裁剪）`)
      assert.equal(series.stack, 'workforce', '三根柱必须仍共用一个 stack')
    }
  }
  assert.match(viewSource, /旧版 `dataZoom` 是范围滑块（锁 16 条的数据窗口）—— 删除/)
})

test('E2 横轴线体顺序与数据一一对应（tooltip 的 dataIndex 仍能回指到线体）', () => {
  const rows = lineRows(20)
  const { option } = runView(rows)
  assert.deepEqual(plain(option.xAxis.data), rows.map((row) => row.lineName))
  // 堆叠合计 = max(需求, 实到)：三根柱之和就是 tooltip 里的口径。
  const totals = rows.map((_, index) => option.series.reduce((sum: number, series: any) => sum + series.data[index].value, 0))
  assert.deepEqual(totals, rows.map((row) => Math.max(row.required, row.actual)))
})

// ══ E2：几何（轴栏宽 / 旋转标签留白都由量测给出）══════════════════════════════════════
test('E3 固定 Y 轴栏宽按「刻度文字 / 轴名」量测，且容得下最大刻度', () => {
  const rows = lineRows(20)
  const { layout, option } = runView(rows)
  const axisMaximum = resolveSeriesAxisMaximum(option.series)
  const expected = resolveValueAxisColumnWidth(axisMaximum, '人数', (text: string) =>
    echarts.format.getTextRect(text, "22px 'Microsoft YaHei', 'PingFang SC', sans-serif").width,
  )
  assert.equal(layout.axisWidth, expected)
  assert.ok(layout.axisWidth >= 56, `轴栏不得窄于 56px（轴名「人数」需要），实际 ${layout.axisWidth}`)
  assert.ok(layout.axisWidth <= 120, `轴栏不得过宽（会白占绘图区），实际 ${layout.axisWidth}`)
  const extent = resolveNiceValueAxis(axisMaximum)
  const widestTick = echarts.format.getTextRect(
    String(extent.max),
    "22px 'Microsoft YaHei', 'PingFang SC', sans-serif",
  ).width
  assert.ok(layout.axisWidth >= widestTick, '最大刻度文字不得被窄栏裁掉')
})

test('E4 旋转 35° 的线体名：左溢出留白与底部空间都按文字宽度算', () => {
  const shortNames = runView(lineRows(20).map((row) => ({ ...row, lineName: 'S1' })))
  const longNames = runView(lineRows(20).map((row) => ({ ...row, lineName: 'PRODUCTION-LINE-01' })))
  assert.ok(longNames.layout.labelPad > shortNames.layout.labelPad, '线体名越长，左溢出留白必须越大')
  assert.ok(shortNames.layout.labelPad >= 0)
  assert.ok(longNames.layout.labelPad <= 150, '左溢出留白必须有上限（否则画布会被标签挤空）')
  // 底部：非滚动时 = 旋转标签高度；滚动时再加滚动条那条带。
  const plainRows = lineRows(16)
  const notScrollable = runView(plainRows)
  assert.equal(notScrollable.extracted.workforceScrollable.value, false, '16 条不该出现滚动条')
  assert.equal(notScrollable.layout.gridBottom, Math.ceil(notScrollable.layout.gridBottom))
  const scrollableView = runView(lineRows(20))
  assert.equal(scrollableView.extracted.workforceScrollable.value, true)
  assert.equal(
    scrollableView.layout.gridBottom - notScrollable.layout.gridBottom,
    0,
    'gridBottom 只算旋转标签：滚动条那条带由外套组件的 padding-bottom 让，不再叠加',
  )
  assert.ok(scrollableView.scrollBand >= 10, `滚动条带必须不小于滑块高度 10px，实际 ${scrollableView.scrollBand}`)
  assert.ok(scrollableView.layout.gridBottom > 60, '旋转标签本身就需要不小的底部空间')
})

// ══ E3：一屏 16 条 + 堆叠刻度（真实 option 做 SSR）════════════════════════════════════
test('E5 一屏 16 条：全部线体都画出来，第 17 条起必须落在首屏之外', () => {
  const viewportWidth = 1240
  const rows = lineRows(20)
  const view = runView(rows)
  const props = chartPropsFor(view)
  const logic = runChart(props, viewportWidth, 380)
  const { canvasWidth, maxScroll } = logic.canvasMetrics.value

  // 画布 = 左侧标签留白 + 「一屏柱区」× (条数/每屏条数)。
  const expected = props.gridLeft + (viewportWidth - props.gridLeft) * (20 / 16)
  assert.ok(Math.abs(canvasWidth - expected) < 0.001, `画布宽应为 ${expected}，实际 ${canvasWidth}`)
  assert.ok(maxScroll > 0, '20 > 16 条时必须可滚动')

  const barsOption = logic.barsOption.value
  assert.equal(barsOption.dataZoom.length, 0, '滚动画布不得出现 dataZoom 组件')
  assert.deepEqual(plain(barsOption.grid), { left: props.gridLeft, right: 0, top: 42, bottom: props.gridBottom })

  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: canvasWidth, height: 380 })
  chart.setOption({ ...applyDashboardChartVisualPreset(barsOption, 'business-dark'), animation: false })
  const model = (chart as any).getModel()
  assert.deepEqual(
    Array.from(model.getSeries().map((series: any) => series.getData().count() as number)),
    [20, 20, 20],
    '三根堆叠柱都必须包含全部线体',
  )

  // 前 16 条在首屏内（首屏右边界 = 视口宽），第 17 条起必须在视口右侧等着被拖出来。
  // band = 一屏柱区 / 每屏条数（画布左侧的标签留白不算进 band）。
  const band = (canvasWidth - props.gridLeft) / 20
  for (let index = 0; index < 20; index += 1) {
    const pixel = Number(chart.convertToPixel({ xAxisIndex: 0 }, rows[index].lineName))
    if (index < 16) {
      assert.ok(pixel < viewportWidth, `第 ${index + 1} 条线体应在首屏内，实际 x=${pixel}`)
    } else {
      assert.ok(pixel >= viewportWidth, `第 ${index + 1} 条线体应在首屏之外（靠拖动拖出来），实际 x=${pixel}`)
    }
    if (index > 0) {
      const previous = Number(chart.convertToPixel({ xAxisIndex: 0 }, rows[index - 1].lineName))
      // ECharts 的画布坐标会取整，band 非整数时相邻差值会 77/78 交替 → 容差给到 1px。
      assert.ok(Math.abs(pixel - previous - band) <= 1, `band 必须等距（柱宽按每屏条数自适应）：${pixel} vs ${previous}+${band}`)
    }
  }
  // 拖到最右时最后一条可见。
  const lastPixel = Number(chart.convertToPixel({ xAxisIndex: 0 }, rows[19].lineName))
  assert.ok(lastPixel - maxScroll <= viewportWidth, '拖到末端必须能看到最后一条线体')
  chart.dispose()
})

test('E6 堆叠刻度：两张画布的 Y 像素严格一致（柱子不会顶出绘图区）', () => {
  const rows = lineRows(20)
  const view = runView(rows)
  const props = chartPropsFor(view)
  const logic = runChart(props, 1240, 380)
  const barsOption = logic.barsOption.value
  const axisOption = logic.axisOption.value

  // 上限必须来自「每个类目的堆叠合计」（而不是单系列最大值），否则柱子会顶出绘图区。
  const stackTotals = rows.map((_, index) =>
    view.option.series.reduce((sum: number, series: any) => sum + series.data[index].value, 0),
  )
  assert.equal(
    resolveSeriesAxisMaximum(view.option.series),
    Math.max(...stackTotals),
    'Y 轴上限必须按堆叠合计算（单系列最大值只有它的一半左右）',
  )
  const extent = resolveNiceValueAxis(Math.max(...stackTotals))
  assert.equal(barsOption.yAxis.max, extent.max)
  assert.equal(barsOption.yAxis.interval, extent.interval)
  assert.equal(axisOption.yAxis.max, extent.max)
  assert.equal(axisOption.yAxis.interval, extent.interval)
  assert.equal(barsOption.yAxis.min, 0)
  // 刻度必须覆盖最大的「堆叠合计」，否则柱子会顶出绘图区。
  const tallestStack = Math.max(...rows.map((row) => Math.max(row.required, row.actual)))
  assert.ok(extent.max >= tallestStack, `Y 轴上限 ${extent.max} 必须 ≥ 最高堆叠合计 ${tallestStack}`)
  // 轴名只由固定轴画布画（否则会跟着画布横向滚走）。
  assert.equal(barsOption.yAxis.name, '')
  assert.equal(axisOption.yAxis.name, '人数')

  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: logic.canvasMetrics.value.canvasWidth, height: 380 })
  chart.setOption({ ...applyDashboardChartVisualPreset(barsOption, 'business-dark'), animation: false })
  const axisChart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: props.axisWidth, height: 380 })
  axisChart.setOption(axisOption)
  for (const fraction of [0, 0.25, 0.5, 1]) {
    const value = extent.max * fraction
    const barPixel = Number(chart.convertToPixel({ yAxisIndex: 0 }, value))
    const axisPixel = Number(axisChart.convertToPixel({ yAxisIndex: 0 }, value))
    assert.ok(Math.abs(barPixel - axisPixel) < 0.01, `Y=${value} 处两画布像素不一致：${barPixel} vs ${axisPixel}`)
  }
  chart.dispose()
  axisChart.dispose()
})

// ══ E12：未达标柱顶数值的配色（实到值红 / 目标值不动 / 柱子不动）══════════════════════
/**
 * 用户 2026-10-23：「人力堆叠分析 柱图中未达标的值颜色需要改成红色 不要改目标值的颜色
 * 目标值保持当前的颜色就行」→ 确认口径落在**柱顶数值**上：
 * 未达标线体的 `实到/需求` 里，实到值红色、`/需求`（目标值）保持原来的白色，柱子颜色一个都不动。
 */
test('E12 未达标柱顶：实到值红色、目标值保持白色，柱子颜色一点不动', () => {
  const rows = [
    // 未达标：实到 18 < 需求 28
    { lineName: 'A-LINE', required: 28, actual: 18, difference: -10, attendanceRate: 64.3, processSection: 'SMT' },
    // 刚好达标：标签挂在「出勤达标」那段，仍是白色整串
    { lineName: 'B-LINE', required: 20, actual: 20, difference: 0, attendanceRate: 100, processSection: 'SMT' },
    // 富余：标签挂在「富余到岗」那段，仍是白色整串
    { lineName: 'C-LINE', required: 20, actual: 26, difference: 6, attendanceRate: 130, processSection: 'SMT' },
  ]
  const { option } = runView(rows)
  const [metSeries, gapSeries, surplusSeries] = option.series

  // ① 未达标的柱顶：rich 分段，实到值红、`/需求` 白。
  const underLabel = gapSeries.data[0].label
  assert.equal(underLabel.show, true, '未达标线体必须在缺口段显示柱顶数值')
  assert.equal(underLabel.formatter, '{actual|18}{goal|/28}', '未达标柱顶必须拆成「实到」「/需求」两段')
  assert.equal(underLabel.rich.actual.color, chartColors.danger, '实到值（未达标）必须是红色 danger')
  assert.equal(underLabel.rich.goal.color, chartColors.textPrimary, '目标值（需求）必须保持原来的颜色')
  // rich 段不继承外层样式，两段的字号/字重都要写全，否则会比另外两根柱子的数值小一圈。
  for (const key of ['actual', 'goal'] as const) {
    assert.equal(underLabel.rich[key].fontSize, 22, `${key} 段字号必须与其它柱顶数值一致`)
    assert.equal(underLabel.rich[key].fontWeight, 700, `${key} 段字重必须与其它柱顶数值一致`)
  }
  assert.equal(underLabel.color, undefined, 'rich 分段后不该再留外层 color（容易让人以为还生效）')

  // ② 柱子颜色一个都不动：实到段仍是橙/绿，缺口段仍是红，富余段仍是青。
  assert.equal(metSeries.data[0].itemStyle.color, chartColors.warning, '未达标线体的实到段仍是橙色（用户：柱子不要改）')
  assert.equal(gapSeries.data[0].itemStyle.color, chartColors.danger, '缺口段仍是红色')
  assert.equal(metSeries.data[1].itemStyle.color, chartColors.success, '达标线体的实到段仍是绿色')
  assert.equal(surplusSeries.itemStyle.color, chartColors.accent, '富余段仍是青色（该系列颜色挂在系列上）')
  // 柱子不是整根变红：未达标线体的实到段不得变成 danger。
  assert.notEqual(metSeries.data[0].itemStyle.color, chartColors.danger, '实到段不得改成红色（只改柱顶数值）')

  // ③ 达标 / 富余的柱顶数值不受影响：仍是「实到/需求」一整串白色。
  assert.equal(metSeries.data[1].label.formatter, '20/20', '达标柱顶保持原样')
  assert.equal(metSeries.data[1].label.color, chartColors.textPrimary)
  assert.equal(surplusSeries.data[2].label.formatter, '26/20', '富余柱顶保持原样')
  assert.equal(surplusSeries.data[2].label.color, chartColors.textPrimary)
  assert.equal(surplusSeries.data[2].label.rich, undefined, '富余柱顶不该拆 rich 分段')

  // ④ 真渲染一遍：SVG 里只有实到值是红色，`/需求` 与其它标签都是原色。
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 900, height: 380 })
  chart.setOption({ ...applyDashboardChartVisualPreset(option, 'business-dark'), animation: false })
  const svg = chart.renderToSVGString()
  chart.dispose()
  const textNodes = (svg.match(/<text[^>]*>[^<]*<\/text>/g) ?? []).map((node) => ({
    fill: (node.match(/fill="([^"]+)"/) ?? [])[1],
    text: node.replace(/<[^>]+>/g, ''),
  }))
  const redTexts = textNodes.filter((node) => node.fill === chartColors.danger)
  assert.deepEqual(
    redTexts.map((node) => node.text),
    ['18'],
    `只有未达标的实到值该是红色，实际红色文字：${JSON.stringify(redTexts.map((node) => node.text))}`,
  )
  const goalText = textNodes.find((node) => node.text === '/28')
  assert.ok(goalText, '柱顶必须仍能看到 `/28` 这半截目标值')
  assert.equal(goalText.fill, chartColors.textPrimary, '`/28` 必须保持原来的白色')
  assert.ok(
    textNodes.some((node) => node.text === '20/20' && node.fill === chartColors.textPrimary),
    '达标线体的柱顶仍是整串白色数值',
  )
  // 柱子本身仍按原色画：橙色实到段 + 红色缺口段都还在。
  assert.ok(svg.includes(`fill="${chartColors.warning}"`), '橙色实到段的格子还得画出来（柱子没改色）')
  assert.ok(svg.includes(`fill="${chartColors.danger}"`), '红色缺口段的格子还得画出来')
  assert.ok(svg.includes(`fill="${chartColors.success}"`), '绿色实到段的格子还得画出来')
})

// ══ E4：页码控件已删除（导航只靠滚动条）═══════════════════════════════════════════════
test('E7 图下的「页码」控件已整体删除：DOM / 样式 / 脚本状态都不再有', () => {
  // 用户 2026-10-21：「底部的类似页码的控件需要去掉」→ 容器、按钮、位置提示、状态全删。
  // 历史演进说明的注释里会提到这些名字（保留它们有价值），所以先剥注释再查残留代码。
  const code = stripComments(viewSource)
  assert.equal(/workforce-pager/.test(code), false, '视图里不得再出现 .workforce-pager（容器/按钮/位置提示）')
  assert.equal(/workforceWindow/.test(code), false, '不得再残留 workforceWindow 状态')
  assert.equal(/stepWorkforceWindow|canStepWorkforceWindow/.test(code), false, '不得再残留翻页函数')

  // HMI/通用侧也不得留下样式：
  const css = postcss.parse(parseSfc(viewSource).descriptor.styles.map((style) => style.content).join('\n'))
  let pagerSelectors = 0
  css.walkRules((rule) => {
    if (rule.selector.includes('workforce-pager')) pagerSelectors += 1
  })
  assert.equal(pagerSelectors, 0, '页码按钮的样式必须一并删除（否则是死样式）')
  // 外套组件也不再提供「按屏翻页」接口：没有调用方就不留死代码。
  assert.equal(/scrollByPages/.test(chartSource), false, '组件不再暴露 scrollByPages')
  assert.equal(/emit\('scroll'/.test(chartSource), false, '组件不再回传滚动状态')
})

test('E8 滚动条落入画布之外的独立带（不压旋转标签），且不滚动时不白占', () => {
  const scrollable = runView(lineRows(20))
  const plainView = runView(lineRows(16))
  const bandedProps = chartPropsFor(scrollable)
  const plainProps = chartPropsFor(plainView)
  assert.equal(bandedProps.scrollbarBand, scrollable.scrollBand, '20 条（需要滚动）→ 必须让出滚动条带')
  assert.equal(plainProps.scrollbarBand, 0, '16 条（一屏放得下）→ 不留空白带')
  assert.ok(scrollable.scrollBand >= 10, `带高必须不小于滑块高度 10px，实际 ${scrollable.scrollBand}`)

  // 组件把带高落到根节点的 CSS 变量；画布内容盒据此缩小 → 标签与滑块不会重叠。
  const logic = runChart(bandedProps, 1240, 380)
  assert.equal(logic.rootStyle.value['--horizontal-scrolling-chart-scrollbar-band'], `${scrollable.scrollBand}px`)
  assert.equal(runChart(plainProps, 1240, 380).rootStyle.value['--horizontal-scrolling-chart-scrollbar-band'], '0px')

  // 底部内边距只算旋转标签本身：滚动条带由 padding-bottom 让，不再叠进 grid.bottom。
  assert.equal(
    scrollable.layout.gridBottom,
    runView(lineRows(20)).layout.gridBottom,
    'gridBottom 与是否滚动无关（只取决于标签高度）',
  )
  assert.equal(
    plainView.layout.gridBottom - scrollable.layout.gridBottom,
    0,
    '16 条与 20 条的 gridBottom 必须一致（滚动条不再占画布内边距）',
  )

  // CSS 层面：根节点让出带高、滑块贴底 → 滑块在画布下方的那条带里。
  const css = postcss.parse(parseSfc(chartSource).descriptor.styles.map((style) => style.content).join('\n'))
  let rootPaddingBottom = ''
  let scrollbarBottom = ''
  css.walkRules((rule) => {
    if (rule.selector.trim() === '.horizontal-scrolling-chart') {
      rule.walkDecls((declaration) => {
        if (declaration.prop === 'padding-bottom') rootPaddingBottom = declaration.value
      })
    }
    if (rule.selector.trim() === '.horizontal-scrolling-chart__scrollbar') {
      rule.walkDecls((declaration) => {
        if (declaration.prop === 'bottom') scrollbarBottom = declaration.value
      })
    }
  })
  assert.equal(rootPaddingBottom, 'var(--horizontal-scrolling-chart-scrollbar-band, 0px)')
  assert.equal(scrollbarBottom, '0')
})

// ══ E5：模板 / CSS ════════════════════════════════════════════════════════════════════
type TemplateNode = { type: number; tag?: string; props?: any[]; children?: TemplateNode[] }

const parseTemplate = (sfcPath: string) => {
  const { descriptor, errors } = parseSfc(read(sfcPath))
  assert.equal(errors.length, 0, `SFC 解析报错：${JSON.stringify(errors)}`)
  assert.ok(descriptor.template, '缺少 <template>')
  return baseParse(descriptor.template!.content)
}
const bindingsOf = (node: TemplateNode, directive = 'bind'): Record<string, string> => {
  const bindings: Record<string, string> = {}
  for (const prop of node.props ?? []) {
    if (prop.type !== 7 || prop.name !== directive) continue
    const argument = prop.arg?.content
    if (typeof argument !== 'string') continue
    bindings[argument] = String(prop.exp?.content ?? '')
  }
  return bindings
}
const staticClass = (node: TemplateNode): string => {
  const prop = (node.props ?? []).find((item) => item.name === 'class')
  return typeof prop?.value?.content === 'string' ? prop.value.content : ''
}
const elementChildren = (node: TemplateNode) => (node.children ?? []).filter((child) => child.type === 1)
const walk = (node: TemplateNode, visit: (item: TemplateNode) => void): void => {
  visit(node)
  for (const child of elementChildren(node)) walk(child, visit)
}

test('E9 人力堆叠分析面板改用外套组件，参数与量测结果同源', () => {
  const root = parseTemplate('src/views/dashboard/KeyPersonnelAttendanceDashboard.vue')
  const panels: TemplateNode[] = []
  walk(root, (node) => {
    if (node.type === 1 && staticClass(node).split(/\s+/).includes('workforce-panel')) panels.push(node)
  })
  assert.equal(panels.length, 1, `应只有一块「人力堆叠分析」面板，实际 ${panels.length}`)
  const panel = panels[0]

  let baseCharts = 0
  walk(panel, (node) => {
    if (node.tag === 'BaseChart') baseCharts += 1
  })
  assert.equal(baseCharts, 0, '不得再直接挂 BaseChart（那会退回单画布 + dataZoom 口径）')

  const charts: TemplateNode[] = []
  walk(panel, (node) => {
    if (node.tag === 'HorizontalScrollingChart') charts.push(node)
  })
  assert.equal(charts.length, 1, '人力堆叠分析必须用 HorizontalScrollingChart（与线体看板同一外壳）')
  const bindings = bindingsOf(charts[0])
  assert.equal(bindings.option, 'workforceStackOption')
  assert.equal(bindings['item-count'], 'workforceLineCount')
  assert.equal(bindings['visible-count'], 'WORKFORCE_VISIBLE_LINE_COUNT')
  assert.equal(bindings['axis-width'], 'workforceChartLayout.axisWidth')
  assert.equal(bindings['grid-left'], 'workforceChartLayout.labelPad')
  assert.equal(bindings['grid-bottom'], 'workforceChartLayout.gridBottom')
  assert.equal(bindings['trailing-inset'], '14', '右侧留白须等于改前 grid.right')
  assert.equal(bindings['grid-top'], '42', '顶部内边距须等于改前 grid.top')
  assert.ok(!('legend-items' in bindings), '本面板的图例在标题旁（HTML），不交给组件渲染')
  assert.equal(
    bindings['scrollbar-band'],
    'workforceScrollable ? WORKFORCE_SCROLLBAR_BAND_PX : 0',
    '滚动条带只在需要滚动时让出（否则白占 16px）',
  )
  assert.equal(
    Object.keys(bindingsOf(charts[0], 'on')).length,
    0,
    '不再需要任何滚动回调（页码控件已删除）',
  )

  // 翻页按钮保留，但可见性与禁用态由滚动状态决定。
  let pager: TemplateNode | undefined
  walk(panel, (node) => {
    if (staticClass(node).includes('workforce-pager')) pager = node
  })
  assert.equal(pager, undefined, '页码控件已按 2026-10-21 要求删除')
})

test('E10 竖向预算：滚动条占据的那条带已从绘图区扣掉（不压扁柱子）', () => {
  const { descriptor } = parseSfc(viewSource)
  assert.ok(descriptor.styles.length > 0)
  const css = postcss.parse(descriptor.styles.map((style) => style.content).join('\n'))
  const ruleOf = (selector: string) => {
    let found: postcss.Rule | null = null
    css.walkRules((rule) => {
      if (rule.selector.trim() !== selector) return
      found = rule
    })
    assert.ok(found, `缺少样式规则 ${selector}`)
    const declarations: Record<string, string> = {}
    ;(found as postcss.Rule).walkDecls((declaration) => {
      declarations[declaration.prop] = declaration.value
    })
    return declarations
  }
  // 外套组件的 12px 底部外边距在本面板被抵掉，滚动条带只算滑块本身。
  assert.equal(ruleOf('.workforce-chart-wrap > .workforce-chart')['margin-bottom'], '0')
  const wrap = ruleOf('.workforce-chart-wrap')
  assert.equal(wrap.flex, '1 1 auto', '图表容器必须继续占满面板剩余高度')
  // 滚动条带既不进 grid.bottom，也不与 wrap 的 padding 叠加（带高由组件的 padding-bottom 让出）；
  // 因此 16 条 / 20 条两种情况的画布内边距完全一致。
  assert.equal(runView(lineRows(20)).layout.gridBottom, runView(lineRows(16)).layout.gridBottom)

  // 滑块落在画布下方那条带里，带下面还要有一小段间距，否则会贴着面板底边
  // （用户 2026-10-21 反馈「滚动条上移一点 现在太贴底部了」）。
  const bottomOf = (value: string): number => {
    // 四个值取第三个（上 右 下 左）；单个 clamp() 取它的第三个参数。
    const clampMatch = value.match(/clamp\(\s*[\d.]+px,\s*[^,]+,\s*([\d.]+)px\s*\)\s*$/)
    if (clampMatch) return Number.parseFloat(clampMatch[1])
    const tokens = value.trim().split(/\s+/)
    if (tokens.length === 4) return Number.parseFloat(tokens[2])
    if (tokens.length === 1) return Number.parseFloat(tokens[0])
    return Number.NaN
  }
  assert.ok(
    bottomOf(wrap.padding) >= 8,
    `wrap 底部必须留 ≥8px 间距（含 chrome70 静态回退），实际 ${wrap.padding}`,
  )
  assert.ok(bottomOf(wrap.padding) <= 16, `wrap 底部间距不宜过大（会压矮绘图区），实际 ${wrap.padding}`)
  assert.equal(wrap['padding-bottom'], undefined, '底部间距写在 padding 里（chrome70 不认 clamp，需成对的静态回退行）')
})

test('E11 组件自身仍强制 `dataZoom: []`（防止复活范围滑块）', () => {
  assert.match(chartSource, /dataZoom: \[\]/, '外套组件必须显式清掉 dataZoom')
  assert.match(chartSource, /overflow-x: auto/, '视口必须是原生横向滚动')
  assert.equal(/type: 'slider'/.test(viewSource), false, '视图里不得再出现 dataZoom slider 配置')
  assert.equal(/type: 'slider'/.test(chartSource), false)
})

const failed = results.filter((item) => !item.ok)
// eslint-disable-next-line no-console -- 回归脚本的用例输出
console.log(results.map((item) => (item.ok ? `✓ ${item.name}` : `✗ ${item.name}: ${item.message}`)).join('\n'))
if (failed.length > 0) {
  process.exitCode = 1
  throw new Error(`${failed.length} 人力堆叠分析横向滚动 test(s) failed`)
}
// eslint-disable-next-line no-console -- 回归脚本的汇总行
console.log(`\n人力堆叠分析横向滚动回归通过：${results.length} 项（数据面 / 几何 / 一屏条数 / 滚动 / 模板 / 未达标数值配色），不启动浏览器`)
