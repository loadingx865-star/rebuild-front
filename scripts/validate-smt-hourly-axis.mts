/**
 * 组装生产达成看板 / 线体看板-通用「每小时产出」纵轴自适应回归（不启动浏览器）。
 *
 * 用户 2026-10-23 原话（附截图）：
 *   「线体看板-通用 投入、产出柱状产能低时，柱状图高度没有等比例放大，影响美观；
 *     可以根据【投入、产出】峰值调整高度标尺值」
 *
 * 现场截图（组装生产达成看板）实测：当班峰值 108，纵轴却画到 **500**，柱子只占图高 1/5。
 *
 * 峰值口径（用户 2026-10-23 二次裁定）：**max(投入, 产出, 目标)**。只取投入/产出时，
 * 目标偏高（目标 500 / 实际 108）目标虚线会被算到绘图区外（实测 y ≈ −468，跑出画布），
 * 所以把目标并进峰值；代价是目标远高于实际时柱子变短，属用户明确选择的取舍。
 * 根因：HMI 变体 `hmiHourlyOption` 的 y 轴 `max` 是
 *   `Math.ceil(Math.max(value.max, 500) / 100) * 100` —— 写死 500 下限。
 * 通用变体 `hourlyOption` 早就是 `resolveHourlyAxisMax(投入/产出峰值)`，这次把 HMI 对齐过来，
 * 并把该助手在**低产能**（用户点名的场景）下的刻度补成整数（上界 + 步长一起下发，
 * 否则只给上界时 ECharts 会自己把 9 四等分成 2.25 的小数刻度）：
 *   峰值 108 → 0~120（柱高 90%）；峰值 8 → 0~9（间隔 3）；峰值 3 → 0~4（间隔 1）；峰值 375 → 0~400。
 *
 * 钉住 6 类不变量：
 *   H1 助手抽样表 + 刻度不变量：整数步长、上界是步长整数倍、上界 ≥ 峰值×1.05、柱高 ≥75%。
 *   H2 HMI 真实 option（截图数据 峰值 108）→ 120，不再 500。
 *   H3 低产能（峰值 8）→ 9，且刻度全是整数（不是 0/2.5/5/7.5/10）。
 *   H4 目标并进标尺：目标 500、投入/产出峰值 108 → 标尺 600（盖得住目标线），且目标线落在绘图区内。
 *   H5 真渲染：峰值 108 的最高柱占绘图区 ≥85%；对照旧 500 口径 <25%。
 *   H6 两变体同一口径 + 源码守卫（500 下限已删除）。
 *
 * 运行：`npm run test:smt-hourly-axis`
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import * as echarts from 'echarts'
import { filterHourlyPointsByShift, resolveProductionShift } from '../src/utils/smtShift.ts'

const results: Array<{ name: string; ok: boolean; message?: string }> = []

function test(name: string, fn: () => void): void {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

const rendererSource = readFileSync(
  new URL('../src/features/smt-production/ProductionDashboardRenderer.vue', import.meta.url),
  'utf8',
)

const sliceBetween = (source: string, startMarker: string, endMarker: string) => {
  const start = source.indexOf(startMarker)
  const end = source.indexOf(endMarker, start)
  assert.ok(start >= 0, `找不到起点：${startMarker}`)
  assert.ok(end > start, `找不到终点：${endMarker}`)
  return source.slice(start, end)
}
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value))

const toJs = (code: string) =>
  ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText

/**
 * 一次抽出两张图的真实代码：
 *   片 A：`createChartValueLabel` … `hourlyOption`（含 `resolveHourlyAxisMax` / `hourlyBarPeak` / `hourlyAxisMax`）
 *   片 B：`hmiHourlyOption`
 * 只替换 Vue 的 ref/computed 与两个纯格式化函数，其余都是源码原文。
 */
