/**
 * KBN-05 生产工序WIP看板（HMI）「柱状图自适应」回归（不启动浏览器）。
 *
 * 用户口径（2026-10-23，原话）：
 *   「生产工序WIP看板（HMI） 1、柱状图自适应功能」
 * 口径确认：**Y 轴刻度按当前数据自适应**（不是改柱宽/铺满）。
 *
 * 改前：`getAxisMax(values, 2000)` —— 无论数据多大，y 轴都按 2000 的整数倍取整。
 *   现场截图里工站WIP 最大值只有 197，y 轴却画到 2,000，柱子被压成贴着轴的一条细线。
 * 改后：走共享的 `resolveNiceValueAxis()`（KBN-01 工站产能图同一个函数，1/2/5×10ⁿ 步长）：
 *   197 → 0~200 / 50；12,684 → 0~15,000 / 5,000；右图「工单数量」轴额外要求整数步长 ≥1。
 *
 * 钉住 7 类不变量：
 *   A1 共享函数默认分支逐位不变（KBN-01 / KBN-08 都在用，不许被这次改动带偏）。
 *   A2 `integer: true` 只影响离散计数轴：步长是 ≥1 的整数，上界仍是 nice 值。
 *   A3 左图（工站WIP）真实 option：上界/步长来自数据，不再是固定 2000 档。
 *   A4 右图（线体WIP数与订单数）双轴各自自适应，右轴整数步长、min 仍为 0。
 *   A5 真渲染：数据 197 的柱子占绘图区高度 ≥90%（旧口径 0~2000 时不到 15%）——
 *      「自适应」真的把柱子救回来了，不只是改了个数字。
 *   A6 空数据 / 全 null / 全 0 / 单点数据都不抛错，且刻度有限（不会出现 NaN/Infinity）。
 *   A7 源码级：`getAxisMax(…, 2000)` 已删除；两个图都走 `resolveWipAxisExtent()`；
 *      其它看板对共享函数的调用点没有被塞入 integer 选项。
 *
 * 运行：`npm run test:kbn05-wip-axis`
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import * as echarts from 'echarts'
import { getECData } from 'echarts/lib/export/api/helper.js'
import { parse as parseSfc, compileStyle } from '@vue/compiler-sfc'
import postcss from 'postcss'
import { chartColors, lineChartPalette } from '../src/config/chartColors.ts'
import { resolveNiceValueAxis, resolveSeriesAxisMaximum } from '../src/chart/horizontalCategoryScroll.ts'
import {
  createCategoryAxis,
  createDashboardBarSeries,
  createDashboardGrid,
  createDashboardTooltip,
  createLinearGradient,
  hexToRgba,
  createValueAxis,
  applyDashboardChartVisualPreset,
} from '../src/chart/dashboardTheme.ts'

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
const viewSource = read('src/views/dashboard/ProductionProcessWIPDashboard.vue')
const sharedChartSource = read('src/components/chart/HorizontalScrollingChart.vue')

const sliceBetween = (source: string, startMarker: string, endMarker: string) => {
  const start = source.indexOf(startMarker)
  const end = source.indexOf(endMarker, start)
  assert.ok(start >= 0, `找不到起点：${startMarker}`)
  assert.ok(end > start, `找不到终点：${endMarker}`)
  return source.slice(start, end)
}
const toJs = (code: string) => ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value))

/**
 * 抽取「图表面上」的整段真实代码：类型 + 配色 + 刻度助手 + 两个 option。
 * 只把 Vue 的 ref/computed 换成最小实现，其余（dashboardTheme / chartColors / 刻度函数）都用真模块。
 */
const viewCode = toJs(`${sliceBetween(viewSource, 'type LineWIPData = {', 'const projectInfoData')}
globalThis.extracted = { lineWIPData, lineWIPOption, lineWIPAnalysisData, lineWIPAnalysisOption, resolveWipAxisExtent }
`)

