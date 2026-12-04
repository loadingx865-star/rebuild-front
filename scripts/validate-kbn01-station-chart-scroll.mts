/**
 * KBN-01 线体看板-通用「主要工站产能达成」横向滚动口径回归（不启动浏览器）。
 *
 * 用户口径（2026-10-21，原话）：
 *   「线体看板-通用 主要工站产能达成图表的滚动条调整：滚动条左右拖动时是将**显示不全的图表柱图
 *    拖动出来**，不是要做成范围滚动条，需要实现的效果类似于 CSS 的 `overflow: auto` 的那种滚动条，
 *    Y 轴需要始终保持在当前位置」+「可以参考线体看板 HMI 的主要工站产能达成及良率达成」。
 *
 * 由此钉住 4 类不变量（任一被改坏都必须报红）：
 *   A 数据面：`stationOption` 不再有 `dataZoom`（范围滑块），横轴包含**全部**工站，
 *     Y 轴不写死 max/min（刻度由全量数据算，两张画布共用同一组 min/max/interval），
 *     图例与 grid 内边距不再出现在这张会被横向平移的画布里。
 *   B 画布宽度：外套组件 `HorizontalScrollingChart` 的画布宽 = 视口宽 × 工站数 ÷ 每屏工站数
 *     —— 工站 ≤ 每屏数时**不溢出**（没有滚动条），超出时按比例撑开（多出来的柱子在右侧等着被拖出来）。
 *   C 结构：左侧 Y 轴画布与滚动视口是**兄弟节点**（轴不在滚动容器里 → 滚动时轴留在原位），
 *     柱图画布在视口里，自绘滚动条在视口外；模板 AST 级断言，不靠文本匹配。
 *   D 滚动条：真实 `HorizontalScrollbar` 的拖动/轨道点击/键盘只改 `scrollLeft`（平移视口），
 *     不碰数据窗口；缩放后按屏幕像素换算仍然 1:1。
 *
 * 运行：`npm run test:kbn01-station-scroll`
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import postcss from 'postcss'
import ts from 'typescript'
import * as echarts from 'echarts'
import { parse as parseSfc } from '@vue/compiler-sfc'
import { baseParse } from '@vue/compiler-dom'
import { SMT_STATION_CHART_COUNT, SMT_STATION_CHART_DATASETS } from '../src/config/smtProduction.ts'
import { buildMockSmtProductionResponse } from '../src/api/mock/smtProduction.ts'
import { SMT_STATION_DISPLAY_ORDER } from '../src/config/smtStationDisplayOrder.ts'
import { sortYieldRowsByStationOrder } from '../src/features/smt-production/yieldTable.ts'
import {
  resolveCategoryCanvasMetrics,
  resolveNiceValueAxis,
  resolveSeriesAxisMaximum,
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
const rendererSource = read('src/features/smt-production/ProductionDashboardRenderer.vue')
const chartSource = read('src/components/chart/HorizontalScrollingChart.vue')
const scrollbarSource = read('src/components/common/HorizontalScrollbar.vue')

const sliceBetween = (source: string, startMarker: string, endMarker: string) => {
  const start = source.indexOf(startMarker)
  const end = source.indexOf(endMarker, start)
  assert.ok(start >= 0, `找不到起点：${startMarker}`)
  assert.ok(end > start, `找不到终点：${endMarker}`)
  return source.slice(start, end)
}
const toJs = (code: string) => ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText

/** vm 里造出来的对象与本 realm 的原型不同，`node:assert/strict` 的 deepEqual 会因此误报 → 先落成纯 JSON。 */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value))

// ── 产出被测的通用侧图表 option（真实 `stationOption` + `stationLegendItems`）──────────
const stationRows = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    station: `工序${index + 1}`,
    capacityTarget: 400 + index * 10,
    capacityActual: 380 + index * 12,
  }))

const stationOptionCode = toJs(
  `${sliceBetween(rendererSource, 'const stationOption = computed', 'const hmiHourlyOption = computed')}
globalThis.extracted = { stationOption, stationLegendItems }`,
)

const runStationOption = (rows: ReturnType<typeof stationRows>) => {
  const axisLabelCalls: number[] = []
  const context = vm.createContext({
    computed: (fn: () => unknown) => ({ get value() { return fn() } }),
    SMT_STATION_CHART_COUNT,
    stationChartRows: { value: rows },
    toFiniteNumber: (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null),
    formatNumber: (value: unknown) => String(value),
    // 真实签名的替身：记录被传入的工站数（横轴标签必须按「全部工站数」自适应，而不是被裁到 8）。
    stationAxisLabelOption: (count: number) => {
      axisLabelCalls.push(count)
      return { color: '#ffffff', fontSize: 14, interval: 0, rotate: 0 }
    },
    createChartValueLabel: () => ({ show: true, position: 'top' }),
  })
  vm.runInContext(stationOptionCode, context)
  const extracted = (context as unknown as { extracted: Record<string, { value: any }> }).extracted
  return { option: extracted.stationOption.value, legendItems: extracted.stationLegendItems.value, axisLabelCalls }
}

