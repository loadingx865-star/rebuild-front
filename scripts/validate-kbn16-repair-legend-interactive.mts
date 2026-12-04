/**
 * 主板维修看板：图例可与图表交互（点图例显示/隐藏系列）守护。
 *
 * 2026-11-05 用户要求：「把每日维修进出数趋势图和 24H主板及时维修率的图例做成可与图表交互的图例」。
 *
 * 为什么必须钉死（改坏的姿势都很隐蔽）：
 *
 *   1. **图例组件不能被删**。这两张图的图例是我们自己画的 HTML（在卡片标题栏里），
 *      ECharts 侧一直写的是 `legend: { show: false }`。`legend.show: false` 只关绘制、
 *      **图例组件仍然存在**，而 `legendFilter`（`registerProcessor(SERIES_FILTER, …)`）恰恰
 *      按 `legendModel.isSelected(name)` 过滤系列 —— 只要有人在「清理无用配置」时把 `legend`
 *      整块删掉，`dispatchAction('legendToggleSelect')` 就静默失效（点了没反应，也不报错）。
 *   2. **`selected` 必须回填**。数据刷新时 option 是重建的（`{...上一个 option, …}`），
 *      若 `legend.selected` 不跟着走，恢复默认会让被点掉的系列自己"活过来"。
 *      所以「点图例」时必须把 `legend.selected` 同步进 option 对象，重建时方能继承。
 *   3. **不能靠清空 `series.data` 来隐藏**。数量轴 / 百分比轴的范围是本看板按全量数据算好后写死的，
 *      清数据会让轴跳变；走图例过滤则系列数据不动，轴范围稳定。
 *
 * 只读源码，不起浏览器（交互效果见 `artifacts/kbn16-repair-legend-interactive-20261105/`）。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const board = readFileSync(resolve(root, 'src/views/dashboard/MotherboardRepairDashboard.vue'), 'utf8')

/** 取 `const NAME = …` / `function NAME(…)` 起始到下一个顶层声明之前。 */
function constBlock(name: string): string {
  const patterns = [`const ${name} =`, `const ${name}:`, `function ${name}(`]
  let start = -1
  for (const pattern of patterns) {
    start = board.indexOf(pattern)
    if (start >= 0) break
  }
  assert.ok(start >= 0, `找不到 ${name}`)
  const rest = board.slice(start + 8)
  const stops = ['\nconst ', '\nfunction ', '\ntype ', '\ninterface ', '\n/**'].map((token) => {
    const idx = rest.indexOf(token)
    return idx >= 0 ? idx : Number.POSITIVE_INFINITY
  })
  return rest.slice(0, Math.min(...stops))
}

// 1) 每张图的系列名清单（图例项 = 系列名，dispatchAction 用的是名字）
const seriesNames = constBlock('REPAIR_CHART_SERIES_NAMES')
for (const name of ['进板数', '出板数', '待修数', '维修数', '修复率']) {
  assert.ok(seriesNames.includes(`'${name}'`), `记分板系列名清单缺少「${name}」`)
}
for (const key of ['daily', 'hourly', 'hourly8h']) {
  assert.ok(seriesNames.includes(`${key}:`), `系列名清单缺少 ${key} 一档`)
}

// 2) 隐藏集合 + 回填 selected
assert.match(board, /const hiddenRepairChartSeries = ref<Record<RepairChartKey, string\[\]>>/, '缺少按图表记的隐藏集合')

const legendFn = constBlock('repairMixedChartLegend')
assert.ok(legendFn.includes('show: false'), 'ECharts 自带图例保持不绘制（HTML 图例才是可见图例）')
assert.ok(legendFn.includes('selected'), 'legend 配置必须带 selected，否则图例过滤没有依据')
assert.ok(legendFn.includes('REPAIR_CHART_SERIES_NAMES[chartKey]'), 'selected 必须按图表取系列名')

// 3) 只开关图例选中态，不清 series.data
const toggleFn = constBlock('toggleRepairChartSeries')
assert.ok(toggleFn.includes("dispatchAction({ type: 'legendToggleSelect'"), '必须派发 legendToggleSelect')
assert.ok(toggleFn.includes('option.legend = repairMixedChartLegend(chartKey)'), '必须把 legend.selected 同步回 option，供下次重建继承')
assert.ok(!toggleFn.includes('series') || !toggleFn.includes('data = []'), '不得靠清空 series.data 隐藏系列（会让坐标轴跳变）')

// 3b) 切完图例必须再重跑一整趟渲染管线
//     —— hideOverlap 会按「上一帧可见标签」把撞车的标签 `.ignore = true`，
//     图例移除系列的那一趟里标签布局可能先于系列移除执行，于是低谷标签被（马上要删掉的）柱值标签压掉
//     且之后没人恢复：只剩折线时 12:00 / 17:00 / 19:00 的百分比标签会一直不显示。
//     同尺寸 resize()（`animation.duration = 0`）会按当前可见标签重判一次，标签才回来。
assert.ok(toggleFn.includes('chart.resize()'), '切完图例必须 chart.resize() 重跑一趟，否则被压掉的标签会一直不显示')
assert.ok(board.includes('resize: () => void'), '实例类型必须包含 resize()')

// 4) 两张图（每日 / 24H）的 option 都按 chartKey 取图例配置
assert.ok(board.includes("legend: repairMixedChartLegend('daily')"), '每日图 option 必须传 daily')
assert.ok(board.includes('legend: repairMixedChartLegend(chartKey)'), '小时图工厂必须传 chartKey')

// 5) 模板：两张图各一组可点按钮（带 aria-pressed / title / 点击），且不再有纯装饰 span
for (const key of ['daily', 'hourly']) {
  assert.ok(
    board.includes(`@click="toggleRepairChartSeries('${key}', item.name)"`),
    `${key} 图例项必须可点（toggleRepairChartSeries）`,
  )
  assert.ok(board.includes(`isRepairSeriesHidden('${key}', item.name)`), `${key} 图例项必须反映隐藏态`)
  assert.ok(board.includes(":aria-pressed=\"!isRepairSeriesHidden("), '图例按钮必须暴露 aria-pressed')
}
assert.ok(
  board.includes('class="repair-chart-legend__item"') && board.includes('v-for="item in DAILY_REPAIR_LEGEND_ITEMS"'),
  '每日图图例必须由 DAILY_REPAIR_LEGEND_ITEMS 渲染成按钮',
)
assert.ok(board.includes('v-for="item in HOURLY_REPAIR_LEGEND_ITEMS"'), '24H 图图例必须由 HOURLY_REPAIR_LEGEND_ITEMS 渲染')

// 6) 关闭态样式：文字压暗 + 色块去色
assert.ok(board.includes('.repair-chart-legend__item.is-off'), '缺少图例关闭态样式')
assert.match(board, /\.repair-chart-legend__item\.is-off \.repair-chart-legend__swatch \{[^}]*filter: grayscale\(1\)/, '关闭态色块应去色')

process.stdout.write(
  'KBN-16 图例交互守护通过（legend 组件保留 + selected 回填 + legendToggleSelect + 两张图按钮化）\n',
)