const optionCode = toJs(`
${sliceBetween(rendererSource, 'function createChartValueLabel', 'const stationChartRows = computed')}
${sliceBetween(rendererSource, 'const hmiHourlyOption = computed', 'const hmiStationOption = computed')}
globalThis.extracted = {
  hourlyOption, hmiHourlyOption, hourlyAxisTicks, hourlyAxisPeak, resolveHourlyAxisTicks,
}`)

type HourPoint = { hour: string; input: number; output: number; target: number }

type AxisTicks = { max: number; interval: number }

type Extracted = {
  hourlyOption: { value: any }
  hmiHourlyOption: { value: any }
  hourlyAxisTicks: { value: AxisTicks }
  hourlyAxisPeak: { value: number }
  resolveHourlyAxisTicks: (peak: number) => AxisTicks
}

const runOptions = (hours: HourPoint[]) => {
  const toFiniteNumber = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) ? value : null
  const context = vm.createContext({
    computed: (fn: () => unknown) => ({ get value() { return fn() } }),
    visibleHours: { value: hours },
    toFiniteNumber,
    formatNumber: (value: unknown) => (value === null || value === undefined ? '' : String(value)),
    Math,
    Number,
  })
  vm.runInContext(optionCode, context)
  return (context as unknown as { extracted: Extracted }).extracted
}

/** 截图里的当班数据：峰值 108（产出），目标折线约 85。 */
const screenshotHours: HourPoint[] = [
  { hour: '08:00', input: 90, output: 90, target: 85 },
  { hour: '09:00', input: 87, output: 108, target: 85 },
  { hour: '10:00', input: 87, output: 105, target: 85 },
  { hour: '11:00', input: 70, output: 73, target: 85 },
  { hour: '12:00', input: 31, output: 29, target: 85 },
  { hour: '13:00', input: 64, output: 72, target: 85 },
  { hour: '14:00', input: 101, output: 95, target: 85 },
  { hour: '15:00', input: 90, output: 70, target: 85 },
  { hour: '16:00', input: 66, output: 50, target: 85 },
]

// ══ H1：助手抽样表 + 刻度不变量 ═════════════════════════════════════════════════════════
test('H1 resolveHourlyAxisTicks：整数步长 / 上界是步长整数倍 / 留 5% 余量 / 柱高 ≥75%', () => {
  const { resolveHourlyAxisTicks } = runOptions(screenshotHours)

  const table: Array<[number, AxisTicks]> = [
    [108, { max: 120, interval: 30 }],
    [8, { max: 9, interval: 3 }],
    [3, { max: 4, interval: 1 }],
    [24, { max: 32, interval: 8 }],
    [73, { max: 80, interval: 20 }],
    [150, { max: 160, interval: 40 }],
    [375, { max: 400, interval: 100 }],
    [1080, { max: 1200, interval: 300 }],
  ]
  for (const [peak, expected] of table) {
    assert.deepEqual(
      plain(resolveHourlyAxisTicks(peak)),
      expected,
      `峰值 ${peak} 的刻度应是 ${JSON.stringify(expected)}`,
    )
  }
  assert.deepEqual(plain(resolveHourlyAxisTicks(0)), { max: 100, interval: 20 }, '无数据走 0~100 / 20 兜底')
  assert.deepEqual(plain(resolveHourlyAxisTicks(Number.NaN)), { max: 100, interval: 20 }, 'NaN 不能把刻度算成 NaN')
  assert.deepEqual(plain(resolveHourlyAxisTicks(-5)), { max: 100, interval: 20 }, '负数不能出负标尺')

  for (const peak of [1, 2, 3, 5, 8, 12, 24, 37, 64, 108, 150, 375, 500, 720, 1080]) {
    const { max, interval } = resolveHourlyAxisTicks(peak)
    assert.ok(Number.isInteger(interval), `峰值 ${peak}：步长必须是整数，实际 ${interval}`)
    assert.ok(interval >= 1, `峰值 ${peak}：步长必须 ≥1，实际 ${interval}`)
    assert.ok(Number.isInteger(max), `峰值 ${peak}：上界必须是整数，实际 ${max}`)
    assert.equal(max % interval, 0, `峰值 ${peak}：上界 ${max} 必须是步长 ${interval} 的整数倍`)
    assert.ok(max >= peak * 1.05, `峰值 ${peak}：上界 ${max} 要给柱顶标签留 ≥5% 余量`)
    // 柱高占比 = 峰值 / 上界（y 轴从 0 起，线性比例即像素比例）。
    // 峰值 1~2 时整数步长最少就是 1，占比只能到 50%/67%，属于「件数轴」的硬约束。
    const ratio = peak / max
    const floor = peak >= 3 ? 0.75 : 0.5
    assert.ok(ratio >= floor, `峰值 ${peak}：柱高占比应 ≥${floor * 100}%，实际 ${(ratio * 100).toFixed(1)}%`)
  }
})

