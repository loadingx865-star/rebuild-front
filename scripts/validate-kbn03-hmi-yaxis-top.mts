/**
 * 中控看板-HMI（`PackagingProductionDashboard.vue`）柱状图顶部刻度可读性守护。
 *
 * 2026-11-05 现场：三张柱状图最顶层的 Y 轴刻度（如 5,000 / 800 / 500）被窗口上边缘截掉半截。
 * 成因：ECharts 把「轴最大值刻度」画在绘图区顶线上、且刻度文字**垂直居中**，`grid.top: 0` 时
 * 上半截（≈ 字号 21px 的一半）必然落在画布外；本看板这套 grid 里 `containLabel: true`
 * 实测不为顶部刻度留空（改前实测 gridTop = 0）。
 *
 * 第一版修法是把 `grid.top` 抬到 16 —— 那样**整张图表连同柱体一起下移**，用户否决：
 * 「不能下移，只能把 label 下移」。所以现在的口径是：
 *   · `grid.top` 保持 0（绘图区高度、柱体位置与原稿逐像素一致）；
 *   · 只把 Y 轴刻度文字改成顶部对齐（`verticalAlign: 'top'`），文字框顶边贴住刻度点，
 *     整块落在绘图区内。
 *
 * 这条守护盯住这两件事，防止有人改回「抬 grid.top」或者删掉文字对齐。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(resolve(here, '../src/views/dashboard/PackagingProductionDashboard.vue'), 'utf8')

/** 抓 `grid: { ... }` 对象字面量的内容（本文件里的两处 grid 都是扁平对象）。 */
function gridBlocks(code: string): string[] {
  const blocks: string[] = []
  let index = 0
  while (true) {
    const open = code.indexOf('grid: {', index)
    if (open < 0) break
    let depth = 0
    let end = open + 'grid: '.length
    for (let i = end; i < code.length; i += 1) {
      if (code[i] === '{') depth += 1
      else if (code[i] === '}') {
        depth -= 1
        if (depth === 0) { end = i + 1; break }
      }
    }
    blocks.push(code.slice(open, end))
    index = end
  }
  return blocks
}

/**
 * 去掉注释再断言：注释里会写「`grid.top` 保持 0」「改前抬到 16」这类说明，
 * 直接正则会把注释也算进去（第一版守护就在这里误报过一次）。
 */
function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

const withoutComments = stripComments(source)

// ① 不允许再用「抬 grid.top」的方式下移整张图。
assert.ok(
  !/CHART_GRID_TOP/.test(withoutComments),
  '不能再用 CHART_GRID_TOP 抬 grid.top：那是把整张图表（含柱体）往下移，用户明确否决',
)

// ② 刻度文字必须顶部对齐。
const alignMatch = withoutComments.match(/const Y_AXIS_LABEL_VERTICAL_ALIGN = '([a-z]+)' as const/)
assert.ok(alignMatch, '必须保留 `Y_AXIS_LABEL_VERTICAL_ALIGN` 常量（刻度文字垂直锚点）')
assert.equal(
  alignMatch[1],
  'top',
  `刻度文字必须顶部对齐（当前 '${alignMatch[1]}'）：居中对齐时顶部刻度上半截仍在画布外`,
)

const alignUsages = withoutComments.match(/verticalAlign: Y_AXIS_LABEL_VERTICAL_ALIGN/g) ?? []
assert.equal(
  alignUsages.length,
  2,
  `两处 Y 轴（线体图 / 车间汇总图）的 axisLabel 都要加 verticalAlign，实际 ${alignUsages.length} 处`,
)

// ③ 两处 grid 的 top 必须保持 0：图表不下移。
const blocks = gridBlocks(withoutComments)
assert.equal(blocks.length, 2, `本看板应有 2 处 grid（线体图 / 车间汇总图），实际 ${blocks.length} 处`)
for (const [block, index] of blocks.map((value, position) => [value, position] as const)) {
  assert.match(
    block,
    /top:\s*0\b/,
    `第 ${index + 1} 处 grid 的 top 必须保持 0：用户要求「不能把图表整体下移」`,
  )
  assert.match(block, /containLabel:\s*true/, `第 ${index + 1} 处 grid 仍需保留 containLabel（左右/底部标签）`)
}

process.stdout.write(
  'KBN-03 中控看板-HMI 柱状图顶部刻度守护通过'
  + '（两处 grid.top 保持 0 / 两处 Y 轴刻度文字 verticalAlign: top / 不再抬 grid）\n',
)
