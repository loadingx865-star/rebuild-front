/**
 * 线体看板-HMI「岗位名称」表格行高守护。
 *
 * 2026-11-05 用户要求（原话）：
 *   「去掉固定死的高度（height），改用最小高度（min-height）保证单行紧凑；
 *     同时使用 -webkit-line-clamp: 2 强制最多只显示两行，超出部分显示省略号。」
 *
 * 为什么必须钉死：
 *   · 单元格写死 `height` 时，单行岗位名也会占满整格（一屏只能看到 7 行、最后一行还被面板边缘切掉），
 *     两行岗位名又正好卡在固定高度里；
 *   · 只有 `min-height` + 内容自然撑高，才能做到「单行紧凑、两行刚好两行」；
 *   · 超过两行必须有 `-webkit-line-clamp: 2`（配合 `display: -webkit-box` / `-webkit-box-orient: vertical`
 *     / `overflow: hidden`）才省略，否则会把行撑到三行以上。
 *
 * 本脚本只读源码，不起浏览器。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const panel = readFileSync(resolve(root, 'src/features/smt-production/A6RegionPanel.vue'), 'utf8')
const renderer = readFileSync(resolve(root, 'src/features/smt-production/ProductionDashboardRenderer.vue'), 'utf8')

/** 取某个选择器开头到 `}` 的规则块（同一选择器可能出现在多处，这里取最后一处）。 */
function ruleBlock(source: string, selector: string): string {
  const start = source.lastIndexOf(selector)
  assert.ok(start >= 0, `找不到样式选择器：${selector}`)
  const end = source.indexOf('}', start)
  assert.ok(end > start, `样式块未闭合：${selector}`)
  return source.slice(start, end + 1)
}

// 1) 基础单元格：最小高度，不再写死 height
const cellRule = ruleBlock(panel, 'th,\ntd {')
assert.match(cellRule, /min-height:\s*\d+px/, 'A6 单元格必须用 min-height 撑行（单行紧凑）')
assert.doesNotMatch(cellRule, /(^|[^-\w])height:\s*\d+px/, 'A6 单元格不得再写死 height（会把两行岗位名卡住）')

// 2) 岗位名称两行省略
const clampRule = ruleBlock(panel, '.a6-position-name.is-two-line {')
assert.match(clampRule, /-webkit-line-clamp:\s*2/, '岗位名称必须 -webkit-line-clamp: 2')
assert.match(clampRule, /display:\s*-webkit-box/, '-webkit-line-clamp 需要 display: -webkit-box')
assert.match(clampRule, /-webkit-box-orient:\s*vertical/, '-webkit-line-clamp 需要 -webkit-box-orient: vertical')
assert.match(clampRule, /overflow:\s*hidden/, '省略号需要 overflow: hidden')
assert.match(clampRule, /white-space:\s*normal/, '两行必须放开单元格继承的 nowrap')

// 3) HMI STAFF 变体：最小高度，不再写死 56px
const staffRule = ruleBlock(renderer, ".hmi-a6-panel :deep([data-variant='STAFF'] .a6-region-table td) {")
assert.match(staffRule, /min-height:\s*\d+px/, 'HMI 岗位行必须用 min-height')
assert.doesNotMatch(staffRule, /(^|[^-\w])height:\s*\d+px/, 'HMI 岗位行不得再写死 height: 56px')

process.stdout.write(
  '线体看板-HMI 岗位表行高守护通过（min-height 撑行 / 不写死 height / -webkit-line-clamp: 2 + 省略号）\n',
)
