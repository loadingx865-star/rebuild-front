/** KBN-02 全量横向滚动、柱顶标签间距及固定双轴回归；不启动浏览器。 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import * as echarts from 'echarts'
import { chartColors, chartRgba } from '../src/config/chartColors.ts'
import { createLinearGradient, resolveValueAxisMaximum, applyDashboardChartVisualPreset } from '../src/chart/dashboardTheme.ts'
import { resolveComparisonChartLayout, resolveComparisonBarWidth, COMPARISON_BAR_GAP_PERCENT } from '../src/chart/workOrderComparisonBar.ts'

const source = readFileSync(new URL('../src/views/dashboard/WorkOrderQueryDashboard.vue', import.meta.url), 'utf8')
const start = source.indexOf('const comparisonChartLayout = computed')
const end = source.indexOf('// KBN-02 replaces', start)
assert.ok(start > 0 && end > start)
const code = ts.transpileModule(
  source.slice(start, end) + '\nglobalThis.result = { comparisonChartLayout, comparisonPlotWidth, workOrderComparisonOption, comparisonLeftAxisOption, comparisonRightAxisOption };',
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
).outputText

assert.equal(resolveComparisonBarWidth(0, 5), 14)
assert.equal(resolveComparisonBarWidth(1200, 1), 46)
assert.ok(resolveComparisonBarWidth(2400, 40) < resolveComparisonBarWidth(2400, 12))

let scenarios = 0
for (const viewportWidth of [400, 900, 1200]) {
  for (const count of [0, 1, 5, 12, 13, 40, 200]) {
    for (const longLabels of [false, true]) {
      const rows = Array.from({ length: count }, (_, index) => ({
        type: longLabels ? `PROJECT-WITH-LONG-NAME-${index}` : `P${index}`,
        orderCount: longLabels ? 123456789 + index : 38 + index,
        productCount: longLabels ? 987654321012 + index : 7920 + index,
      }))
      const context = vm.createContext({
        computed: (fn: () => unknown) => ({ get value() { return fn() } }),
        barChartHostWidth: { value: viewportWidth }, workOrderComparisonData: { value: rows },
        comparisonSeriesVisible: { value: { 工单数: true, 产品数: true } },
        chartColors, chartRgba, chartFont: (n: number) => n + 8, echarts,
        createLinearGradient, resolveValueAxisMaximum, resolveComparisonChartLayout, COMPARISON_BAR_GAP_PERCENT,
      })
      vm.runInContext(code, context)
      const { comparisonChartLayout, comparisonPlotWidth, workOrderComparisonOption, comparisonLeftAxisOption, comparisonRightAxisOption } = context.result
      const layout = comparisonChartLayout.value
      const option = workOrderComparisonOption.value
      assert.equal(option.dataZoom, undefined, '不得通过dataZoom裁剪项目')
      assert.equal(option.xAxis.data.length, count)
      assert.equal(option.series[0].label.align, 'center', '工单数顶部数值必须居中')
      assert.equal(option.series[1].label.align, 'center', '产品数顶部数值必须居中')
      assert.equal(option.series[0].barGap, option.series[1].barGap, '两系列间距必须一致')
      assert.ok(comparisonPlotWidth.value >= viewportWidth)
      assert.ok(layout.barWidth >= 10 && layout.barWidth <= 46)
      if (count >= 12) assert.ok(comparisonPlotWidth.value > viewportWidth, '项目多时须撑开完整图表')
      const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: comparisonPlotWidth.value, height: 380 })
      chart.setOption({ ...applyDashboardChartVisualPreset(option, 'business-dark'), animation: false })
      const model = (chart as any).getModel()
      assert.ok(model.getSeries().every((series: any) => series.getData().count() === count), '全部项目必须渲染')
      const labels = chart.getZr().storage.getDisplayList().filter((el: any) => el.type === 'tspan' && /^\d+$/.test(String(el.style.text)))
      assert.equal(labels.length, count * 2, '两组柱的全部数值均须显示')
      const boxes = labels.map((el: any) => {
        const rect = el.getBoundingRect().clone()
        rect.applyTransform(el.getComputedTransform())
        return { text: el.style.text, ...rect }
      }).sort((a: any, b: any) => a.x - b.x)
      for (let index = 0; index < boxes.length; index++) {
        const box = boxes[index]
        assert.ok(box.x >= -1 && box.x + box.width <= comparisonPlotWidth.value + 1, `首末标签不得裁切：${box.text}`)
        if (index > 0) {
          const previous = boxes[index - 1]
          assert.ok(previous.x + previous.width < box.x, `数值标签横向重叠：${previous.text}/${box.text}`)
        }
      }
      for (const [axisIndex, fixedOption, axisWidth] of [
        [0, comparisonLeftAxisOption.value, layout.gridLeft],
        [1, comparisonRightAxisOption.value, layout.gridRight],
      ] as const) {
        const axis = echarts.init(null, null, { renderer: 'svg', ssr: true, width: axisWidth, height: 380 })
        axis.setOption(fixedOption)
        for (const el of axis.getZr().storage.getDisplayList() as any[]) {
          if (el.type !== 'tspan') continue
          const rect = el.getBoundingRect().clone()
          rect.applyTransform(el.getComputedTransform())
          assert.ok(rect.x >= -1 && rect.x + rect.width <= axisWidth + 1, '固定轴刻度/标题不得横向裁切')
        }
        assert.equal(fixedOption.yAxis.max, option.yAxis[axisIndex].max)
        for (const fraction of [0, 0.2, 0.6, 1]) {
          const value = fixedOption.yAxis.max * fraction
          assert.ok(Math.abs(Number(chart.convertToPixel({ yAxisIndex: axisIndex }, value)) - Number(axis.convertToPixel({ yAxisIndex: 0 }, value))) < 0.01, '固定轴须与滚动图表垂直坐标一致')
        }
        axis.dispose()
      }
      // 图例切换不改变轴范围；隐藏后仍保持另一系列全量数据。
      context.comparisonSeriesVisible.value.工单数 = false
      chart.setOption(workOrderComparisonOption.value)
      assert.equal((chart as any).getModel().getSeriesByIndex(1).getData().count(), count)
      chart.dispose()
      scenarios++
    }
  }
}
// 使用组件实际滚动处理函数，验证缩放后的拖动、轨道点击、键盘和数据缩短。
const scrollStart = source.indexOf('const comparisonScrollLeft = ref(0)')
const scrollEnd = source.indexOf('/** BaseChart 只暴露 getInstance()', scrollStart)
const scrollHost = { scrollLeft: 0 }
let resizeScroll: () => void = () => {}
const scrollContext = vm.createContext({
  ref: (value: unknown) => ({ value }),
  computed: (fn: () => unknown) => ({ get value() { return fn() } }),
  watch: (_value: unknown, cb: () => void) => { resizeScroll = cb },
  nextTick: (cb: () => void) => cb(),
  barChartHostRef: { value: scrollHost }, barChartHostWidth: { value: 900 },
  comparisonPlotWidth: { value: 4500 }, comparisonChartLayout: { value: { bandWidth: 145 } },
})
vm.runInContext(ts.transpileModule(
  source.slice(scrollStart, scrollEnd) + '\nglobalThis.scroll = { comparisonScrollLeft, comparisonScrollMax, comparisonThumbWidth, comparisonThumbLeft, startComparisonThumb, moveComparisonThumb, stopComparisonThumb, handleComparisonScrollKey, handleComparisonWheel };',
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
).outputText, scrollContext)
const scroll = scrollContext.scroll
assert.equal(scroll.comparisonScrollMax.value, 3600)
assert.equal(scroll.comparisonThumbWidth.value, 180)
assert.equal(scroll.comparisonThumbLeft.value, 0, '初始状态就有可见滑块')
const track = { clientWidth: 900, getBoundingClientRect: () => ({ left: 100, width: 450 }), setPointerCapture: () => {} }
const pointer = (clientX: number, thumb = true) => ({
  pointerId: 1, button: 0, clientX, currentTarget: track,
  target: { classList: { contains: () => thumb } }, preventDefault: () => {},
})
scroll.startComparisonThumb(pointer(145))
scroll.moveComparisonThumb(pointer(505))
assert.equal(scrollHost.scrollLeft, 3600, '缩放50%后拖到末端应能看到最后一项')
assert.equal(scroll.comparisonThumbLeft.value, 720)
scroll.stopComparisonThumb(pointer(505))
scroll.moveComparisonThumb(pointer(145))
assert.equal(scrollHost.scrollLeft, 3600, '松开后停止拖动')
scroll.startComparisonThumb(pointer(325, false))
assert.equal(scrollHost.scrollLeft, 1800, '点击轨道中点使滑块居中')
scroll.stopComparisonThumb(pointer(325))
scroll.handleComparisonScrollKey({ key: 'Home', preventDefault: () => {} })
assert.equal(scrollHost.scrollLeft, 0)
scroll.handleComparisonScrollKey({ key: 'ArrowRight', preventDefault: () => {} })
assert.equal(scrollHost.scrollLeft, 145)
scroll.handleComparisonWheel({ deltaX: 0, deltaY: 2, deltaMode: 1, preventDefault: () => {} })
assert.equal(scrollHost.scrollLeft, 185)
scrollContext.comparisonPlotWidth.value = 600
resizeScroll()
assert.equal(scrollHost.scrollLeft, 0)
assert.equal(scroll.comparisonScrollMax.value, 0, '数据全部可见时隐藏滚动条')
process.stdout.write(`✓ KBN-02 ${scenarios} 个无浏览器场景：全量渲染、标签间距、固定双轴；常驻滚动条拖动/缩放/键盘/滚轮/数据缩短通过\n`)