type Extracted = {
  lineWIPData: { value: { title: string; categories: string[]; values: Array<number | null> } }
  lineWIPOption: { value: any }
  lineWIPAnalysisData: { value: { categories: string[]; wipValues: number[]; orderValues: number[] } }
  lineWIPAnalysisOption: { value: any }
  resolveWipAxisExtent: (values: Array<number | null | undefined>, options?: { integer?: boolean }) => {
    min: number
    max: number
    interval: number
  }
}

const runView = (): Extracted => {
  const context = vm.createContext({
    ref: (value: unknown) => ({ value }),
    computed: (fn: () => unknown) => ({ get value() { return fn() } }),
    chartColors,
    lineChartPalette,
    resolveNiceValueAxis,
    createCategoryAxis,
    createDashboardBarSeries,
    createDashboardGrid,
    createDashboardTooltip,
    createLinearGradient,
    hexToRgba,
    createValueAxis,
  })
  vm.runInContext(viewCode, context)
  return (context as unknown as { extracted: Extracted }).extracted
}

/** 截图里的真实形状：只有一条工站有量（197），其余为 0/null。 */
const screenshotStationData = {
  title: '34501线（105THZ7L26A18D11ZB）工站WIP',
  categories: ['SVI', 'MBT', 'CAL', 'FCT', 'WIFI', 'PCBA_CURR', 'BLMMI', 'DJ'],
  values: [197, 0, 0, 0, 0, 0, 0, 0] as Array<number | null>,
}

const renderOption = (option: any, width = 900, height = 420) => {
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width, height })
  chart.setOption({ ...applyDashboardChartVisualPreset(option, 'business-dark'), animation: false })
  return chart
}

// ══ A1：共享函数默认分支不变 ════════════════════════════════════════════════════════
test('A1 resolveNiceValueAxis 默认分支逐位不变（KBN-01 / KBN-08 的既有契约）', () => {
  assert.deepEqual(plain(resolveNiceValueAxis(65)), { min: 0, max: 80, interval: 20 })
  assert.deepEqual(plain(resolveNiceValueAxis(0)), { min: 0, max: 100, interval: 20 })
  assert.deepEqual(plain(resolveNiceValueAxis(197)), { min: 0, max: 200, interval: 50 })
  assert.deepEqual(plain(resolveNiceValueAxis(12684)), { min: 0, max: 15000, interval: 5000 })
  assert.deepEqual(plain(resolveNiceValueAxis(860)), { min: 0, max: 1000, interval: 200 })
  // 连续值（如百分比）仍允许小数步长：不传 integer 时行为不能被"顺手"改掉。
  assert.deepEqual(plain(resolveNiceValueAxis(1)), { min: 0, max: 1, interval: 0.2 })
  // 传入空选项对象等价于不传（调用方写 `resolveNiceValueAxis(x, {})` 也安全）。
  assert.deepEqual(plain(resolveNiceValueAxis(197, {})), { min: 0, max: 200, interval: 50 })
})

// ══ A2：离散计数轴 ═════════════════════════════════════════════════════════════════════
test('A2 integer 分支：步长是 ≥1 的整数，上界仍是 nice 值', () => {
  assert.deepEqual(plain(resolveNiceValueAxis(1, { integer: true })), { min: 0, max: 1, interval: 1 })
  assert.deepEqual(plain(resolveNiceValueAxis(3, { integer: true })), { min: 0, max: 3, interval: 1 })
  assert.deepEqual(plain(resolveNiceValueAxis(14, { integer: true })), { min: 0, max: 15, interval: 5 })
  assert.deepEqual(plain(resolveNiceValueAxis(197, { integer: true })), { min: 0, max: 200, interval: 50 })
  for (const maximum of [1, 2, 3, 4, 5, 9, 11, 14, 37, 640]) {
    const extent = resolveNiceValueAxis(maximum, { integer: true })
    assert.equal(Number.isInteger(extent.interval), true, `最大值 ${maximum}：步长必须是整数，实际 ${extent.interval}`)
    assert.ok(extent.interval >= 1, `最大值 ${maximum}：步长不得小于 1，实际 ${extent.interval}`)
    assert.ok(extent.max >= maximum, `最大值 ${maximum}：上界 ${extent.max} 不得裁掉数据`)
    assert.equal(extent.max % extent.interval, 0, `最大值 ${maximum}：上界必须是步长的整数倍`)
  }
})

