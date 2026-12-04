/** KBN-01 图表配置复用与内容回归；纯 Node / ECharts SVG SSR，不启动浏览器。
 * 运行：node --experimental-strip-types scripts/validate-kbn01-chart-options-stability.mts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import * as echarts from 'echarts'
import { computed, reactive } from 'vue'
import { filterHourlyPointsByShift } from '../src/utils/smtShift.ts'
import { sortYieldRowsByOperationSequence, sortYieldRowsByCapacityOrder, sortYieldRowsByStationOrder } from '../src/features/smt-production/yieldTable.ts'
import { SMT_STATION_DISPLAY_ORDER } from '../src/config/smtStationDisplayOrder.ts'
import {
  environmentGaugeOption as buildEnvironmentGaugeOption,
  type EnvironmentGaugeLayout,
  type EnvironmentMetric,
} from '../src/features/smt-production/environmentGauge.ts'
import {
  RING_INNER_RADIUS_PERCENT,
  RING_OUTER_RADIUS_PERCENT,
} from '../src/features/smt-production/ringValueFontFit.ts'

type Option = echarts.EChartsOption
type RingBuilder = (value: unknown, accent?: string) => Option
type RendererOptions = {
  ringOption: RingBuilder
  environmentGaugeOption: typeof buildEnvironmentGaugeOption
  toFiniteNumber: (value: unknown) => number | null
  ringCacheSize: number
  gaugeCacheSize: number
}

const readScript = (path: string): string => {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  const script = source.match(/<script setup[^>]*>([^]*?)<\/script>/)?.[1]
  assert.ok(script, `${path} script setup`)
  return script
}

// 执行真实声明，避免启动组件时钟、网络请求或 DOM 生命周期。
function declarations(source: string, names: string[]): string {
  const ast = ts.createSourceFile('component.ts', source, ts.ScriptTarget.ES2022, true)
  const found = new Set<string>()
  const code: string[] = []
  for (const statement of ast.statements) {
    const declared = ts.isFunctionDeclaration(statement) && statement.name
      ? [statement.name.text]
      : ts.isVariableStatement(statement)
        ? statement.declarationList.declarations.flatMap((item) => ts.isIdentifier(item.name) ? [item.name.text] : [])
        : []
    if (declared.some((name) => names.includes(name))) {
      declared.forEach((name) => found.add(name))
      code.push(statement.getText(ast))
    }
  }
  names.forEach((name) => assert.ok(found.has(name), `缺少真实声明 ${name}`))
  return code.join('\n')
}

function run<T>(code: string, bindings: Record<string, unknown>): T {
  const context = vm.createContext(bindings)
  vm.runInContext(ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, context)
  return context.extracted as T
}

const rendererCode = declarations(readScript('src/features/smt-production/ProductionDashboardRenderer.vue'), [
  'toFiniteNumber', 'emptyRingOption', 'ringOptionCache', 'ringOption',
  'environmentGaugeOptionCache', 'environmentGaugeOption',
])

test('辅助面板和目标变化不重算小时/工站图，实际图数据变化仍更新', () => {
  const code = declarations(readScript('src/features/smt-production/ProductionDashboardRenderer.vue'), [
    'regions', 'hourlyData', 'processData', 'visibleHours', 'yieldOrderedA8Rows', 'stationChartRows', 'displayText',
    'generalHourlyDayStart', 'resolveFullDayHourlyStart', 'parseHourMinute', 'normalizeHourLabel', 'sortHmiHourlyPoints',
  ])
  for (const presentationVariant of ['default', 'demo-hmi']) for (const fullDay of [false, true]) {
    const points = Array.from({ length: fullDay ? 24 : 1 }, (_, index) => ({
      hour: `${String((8 + index) % 24).padStart(2, '0')}:00`, shift: 'DAY', input: 5, output: 3, target: 10,
    }))
    const props = reactive({ apiMode: true, presentationVariant, response: { regions: {
      a1: { currentTarget: 10 },
      a7: { points },
      a8: { rows: [{ station: 'SPI', opSequence: 1 }] },
      a10: { temperature: 25 },
    } } })
    const view = run<{ visibleHours: { value: unknown[] }; stationChartRows: { value: Array<{ station: string }> } }>(`${code}
      globalThis.extracted = { visibleHours, stationChartRows }`, {
      computed, props, selectedShift: { value: 'DAY' }, filterHourlyPointsByShift,
      sortYieldRowsByOperationSequence, sortYieldRowsByCapacityOrder, sortYieldRowsByStationOrder,
      SMT_STATION_DISPLAY_ORDER,
    })
    const hours = view.visibleHours.value
    assert.equal(hours.length, fullDay && presentationVariant === 'default' ? 12 : points.length)
    const stations = view.stationChartRows.value
    props.response = { ...props.response, regions: { ...props.response.regions, a10: { temperature: 26 } } }
    assert.equal(view.visibleHours.value, hours)
    assert.equal(view.stationChartRows.value, stations)
    props.response = { ...props.response, regions: { ...props.response.regions, a1: { currentTarget: 11 } } }
    assert.equal(view.visibleHours.value, hours)
    assert.equal(view.stationChartRows.value, stations)
    props.response.regions.a7 = { points: points.map((point, index) => index === 0 ? { ...point, output: 4 } : point) }
    assert.notEqual(view.visibleHours.value, hours)
    assert.equal(view.stationChartRows.value, stations)
    const updatedHours = view.visibleHours.value
    props.response.regions.a8 = { rows: [{ station: 'AOI', opSequence: 2 }] }
    assert.notEqual(view.stationChartRows.value, stations)
    assert.equal(view.stationChartRows.value[0]!.station, 'AOI')
    assert.equal(view.visibleHours.value, updatedHours)
  }
})

function createRenderer() {
  let builds = 0
  const options = run<RendererOptions>(`${rendererCode}
    globalThis.extracted = {
      ringOption, environmentGaugeOption, toFiniteNumber,
      get ringCacheSize() { return ringOptionCache.length },
      get gaugeCacheSize() { return environmentGaugeOptionCache.size },
    }`, {
    RING_INNER_RADIUS_PERCENT,
    RING_OUTER_RADIUS_PERCENT,
    buildEnvironmentGaugeOption: (...args: Parameters<typeof buildEnvironmentGaugeOption>) => {
      builds++
      return buildEnvironmentGaugeOption(...args)
    },
  })
  return { options, get builds() { return builds } }
}

const baseChartCode = declarations(readScript('src/components/chart/BaseChart.vue'), [
  'lifecycleActive', 'setOptionTaskId', 'lastAppliedFingerprint', 'lastAppliedOptionSnapshot',
  'deepCloneOption', 'createOptionFingerprint', 'createOptionPatch', 'hasRemovedTopLevelKey', 'safeSetOption',
])

function createChart(setOption: (option: Option) => void) {
  return run<{
    safeSetOption: (option: Option, notMerge?: boolean) => Promise<void>
    deepCloneOption: <T>(option: T) => T
  }>(`${baseChartCode}
    globalThis.extracted = { safeSetOption, deepCloneOption }`, {
    props: { notMerge: false },
    nextTick: async () => {},
    chartInstance: { value: { setOption } },
  })
}

const cloneOption = createChart(() => {}).deepCloneOption
const plain = <T>(value: T): T => structuredClone(value)

// 改动前圆环内容基线；温湿度基线直接调用未改动的原始生成器。
const baselineRingOption: RingBuilder = (value, accent = '#1685ff') => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { animation: false, series: [{ type: 'pie', data: [] }] }
  }
  const numeric = Math.max(0, Math.min(100, value))
  return {
    animation: false,
    series: [{
      type: 'pie',
      radius: ['66%', '82%'],
      center: ['50%', '50%'],
      silent: true,
      label: { show: false },
      data: [
        { value: numeric, itemStyle: { color: accent } },
        { value: 100 - numeric, itemStyle: { color: '#12304e' } },
      ],
    }],
  }
}

function svg(option: Option): string {
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 260, height: 210 })
  try {
    chart.setOption(cloneOption(option), true)
    // ECharts 递增实例和类名编号；按出现顺序映射自动名称，保留图形及文本内容。
    const ids = new Map<string, string>()
    return chart.renderToSVGString().replace(/\bzr\d+(?:-cls-\d+)?\b/g, (id) => {
      if (!ids.has(id)) ids.set(id, `zr${ids.size}`)
      return ids.get(id)!
    })
  } finally {
    chart.dispose()
  }
}

test('圆环的空值、零值、量程及颜色与原配置和 SVG 一致', () => {
  const { options } = createRenderer()
  for (const value of [null, undefined, '0', NaN, Infinity, -Infinity, -10, -0, 0, 53.125, 99.9, 100, 125]) {
    for (const accent of ['#1685ff', '#9bc846', 'rgba(50, 100, 150, 0.4)']) {
      const actual = options.ringOption(value, accent)
      const expected = baselineRingOption(value, accent)
      assert.deepEqual(plain(actual), expected)
      assert.equal(svg(actual), svg(expected))
    }
  }
})

test('圆环复用归一化输入，读数或颜色变化更新，旧条目有界淘汰', () => {
  const { options } = createRenderer()
  const first = options.ringOption(97.2)
  const before = plain(first)
  for (let tick = 0; tick < 60; tick++) {
    assert.equal(options.ringOption(97.2), first)
    options.ringOption(93, '#9bc846')
  }
  assert.equal(options.ringOption(null), options.ringOption(NaN, '#9bc846'))
  assert.equal(options.ringOption(-20), options.ringOption(0))
  assert.equal(options.ringOption(120), options.ringOption(100))
  assert.notEqual(options.ringOption(97.3), first)
  assert.notEqual(options.ringOption(97.2, '#9bc846'), first)
  assert.deepEqual(plain(first), before, '新值不得改动旧图配置')
  for (let value = 1; value <= 100; value++) {
    options.ringOption(value)
    assert.ok(options.ringCacheSize <= 8)
  }
  const recreated = options.ringOption(97.2)
  assert.notEqual(recreated, first)
  assert.deepEqual(plain(recreated), before)
})

test('温湿度两种布局的空值、零值和阈值内外读数保持原配置及 SVG', () => {
  const { options } = createRenderer()
  for (const type of ['temperature', 'humidity'] as const) {
    const bounds = type === 'temperature' ? [18, 20, 21, 25, 26, 28] : [30, 45, 46, 59, 60, 70]
    for (const layout of ['default', 'standard-line'] as const) {
      for (const input of [null, undefined, '0', NaN, Infinity, -0, 0, ...bounds.flatMap((value) => [value - 0.1, value, value + 0.1])]) {
        const value = options.toFiniteNumber(input)
        const actual = options.environmentGaugeOption(value, type, layout)
        const expected = buildEnvironmentGaugeOption(value, type, layout)
        assert.deepEqual(plain(actual), expected)
        assert.equal(svg(actual), svg(expected))
      }
    }
  }
})

test('温湿度只更新变化的槽位，持续刷新最多保留四份配置', () => {
  const renderer = createRenderer()
  const { options } = renderer
  const slots: Array<[EnvironmentMetric, EnvironmentGaugeLayout]> = [
    ['temperature', 'default'], ['humidity', 'default'],
    ['temperature', 'standard-line'], ['humidity', 'standard-line'],
  ]
  const initial = slots.map(([type, layout]) => options.environmentGaugeOption(23, type, layout))
  assert.equal(renderer.builds, 4)
  for (let tick = 0; tick < 60; tick++) {
    slots.forEach(([type, layout], index) => assert.equal(options.environmentGaugeOption(23, type, layout), initial[index]))
  }
  assert.equal(renderer.builds, 4, '不变输入不应重复生成 option')
  const changed = options.environmentGaugeOption(24, 'temperature')
  assert.notEqual(changed, initial[0])
  assert.deepEqual(plain(changed), buildEnvironmentGaugeOption(24, 'temperature'))
  slots.slice(1).forEach(([type, layout], index) => assert.equal(options.environmentGaugeOption(23, type, layout), initial[index + 1]))
  assert.deepEqual(plain(initial[0]), buildEnvironmentGaugeOption(23, 'temperature'))
  assert.notEqual(options.environmentGaugeOption(23, 'temperature'), initial[0], '同槽旧读数已被替换')
  for (let value = 0; value < 100; value++) {
    slots.forEach(([type, layout]) => options.environmentGaugeOption(value, type, layout))
    assert.equal(options.gaugeCacheSize, 4)
  }
  assert.equal(options.environmentGaugeOption(null, 'temperature'), options.environmentGaugeOption(null, 'temperature', 'default'))
  assert.deepEqual(plain(options.environmentGaugeOption(0, 'temperature')), buildEnvironmentGaugeOption(0, 'temperature'))
})

test('不同渲染实例不共享缓存或图表 option', () => {
  const first = createRenderer().options
  const second = createRenderer().options
  assert.notEqual(first.ringOption(98), second.ringOption(98))
  assert.notEqual(first.ringOption(null), second.ringOption(null))
  assert.notEqual(first.environmentGaugeOption(23, 'temperature'), second.environmentGaugeOption(23, 'temperature'))
  first.ringOption(97)
  first.environmentGaugeOption(24, 'temperature')
  assert.equal(second.ringCacheSize, 1)
  assert.equal(second.gaugeCacheSize, 1)
})

test('BaseChart 克隆隔离同值图表，指纹跳过重复项并应用真实变化', async () => {
  const { options } = createRenderer()
  for (const [initial, changed] of [
    [options.ringOption(98), options.ringOption(99)],
    [options.environmentGaugeOption(23, 'temperature'), options.environmentGaugeOption(24, 'temperature')],
  ]) {
    const before = plain(initial)
    const calls: Option[] = []
    const chart = createChart((option) => calls.push(option))
    await chart.safeSetOption(initial)
    await chart.safeSetOption(initial)
    await chart.safeSetOption(cloneOption(initial))
    assert.equal(calls.length, 1, '引用或内容相同均跳过更新')
    assert.notEqual(calls[0], initial)
    const series = (calls[0].series as Array<{ data: Array<{ value: number }> }>)[0]!
    series.data[0]!.value = -999
    assert.deepEqual(plain(initial), before, 'ECharts 修改收到的对象不得污染缓存')
    const otherCalls: Option[] = []
    await createChart((option) => otherCalls.push(option)).safeSetOption(initial)
    assert.deepEqual(plain(otherCalls[0]), before, '同值图表收到独立配置')
    await chart.safeSetOption(changed)
    assert.equal(calls.length, 2, '真实数据变化仍提交更新')
    assert.deepEqual(plain(calls[1]), { series: plain(changed.series) })
  }
})