// ── 产出被测的外套组件计算逻辑（真实 `chartWidth` / `yAxis` / 两张 option）─────────────
const chartLogicCode = toJs(
  `${sliceBetween(chartSource, 'const canvasMetrics = computed', '\n</script>')}
globalThis.extracted = {
  canvasMetrics, chartStyle, rootStyle, yAxis, barsOption, axisOption,
  legendSelection, isLegendActive, toggleLegend, viewportLabel,
}`,
)

type ChartProps = {
  option: any
  itemCount: number
  visibleCount: number
  axisWidth: number
  gridTop: number
  gridBottom: number
  gridLeft: number
  trailingInset: number
  scrollbarBand: number
  legendItems: { name: string; color: string }[]
  title: string
  itemUnit: string
}

const runChartLogic = (props: ChartProps, viewportWidth = 900, viewportHeight = 300) => {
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
  vm.runInContext(chartLogicCode, context)
  return (context as unknown as { extracted: any }).extracted
}

/** 通用侧的真实入参（与 `ProductionDashboardRenderer.vue` 模板一致）。 */
const generalChartProps = (count: number): ChartProps => {
  const { option, legendItems } = runStationOption(stationRows(count))
  return {
    option,
    itemCount: count,
    visibleCount: SMT_STATION_CHART_COUNT,
    axisWidth: 70,
    // 与模板 `:grid-top="54"` 一致（改前 66 − 滚动条让出的 12px 外边距，见 B8）。
    gridTop: 54,
    gridBottom: 46,
    gridLeft: 0,
    trailingInset: 38,
    // 线体看板的横轴标签不旋转，画布底部那 10px 本来是空白 → 滚动条直接浮在上面（与改前一致）。
    scrollbarBand: 0,
    legendItems,
    title: '主要工站产能',
    itemUnit: '个工站',
  }
}

// ══ A：数据面（不再有范围滑块，横轴是全量工站）══════════════════════════════════════
test('A0 真实 Mock → stationChartRows → option 保留全部测试工站，每屏仍为 8 站', () => {
  const code = toJs(`${sliceBetween(rendererSource, 'const stationChartRows = computed', 'const hmiStationChartRows = computed')}
globalThis.extracted = stationChartRows`)
  for (const a6Variant of ['STAFF', 'WIP'] as const) {
    const response = buildMockSmtProductionResponse({
      customer: '示例客户', processSection: 'SMT', line: '24S04', date: '2026-10-22',
      mode: '正常', lineBoardVariant: 'GENERAL', a6Variant,
    })
    const ordered = sortYieldRowsByStationOrder(response.regions.a8.rows, SMT_STATION_DISPLAY_ORDER)
    const context = vm.createContext({
      computed: (fn: () => unknown) => ({ get value() { return fn() } }),
      props: { response, apiMode: false, presentationVariant: 'default' },
      regions: { value: response.regions },
      yieldOrderedA8Rows: { value: ordered },
      displayText: (value: unknown) => String(value ?? ''),
      SMT_STATION_CHART_COUNT, SMT_STATION_CHART_DATASETS,
    })
    vm.runInContext(code, context)
    const rows = (context as unknown as { extracted: { value: typeof ordered } }).extracted.value
    assert.equal(ordered.length, 16, `${a6Variant}：实际 Mock 应生成 16 站`)
    assert.deepEqual(plain(rows), plain(ordered), `${a6Variant}：图表取行不得截断或改写模拟值`)
    const { option } = runStationOption(rows)
    assert.deepEqual(plain(option.xAxis.data), ordered.map((row) => row.station))
    assert.deepEqual(plain(option.series[0].data), ordered.map((row) => row.capacityTarget))
    assert.deepEqual(plain(option.series[1].data), ordered.map((row) => row.capacityActual))
    for (let index = 1; index <= 8; index++) assert.ok(option.xAxis.data.includes(`测试工站${index}`))
    assert.equal(SMT_STATION_CHART_COUNT, 8)
    assert.ok(resolveCategoryCanvasMetrics(900, rows.length, SMT_STATION_CHART_COUNT).maxScroll > 0)
  }
})

test('A1 stationOption 不得再用 dataZoom 范围滑块（用户口径「不是范围滚动条」）', () => {
  for (const count of [0, 1, 8, 9, 20]) {
    const { option } = runStationOption(stationRows(count))
    assert.equal(option.dataZoom, undefined, `工站数 ${count}：dataZoom 必须不存在`)
    assert.equal(option.legend, undefined, `工站数 ${count}：图例不得留在会被横向平移的画布里`)
  }
})

test('A2 横轴包含全部工站（不裁剪数据窗口）且顺序不变', () => {
  for (const count of [0, 1, 8, 9, 20]) {
    const { option, axisLabelCalls } = runStationOption(stationRows(count))
    assert.equal(option.xAxis.data.length, count)
    assert.deepEqual(plain(option.xAxis.data), stationRows(count).map((row) => row.station))
    assert.ok(axisLabelCalls.length > 0, '横轴标签配置必须被调用')
    assert.deepEqual(
      Array.from(new Set(axisLabelCalls)),
      [count],
      '横轴标签配置必须按全部工站数计算（computed 替身不缓存，允许重复同值）',
    )
  }
})

test('A3 grid 内边距与图例交给外套组件，option 内不再重复声明', () => {
  const { option } = runStationOption(stationRows(20))
  assert.equal(option.grid, undefined, 'grid 由 HorizontalScrollingChart 按 axisWidth/gridTop/gridBottom 统一给出')
})