// ══ H2：HMI 真实 option ═════════════════════════════════════════════════════════════════
test('H2 HMI 每小时产出：截图数据（峰值 108）纵轴 120，不再固定 500', () => {
  const view = runOptions(screenshotHours)
  assert.equal(view.hourlyAxisPeak.value, 108, '峰值应取投入/产出的最大值')
  assert.deepEqual(plain(view.hourlyAxisTicks.value), { max: 120, interval: 30 })
  assert.equal(view.hmiHourlyOption.value.yAxis.max, 120, `HMI 纵轴应是 120，实际 ${view.hmiHourlyOption.value.yAxis.max}`)
  assert.equal(view.hmiHourlyOption.value.yAxis.interval, 30, '上界与步长必须配套下发')
  // 通用变体早就是这个口径，两边必须一致（同一屏并排看不出差异）。
  assert.equal(view.hourlyOption.value.yAxis.max, 120)
  assert.equal(view.hourlyOption.value.yAxis.interval, 30)
  // 坐标轴文字/线样式不能因为改标尺被顺手带掉
  assert.equal(view.hmiHourlyOption.value.yAxis.type, 'value')
  assert.equal(view.hmiHourlyOption.value.yAxis.axisLine.show, true)
  assert.equal(view.hmiHourlyOption.value.yAxis.axisLabel.color, '#ffffff')
})

// ══ H3：低产能（用户点名的场景）══════════════════════════════════════════════════════════
test('H3 低产能（峰值 8）：纵轴 9，刻度全为整数而不是 0/2.5/5/7.5/10', () => {
  // 目标压在峰值以下（6 < 8），把「低产能整数刻度」这件事单独钉住。
  const lowHours: HourPoint[] = [
    { hour: '08:00', input: 3, output: 4, target: 6 },
    { hour: '09:00', input: 6, output: 8, target: 6 },
    { hour: '10:00', input: 2, output: 5, target: 6 },
  ]
  const view = runOptions(lowHours)
  assert.equal(view.hourlyAxisPeak.value, 8)
  assert.deepEqual(plain(view.hourlyAxisTicks.value), { max: 9, interval: 3 })
  assert.equal(view.hmiHourlyOption.value.yAxis.max, 9)
  assert.equal(view.hmiHourlyOption.value.yAxis.interval, 3, '峰值 8 时步长必须是 3；只给上界 ECharts 会拆成 2.25')

  // 真正画出来的刻度（ECharts 用我们下发的 interval 线性铺格子）
  const { max, interval } = view.hmiHourlyOption.value.yAxis as AxisTicks
  const ticks = Array.from({ length: max / interval + 1 }, (_, index) => interval * index)
  assert.deepEqual(ticks, [0, 3, 6, 9], '低产能刻度必须是 0/3/6/9，不能是 0/2.25/4.5/6.75/9')
  for (const tick of ticks) {
    assert.ok(Number.isInteger(tick), `低产能时刻度 ${tick} 必须是整数（件数轴）`)
  }

  // 目标高于峰值且都很小的组合（峰值 4 / 目标 10 → 标尺 12 间隔 3），刻度同样必须整数
  const tinyWithTarget: HourPoint[] = [
    { hour: '08:00', input: 2, output: 4, target: 10 },
    { hour: '09:00', input: 1, output: 3, target: 10 },
  ]
  const tinyView = runOptions(tinyWithTarget)
  assert.equal(tinyView.hourlyAxisPeak.value, 10)
  assert.deepEqual(plain(tinyView.hourlyAxisTicks.value), { max: 12, interval: 3 })
  assert.equal(tinyView.hmiHourlyOption.value.yAxis.interval, 3)
})