// ══ A3：左图（工站WIP）真实 option ═════════════════════════════════════════════════════
test('A3 工站WIP 图：上界/步长来自数据（197 不再画到 2,000）', () => {
  const view = runView()

  view.lineWIPData.value = { ...screenshotStationData }
  const yAxis = view.lineWIPOption.value.yAxis
  assert.equal(yAxis.min, 0, '柱图 y 轴必须从 0 起')
  assert.equal(yAxis.max, 200, `最大值 197 时上界应是 200，实际 ${yAxis.max}（改前是 2000）`)
  assert.equal(yAxis.interval, 50, '步长应随数据取成 50')
  assert.ok(yAxis.splitNumber === undefined, '显式给了 interval 就不能再给 splitNumber（两者冲突）')

  // 大数据同样自适应：12,684 → 0~15,000 / 5,000
  view.lineWIPData.value = { ...screenshotStationData, values: [12684, 2840, 1960, 3250, 1780, 2430, 3120, 980] }
  assert.equal(view.lineWIPOption.value.yAxis.max, 15000)
  assert.equal(view.lineWIPOption.value.yAxis.interval, 5000)
  // 数据变小 → 刻度跟着收回来（同一条线体换了个工单，量级差 60 倍）
  view.lineWIPData.value = { ...screenshotStationData, values: [12, 4, 0, 1, 0, 0, 0, 3] }
  assert.equal(view.lineWIPOption.value.yAxis.max, 15, '最大值 12 时上界应是 15')
  assert.equal(view.lineWIPOption.value.yAxis.interval, 5)
})

// ══ A4：右图（双 Y 轴）══════════════════════════════════════════════════════════════════
test('A4 线体WIP数与订单数：两个 Y 轴各自自适应，右轴整数步长', () => {
  const view = runView()
  view.lineWIPAnalysisData.value = {
    categories: ['34501', '34502', '34505', '34506', '34508'],
    wipValues: [197, 759, 132, 11044, 7601],
    orderValues: [2, 1, 2, 3, 3],
  }
  const [wipAxis, orderAxis] = view.lineWIPAnalysisOption.value.yAxis
  assert.equal(Array.isArray(view.lineWIPAnalysisOption.value.yAxis), true, '右图必须仍是双 Y 轴')
  assert.equal(wipAxis.min, 0)
  assert.equal(wipAxis.max, 15000, `WIP 轴最大值 11044 → 上界 15000，实际 ${wipAxis.max}`)
  assert.equal(wipAxis.interval, 5000, 'WIP 轴步长应随数据取成 5000')
  // 数据小一半时，两个轴都要跟着收（同一批线体换了量级）
  view.lineWIPAnalysisData.value = {
    categories: ['34501', '34502'],
    wipValues: [197, 759],
    orderValues: [2, 1],
  }
  const [smallWipAxis, smallOrderAxis] = view.lineWIPAnalysisOption.value.yAxis
  assert.equal(smallWipAxis.max, 800, `WIP 轴最大值 759 → 上界 800，实际 ${smallWipAxis.max}`)
  assert.equal(smallWipAxis.interval, 200)
  assert.equal(smallOrderAxis.max, 2, `工单数量最大值 2 → 上界 2，实际 ${smallOrderAxis.max}`)
  assert.equal(smallOrderAxis.interval, 1)

  assert.equal(orderAxis.min, 0, '工单数量轴同样从 0 起')
  assert.equal(orderAxis.max, 3, `工单数量最大值 3 → 上界 3，实际 ${orderAxis.max}`)
  assert.equal(orderAxis.interval, 1, '工单数量是离散计数，步长必须是 1')
  assert.equal(orderAxis.position, 'right', '右轴位置不能动')
  assert.equal(orderAxis.splitLine.show, false, '右轴仍不画分隔线')
  // 右侧系列还必须挂在 yAxisIndex=1 上（否则自适应刻度会张冠李戴）
  const orderSeries = view.lineWIPAnalysisOption.value.series.find((series: any) => series.name === '工单数量')
  assert.equal(orderSeries.yAxisIndex, 1)
})