test('A4 Y 轴口径不变：仍由全量数据自动定标（不写死 max/min/interval）', () => {
  const { option } = runStationOption(stationRows(20))
  assert.equal(option.yAxis.type, 'value')
  assert.equal(option.yAxis.max, undefined)
  assert.equal(option.yAxis.min, undefined)
  assert.equal(option.yAxis.interval, undefined)
  assert.deepEqual(plain(option.yAxis.axisLabel), { color: '#ffffff', fontSize: 14 })
})

test('A5 两根柱的系列名/色值仍是图例的唯一真源', () => {
  const { option, legendItems } = runStationOption(stationRows(9))
  assert.deepEqual(plain(option.color), ['#117cff', '#f0a400'])
  assert.deepEqual(plain(option.series.map((item: any) => item.name)), ['投入数', '产出数'])
  assert.deepEqual(plain(legendItems), [
    { name: '投入数', color: '#117cff' },
    { name: '产出数', color: '#f0a400' },
  ])
  // 图例名必须与系列名逐字相同，否则点击 hide 不到对应系列。
  assert.deepEqual(plain(legendItems.map((item: any) => item.name)), plain(option.series.map((item: any) => item.name)))
})

test('A6 Y 轴上限按「堆叠合计」算（KBN-08 人力堆叠用同一个函数，柱高不得顶出绘图区）', () => {
  // 普通多系列：取单系列最大值。
  assert.equal(
    resolveSeriesAxisMaximum([{ data: [10, 40, 25] }, { data: [{ value: 30 }, { value: 5 }] }]),
    40,
    '非堆叠系列取各自最大值（含 { value } 写法）',
  )
  // 堆叠系列：必须按「同一 stack 下每个类目的合计」算，否则柱子会顶出绘图区。
  assert.equal(
    resolveSeriesAxisMaximum([
      { stack: 'w', data: [60, 10, 0] },
      { stack: 'w', data: [0, 30, 5] },
      { stack: 'w', data: [5, 5, 5] },
    ]),
    65,
    '堆叠合计最大值应为 60+5 / 10+30+5 / 0+5 = 65',
  )
  // 堆叠合计与普通系列同时存在时取两者的更大值。
  assert.equal(
    resolveSeriesAxisMaximum([{ stack: 'w', data: [3] }, { stack: 'w', data: [4] }, { data: [20] }]),
    20,
  )
  assert.equal(resolveSeriesAxisMaximum([]), 0, '空系列 → 0（再由 resolveNiceValueAxis 兜底成 0..100）')
  // 65 → 步长 20（1/2/5×10ⁿ 里第一个 ≥ 65/5 的），上限 ceil(65/20)×20 = 80。
  assert.deepEqual(plain(resolveNiceValueAxis(65)), { min: 0, max: 80, interval: 20 })
  assert.deepEqual(plain(resolveNiceValueAxis(0)), { min: 0, max: 100, interval: 20 })
})

// ══ B：画布宽度（CSS overflow:auto 的「拖出来」语义）══════════════════════════════════
test('B1 工站数 ≤ 每屏数时不撑开、不出现滚动条（保持改前首屏几何）', () => {
  const logic = runChartLogic(generalChartProps(SMT_STATION_CHART_COUNT), 900, 300)
  assert.equal(logic.canvasMetrics.value.canvasWidth, 900)
  assert.equal(logic.chartStyle.value.width, '900px')
  assert.ok(logic.canvasMetrics.value.canvasWidth <= 900, '画布不得超出视口 → 自绘滚动条 max ≤ 1 自动隐藏')
  assert.equal(logic.canvasMetrics.value.maxScroll, 0, '一屏放得下时没有可滚动量')
})

test('B2 超出每屏数时按比例撑开，多出来的工站在右侧等着被拖出来', () => {
  for (const [count, ratio] of [[9, 9 / 8], [16, 2], [20, 2.5], [40, 5]] as Array<[number, number]>) {
    const logic = runChartLogic(generalChartProps(count), 900, 300)
    assert.ok(
      Math.abs(logic.canvasMetrics.value.canvasWidth - 900 * ratio) < 0.001,
      `工站数 ${count}：画布宽应为 900×${ratio}，实际 ${logic.canvasMetrics.value.canvasWidth}`,
    )
    assert.equal(logic.chartStyle.value.height, '300px')
  }
})

test('B3 HMI 与通用均每屏最多 8 个工序', () => {
  const hmiLogic = runChartLogic(
    {
      option: runStationOption(stationRows(8)).option,
      itemCount: 8,
      visibleCount: 8,
      axisWidth: 68,
      gridTop: 66,
      gridBottom: 46,
      gridLeft: 0,
      trailingInset: 30,
      scrollbarBand: 0,
      legendItems: [],
      title: '主要工站产能',
      itemUnit: '个工站',
    },
    900,
    300,
  )
  assert.equal(hmiLogic.canvasMetrics.value.canvasWidth, 900, 'HMI 八个工站在同一屏内展示')
  assert.equal(hmiLogic.canvasMetrics.value.maxScroll, 0)
  assert.match(hmiLogic.viewportLabel.value, /共 8 个工站，每屏最多 8 个工站/)

  const general = runChartLogic(generalChartProps(20), 900, 300)
  assert.match(general.viewportLabel.value, /共 20 个工站，每屏最多 8 个工站/)
})