// ══ H4：目标并进标尺 + 目标线必须落在绘图区内 ═══════════════════════════════════════════
test('H4 标尺取 max(投入, 产出, 目标)：目标 500 → 600，目标线落在绘图区内', () => {
  const targetHeavy = screenshotHours.map((point) => ({ ...point, target: 500 }))
  const view = runOptions(targetHeavy)
  assert.equal(view.hourlyAxisPeak.value, 500, '峰值必须包含目标（500 > 投入/产出峰值 108）')
  assert.deepEqual(plain(view.hourlyAxisTicks.value), { max: 600, interval: 150 }, '峰值 500 → 0~600 / 150')
  assert.equal(view.hmiHourlyOption.value.yAxis.max, 600)
  assert.equal(view.hmiHourlyOption.value.yAxis.interval, 150)

  // 目标折线还在，且它的数值点必须落在绘图区里（改前只认投入/产出时会跑到画布外）
  const targetSeries = view.hmiHourlyOption.value.series.find((series: any) => series.name === '目标')
  assert.ok(targetSeries, '目标折线必须还在')
  assert.equal(targetSeries.type, 'line')

  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 900, height: 300 })
  chart.setOption({ ...view.hmiHourlyOption.value, animation: false })
  const axisTop = Number(chart.convertToPixel({ yAxisIndex: 0 }, 600))
  const baseline = Number(chart.convertToPixel({ yAxisIndex: 0 }, 0))
  const targetPx = Number(chart.convertToPixel({ yAxisIndex: 0 }, 500))
  chart.dispose()
  assert.ok(targetPx >= axisTop, `目标线 y=${targetPx} 必须 ≥ 绘图区顶 y=${axisTop}（否则画到画布外）`)
  assert.ok(targetPx <= baseline, `目标线 y=${targetPx} 必须 ≤ 基线 y=${baseline}`)

  // 目标不高于投入/产出时，标尺只由投入/产出决定（截图数据 target 85 < 108 → 120）
  const normal = runOptions(screenshotHours)
  assert.equal(normal.hourlyAxisPeak.value, 108)
  assert.equal(normal.hmiHourlyOption.value.yAxis.max, 120, '目标低于峰值时不能把标尺抬起来')
  // 目标缺失 / null 时不参与
  const missing = runOptions(screenshotHours.map((point) => ({ ...point, target: Number.NaN })))
  assert.equal(missing.hourlyAxisPeak.value, 108, '目标无值时只看投入/产出')
  assert.equal(missing.hmiHourlyOption.value.yAxis.max, 120)
})

