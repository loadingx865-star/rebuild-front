import assert from 'node:assert/strict'
import { bindLineChartNavigation } from '../src/utils/lineChartNavigation.ts'

// The dashboard scales a fixed canvas down to the viewport. No ECharts series
// event is dispatched here, matching an empty (zero-output) category slot.
const listeners = new Map<string, EventListener>()
const host = {
  getBoundingClientRect: () => ({ left: 20, top: 30, width: 250, height: 150 }),
  addEventListener: (name: string, handler: EventListener) => listeners.set(name, handler),
  removeEventListener: (name: string, handler: EventListener) => {
    if (listeners.get(name) === handler) listeners.delete(name)
  },
}
const chart = {
  getDom: () => host,
  getWidth: () => 500,
  getHeight: () => 300,
  convertToPixel: (axis: { xAxisIndex?: number; yAxisIndex?: number }, value: number) =>
    axis.yAxisIndex === 0 ? 250 : 100 + value * 100,
  containPixel: (_grid: unknown, [x, y]: number[]) => x >= 50 && x <= 450 && y >= 40 && y <= 250,
} as unknown as Parameters<typeof bindLineChartNavigation>[0]
const opened: string[] = []
const cleanup = bindLineChartNavigation(chart, [
  { lineCode: '22F06' }, { lineCode: '22F07' }, { lineCode: '23F01' }, { lineCode: '23F04' },
], (line) => opened.push(line))
const click = (x: number, y: number, type = 'click') => listeners.get(type)?.({
  clientX: 20 + x / 2,
  clientY: 30 + y / 2,
} as unknown as Event)

click(200, 230)
assert.deepEqual(opened, ['22F07'], 'zero-output slot resolves through scaled coordinates')
click(400, 270)
assert.equal(opened.at(-1), '23F04', 'line label below the baseline is clickable')
click(300, 200, 'dblclick')
assert.equal(opened.at(-1), '23F01', 'double-click uses the same category mapping')
const before = opened.length
click(20, 230)
click(200, 10)
click(480, 230)
assert.equal(opened.length, before, 'Y-axis labels, legend, and outside grid do not navigate')
cleanup()
assert.equal(listeners.size, 0, 'unmount/rebind removes both native listeners')

const emptyCleanup = bindLineChartNavigation(chart, [], (line) => opened.push(line))
click(200, 200)
assert.equal(opened.length, before, 'empty chart cannot navigate')
emptyCleanup()
console.log('✓ 图表缩放、零值柱位、轴下编号、边界排除及监听清理已验证')