// ══ A5：真渲染 —— 柱子高度真的被救回来了 ═══════════════════════════════════════════════
test('A5 真渲染：197 的柱子占绘图区 ≥90%，旧口径 0~2000 时不到 15%', () => {
  const view = runView()
  view.lineWIPData.value = { ...screenshotStationData }

  /** 柱子像素高 ÷ 绘图区像素高（y 轴从 0 起，线性轴所以等于 值/上界）。 */
  const barRatio = (option: any) => {
    const chart = renderOption(option)
    const baseline = Number(chart.convertToPixel({ yAxisIndex: 0 }, 0))
    const top = Number(chart.convertToPixel({ yAxisIndex: 0 }, 197))
    const axisTop = Number(chart.convertToPixel({ yAxisIndex: 0 }, option.yAxis.max))
    chart.dispose()
    const plotHeight = baseline - axisTop
    assert.ok(plotHeight > 0, `绘图区高度异常：baseline=${baseline} axisTop=${axisTop}`)
    return (baseline - top) / plotHeight
  }

  const adaptiveRatio = barRatio(view.lineWIPOption.value)
  assert.ok(adaptiveRatio >= 0.9, `自适应后 197/200 的柱高占比应 ≥90%，实际 ${(adaptiveRatio * 100).toFixed(1)}%`)

  // 对照：改前那种「固定 2000 一档」的刻度，同一根柱子的占比。
  const legacyOption = {
    ...view.lineWIPOption.value,
    yAxis: { ...view.lineWIPOption.value.yAxis, max: 2000, interval: 500 },
  }
  const legacyRatio = barRatio(legacyOption)
  assert.ok(legacyRatio < 0.15, `旧口径（0~2000）柱高占比应 <15%，实际 ${(legacyRatio * 100).toFixed(1)}%`)
  assert.ok(
    adaptiveRatio > legacyRatio * 5,
    `自适应必须显著抬高柱高：自适应 ${(adaptiveRatio * 100).toFixed(1)}% vs 旧 ${(legacyRatio * 100).toFixed(1)}%`,
  )
})

// ══ A6：边界数据不炸 ═════════════════════════════════════════════════════════════════════
test('A6 空数据 / 全 null / 全 0 / 单点：刻度有限且不抛错', () => {
  const view = runView()
  const cases: Array<{ label: string; values: Array<number | null> }> = [
    { label: '空数组', values: [] },
    { label: '全 null', values: [null, null, null] },
    { label: '全 0', values: [0, 0, 0] },
    { label: '单点', values: [7] },
    { label: '含 NaN/Infinity', values: [Number.NaN, 3, Number.POSITIVE_INFINITY] },
  ]
  for (const item of cases) {
    view.lineWIPData.value = { title: item.label, categories: item.values.map((_, index) => `S${index}`), values: item.values }
    const yAxis = view.lineWIPOption.value.yAxis
    assert.equal(Number.isFinite(yAxis.max), true, `${item.label}：y 轴上界必须是有限数，实际 ${yAxis.max}`)
    assert.equal(Number.isFinite(yAxis.interval), true, `${item.label}：步长必须是有限数，实际 ${yAxis.interval}`)
    assert.ok(yAxis.max > 0, `${item.label}：上界必须 >0，实际 ${yAxis.max}`)
    assert.equal(yAxis.max % yAxis.interval, 0, `${item.label}：上界必须是步长整数倍`)
  }
  // 空数据不进图表也算得出来（`resolveWipAxisExtent` 是纯函数）
  assert.deepEqual(plain(view.resolveWipAxisExtent([])), { min: 0, max: 100, interval: 20 })
  assert.deepEqual(plain(view.resolveWipAxisExtent([null, undefined])), { min: 0, max: 100, interval: 20 })
  assert.deepEqual(plain(view.resolveWipAxisExtent([null, 197])), { min: 0, max: 200, interval: 50 })
})