test('B4 两张画布共用同一组 Y 轴刻度（刻度不随滚动/隐藏系列变化）', () => {
  const logic = runChartLogic(generalChartProps(20), 900, 300)
  const bars = logic.barsOption.value
  const axis = logic.axisOption.value
  assert.equal(bars.dataZoom.length, 0, '滚动画布不得出现 dataZoom 组件')
  assert.deepEqual(plain(bars.grid), { left: 0, right: 0, top: 54, bottom: 46 })
  assert.equal(bars.yAxis.name, '', '轴名交给固定轴画布，避免随画布横向平移')
  assert.equal(axis.grid.left, 69, '固定轴画布的刻度右端 = axisWidth − 1')
  assert.equal(axis.grid.top, 54)
  assert.equal(axis.grid.bottom, 46)
  assert.equal(bars.yAxis.min, 0)
  assert.equal(axis.yAxis.min, 0)
  assert.equal(bars.yAxis.max, axis.yAxis.max)
  assert.equal(bars.yAxis.interval, axis.yAxis.interval)
  assert.equal(bars.yAxis.axisLabel.show, false, '滚动画布不重复画刻度文字')
  assert.equal(axis.yAxis.splitLine.show, false, '固定轴不重复画网格线')
  assert.deepEqual(plain(bars.yAxis.splitLine), { lineStyle: { color: 'rgba(22, 115, 175, .28)', type: 'dashed' } })
})

test('B5 固定层图例：点击隐藏/恢复系列，Y 轴范围与数据量都不变', () => {
  const logic = runChartLogic(generalChartProps(20), 900, 300)
  const initial = logic.barsOption.value
  assert.equal(initial.legend.show, false, 'ECharts 图例隐藏（改由固定层 HTML 渲染）')
  assert.deepEqual(plain(initial.legend.selected), {})
  assert.equal(logic.isLegendActive('投入数'), true)

  logic.toggleLegend('投入数')
  const hidden = logic.barsOption.value
  assert.deepEqual(plain(hidden.legend.selected), { 投入数: false })
  assert.equal(logic.isLegendActive('投入数'), false)
  assert.equal(hidden.series[0].data.length, 20, '隐藏系列不改数据量')
  assert.equal(hidden.yAxis.max, initial.yAxis.max, '隐藏系列不重算 Y 轴上限')
  assert.equal(logic.axisOption.value.yAxis.max, initial.yAxis.max)

  logic.toggleLegend('投入数')
  assert.deepEqual(plain(logic.barsOption.value.legend.selected), { 投入数: true })
})

test('B6 无图例的调用方（HMI）不会被注入 legend 组件', () => {
  const logic = runChartLogic(
    {
      option: runStationOption(stationRows(8)).option,
      itemCount: 8,
      visibleCount: SMT_STATION_CHART_COUNT,
      axisWidth: 68,
      gridTop: 66,
      gridBottom: 46,
      gridLeft: 0,
      trailingInset: 30,
      scrollbarBand: 0,
      legendItems: [],
      title: '主要工站产能',
      itemUnit: '个工站',
    },
    900,
    300,
  )
  assert.equal(logic.barsOption.value.legend, undefined)
  assert.equal(logic.axisOption.value.grid.left, 67, 'HMI 轴栏宽度仍是 68px（grid.left 67）')
})

test('B9 滚动条带是独立的一条：给带高时滑块落在画布之外，不给时与改前一致', () => {
  const banded = runChartLogic({ ...generalChartProps(20), scrollbarBand: 16 }, 900, 300)
  assert.equal(
    banded.rootStyle.value['--horizontal-scrolling-chart-scrollbar-band'],
    '16px',
    '带高必须落到根节点的 CSS 变量（画布内容盒据此缩小）',
  )
  const plain = runChartLogic(generalChartProps(20), 900, 300)
  assert.equal(
    plain.rootStyle.value['--horizontal-scrolling-chart-scrollbar-band'],
    '0px',
    '线体看板不预留（横轴标签不旋转，画布底部那 10px 本来就是空白）',
  )
  assert.equal(runChartLogic({ ...generalChartProps(20), scrollbarBand: -5 }, 900, 300).rootStyle.value['--horizontal-scrolling-chart-scrollbar-band'], '0px')
})

test('B8 竖向预算守恒：加滚动条不压缩绘图区（柱高与改前一致）', () => {
  const descriptor = parseSfc(read('src/components/chart/HorizontalScrollingChart.vue')).descriptor
  const css = postcss.parse(descriptor.styles.map((style) => style.content).join('\n'))
  let scrollbarMargin = ''
  css.walkRules((rule) => {
    if (rule.selector.trim() !== '.horizontal-scrolling-chart') return
    rule.walkDecls((declaration) => {
      if (declaration.prop === 'margin-bottom') scrollbarMargin = declaration.value
    })
  })
  assert.equal(scrollbarMargin, '12px', '底部要为自绘滚动条留出 12px')
  const general = generalChartProps(20)
  // 改前：绘图区 = 画布高 − grid.top(66) − grid.bottom(46)；改后：画布高少 12px（滚动条带），
  // 因此 grid.top 必须同步收到 54，绘图区高度才不变。
  const budget = Number.parseInt(scrollbarMargin, 10) + general.gridTop + general.gridBottom
  assert.equal(budget, 66 + 46, `改后竖向占用 ${budget}px ≠ 改前 112px → 柱体会被压矮`)
})