// ══ H5：真渲染 —— 柱高真的铺满了 ═══════════════════════════════════════════════════════
test('H5 真渲染：峰值 108 的最高柱占绘图区 ≥85%，旧 500 口径 <25%', () => {
  const view = runOptions(screenshotHours)
  const option = view.hmiHourlyOption.value

  const ratioOf = (axisMax: number) => {
    const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 900, height: 300 })
    chart.setOption({ ...option, animation: false, yAxis: { ...option.yAxis, max: axisMax } })
    const baseline = Number(chart.convertToPixel({ yAxisIndex: 0 }, 0))
    const top = Number(chart.convertToPixel({ yAxisIndex: 0 }, 108))
    const axisTop = Number(chart.convertToPixel({ yAxisIndex: 0 }, axisMax))
    chart.dispose()
    const plotHeight = baseline - axisTop
    assert.ok(plotHeight > 0, `绘图区高度异常：baseline=${baseline} axisTop=${axisTop}`)
    return (baseline - top) / plotHeight
  }

  const adaptive = ratioOf(option.yAxis.max)
  assert.ok(adaptive >= 0.85, `自适应标尺下峰值柱占比应 ≥85%，实际 ${(adaptive * 100).toFixed(1)}%`)

  // 旧口径：Math.ceil(Math.max(108, 500) / 100) * 100 = 500
  const legacy = ratioOf(500)
  assert.ok(legacy < 0.25, `旧 500 口径下峰值柱占比应 <25%，实际 ${(legacy * 100).toFixed(1)}%`)
  assert.ok(
    adaptive > legacy * 3,
    `自适应必须显著抬高柱高：自适应 ${(adaptive * 100).toFixed(1)}% vs 旧 ${(legacy * 100).toFixed(1)}%`,
  )
})

// ══ H6：源码守卫 ═════════════════════════════════════════════════════════════════════════
test('H6 固定 500 下限已删除；两个变体共用峰值标尺', () => {
  // 解释性注释里会提到旧写法，剥掉注释再查代码。
  const codeOnly = rendererSource
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1')
  assert.equal(
    /Math\.max\(\s*value\.max\s*,\s*500\s*\)/.test(codeOnly),
    false,
    '固定 500 下限必须彻底删除，否则低产能线体的柱子还是被压扁',
  )
  assert.equal(/max:\s*\(value:\s*\{\s*max:\s*number\s*\}\)/.test(codeOnly), false, 'y 轴 max 不应再用回调兜底 500')

  const hmiBlock = sliceBetween(rendererSource, 'const hmiHourlyOption = computed', 'const hmiStationOption = computed')
  assert.match(hmiBlock, /max: hourlyAxisTicks\.value\.max/, 'HMI 纵轴必须吃 resolveHourlyAxisTicks 的峰值口径')
  assert.match(hmiBlock, /interval: hourlyAxisTicks\.value\.interval/, 'HMI 纵轴必须配套下发步长')
  const generalBlock = sliceBetween(rendererSource, 'const hourlyOption = computed', 'const stationChartRows = computed')
  assert.match(generalBlock, /max: hourlyAxisTicks\.value\.max/, '通用纵轴必须保持同一口径')
  assert.match(generalBlock, /interval: hourlyAxisTicks\.value\.interval/, '通用纵轴必须配套下发步长')
  // 峰值只由投入/产出构成（不含 target）
  const peakBlock = sliceBetween(rendererSource, 'const hourlyAxisPeak = computed', 'const hourlyAxisTicks = computed')
  assert.ok(peakBlock.length > 0, '峰值块必须能切出来')
  assert.match(peakBlock, /point\.input/, '峰值必须包含投入')
  assert.match(peakBlock, /point\.output/, '峰值必须包含产出')
  assert.match(peakBlock, /point\.target/, '峰值必须包含目标（否则目标虚线会画到画布外）')
})

test('H7 实际小时柱宽随小时数/容器伸缩且单小时有上限', () => {
  const widthOf = (count: number, width: number, fixed = false) => {
    const option = runOptions(screenshotHours.slice(0, count)).hourlyOption.value
    if (fixed) option.series.filter((series: any) => series.type === 'bar').forEach((series: any) => {
      series.barWidth = 18
      delete series.barMaxWidth
    })
    const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width, height: 450 })
    try {
      chart.setOption(option)
      return chart.getModel().getSeriesByIndex(0).getData().getItemLayout(0).width as number
    } finally { chart.dispose() }
  }
  const check = (fixed = false) => {
    const one = widthOf(1, 900, fixed), three = widthOf(3, 900, fixed), nine = widthOf(9, 900, fixed)
    assert.ok(one >= three && three > nine, '少小时可增大至上限，多小时自动变窄')
    assert.ok(one <= 48, '单小时柱宽不得无限放大')
    assert.ok(widthOf(9, 600, fixed) < nine, '窄容器下柱体等比变窄')
  }
  check()
  assert.throws(() => check(true), undefined, '旧固定像素柱宽应被识别')
})

