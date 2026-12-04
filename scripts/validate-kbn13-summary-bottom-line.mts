/**
 * 在制工单查询看板-HMI（组装）左侧「工单汇总信息」卡片：底边线不能消失。
 *
 * 2026-11-05 现场反馈：「在制工单查询看板-HMI 左侧表格底部线条消失，版本兼容性问题」。
 *
 * ── 根因 ────────────────────────────────────────────────────────────────────────
 *
 * 左侧栏两张卡片（正常/返工汇总）都是「标题行 + 一个 `overflow-y: auto` 的滚动容器 + 一张
 * 恰好铺满容器的表格」：
 *
 *   .summary-card 高度 = 2（表框） + 7 × --summary-row-height，其中标题行 = 1 × 行高，
 *   于是滚动容器高度 = 2 + 6 × 行高，而表格渲染高度 = 6 × 行高 + 表框。
 *
 * 两者在本地刚好相等（实测差 −0.02px），底边线由**表格自己**画，正好压在裁剪边界上。
 * 现场机器的字体度量/边框取整只要让表格比容器高 1~2px（换 Chrome 版本、改缩放比例、
 * 系统字体不同都会），`overflow` 就把最后一行连同它的下边框和表格的 `border-bottom`
 * 一起裁掉 —— 竖线到边就断，底边线整个不见（截图见 artifacts）。
 *
 * ── 修法 ────────────────────────────────────────────────────────────────────────
 *
 * 底边线改由**滚动容器自己的 `border-bottom`** 画：容器边框不参与内容裁剪，多高的内容都
 * 裁不到它，于是任何浏览器/缩放/字体下都画得出来；多出来的 1px 正好把表格自身那条被裁掉
 * 的线补回去，正常环境下粗细不变。
 *
 * 守护两条：① CSS 里这条边框必须写在 `.summary-table-wrap` 规则内（写到表格上不算修好）；
 * ② 汇总栏两张卡片都必须走这个滚动容器（否则只修一半）。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const board = readFileSync(resolve(root, 'src/components/dashboard/ReferenceWorkOrderBoard.vue'), 'utf8')

/** 取某个选择器在 `<style scoped>` 里的完整声明块。 */
function cssBlock(selector: string): string {
  const start = board.indexOf(`\n${selector} {`)
  assert.ok(start >= 0, `找不到 ${selector} 的样式块`)
  const open = board.indexOf('{', start)
  const close = board.indexOf('\n}', open)
  assert.ok(open > 0 && close > open, `${selector} 样式块不完整`)
  return board.slice(open + 1, close)
}

// ① 滚动容器自己画底边线
const wrapBlock = cssBlock('.summary-table-wrap')
assert.match(
  wrapBlock,
  /border-bottom:\s*1px solid var\(--reference-grid\)/,
  '汇总滚动容器必须自带 border-bottom（底边线不能只靠表格自身，会被 overflow 裁掉）',
)
assert.match(wrapBlock, /overflow-y:\s*auto/, '汇总容器仍需可纵向滚动（超过可视行数时）')

// 表格自身不要成了唯一来源：表格规则里不应出现把底边线当唯一兜底的写法
const tableBlock = cssBlock('.summary-table')
assert.ok(
  !/border-bottom:\s*0/.test(tableBlock),
  '.summary-table 不能把底边线置 0（容器那条线才是兜底）',
)

// ② 两张卡片都走同一个滚动容器
const wrapUsage = board.match(/class="summary-table-wrap"/g) ?? []
assert.equal(wrapUsage.length, 2, `正常/返工两张汇总卡片都必须使用 .summary-table-wrap（实际 ${wrapUsage.length} 处）`)

// ③ 行高反解仍在（护栏：别把容器高度写成 auto 后忘了给滚动留高度）
assert.ok(board.includes('--summary-row-height'), '汇总表仍需按栏高反解行高')

/*
 * ④ 反解必须把「表框 + 容器底边线 + 余量」都减掉，并且向下取整。
 *
 * 2026-11-05 现场第二种现象：数据没超出可视行数，两张汇总表右侧却挂着滚动条。
 * 原因就是 ① 那条 border-bottom 只加在容器上、没从卡片高度里扣，容器内容盒比表格矮 1px，
 * `overflow-y: auto` 立刻长出滚动条。这里把「记账」关系钉死，防止有人再漏算。
 */
assert.ok(
  board.includes('SUMMARY_WRAP_BORDER_PX = 1'),
  '容器底边线占用的 1px 必须显式记账（SUMMARY_WRAP_BORDER_PX）',
)
assert.ok(
  board.includes('SUMMARY_CARD_FRAME_PX = SUMMARY_TABLE_BORDER_PX + SUMMARY_WRAP_BORDER_PX'),
  '每张卡片的总框宽必须 = 表格边框 + 容器底边线',
)
assert.ok(
  board.includes('innerHeight - gap - SUMMARY_CARD_FRAME_PX * 2 - SUMMARY_SLACK_TOTAL'),
  '行高反解必须扣掉两张卡片的框宽与预留余量（否则容器溢出 → 假滚动条）',
)
assert.ok(
  board.includes('SUMMARY_CARD_FRAME_PX + SUMMARY_SLACK_NORMAL'),
  '「正常汇总」卡片固定高必须含框宽与余量，不能让表格与容器等高相抵',
)
assert.ok(
  board.includes('Math.floor(nextHeight * 10) / 10'),
  '行高必须向下取整到 0.1px：宁可矮一点，也不能把表格撑得比容器高（高 1px 就是滚动条）',
)
assert.ok(
  !board.includes('Math.round(nextHeight * 100) / 100'),
  '行高不得再四舍五入到 0.01px（上取整会让表格溢出容器、长出滚动条）',
)

process.stdout.write(
  'KBN-13 左侧汇总卡片底边线守护通过'
  + '（容器自带 border-bottom / 保持可滚动 / 两张卡片同源 / 行高反解仍在 / 框宽与余量已记账不会假滚动）\n',
)