test('B7 用真实 option 做 SSR 渲染：全部工站都画出来，且首屏之外才需要滚动', () => {
  const count = 20
  const props = generalChartProps(count)
  const logic = runChartLogic(props, 900, 300)
  const barsOption = logic.barsOption.value
  const axisOption = logic.axisOption.value
  const chartWidth = logic.canvasMetrics.value.canvasWidth

  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: chartWidth, height: 300 })
  chart.setOption({ ...barsOption, animation: false })
  const axisChart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: props.axisWidth, height: 300 })
  axisChart.setOption(axisOption)

  const model = (chart as any).getModel()
  assert.deepEqual(
    Array.from(model.getSeries().map((series: any) => series.getData().count() as number)),
    [count, count],
    '两组柱必须包含全部工站（不得按窗口裁剪）',
  )

  // 固定轴与滚动画布的 Y 坐标严格一致（滚动是纯横向平移，所以刻度留在原位且对得上柱高）。
  for (const fraction of [0, 0.2, 0.6, 1]) {
    const value = barsOption.yAxis.max * fraction
    const barPixel = Number(chart.convertToPixel({ yAxisIndex: 0 }, value))
    const axisPixel = Number(axisChart.convertToPixel({ yAxisIndex: 0 }, value))
    assert.ok(Math.abs(barPixel - axisPixel) < 0.01, `Y=${value} 处两画布像素不一致：${barPixel} vs ${axisPixel}`)
  }

  // 每屏 8 个工站：前 8 个在首屏内，第 9 个起必须在视口右侧（需要拖出来）。
  for (let index = 0; index < count; index += 1) {
    const pixel = Number(chart.convertToPixel({ xAxisIndex: 0 }, props.option.xAxis.data[index]))
    if (index < SMT_STATION_CHART_COUNT) {
      assert.ok(pixel < 900, `第 ${index + 1} 个工站应在首屏内，实际 x=${pixel}`)
    } else {
      assert.ok(pixel >= 900, `第 ${index + 1} 个工站应在首屏之外（可拖出），实际 x=${pixel}`)
    }
    if (index > 0) {
      const previous = Number(chart.convertToPixel({ xAxisIndex: 0 }, props.option.xAxis.data[index - 1]))
      assert.ok(pixel > previous, '工站顺序必须自左向右单调排列')
    }
  }

  // 拖动到最右时最后一个工站可见：max scrollLeft = 画布宽 − 视口宽，末尾柱心 − scrollLeft ≤ 视口宽。
  const lastPixel = Number(chart.convertToPixel({ xAxisIndex: 0 }, props.option.xAxis.data[count - 1]))
  const maxScroll = chartWidth - 900
  assert.ok(lastPixel - maxScroll <= 900, '拖到末端必须能看到最后一个工站')

  chart.dispose()
  axisChart.dispose()
})

// ══ C：结构（Y 轴画布不在滚动容器里）══════════════════════════════════════════════════
type TemplateNode = { type: number; tag?: string; props?: Array<{ type: number; name: string; value?: any }>; children?: TemplateNode[] }

const parseTemplate = (sfcPath: string) => {
  const source = read(sfcPath)
  const { descriptor, errors } = parseSfc(source)
  assert.equal(errors.length, 0, `SFC 解析报错：${JSON.stringify(errors)}`)
  assert.ok(descriptor.template, '缺少 <template>')
  return baseParse(descriptor.template!.content)
}

type TemplateProp = { type: number; name: string; arg?: { type: number; content?: unknown }; exp?: { type: number; content?: unknown }; value?: any }

/**
 * 模板 AST 里 `:option="stationOption"` 是**指令**（type 7，name `bind`，
 * 目标在 `arg.content`，表达式在 `exp.content`），不是 `:option` 这种字符串 name。
 * 这里统一成「绑定名 → 表达式源码」，避免再去猜字符串前缀。
 */
