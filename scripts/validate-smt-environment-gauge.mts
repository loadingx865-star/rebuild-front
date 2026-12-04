/** 客户附件温湿度阈值与边界回归；ECharts SSR 验证，不启动浏览器。 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import * as echarts from 'echarts'
import { environmentGaugeOption, type EnvironmentMetric } from '../src/features/smt-production/environmentGauge.ts'
import { fitProportionalGauge } from '../src/chart/proportionalGauge.ts'

function verify(build: typeof environmentGaugeOption) {
  for (const [type, min, max, stops, samples] of [
    ['temperature', 18, 28, [0.2, 0.3, 0.7, 0.8, 1],
      [[17, 'red'], [18, 'red'], [20, 'red'], [20.1, 'yellow'], [21, 'yellow'], [21.1, 'green'], [25, 'green'], [25.1, 'yellow'], [26, 'yellow'], [26.1, 'red'], [28, 'red'], [29, 'red']],
      ],
    ['humidity', 30, 70, [0.375, 0.4, 0.725, 0.75, 1],
      [[29, 'red'], [30, 'red'], [45, 'red'], [45.1, 'yellow'], [46, 'yellow'], [46.1, 'green'], [59, 'green'], [59.1, 'yellow'], [60, 'yellow'], [60.1, 'red'], [70, 'red'], [71, 'red']],
      ],
  ] as const) {
    const colors = { red: '#ff0000', yellow: '#ffff00', green: '#00ff00' }
    for (const [value, tone] of samples) {
      const option = build(value, type)
      const series = (option.series as any[])[0]
      assert.equal(series.min, min)
      assert.equal(series.max, max)
      assert.equal(series.progress.show, false, '不得覆盖阈值色带')
      assert.equal(series.axisLine.lineStyle.color.length, 5)
      series.axisLine.lineStyle.color.forEach(([stop, color]: [number, string], index: number) => {
        assert.ok(Math.abs(stop - stops[index]!) < 1e-9)
        assert.equal(color, ['#ff0000', '#ffff00', '#00ff00', '#ffff00', '#ff0000'][index])
      })
      assert.equal(series.pointer.itemStyle.color, colors[tone], `${type}=${value}边界颜色`)
      assert.equal(series.detail.color, colors[tone])
      assert.equal(series.title.color, '#ffffff', '名称和括号仍保持白色')
      assert.equal(series.title.rich.unit.color, colors[tone], '括号内单位颜色必须与温湿度读数一致')
      assert.equal(series.data[0].value, value, '超量程实测值不得截断')
      assert.equal(series.data[0].name, type === 'temperature' ? '温度({unit|°C})' : '湿度({unit|RH})', '仅括号内单位使用状态颜色')
      assert.doesNotMatch(series.data[0].name, /正常/, '不得无条件标记为正常')
    }
    assert.equal(((build(null, type).series as any[])[0].data).length, 0, '空态不得伪造读数')
  }
}

function verifyLayout(build: typeof environmentGaugeOption, proportional = false) {
  for (const type of ['temperature', 'humidity'] as EnvironmentMetric[]) {
    for (const [width, height] of proportional
      ? [[120, 80], [234, 115], [234, 155], [386, 155], [234, 454], [386, 454]]
      : [[234, 155], [386, 155], [234, 454], [386, 454]]) {
      for (const value of type === 'temperature' ? [17, 21.3, 29] : [29, 67.1, 71]) {
        const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width, height })
        try {
          const option = build(value, type)
          const adapted = proportional ? fitProportionalGauge(option, width, height) : option
          chart.setOption(adapted)
          const radius = proportional ? (adapted.series as any[])[0].radius
            : Number.parseFloat((option.series as any[])[0].radius) * Math.min(width, height) / 200
          const gap = proportional ? 2 * radius / 100 : 2
          const valueText = `${value}${type === 'humidity' ? '%' : ''}`
          assert.ok(chart.renderToSVGString().includes(valueText))
          const elements = chart.getZr().storage.getDisplayList() as any[]
          const boxes = new Map<string, any>()
          for (const element of elements.filter((item) => item.type === 'tspan')) {
            const box = element.getBoundingRect().clone()
            box.applyTransform(element.getComputedTransform())
            assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= height,
              `${type}/${width}×${height}文字裁切：${element.style.text}`)
            boxes.set(element.style.text, box)
          }
          const detail = boxes.get(valueText)
          const titleText = type === 'temperature' ? '温度(' : '湿度('
          const unitText = type === 'temperature' ? '°C' : 'RH'
          const title = boxes.get(titleText)
          const unit = boxes.get(unitText)
          const closeBracket = boxes.get(')')
          const pointer = elements.find((item) => item.type === 'pointer')
          assert.ok(detail && title && unit && closeBracket && pointer, '必须找到实测数值、名称、括号单位和指针')
          const fillOf = (text: string) => elements.find((item) => item.type === 'tspan' && item.style.text === text)?.style.fill
          assert.equal(fillOf(titleText), '#ffffff', '名称及左括号为白色')
          assert.equal(fillOf(')'), '#ffffff', '右括号为白色')
          assert.equal(fillOf(unitText), fillOf(valueText), '单位渲染颜色与读数一致')
          const fontOf = (text: string) => elements.find((item) => item.type === 'tspan' && item.style.text === text)?.style.font
          assert.equal(fontOf(unitText), fontOf(titleText), '名称和单位实际渲染字号须一致，缩放后也不能混用字号')
          assert.ok(Math.abs(title.y + title.height / 2 - unit.y - unit.height / 2) < 0.01, '单位与名称在同一行垂直居中')
          assert.ok(Math.abs(unit.y + unit.height / 2 - closeBracket.y - closeBracket.height / 2) < 0.01, '单位与括号在同一行垂直居中')
          // 采集实际指针路径顶点并变换到图表坐标，不能用旋转后的包围盒代替路径。
          const points: Array<[number, number]> = []
          pointer.buildPath({
            moveTo: (x: number, y: number) => points.push([x, y]),
            lineTo: (x: number, y: number) => points.push([x, y]),
            closePath: () => {},
          }, pointer.shape)
          const [, b, , d, , f] = pointer.getComputedTransform()
          assert.ok(points.length >= 3, '必须采集到指针路径')
          const pointerBottom = Math.max(...points.map(([x, y]) => b * x + d * y + f))
          assert.ok(detail.y >= pointerBottom + gap, `${type}/${width}×${height}数值与指针需保留间距`)
          assert.ok(title.y >= detail.y + detail.height + gap, `${type}/${width}×${height}数值与名称需保留间距`)
          assert.ok(Math.abs(detail.x + detail.width / 2 - width / 2) < 0.01, '读数水平居中')
          assert.ok(Math.abs((title.x + closeBracket.x + closeBracket.width) / 2 - width / 2) < 0.01, '名称与括号单位整体水平居中')
        } finally {
          chart.dispose()
        }
      }
    }
  }
}

verify(environmentGaugeOption)
verifyLayout(environmentGaugeOption)
const standardLineGauge: typeof environmentGaugeOption = (value, type) => environmentGaugeOption(value, type, 'standard-line')
verify(standardLineGauge)
verifyLayout(standardLineGauge)
verifyLayout(environmentGaugeOption, true)
verifyLayout(standardLineGauge, true)

// Reuse one instance through shrink/grow/data-refresh cycles, including returning to the initial size.
for (const build of [environmentGaugeOption, standardLineGauge]) {
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 386, height: 310 })
  let referenceTextRatio: number | undefined
  try {
    for (const [width, height] of [[386, 310], [193, 155], [386, 310]]) {
      chart.resize({ width, height })
      const option = build(55.9, 'humidity')
      const before = JSON.stringify(option)
      chart.setOption(fitProportionalGauge(option, width, height), true)
      chart.renderToSVGString()
      assert.equal(JSON.stringify(option), before, '适配不得修改原始配置，避免刷新时累计缩放')
      const text = (chart.getZr().storage.getDisplayList() as any[])
        .find((element) => element.type === 'tspan' && element.style.text === '55.9%')
      const ratio = text.getBoundingRect().width / Math.min(width, height)
      referenceTextRatio ??= ratio
      assert.ok(Math.abs(ratio - referenceTextRatio) < 1e-9, '读数字体须随仪表盘同比缩放')
      chart.setOption(fitProportionalGauge(build(59.1, 'humidity'), width, height), true)
      assert.ok(chart.renderToSVGString().includes('59.1%'), '刷新后保持缩放并显示新值')
    }
  } finally {
    chart.dispose()
  }
}
const source = readFileSync(new URL('../src/features/smt-production/environmentGauge.ts', import.meta.url), 'utf8')
for (const [before, after] of [
  ['value > normalLow && value <= normalHigh', 'value >= normalLow && value <= normalHigh'],
  ['[18, 20, 21, 25, 26, 28]', '[18, 20, 21, 24, 26, 28]'],
  ['progress: { show: false }', 'progress: { show: true }'],
  ['name: `${label}({unit|${unit}})`', 'name: label'],
  ["type === 'humidity' ? '{value}%' : '{value}'", "'{value}°C'"],
  ["isStandardLine ? '52%' : '45%'", "isStandardLine ? '52%' : '12%'"],
  ["isStandardLine ? '98%' : '75%'", "isStandardLine ? '98%' : '50%'"],
  ["isStandardLine ? '54%' : '60%'", "isStandardLine ? '54%' : '68%'"],
] as const) {
  assert.ok(source.includes(before))
  const sandbox: any = { exports: {} }
  vm.runInNewContext(ts.transpileModule(source.replace(before, after), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, sandbox)
  assert.throws(() => {
    verify(sandbox.exports.environmentGaugeOption)
    verifyLayout(sandbox.exports.environmentGaugeOption)
  }, `变异必须报错：${before}`)
}

const renderer = readFileSync(new URL('../src/features/smt-production/ProductionDashboardRenderer.vue', import.meta.url), 'utf8')
const hmi = renderer.slice(renderer.indexOf('<div v-if="environment" class="hmi-gauge-column">'), renderer.indexOf('<section v-if="environment" class="environment-row">'))
const general = renderer.slice(renderer.indexOf('<section v-if="environment" class="environment-row">'))
assert.doesNotMatch(renderer, /environment-standard|environmentStandardRange/, '不新增底部标准范围标注')
assert.equal((hmi.match(/gauge-fit="proportional"/g) ?? []).length, 2, 'HMI 两个仪表均启用等比例缩放')
assert.equal((general.match(/gauge-fit="proportional"/g) ?? []).length, 2, '通用两个仪表均启用等比例缩放')
for (const type of ['temperature', 'humidity'] as EnvironmentMetric[]) {
  assert.ok(hmi.includes(`environmentGaugeOption(toFiniteNumber(environment.${type}), '${type}')`), 'HMI 与通用版共用阈值仪表盘配置')
  assert.ok(general.includes(`environmentGaugeOption(toFiniteNumber(environment.${type}), '${type}', 'standard-line')`))
}
console.log('PASS 温湿度阈值、五段色带、括号单位、空态、8项反向变异、120个SSR图表文字边界/居中/间距、缩小/放大/刷新等比例回归')