const visibleHoursCode = sliceBetween(rendererSource, 'const visibleHours = computed', 'const deploymentPointSummary = computed')
const generalHourlyStartCode = sliceBetween(rendererSource, 'const generalHourlyDayStart = computed', 'const autoShift = computed')
const autoShiftCode = sliceBetween(rendererSource, 'const autoShift = computed', 'let clockTimer:')
function runDisplayedHours(hours: HourPoint[], shift = 'DAY', variant = 'demo-hmi', source = visibleHoursCode, referenceAt?: Date) {
  const context = vm.createContext({
    computed: (fn: () => unknown) => ({ get value() { return fn() } }),
    regions: { value: { a7: { points: hours } } }, selectedShift: { value: shift },
    hourlyData: { value: { points: hours } },
    props: { presentationVariant: variant, response: { regions: { a7: { points: hours } } } },
    filterHourlyPointsByShift, resolveProductionShift, now: { value: referenceAt },
    toFiniteNumber: (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null,
    formatNumber: String,
  })
  vm.runInContext(`${toJs(generalHourlyStartCode)}\n${referenceAt ? toJs(autoShiftCode) : ''}\n${toJs(source)}\n${optionCode}\nglobalThis.actualHours = visibleHours.value; ${referenceAt ? 'globalThis.actualShift = autoShift.value' : ''}`, context)
  return context as unknown as { actualHours: HourPoint[]; extracted: Extracted; actualShift?: string }
}
const hourPoint = (hour: string, index: number): HourPoint => ({ hour, input: index + 1, output: index + 101, target: index + 201 })

test('H8 HMI 截图时段 07:50 移至首位，整条柱数据同步排序，不修改接口数组', () => {
  const hours = [...Array.from({ length: 11 }, (_, index) => `${String(index + 8).padStart(2, '0')}:50`), '07:50'].map(hourPoint)
  hours.forEach(Object.freeze)
  Object.freeze(hours)
  const expected = [hours[11], ...hours.slice(0, 11)]
  const check = (source = visibleHoursCode) => {
    const view = runDisplayedHours(hours, 'DAY', 'demo-hmi', source)
    assert.deepEqual(plain(view.actualHours), expected)
    const option = view.extracted.hmiHourlyOption.value
    assert.deepEqual(plain(option.xAxis.data), expected.map(point => point.hour))
    for (const [name, key] of [['投入', 'input'], ['产出', 'output'], ['目标', 'target']] as const) {
      assert.deepEqual(plain(option.series.find((series: any) => series.name === name).data), expected.map(point => point[key]))
    }
  }
  check()
  assert.throws(() => check('const visibleHours = computed(() => filterHourlyPointsByShift(regions.value.a7.points, selectedShift.value))'),
    undefined, '必须能识别旧版直接使用接口顺序的布局')
  assert.equal(hours[11]!.hour, '07:50')
})

test('H9 HMI 夜班从 19:50 跨午夜至 06:50，兼容多种时间格式、重复和缺失标签', () => {
  const labels = ['00:50', '06:50', '22:50', '19:50', '01:50', '23:50', '20:50']
  const hours = labels.map(hourPoint)
  const night = runDisplayedHours(hours, 'NIGHT').actualHours
  assert.deepEqual(Array.from(night, point => point.hour), ['19:50', '20:50', '22:50', '23:50', '00:50', '01:50', '06:50'])
  const formats = ['8.50.00', '0750', '10:50:00', '09:50', '2026-10-30T11:50:00+08:00', '12.500', '', 'bad'].map(hourPoint)
  assert.deepEqual(Array.from(runDisplayedHours(formats).actualHours, point => point.hour),
    ['0750', '8.50.00', '09:50', '10:50:00', '2026-10-30T11:50:00+08:00', '12.500', '', 'bad'])
  const repeated = ['08:50', '07:50', '08:50', '25:50'].map(hourPoint)
  assert.deepEqual(Array.from(runDisplayedHours(repeated).actualHours, point => point.input), [2, 1, 3, 4])
  assert.equal(runDisplayedHours([]).actualHours.length, 0)
  assert.equal(runDisplayedHours([hourPoint('07:50', 0)]).actualHours.length, 1)
})

test('H10 通用看板保留源 TPSEQ 顺序，HMI 排序仍只使用当前班次的数据', () => {
  const hours = ['08:50', '09:50', '07:50'].map(hourPoint)
  assert.deepEqual(Array.from(runDisplayedHours(hours, 'DAY', 'default').actualHours), hours)
  const mixed = [
    { ...hourPoint('08:50', 0), shift: 'DAY' }, { ...hourPoint('19:50', 1), shift: 'NIGHT' },
    { ...hourPoint('07:50', 2), shift: 'DAY' }, { ...hourPoint('00:50', 3), shift: 'NIGHT' },
  ]
  assert.deepEqual(Array.from(runDisplayedHours(mixed, 'DAY').actualHours, point => point.hour), ['07:50', '08:50'])
  assert.deepEqual(Array.from(runDisplayedHours(mixed, 'NIGHT').actualHours, point => point.hour), ['19:50', '00:50'])
})

test('H11 通用看板完整 24 小时时段按接口首个 TPSEQ 起点自动切两班，不写死 08:00', () => {
  const hours = Array.from({ length: 24 }, (_, index) => {
    const minutes = (8 * 60 + 10 + index * 60) % 1440
    const hour = String(Math.floor(minutes / 60)).padStart(2, '0')
    const minute = String(minutes % 60).padStart(2, '0')
    return hourPoint(`${hour}:${minute}`, index)
  })
  const day = runDisplayedHours(hours, 'DAY', 'default').actualHours
  assert.deepEqual(Array.from(day, (point) => point.hour), hours.slice(0, 12).map((point) => point.hour))
  const night = runDisplayedHours(hours, 'NIGHT', 'default').actualHours
  assert.deepEqual(Array.from(night, (point) => point.hour), hours.slice(12).map((point) => point.hour))
  assert.equal(day.length, 12)
  assert.equal(night.length, 12)
})

function fullDayHours(startMinutes: number) {
  return Array.from({ length: 24 }, (_, index) => {
    const minutes = (startMinutes + index * 60) % 1440
    return { ...hourPoint(`${Math.floor(minutes / 60)}.${String(minutes % 60).padStart(2, '0')}.00`, index), shift: 'DAY' }
  })
}

test('H12 通用白夜班按接口时段的 07:50/08:10/08:20 边界自动切换，跨午夜保留全部当班时段', () => {
  for (const start of [7 * 60 + 50, 8 * 60, 8 * 60 + 10, 8 * 60 + 20]) {
    const hours = fullDayHours(start)
    const original = JSON.stringify(hours)
    for (const [minute, day] of [[start - 1, false], [start, true], [start + 719, true], [start + 720, false], [0, false]] as const) {
      const at = new Date(2026, 9, 30, Math.floor(minute / 60), minute % 60)
      const expectedShift = day ? 'DAY' : 'NIGHT'
      const view = runDisplayedHours(hours, expectedShift, 'default', visibleHoursCode, at)
      assert.equal(view.actualShift, expectedShift)
      const expected = day ? hours.slice(0, 12) : hours.slice(12)
      assert.deepEqual(plain(view.actualHours), expected)
      const option = view.extracted.hourlyOption.value
      for (const [name, field] of [['投入', 'input'], ['产出', 'output'], ['目标值', 'target']] as const) {
        assert.deepEqual(plain(option.series.find((series: any) => series.name === name).data), expected.map((point) => point[field]))
      }
    }
    assert.equal(JSON.stringify(hours), original, '班次切换不能改写快照')
  }
  const nightFirst = fullDayHours(19 * 60 + 50)
  assert.deepEqual(plain(runDisplayedHours(nightFirst, 'NIGHT', 'default').actualHours), nightFirst.slice(0, 12))
})

test('H13 单班响应及不完整/异常时段保留声明班次，HMI 不套用通用 24 小时裁剪', () => {
  const hours = fullDayHours(7 * 60 + 50)
  for (const partial of [[], hours.slice(0, 1), hours.slice(0, 3), hours.slice(0, 12), hours.slice(0, 23),
    hours.map((point, index) => index === 5 ? { ...point, hour: 'bad' } : point),
    hours.map((point, index) => ({ ...point, hour: `${index}:99` })),
    hours.map((point) => ({ ...point, hour: '07:50' })),
  ]) {
    assert.deepEqual(plain(runDisplayedHours(partial, 'DAY', 'default', visibleHoursCode, new Date(2026, 9, 30, 7, 45)).actualHours), partial)
  }
  assert.equal(runDisplayedHours(hours, 'DAY', 'demo-hmi').actualHours.length, 24, 'HMI 延续原过滤与排序逻辑')
})

test('H14 截图中 24 小时挤压被消除，12 小时柱宽加倍，零产出时段不丢失且标尺不受另一班影响', () => {
  const hours = fullDayHours(8 * 60).map((point, index) => ({ ...point,
    input: index < 8 ? [48, 59, 54, 41, 8, 64, 39, 0][index]! : index < 12 ? 0 : 500,
    output: index < 8 ? [37, 54, 50, 48, 5, 43, 32, 20][index]! : index < 12 ? 0 : 600,
    target: index < 12 ? 0 : 1000,
  }))
  const check = (source = visibleHoursCode) => {
    const view = runDisplayedHours(hours, 'DAY', 'default', source)
    assert.equal(view.actualHours.length, 12)
    assert.equal(view.extracted.hourlyAxisTicks.value.max, 80)
    assert.equal(view.actualHours[11]!.input, 0, '班内未来和零产出时段仍展示')
    const widthOf = (option: any) => {
      const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 1200, height: 500 })
      try { chart.setOption(option); return chart.getModel().getSeriesByIndex(0).getData().getItemLayout(0).width as number }
      finally { chart.dispose() }
    }
    assert.ok(widthOf(view.extracted.hourlyOption.value) >= widthOf(runOptions(hours).hourlyOption.value) * 1.9)
  }
  check()
  assert.throws(() => check('const visibleHours = computed(() => filterHourlyPointsByShift(regions.value.a7.points, selectedShift.value))'),
    undefined, '旧版把所有小时标为白班后，必须识别 24 小时全部展示的问题')
})

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  // eslint-disable-next-line no-console -- 回归脚本的用例输出
  console.log(item.ok ? `✓ ${item.name}` : `✗ ${item.name}: ${item.message}`)
}
if (failed.length > 0) {
  process.exitCode = 1
  throw new Error(`${failed.length} 每小时产出自适应标尺 test(s) failed`)
}
// eslint-disable-next-line no-console -- 回归脚本的汇总行
console.log(
  `\n每小时产出纵轴自适应回归通过：${results.length} 项（刻度助手 / HMI option / 低产能整数刻度 / 目标并进标尺且落区内 / 真渲染柱高 / 源码守卫），不启动浏览器`,
)