const bindingsOf = (node: TemplateNode): Record<string, string> => {
  const bindings: Record<string, string> = {}
  for (const prop of (node.props ?? []) as TemplateProp[]) {
    if (prop.type !== 7 || prop.name !== 'bind') continue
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

test('C1 固定 Y 轴画布与滚动视口是兄弟节点（轴不在滚动容器内）', () => {
  const root = parseTemplate('src/components/chart/HorizontalScrollingChart.vue')
  const host = elementChildren(root).find((node) => staticClass(node).includes('horizontal-scrolling-chart'))
  assert.ok(host, '缺少 .horizontal-scrolling-chart 根节点')
  const siblings = elementChildren(host!).map(staticClass)
  const axis = elementChildren(host!).find((node) => staticClass(node).includes('horizontal-scrolling-chart__axis'))
  const viewport = elementChildren(host!).find((node) => staticClass(node).includes('horizontal-scrolling-chart__viewport'))
  assert.ok(axis, `固定轴画布必须是根节点的直接子节点：${JSON.stringify(siblings)}`)
  assert.ok(viewport, `滚动视口必须是根节点的直接子节点：${JSON.stringify(siblings)}`)
  assert.equal(axis!.children?.length, 1, '固定轴画布内部只应有一张图表')

  // 视图容器内不得出现坐标轴画布 —— 这正是「Y 轴始终留在当前位置」的结构保证。
  let axisInsideViewport = 0
  walk(viewport!, (node) => {
    if (staticClass(node).includes('__axis')) axisInsideViewport += 1
  })
  assert.equal(axisInsideViewport, 0, 'Y 轴画布不得放进滚动视口')

  // 柱图画布在视口内（被裁切）；自绘滚动条在视口外（不跟着滚）。
  const canvas = elementChildren(viewport!).filter((node) => staticClass(node).includes('horizontal-scrolling-chart__canvas'))
  assert.equal(canvas.length, 1, '滚动视口内应只有一个柱图画布')
  const scrollbar = elementChildren(host!).find((node) => node.tag === 'HorizontalScrollbar')
  assert.ok(scrollbar, '自绘滚动条必须是根节点的直接子节点')
  assert.equal(bindingsOf(scrollbar!)['viewport'], 'viewport', '滚动条必须绑定滚动视口的元素')
})

test('C2 视口用 CSS overflow:auto 平移（系统滚动条隐藏，滑块自绘）', () => {
  const { descriptor } = parseSfc(read('src/components/chart/HorizontalScrollingChart.vue'))
  assert.ok(descriptor.styles.length > 0, '缺少 <style scoped>')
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
  const viewport = ruleOf('.horizontal-scrolling-chart__viewport')
  assert.equal(viewport['overflow-x'], 'auto')
  assert.equal(viewport['overflow-y'], 'hidden')
  assert.equal(viewport['scrollbar-width'], 'none', '系统滚动条必须隐藏，避免与自绘滑块重复')
  assert.equal(ruleOf('.horizontal-scrolling-chart__axis').overflow, 'hidden')
  assert.equal(ruleOf('.horizontal-scrolling-chart__scrollbar').position, 'absolute')
  const host = ruleOf('.horizontal-scrolling-chart')
  assert.match(host['grid-template-columns'], /var\(--station-chart-axis-width/)
  assert.match(host['padding-right'], /var\(--station-chart-trailing-inset/)
  // 滚动条带：根节点让出 padding-bottom → 画布（含横轴标签）不可能与滑块重叠。
  assert.equal(host['padding-bottom'], 'var(--horizontal-scrolling-chart-scrollbar-band, 0px)')
  assert.equal(ruleOf('.horizontal-scrolling-chart__scrollbar').bottom, '0')

  const rendererCss = postcss.parse(parseSfc(rendererSource).descriptor.styles.map((style) => style.content).join('\n'))
  let stationChartDisplay = ''
  rendererCss.walkRules((rule) => {
    if (rule.selector.trim() === '.station-chart') {
      rule.walkDecls((declaration) => {
        if (declaration.prop === 'display') stationChartDisplay = declaration.value
      })
    }
  })
  assert.equal(stationChartDisplay, 'grid', '.station-chart 需要 display:grid 让外套组件撑满该行')
})

test('C3 通用模板把主要工站产能图换成该外套组件（含每屏 8 站与固定图例）', () => {
  const root = parseTemplate('src/features/smt-production/ProductionDashboardRenderer.vue')
  const panels: TemplateNode[] = []
  walk(root, (node) => {
    if (node.type === 1 && staticClass(node).split(/\s+/).includes('station-panel')) panels.push(node)
  })
  assert.equal(panels.length, 1, `应只有一块「主要工站产能达成」面板，实际 ${panels.length}`)
  const panel = panels[0]

  let baseChartInside = 0
  walk(panel, (node) => {
    if (node.tag === 'BaseChart') baseChartInside += 1
  })
  assert.equal(baseChartInside, 0, '通用侧不得再直接挂 BaseChart（那会退回单画布 + dataZoom 口径）')

  const charts: TemplateNode[] = []
  walk(panel, (node) => {
    if (node.tag === 'HorizontalScrollingChart') charts.push(node)
  })
  assert.equal(charts.length, 1, '通用侧主要工站产能图必须使用 HorizontalScrollingChart')
  const props = bindingsOf(charts[0])
  assert.equal(props.option, 'stationOption')
  assert.equal(props['item-count'], 'stationChartRows.length')
  assert.equal(props['visible-count'], 'SMT_STATION_CHART_COUNT', '每屏工站数必须与下方工序表列数同源')
  assert.equal(props['legend-items'], 'stationLegendItems', '图例必须由固定层渲染')
  assert.equal(props['axis-width'], '70', '轴栏宽度须等于改前 grid.left')
  assert.equal(props['grid-top'], '54', '顶部内边距须扣掉滚动条让出的 12px（见 B8）')
  assert.equal(props['trailing-inset'], '38', '右侧留白须等于改前 grid.right')

  // HMI 与通用都按每屏 8 个工序展示，超出后横向滚动。
  const hmiPanels: TemplateNode[] = []
  walk(root, (node) => {
    if (node.type === 1 && staticClass(node).split(/\s+/).includes('hmi-station-panel')) hmiPanels.push(node)
  })
  assert.equal(hmiPanels.length, 1)
  const hmiCharts: TemplateNode[] = []
  walk(hmiPanels[0], (node) => {
    if (node.tag === 'HorizontalScrollingChart') hmiCharts.push(node)
  })
  assert.equal(hmiCharts.length, 1, 'HMI 侧也必须用同一个组件（两套看板共用一套滚动口径）')
  const hmiBindings = bindingsOf(hmiCharts[0])
  assert.equal(hmiBindings.option, 'hmiStationOption')
  assert.equal(hmiBindings['item-count'], 'hmiStationChartRows.length')
  assert.equal(hmiBindings['visible-count'], 'SMT_STATION_CHART_COUNT', 'HMI 每屏最多 8 个工序，不能挤到同屏')
})

// ══ D：滚动条（拖动 = 平移视口，不改数据窗口）════════════════════════════════════════
const scrollCode = toJs(
  `let dragging = false
let startX = 0
let startScroll = 0
${sliceBetween(scrollbarSource, 'function onPointerDown', 'onUnmounted(() => {')}
globalThis.extracted = { onPointerDown, onPointerMove, onPointerUp, onKeydown }`,
)

const runScrollbar = (viewportWidth: number, contentWidth: number) => {
  const host = { scrollLeft: 0 }
  const track = {
    focus: () => {},
    setPointerCapture: () => {},
    hasPointerCapture: () => true,
    releasePointerCapture: () => {},
    // 大屏画布有 transform 缩放：屏幕像素 450 宽 = 布局 900 宽（scale 0.5）。
    getBoundingClientRect: () => ({ left: 100, width: viewportWidth / 2 }),
  }
  const context = vm.createContext({
    props: { viewport: host, label: '测试' },
    track: { value: track },
    maximum: { value: Math.max(0, contentWidth - viewportWidth) },
    thumbRatio: { value: Math.min(1, viewportWidth / contentWidth) },
  })
  vm.runInContext(scrollCode, context)
  const handlers = (context as unknown as { extracted: any }).extracted
  const pointer = (clientX: number, onThumb = true) => ({
    pointerId: 1,
    button: 0,
    clientX,
    preventDefault: () => {},
    target: { classList: { contains: () => onThumb } },
    currentTarget: track,
  })
  return { host, handlers, pointer }
}

test('D1 拖动滑块 = 平移视口 scrollLeft（不是改数据范围），且按屏幕缩放 1:1', () => {
  const { host, handlers, pointer } = runScrollbar(900, 2250)
  assert.equal(Math.max(0, 2250 - 900), 1350, '溢出量 = 画布宽 − 视口宽')
  handlers.onPointerDown(pointer(145))
  // 轨道屏幕宽 450（布局 900，画布缩放 0.5），thumbRatio = 900/2250 = 0.4
  //   → 滑块屏幕行程 = 450 × 0.6 = 270；拖 67.5 屏幕 px = 1/4 行程 = 1350 × 0.25 = 337.5 布局 px。
  handlers.onPointerMove(pointer(145 + 67.5))
  assert.ok(Math.abs(host.scrollLeft - 337.5) < 0.001, `拖动后 scrollLeft 应为 337.5，实际 ${host.scrollLeft}`)
  handlers.onPointerUp(pointer(145 + 67.5))
  const afterDrag = host.scrollLeft
  handlers.onPointerMove(pointer(400))
  assert.equal(host.scrollLeft, afterDrag, '松手后不得继续跟随鼠标')
})

test('D2 轨道点击居中、方向键/Home/End 都只改 scrollLeft', () => {
  const { host, handlers, pointer } = runScrollbar(900, 2250)
  handlers.onPointerDown(pointer(325, false))
  assert.ok(Math.abs(host.scrollLeft - 675) < 0.001, `点击轨道中点应滚到一半，实际 ${host.scrollLeft}`)
  handlers.onPointerUp(pointer(325))
  handlers.onKeydown({ key: 'End', preventDefault: () => {} })
  assert.equal(host.scrollLeft, 1350, 'End 应滚到最右（最后一个工站可见）')
  handlers.onKeydown({ key: 'Home', preventDefault: () => {} })
  assert.equal(host.scrollLeft, 0)
  handlers.onKeydown({ key: 'ArrowRight', preventDefault: () => {} })
  assert.equal(host.scrollLeft, 80)
})

test('D3 画布不溢出时不显示滚动条（maximum ≤ 1 → 轨道不渲染）', () => {
  const { host, handlers, pointer } = runScrollbar(900, 900)
  handlers.onPointerDown(pointer(145))
  handlers.onPointerMove(pointer(500))
  assert.equal(host.scrollLeft, 0, '无溢出时拖动不得平移')
  assert.match(scrollbarSource, /v-if="maximum > 1"/, '轨道仅在溢出时渲染')
})

test('E1 实际工站柱宽随类目带宽变化：1/3/8/12 站、上限、完整数据与高度适配', () => {
  const render = (count: number, width: number, height: number, fixed = false) => {
    const option = runStationOption(stationRows(count)).option
    if (fixed) option.series.forEach((series: any) => { series.barWidth = 22; delete series.barMaxWidth })
    const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width, height })
    try {
      chart.setOption({ ...option, grid: { left: 0, right: 0, top: 30, bottom: 30 }, yAxis: { ...option.yAxis, axisLabel: { show: false } } })
      const series = chart.getModel().getSeriesByIndex(0)
      const data = series.getData()
      assert.equal(data.count(), count)
      return data.getItemLayout(0) as { width: number; height: number }
    } finally { chart.dispose() }
  }
  const check = (fixed = false) => {
    const one = render(1, 900, 300, fixed)
    const three = render(3, 900, 300, fixed)
    const eight = render(8, 900, 300, fixed)
    const twelve = render(12, 1350, 300, fixed)
    assert.ok(one.width > three.width && three.width > eight.width, '少工站时柱宽应增加')
    assert.ok(one.width <= 64, '单站柱宽有上限')
    assert.ok(Math.abs(eight.width - twelve.width) < 0.1, '超八站撑宽时每站尺度不变')
    assert.ok(Math.abs(render(3, 900, 500, fixed).height) > Math.abs(three.height), '同一标尺下柱高随画布增加')
  }
  check()
  assert.throws(() => check(true), undefined, '旧固定 22px 柱宽应被识别')
})

test('E2 HMI 每屏 8 个工序，FAI/IDLE 各占一个位置，超出后滚动可见全部数据', () => {
  const hmiCode = toJs(`${sliceBetween(rendererSource, 'const hmiStationChartRows = computed', 'const hmiStationChartHost = ref')}
${sliceBetween(rendererSource, 'function stationAxisLabelOptionHmi', 'const stationOption = computed')}
${sliceBetween(rendererSource, 'const hmiStationOption = computed', 'function ringOption')}
globalThis.extracted = hmiStationOption`)
  const render = (count: number, width: number, allVisible = false) => {
    const rows = stationRows(count).map((row, index) => ({ ...row, station: ['FAI', 'IDLE'][index] ?? row.station }))
    const context = vm.createContext({
      computed: (fn: () => unknown) => ({ get value() { return fn() } }),
      yieldOrderedA8Rows: { value: rows },
      displayText: (value: unknown) => String(value ?? ''),
      SMT_STATION_CHART_COUNT,
      hmiStationPlotWidth: { value: width },
      toFiniteNumber: (value: unknown) => value,
      createChartValueLabel: (fontSize: number, options: Record<string, unknown>) => ({ show: true, fontSize, ...options }),
    })
    vm.runInContext(hmiCode, context)
    const option = (context as unknown as { extracted: { value: any } }).extracted.value
    const logic = runChartLogic({
      ...generalChartProps(count), option, axisWidth: 68, trailingInset: 30,
      legendItems: [], visibleCount: allVisible ? Math.max(1, count) : SMT_STATION_CHART_COUNT,
    }, width, 331)
    const canvasWidth = logic.canvasMetrics.value.canvasWidth
    assert.equal(canvasWidth, width * Math.max(1, count / 8))
    assert.equal(logic.canvasMetrics.value.maxScroll, canvasWidth - width)
    assert.deepEqual(plain(option.xAxis.data), rows.map((row) => row.station), '工序不能合并或截断')
    if (count) assert.ok(option.xAxis.axisLabel.width <= width / Math.min(8, count), '标签不得跨越相邻工序槽位')
    const actualOption = plain(logic.barsOption.value)
    const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: canvasWidth, height: 331 })
    try {
      chart.setOption(actualOption)
      let firstWidth = 0
      for (let seriesIndex = 0; seriesIndex < 2; seriesIndex++) {
        const data = chart.getModel().getSeriesByIndex(seriesIndex).getData()
        assert.equal(data.count(), count)
        for (let index = 0; index < count; index++) {
          const layout = data.getItemLayout(index)
          assert.ok(layout.x >= -0.01 && layout.x + layout.width <= canvasWidth + 0.01, `工序 ${index} 被裁切`)
          if (index === 0) firstWidth = layout.width
        }
      }
      for (let index = 0; index < count; index++) {
        const x = Number(chart.convertToPixel({ xAxisIndex: 0 }, rows[index].station))
        assert.equal(x < width, index < 8, `第 ${index + 1} 个工序首屏可见性不正确`)
      }
      if (count > 8) {
        const lastX = Number(chart.convertToPixel({ xAxisIndex: 0 }, rows[count - 1].station))
        assert.ok(lastX - logic.canvasMetrics.value.maxScroll < width, '滚到最右必须看到最后一个工序')
      }
      return firstWidth
    } finally { chart.dispose() }
  }
  for (const width of [500, 660, 900, 1080]) {
    for (const count of [0, 1, 4, 8, 9, 16, 32]) render(count, width)
    assert.ok(render(4, width) > render(8, width), '工站增多时柱宽必须缩小')
    assert.equal(render(8, width), render(16, width), '超过 8 个时保持每个工序的柱宽')
    assert.ok(render(1, width) <= 48, '少工站时柱宽不得无限增大')
  }
  assert.ok(render(8, 900) > render(8, 500), '容器缩窄时柱宽必须缩小')
  assert.throws(() => render(16, 500, true), undefined, '旧的全部工序同屏配置必须被识别')
})

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  console.log(item.ok ? `✓ ${item.name}` : `✗ ${item.name}: ${item.message}`)
}
if (failed.length > 0) {
  process.exitCode = 1
  throw new Error(`${failed.length} 主要工站产能横向滚动 test(s) failed`)
}
console.log(
  `\n主要工站产能横向滚动回归通过：${results.length} 项（数据面 / 画布宽度 / 结构 / 滚动条），不启动浏览器`,
)
