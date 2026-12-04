/**
 * KBN-16 SMT主板维修看板：柱状图/折线图数值标签「不重叠」守护。
 *
 * 背景（2026-11-05 现场截图）：修复率掉到很小时，折线的百分比标签会压进柱值标签带，
 * 两串数字叠在一起看不清。修法依赖一个很容易被改回去的细节：
 *
 *   ECharts 的 `moveOverlap` / `hideOverlap` **只在「同样声明该项的标签集合」内判重**
 *   （`labelLayoutHelper.ts` 的 `shiftLayoutOnXY(subset)` / `hideOverlap(subset)`），
 *   所以柱值标签和折线标签必须**都**声明 `hideOverlap: true`，跨系列避让才生效；
 *   只给折线加，等于什么都没做（历史上就踩过「没注册 LabelLayout 导致静默失效」的坑）。
 *
 * 本脚本把这些前提钉死，防止后续改动悄悄破坏：
 *   1. `src/plugins/echarts.ts` 必须 `use([...LabelLayout])`；
 *   2. 柱值标签布局（`createBarValueLabelLayout`）与折线标签布局（`valueLabelLayout`）
 *      都必须带 `hideOverlap: true`；
 *   3. 三个图表 option（每日 / 24H / 8H）的柱系列都必须用 `verticalBarLabelFor`、
 *      折线系列都必须用 `valueLabelLayout`，不允许有图表漏配；
 *   4. 柱值标签布局必须保留「短柱改横排」分支（`rotate: 0`）—— 竖排数字被折线一压，
 *      `8` 会被读成 `ω/3`（2026-11-05 第二次现场反馈）。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const board = readFileSync(resolve(root, 'src/views/dashboard/MotherboardRepairDashboard.vue'), 'utf8')
const plugin = readFileSync(resolve(root, 'src/plugins/echarts.ts'), 'utf8')

// 1) LabelLayout 必须注册，否则 labelLayout 全部静默失效
assert.match(plugin, /from 'echarts\/features'/, 'echarts.ts 必须从 echarts/features 引入 labelLayout 能力')
assert.match(plugin, /export const \{ LabelLayout \}|import \{ LabelLayout \}/, 'echarts.ts 必须引入 LabelLayout')
assert.match(plugin, /echarts\.use\(\[[\s\S]*?\bLabelLayout\b[\s\S]*?\]\)/, 'echarts.ts 必须在 echarts.use([...]) 里注册 LabelLayout')

// 2) 两份 labelLayout 都要 hideOverlap
/** 取某个顶层 `const NAME = ...` / `function NAME(...)` 到下一个顶层声明之间的源码片段。 */
function constBlock(name: string): string {
  const candidates = [`const ${name} =`, `function ${name}(`]
  const starts = candidates.map((needle) => board.indexOf(needle)).filter((index) => index >= 0)
  assert.ok(starts.length > 0, `找不到 ${name}`)
  const start = Math.min(...starts)
  const tails = ['\nconst ', '\nfunction ']
    .map((needle) => board.indexOf(needle, start + 1))
    .filter((index) => index >= 0)
  return board.slice(start, tails.length > 0 ? Math.min(...tails) : board.length)
}
const barLayout = constBlock('createBarValueLabelLayout')
assert.match(barLayout, /hideOverlap: true/, '柱值标签布局必须声明 hideOverlap: true（跨系列判重的前提）')
// 短柱/零值必须走横排：竖排数字要转 90°，被折线一压就会把 `8` 读成 `ω/3`（2026-11-05 现场反馈）。
assert.match(barLayout, /rotate: 0/, '柱值标签布局必须保留「短柱改横排」分支')
const barLabelConst = constBlock('verticalBarLabelFor')
assert.match(barLabelConst, /labelLayout: createBarValueLabelLayout\(/, 'verticalBarLabelFor 必须挂载 createBarValueLabelLayout')

const lineLayout = constBlock('valueLabelLayout')
assert.match(lineLayout, /hideOverlap: true/, '折线标签布局必须声明 hideOverlap: true')
assert.match(lineLayout, /moveOverlap: 'shiftY'/, '折线标签布局应保留 moveOverlap: shiftY（同类标签之间先错开）')

// 3) 三个 option 都不能漏配
// `createHourlyRepairRateOption` 被 24H / 8H 两张图共用，因此 option 里只有 2 处折线定义
const rateSeriesBlocks = [...board.matchAll(/name: '修复率',[\s\S]{0,900}?labelLayout: (\w+)/g)]
assert.ok(rateSeriesBlocks.length >= 2, `修复率折线系列应至少 2 处（每日图 + 24H/8H 共用的工厂函数），实际 ${rateSeriesBlocks.length}`)
for (const block of rateSeriesBlocks) {
  assert.equal(block[1], 'valueLabelLayout', '修复率折线必须使用 valueLabelLayout')
}
// 每日图 3 根柱 + 工厂函数里 2 根柱（24H/8H 共用）
const barSpreads = board.match(/\.\.\.verticalBarLabelFor\(/g) ?? []
assert.ok(barSpreads.length >= 5, `柱系列应至少有 5 处挂载 verticalBarLabelFor（每日 3 + 24H/8H 2），实际 ${barSpreads.length}`)

process.stdout.write(
  `KBN-16 chart label layout passed (LabelLayout registered, bar+line hideOverlap, ${rateSeriesBlocks.length} 折线系列 / ${barSpreads.length} 柱系列)\n`,
)
