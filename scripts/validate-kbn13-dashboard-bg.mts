/**
 * 在制工单看板-底部背景守护：看板页 + 工单WIP明细页（2026-11-05）。
 *
 * 用户两次要求：
 *   ·「在制工单查询看板-HMI 添加背景图，背景透明化 参考生产工序WIP看板」；
 *   ·「工单wip明细页面也要更改背景」。
 *
 * 做法与 `ProductionProcessWIPDashboard.vue` 一致：
 *   ① 底图钉在**页面根元素**——industrial-v2 主题用 `background` 简写把 `.dashboard-bg` 的
 *      `url('/dashboard-bg.png')` 换成了渐变，必须用 `!important` 才能盖回去；
 *   ② 内容表面（看板底色 / 表体 / 卡片 / 明细面板）置为透明，让底图透上来；
 *   ③ 语义色（表头带、执行时间红/黄/绿、面板头）保持实色，保证可读性。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const read = (rel: string) => readFileSync(resolve(here, '..', rel), 'utf8')
const boardPage = read('src/views/dashboard/AssemblyWorkOrderQueryDashboard.vue')
const board = read('src/components/dashboard/ReferenceWorkOrderBoard.vue')
const detailPage = read('src/views/dashboard/WorkOrderWipDetailPage.vue')

/** 取某个选择器的 CSS 规则体（就近匹配 `{ ... }`）。 */
function ruleBody(code: string, selector: string): string {
  const open = code.indexOf(selector)
  assert.ok(open >= 0, `找不到选择器 ${selector}`)
  const braceOpen = code.indexOf('{', open)
  const braceClose = code.indexOf('}', braceOpen)
  return code.slice(braceOpen + 1, braceClose)
}

/** 底图必须写成 `#010913 url('/dashboard-bg.png') center / cover … !important`。 */
function assertBackgroundImage(body: string, label: string): void {
  assert.match(body, /url\('\/dashboard-bg\.png'\)/, `${label} 必须挂 /dashboard-bg.png 底图（与生产工序WIP看板同一张）`)
  assert.match(body, /background:.*!important/, `${label} 底图必须带 !important：industrial-v2 主题会用 background 简写覆盖 .dashboard-bg`)
  assert.match(body, /center\s*\/\s*cover/, `${label} 底图必须 center / cover 铺满`)
}

// ── ① 在制工单看板页 ───────────────────────────────────────────────────
assertBackgroundImage(ruleBody(boardPage, '.assembly-work-order-page {'), '在制工单看板页根元素')

assert.match(board, /--reference-bg:\s*transparent/, '看板根背景必须透明（底图挂在页面根元素上）')
assert.match(
  board,
  /--reference-surface:\s*transparent/,
  '明细表 / 汇总表 / 汇总卡片 / 数据单元格的填充必须透明，底图才能透上来',
)
assert.match(board, /--reference-header:\s*#cc787a/, '明细表表头带必须保持实色')
assert.match(board, /\.rework-summary-card \.summary-title,[\s\S]{0,80}#0000ff/, '返工汇总表头必须保持实色蓝')
assert.ok(board.includes('#008a00'), '正常汇总表头必须保持实色绿')
assert.ok(board.includes('#ff2418') && board.includes('#fff400'), '工单执行时间的红/黄状态色必须保留')

// ── ② 工单WIP明细页 ───────────────────────────────────────────────────
const detailRoot = ruleBody(detailPage, '.wip-detail-page {')
assertBackgroundImage(detailRoot, '工单WIP明细页根元素')
assert.match(
  detailRoot,
  /--wip-detail-surface:\s*transparent/,
  '明细页面板填充必须透明，底图才能透上来',
)
assert.match(detailRoot, /--wip-detail-header:\s*#cc787a/, '明细页表头带必须保持实色')
assert.ok(!detailRoot.includes('--wip-detail-bg'), '明细页不再需要 `--wip-detail-bg` 实色底（底图已挂在根元素上）')

process.stdout.write(
  'KBN-13 底图守护通过'
  + '（看板页 + 明细页都挂 dashboard-bg.png；看板底色/表体与明细面板透明；表头带与状态色仍为实色）\n',
)