// ══ A7：源码级守卫 ═════════════════════════════════════════════════════════════════════
test('A7 固定 2000 档已删除；两张图都走自适应函数；其它看板调用点未变', () => {
  // 注释里解释「改前叫什么」不算残留，剥掉注释再查代码。
  const viewCodeOnly = viewSource
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1')
  assert.equal(viewCodeOnly.includes('getAxisMax'), false, '旧的 getAxisMax(values, 2000) 必须彻底删除，不能留成第二套口径')
  assert.equal(/max:\s*Math\.max\(\s*step/.test(viewCodeOnly), false, '不得再按固定步长取整')
  assert.match(viewSource, /const resolveWipAxisExtent = \(/, '必须保留统一的刻度入口')
  // 左上角图的数据入口是 stationChartView（未选工单时 === lineWIPData，见工单级联用例 C5/C6），
  // 标尺仍由它自己的数据现算，不允许退回固定步长。
  assert.match(
    viewSource,
    /createValueYAxis\(\{ \.\.\.resolveWipAxisExtent\(stationChartView\.value\.values\) \}\)/,
    '工站WIP 图必须按当前视图的数据自适应',
  )
  assert.match(
    viewSource,
    /createValueYAxis\(\{ \.\.\.resolveWipAxisExtent\(lineWIPAnalysisData\.value\.wipValues\) \}\)/,
    '右图 WIP 轴必须按自己的数据自适应',
  )
  assert.match(
    viewSource,
    /\.\.\.resolveWipAxisExtent\(lineWIPAnalysisData\.value\.orderValues, \{ integer: true \}\)/,
    '右图工单数量轴必须是整数步长',
  )
  // 其它看板（KBN-01 / KBN-08 的共享外壳）仍用默认分支，不许被塞 integer。
  assert.match(
    sharedChartSource,
    /resolveNiceValueAxis\(resolveSeriesAxisMaximum\(series\)\)/,
    '共享外壳的调用点必须保持一参（默认分支）',
  )
  assert.equal(/resolveNiceValueAxis\([^)]*integer/.test(sharedChartSource), false)
})

test('B1 单线体双轴：峰值数值与图例不相交，四档等比显示后仍有间距', () => {
  const view = runView()
  assert.deepEqual(plain(view.lineWIPAnalysisOption.value.series.map((series: any) => series.labelLayout)), [
    { hideOverlap: true, moveOverlap: 'shiftY' },
    { hideOverlap: true, moveOverlap: 'shiftY' },
  ], '每个柱系列都必须启用标签避让')
  for (const values of [[2454, 4], [2500, 4], [0, 0]]) {
    view.lineWIPAnalysisData.value = { categories: ['23S04'], wipValues: [values[0]!], orderValues: [values[1]!] }
    const chart = renderOption(view.lineWIPAnalysisOption.value, 1600, 220)
    try {
      const legend = (chart as any).getViewOfComponentModel((chart as any).getModel().getComponent('legend'))
      const legendRect = legend.group.getBoundingRect().clone()
      legendRect.applyTransform(legend.group.getComputedTransform())
      const labels = values.flatMap((value, index) => value > 0
        ? [(chart as any).getModel().getSeriesByIndex(index).getData().getItemGraphicEl(0).getTextContent()]
        : [])
      assert.equal(labels.length, values.filter((value) => value > 0).length, '非零柱必须显示数值')
      for (const element of labels) {
        const rect = element.getBoundingRect().clone()
        rect.applyTransform(element.getComputedTransform())
        for (const scale of [1, 1920 / 2560, 1366 / 2560, 1280 / 2560]) {
          assert.ok((rect.y - legendRect.y - legendRect.height) * scale >= 2,
            `缩放 ${scale}：柱值 ${element.style.text} 进入图例带`)
          assert.ok(rect.y >= 0 && rect.y + rect.height <= chart.getHeight(), '数值不能被画布裁掉')
        }
      }
    } finally { chart.dispose() }
  }
})

test('B2 柱宽随类目和画布宽度变化，少线体可突破主题 18px 上限且双系列不相交', () => {
  const view = runView()
  const barWidth = (count: number, width: number) => {
    view.lineWIPAnalysisData.value = {
      categories: Array.from({ length: count }, (_, index) => `23S${index + 1}`),
      wipValues: Array.from({ length: count }, () => 2500),
      orderValues: Array.from({ length: count }, () => 4),
    }
    const chart = renderOption(view.lineWIPAnalysisOption.value, width, 220)
    try {
      const model = (chart as any).getModel()
      const first = model.getSeriesByIndex(0).getData().getItemLayout(0)
      const second = model.getSeriesByIndex(1).getData().getItemLayout(0)
      assert.ok(first.width > 0)
      assert.ok(first.x + first.width <= second.x, '同一类目的两根柱子不能相交')
      return first.width as number
    } finally { chart.dispose() }
  }
  assert.ok(barWidth(1, 1600) > 18, '单线体不能仍被锁在 18px')
  assert.ok(barWidth(8, 1600) > barWidth(8, 800), '同类目数下，容器缩小柱宽也须缩小')
  assert.ok(barWidth(8, 1600) > barWidth(16, 1600), '同宽画布类目增加时柱宽须缩小')
  const option = applyDashboardChartVisualPreset(view.lineWIPOption.value, 'business-dark') as any
  assert.equal(option.series[0].showBackground, false, '工站图不能残留灰色柱底')
  assert.equal(option.backgroundColor, 'transparent')
})

test('B3 面板/表体透明且恢复底图，固定表头保留不透明底色以遮挡滚动行', () => {
  const sfc = parseSfc(viewSource).descriptor
  assert.match(sfc.template!.content, /class="[^"]*production-wip-dashboard/)
  const result = compileStyle({ source: sfc.styles[0]!.content, filename: 'wip.vue', id: 'data-v-wip', scoped: true })
  assert.deepEqual(result.errors, [])
  const root = postcss.parse(result.code)
  let backdropFound = false
  let opaqueHeaderFound = false
  const transparentLayers = new Set<string>()
  root.walkRules((rule) => {
    rule.walkDecls('background', (declaration) => {
      if (rule.selector === "html [data-ui-version='industrial-v2'].production-wip-dashboard .production-detail-table th") {
        assert.equal(declaration.value, 'rgb(2, 13, 30)', '固定表头须有不透明底色')
        assert.equal(declaration.important, true, '表头底色须覆盖全局主题背景')
        opaqueHeaderFound = true
      }
      if (rule.selector.includes('.tech-dashboard.production-wip-dashboard') && declaration.value.includes('/dashboard-bg.png')) {
        assert.equal(declaration.important, true, '底图必须能覆盖全局 important 简写')
        backdropFound = true
      }
      if (declaration.value !== 'transparent' || !declaration.important) return
      for (const selector of rule.selectors) {
        assert.ok(selector.includes('.production-wip-dashboard'), '透明覆盖不能泄漏到其它看板')
        transparentLayers.add(selector.trim().split(/\s+/).at(-1)!)
      }
    })
  })
  assert.ok(backdropFound, '全局主题抹掉的背景图必须恢复')
  assert.ok(opaqueHeaderFound, '固定表头不得被透明化')
  assert.equal(transparentLayers.has('th'), false, '透明覆盖不能包含固定表头单元格')
  const headerRule = root.nodes.find((node) => node.type === 'rule' && node.selector.startsWith('.production-detail-table th['))
  assert.ok(headerRule && headerRule.type === 'rule', '必须找到固定表头定位规则')
  const headerDeclarations = Object.fromEntries(headerRule.nodes.filter((node) => node.type === 'decl').map((node) => [node.prop, node.value]))
  assert.equal(headerDeclarations.position, 'sticky')
  assert.equal(headerDeclarations.top, '0')
  assert.ok(Number(headerDeclarations['z-index']) > 0, '固定表头须高于普通表体')
  for (const layer of ['.section-card', '.production-detail-table', 'thead', 'tbody', 'tr', 'td']) {
    assert.ok(transparentLayers.has(layer), `遗漏不透明层：${layer}`)
  }
})

test('B4 X 轴长标签单行截断并通过轴 tooltip 显示完整内容', () => {
  const view = runView()
  const names = ['SVI', 'MBT', 'CAL', 'FCT', 'WIFI', 'PCBA_CURRENT', '生产工序测试站位', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789']
  view.lineWIPData.value = {
    title: '工站WIP',
    categories: names,
    values: names.map(() => 10),
  }
  const option = view.lineWIPOption.value
  assert.equal(option.xAxis.axisLabel.width, 64, '标签宽度固定为 64 布局像素')
  assert.equal(option.xAxis.axisLabel.overflow, 'truncate', '超出宽度的标签须单行截断')
  assert.equal(option.xAxis.axisLabel.ellipsis, '…', '截断须使用省略号')
  assert.deepEqual(plain(option.xAxis.tooltip), { show: true }, 'X 轴 tooltip 必须启用以展示完整标签')
  assert.deepEqual(option.xAxis.data, names, '原始标签必须保留在 axis.data')
  const bottomBinding = parseSfc(viewSource).descriptor.template!.content.match(/:grid-bottom="(\d+)"/)
  assert.ok(bottomBinding, '须读取实际接入的底部留白')
  const context = vm.createContext({
    ref: (value: unknown) => ({ value }),
    computed: (fn: () => unknown) => ({ get value() { return fn() } }),
    resolveNiceValueAxis,
    resolveSeriesAxisMaximum,
    props: {
      option, gridTop: 50, gridBottom: Number(bottomBinding[1]),
      gridLeft: 0, axisWidth: 76, legendItems: [{ name: 'WIP', color: '#087df0' }],
    },
  })
  vm.runInContext(toJs(`${sliceBetween(sharedChartSource, 'const yAxis = computed(() => {', 'const viewportLabel = computed(')}
globalThis.option = barsOption.value`), context)
  const chart = renderOption((context as any).option, 720, 320)
  try {
    const model = (chart as any).getModel().getComponent('xAxis')
    const axisView = (chart as any).getViewOfComponentModel(model)
    const labels: any[] = []
    axisView.group.traverse((element: any) => {
      if (element.type === 'text' && names.includes(element.style.text)) labels.push(element)
    })
    assert.equal(labels.length, names.length, '每个工站都须显示标签')
    const boxes = labels.map((label) => {
      const lines = label.childrenRef().filter((child: any) => child.type === 'tspan')
      assert.equal(lines.length, 1, '所有标签必须保持单行')
      if (names.indexOf(label.style.text) >= 5) {
        assert.ok(lines[0].style.text.endsWith('…'), `长标签 ${label.style.text} 必须显示省略号`)
      } else {
        assert.equal(lines[0].style.text, label.style.text, '短标签完整显示')
      }
      assert.equal(label.silent, false, '轴标签必须能响应鼠标悬浮')
      const tooltip = (getECData(label) as any).tooltipConfig
      assert.equal(tooltip.option.content, label.style.text, '悬浮提示必须保留完整原文')
      assert.equal(tooltip.option.formatterParams.value, label.style.text)
      const rect = label.getBoundingRect().clone()
      rect.applyTransform(label.getComputedTransform())
      assert.ok(rect.width <= 65, '标签不能超过固定宽度')
      assert.ok(rect.y + rect.height <= chart.getHeight() - 4, '标签必须完整落在画布内')
      const scrollbarGap = chart.getHeight() - 10 - rect.y - rect.height
      for (const scale of [1, 1920 / 2560, 1366 / 2560, 1280 / 2560]) {
        assert.ok(scrollbarGap * scale >= 4, `缩放 ${scale}：横轴标签与滚动条至少留出 4px`)
      }
      return rect
    }).sort((a, b) => a.x - b.x)
    for (let index = 1; index < boxes.length; index++) {
      assert.ok(boxes[index - 1].x + boxes[index - 1].width < boxes[index].x, '相邻标签不能相交')
    }
  } finally { chart.dispose() }
})

function assertMaintenanceHeader(source: string): void {
  const descriptor = parseSfc(source).descriptor
  const compiled = compileStyle({ source: descriptor.styles[0]!.content, filename: 'wip.vue', id: 'data-v-wip', scoped: true })
  assert.deepEqual(compiled.errors, [])
  const css = postcss.parse(compiled.code)
  const declarations = (selector: string) => {
    const values = new Map<string, { value: string; important: boolean }>()
    css.walkRules((rule) => {
      if (!rule.selector.startsWith(selector)) return
      rule.walkDecls((decl) => { values.set(decl.prop, { value: decl.value, important: Boolean(decl.important) }) })
    })
    assert.ok(values.size, `Missing ${selector}`)
    return values
  }
  const header = declarations('.operation-maintenance-panel .operation-maintenance-table thead th[')
  assert.deepEqual(header.get('background'), { value: 'rgb(16, 46, 69)', important: true }, '背景简写需完全遮挡滚动行并覆盖主题')
  assert.equal(header.get('position')?.value, 'sticky')
  assert.equal(header.get('top')?.value, '0')
  assert.ok(Number(header.get('z-index')?.value) > 0, '表头高于正文')
  assert.equal(declarations('.operation-maintenance-table[').get('border-collapse')?.value, 'separate')
  assert.equal(declarations('.operation-maintenance-table[').get('border-spacing')?.value, '0')
  const wrapper = declarations('.operation-maintenance-table-wrapper[')
  assert.equal(wrapper.get('overflow')?.value, 'auto')
  assert.equal(wrapper.get('position')?.value, 'relative')
}

test('工序填报固定表头在独立滚动区内使用不透明背景及独立边框，遮挡正文', () => {
  assertMaintenanceHeader(viewSource)
})
test('恢复透明表头、取消固定定位/层级或恢复折叠边框时必须报红', () => {
  for (const [before, after] of [
    ['background: rgb(16, 46, 69) !important;', 'background: rgba(105, 231, 255, .08);'],
    ['position: sticky;\n  top: 0;\n  z-index: 2;', 'position: static;\n  top: 0;\n  z-index: 2;'],
    ['z-index: 2;\n  background: rgb(16, 46, 69)', 'z-index: 0;\n  background: rgb(16, 46, 69)'],
    ['border-collapse: separate;\n  border-spacing: 0;', 'border-collapse: collapse;'],
  ]) {
    assert.ok(viewSource.includes(before))
    assert.throws(() => assertMaintenanceHeader(viewSource.replace(before, after)), { name: 'AssertionError' })
  }
})
const failed = results.filter((item) => !item.ok)
for (const item of results) {
  // eslint-disable-next-line no-console -- 回归脚本的用例输出
  console.log(item.ok ? `✓ ${item.name}` : `✗ ${item.name}: ${item.message}`)
}
if (failed.length > 0) {
  process.exitCode = 1
  throw new Error(`${failed.length} KBN-05 自适应刻度 test(s) failed`)
}
// eslint-disable-next-line no-console -- 回归脚本的汇总行
console.log(`\nKBN-05 柱状图自适应刻度回归通过：${results.length} 项（共享函数 / 整数轴 / 双图 option / 真渲染柱高 / 边界 / 源码守卫），不启动浏览器`)
