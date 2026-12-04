/**
 * 在制工单查询看板-HMI「工单WIP明细」：跳独立页面 + 页面右上角导出 的守护。
 *
 * 2026-11-05 用户要求（原话）：
 *   1. 「工单WIP明细表格，更改为点击跳转新页面展示」
 *   2. 「工单WIP明细表格右上角添加导出功能」
 *
 * 为什么必须钉死：
 *   · 原来是看板上的浮层弹窗（`.wip-detail-overlay`），一旦有人把弹窗加回来，
 *     「新页面」就退回老形态，而且看板会被遮罩；
 *   · 导出的三个坑（与生产工序WIP明细导出一致）：CSV 带不了列宽 → `#######`；
 *     列宽不按内容算 → 表头与数据挤压；日期/时间/序列号不强制文本 → 变科学计数法、
 *     变成 `2026/11/5` 与 `13:03:01`。
 *
 * 前三组是纯函数/落盘回读断言，最后一组是源码结构断言；不起浏览器。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import * as XLSX from 'xlsx'
import {
  WORK_ORDER_WIP_DETAIL_COLUMNS,
  buildWorkOrderWipDetailExportTable,
  buildWorkOrderWipDetailWorksheet,
  computeWorkOrderWipDetailColumnWidths,
  workOrderWipDetailCellValue,
} from '../src/utils/workOrderWipDetailExport.ts'
import type { HmiWorkOrderWipDetailRow } from '../src/api/kbn13HmiWorkOrderWipDetail.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const page = readFileSync(resolve(root, 'src/views/dashboard/WorkOrderWipDetailPage.vue'), 'utf8')
const board = readFileSync(resolve(root, 'src/components/dashboard/ReferenceWorkOrderBoard.vue'), 'utf8')
const dashboard = readFileSync(resolve(root, 'src/views/dashboard/AssemblyWorkOrderQueryDashboard.vue'), 'utf8')
const router = readFileSync(resolve(root, 'src/router/index.ts'), 'utf8')

const rows: HmiWorkOrderWipDetailRow[] = [
  {
    moCode: '105THZ1L26B03226ZZ',
    rcard: 'LB644L019784',
    opcode: 'KEYPARTS2',
    actionResult: '良品',
    sscode: '22F05',
    resCode: '22F05_KEYPARTS2_1',
    mdate: 20261105,
    mtime: 130301,
  },
  {
    // 号码式的日期/时间：前导 0 与「六位」都必须靠文本列保住。
    moCode: '105THZ1L26B03226ZZ',
    rcard: '0010045122016',
    opcode: 'KEYPARTS2',
    actionResult: '不良品',
    sscode: '22F05',
    resCode: '22F05_KEYPARTS2_1',
    mdate: 20261105,
    mtime: 30101,
  },
]

// 1) 列口径：8 列、顺序与原弹窗一致
assert.deepEqual(
  WORK_ORDER_WIP_DETAIL_COLUMNS.map((column) => column.header),
  ['工单代码', '序列号', '工序代码', '状态', '产线', '资源', '测试日期', '测试时间'],
  '明细列必须与原弹窗表格的 8 列一致',
)

// 2) 取值：null/undefined 统一空串，数字按 String()（不会出现 "undefined"）
assert.equal(workOrderWipDetailCellValue({ ...rows[0], mdate: null }, 'mdate'), '')
assert.equal(workOrderWipDetailCellValue({ ...rows[0], mtime: undefined }, 'mtime'), '')
assert.equal(workOrderWipDetailCellValue(rows[0], 'mdate'), '20261105')
assert.equal(workOrderWipDetailCellValue(rows[1], 'mtime'), '30101')

// 3) 宽表：表头 + 行可拼成 aoa
const table = buildWorkOrderWipDetailExportTable(rows)
assert.equal(table.header.length, 8)
assert.equal(table.body.length, 2)
assert.equal(table.body[0][0], '105THZ1L26B03226ZZ')

// 4) 列宽：不得窄于内容，且关键列不低于下限
const widths = computeWorkOrderWipDetailColumnWidths(table)
assert.equal(widths.length, 8)
for (const [index, width] of widths.entries()) {
  const columnMin = WORK_ORDER_WIP_DETAIL_COLUMNS[index].minWidth
  assert.ok(Number.isFinite(width) && width >= columnMin, `第 ${index + 1} 列宽 ${width} 低于下限 ${columnMin}`)
}
// 内容最宽的是「工单代码」18 字 + 2 内边距 → 至少 20；序列号下限 24 必须吃住 13 位数字
assert.ok(widths[0] >= 20, `工单代码列宽不足（${widths[0]}）`)
assert.ok(widths[1] >= 24, `序列号列宽不足（${widths[1]}）`)
assert.ok(widths[6] >= 12 && widths[7] >= 10, '测试日期/时间列宽不足')

// 5) 落盘回读：真的是 xlsx，列宽写在 <cols> 里，8 列全是文本单元格
const { worksheet } = buildWorkOrderWipDetailWorksheet(XLSX, rows)
const workbook = XLSX.utils.book_new()
XLSX.utils.book_append_sheet(workbook, worksheet, '工单WIP明细')
const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx', compression: true })
const readBack = XLSX.read(buffer, { type: 'buffer', cellStyles: true })
const sheet = readBack.Sheets['工单WIP明细']
assert.ok(sheet, '回读不到工作表')
assert.deepEqual(
  (sheet['!cols'] ?? []).map((column: { wch?: number }) => column?.wch),
  widths,
  '!cols 必须随文件落盘（社区版要 cellStyles:true 才读得回来）',
)
for (let rowIndex = 0; rowIndex <= rows.length; rowIndex += 1) {
  for (let columnIndex = 0; columnIndex < 8; columnIndex += 1) {
    const cell = sheet[XLSX.utils.encode_cell({ r: rowIndex, c: columnIndex })]
    assert.ok(cell, `缺少单元格 r${rowIndex}c${columnIndex}`)
    assert.equal(cell.t, 's', `r${rowIndex}c${columnIndex} 必须是文本单元格（实际 ${cell.t}）`)
  }
}
assert.equal(sheet['B3'].v, '0010045122016', '序列号前导 0 必须原样保留')
assert.equal(sheet['H3'].v, '30101', '测试时间号码必须原样保留（不被当数字/时间格式化）')

// 6) 源码结构：看板不再有浮层，改为「浏览器新窗口」打开独立路由
assert.ok(!board.includes('wip-detail-overlay'), '看板不得再渲染浮层遮罩（应为新窗口打开明细页）')
assert.ok(!board.includes('wip-detail-dialog'), '看板不得再渲染弹窗容器')
assert.ok(board.includes("name: 'work-order-wip-detail'"), '看板必须指向 work-order-wip-detail')
assert.ok(
  !board.includes('backPath:'),
  '明细页已去掉「返回」按钮，看板不得再往 URL 塞 backPath（死参数会污染解析、也拖长地址）',
)
assert.ok(dashboard.includes(':wip-detail-link-query="wipDetailLinkQuery"'), '组装看板必须把筛选传给跳转参数')
assert.ok(!dashboard.includes('wipDetailLoader'), '组装看板不得再传数据 loader')
assert.ok(router.includes("name: 'work-order-wip-detail'"), '路由必须注册 work-order-wip-detail')

// 6b) 2026-11-05 用户要求「工单WIP明细表格需浏览器新窗口打开」：
//     触发单元必须是 RouterLink 渲染出的真 <a href>，带 target="_blank"，
//     且不能再走 router.push（那会把当前看板顶掉）。
/** 触发单元那一段源码（往前多取一点，才能带上前面的 `<RouterLink` 开标签）。 */
const triggerIndex = board.indexOf('class="wip-detail-trigger"')
assert.ok(triggerIndex > 0, '找不到工单WIP 触发单元的模板')
const triggerBlock = board.slice(
  Math.max(0, triggerIndex - 320),
  board.indexOf('getDetailCellValue(row, column.key) }}', triggerIndex) + 80,
)
assert.match(triggerBlock, /<RouterLink/, '工单WIP 数字必须是 RouterLink（真链接，浏览器才知道完整地址）')
assert.match(triggerBlock, /target="_blank"/, '工单WIP 明细必须在新窗口/新标签页打开')
assert.match(triggerBlock, /rel="noopener noreferrer"/, '新窗口打开必须带 rel="noopener noreferrer"')
assert.ok(!triggerBlock.includes('<button'), '触发单元不能还是 <button>（按钮无法被浏览器当新窗口链接打开）')
assert.ok(!board.includes('openWipDetail'), '不得再保留 router.push 版的 openWipDetail')
assert.ok(!/router\.push\(wipDetailTo/.test(board), '工单WIP 明细不得再在当前窗口 router.push')
assert.ok(board.includes('function wipDetailTo('), '必须留一个 href 工厂函数给 RouterLink 用')

// 7) 源码结构：页面右上角导出 + 表格可滚动 + 粘性表头
assert.ok(page.includes('exportWorkOrderWipDetail'), '页面必须调用导出工具')
assert.ok(page.includes('导出 Excel'), '页面必须有「导出 Excel」按钮文案')
assert.ok(page.includes('wip-detail-panel-actions'), '导出按钮必须在表格右上角的操作区里')
assert.ok(page.includes('data-detail-row-snap="managed"'), '明细区必须声明 managed，避免被全局行高吸附接管')
assert.match(page, /\.wip-detail-table th \{[^}]*position: sticky/, '长表必须粘住表头')
assert.ok(page.includes('exporting || loading || rows.length === 0'), '无数据时导出按钮必须禁用')

// 7b) 2026-11-05 用户要求「工单WIP明细表格字号适当加大」：正文 32px、表头 30px（原 26px）。
assert.ok(!page.includes('font-size: 26px'), '明细表字号不得再是 26px（已按用户要求加大）')
assert.match(
  page,
  /\.wip-detail-table \{[^}]*font-size: 32px/,
  '明细表正文必须是 32px（与看板右侧明细表正文同号）',
)
assert.match(
  page,
  /\.wip-detail-page \.wip-detail-table th \{[^}]*font-size: 30px/,
  '全局覆盖段里的表头字号必须是 30px（否则被全局 26px 规则压回去）',
)
assert.match(
  page,
  /\.wip-detail-page \.wip-detail-table td \{[^}]*font-size: 32px/,
  '全局覆盖段里的正文字号必须是 32px',
)

// 8) 2026-11-05 用户要求「右上角返回按钮需要去掉」：新窗口打开的页面不再有返回入口。
assert.ok(!page.includes('>返回<'), '明细页不得再有「返回」按钮')
assert.ok(!page.includes('goBack'), '明细页不得保留 goBack() 死代码')
assert.ok(!page.includes('wip-detail-actions'), '明细页顶栏右侧的返回按钮容器必须一起删掉')
assert.ok(!page.includes('useRouter'), '明细页不再做任何路由跳转')
// 2026-11-05 用户又要求「工单wip明细顶部右上角也需要显示」（日期 星期 + 数据加载时间）：
// 顶栏右侧插槽里放看板同款的 DashboardHeaderChrome，但依然不放「返回」。
assert.match(
  page,
  /<TechHeader[\s\S]{0,200}#right[\s\S]{0,400}<DashboardHeaderChrome/,
  '顶栏右上角必须显示看板同款的日期 + 数据加载时间（DashboardHeaderChrome）',
)
assert.match(page, /right-width="340px"/, '顶栏要预留右侧插槽宽度（与看板一致 340px）')
assert.match(
  page,
  /useDashboardHeaderChrome\(\{[\s\S]{0,120}localLoadedAt: loadedAt/,
  '日期/时间要由本页自己的加载时刻算出（与看板同一套格式化函数）',
)
assert.match(
  page,
  /finally\s*\{[\s\S]{0,200}loadedAt\.value = new Date\(\)\.toISOString\(\)/,
  '明细请求结束后要记录加载时刻，右上角显示的就是它',
)
// 2026-11-05 用户追加：「蓝色按钮不只是退出全屏的，需要和其他看板页面一样鼠标悬浮展示按钮组，
// 除了筛选按钮不需要」——明细页复用看板顶栏的悬浮工具栏（`show-toolbar`），并把「筛选」关掉。
assert.match(
  page,
  /<DashboardHeaderChrome[\s\S]{0,320}show-toolbar[\s\S]{0,80}hide-filter-action/,
  '明细页必须打开看板同款悬浮按钮组（show-toolbar）并隐藏筛选（hide-filter-action）',
)
assert.ok(
  !page.includes('wip-detail-fullscreen-btn'),
  '不再自建蓝色圆形按钮：按钮组统一由 DashboardHeaderChrome 提供，避免出现两套',
)

const chrome = readFileSync(
  resolve(root, 'src/components/dashboard/DashboardHeaderChrome.vue'),
  'utf8',
)
assert.match(chrome, /showToolbar\?: boolean/, 'DashboardHeaderChrome 需要 showToolbar 开关')
assert.match(chrome, /hideFilterAction\?: boolean/, 'DashboardHeaderChrome 需要 hideFilterAction 开关')
assert.match(
  chrome,
  /const hasFloatingToolbar = computed\(\(\) => isCatalogDashboard\.value \|\| props\.showToolbar\)/,
  '悬浮按钮组的显示条件必须支持目录看板之外通过 showToolbar 打开',
)
assert.match(
  chrome,
  /const toolbarVisible = computed\(\(\) => hasFloatingToolbar\.value && !fullscreen\.value\)/,
  '全屏时收起悬浮按钮组（与看板一致）',
)
assert.match(
  chrome,
  /<template v-if="!hideFilterAction">[\s\S]{0,400}编辑筛选条件[\s\S]{0,400}<\/template>/,
  '「筛选」按钮必须整块（按钮 + 前面的分隔线）受 hideFilterAction 控制，避免留下多余分隔线',
)
assert.match(chrome, /class="toolbar-trigger"/, '蓝色圆形按钮仍是看板那套 toolbar-trigger')
assert.ok(!page.includes('showExitFullscreen'), '明细页不额外放 chrome 的 28px 小号退出全屏图标')

process.stdout.write(
  'KBN-13 工单WIP明细：跳转新页面 + 右上角导出 守护通过'
  + '（8 列文本 / 列宽下限与落盘回读 / 看板无浮层 / 路由与筛选 / 导出按钮位置 / 新窗口打开 / 无返回按钮 / 字号加大 / 右上角日期与加载时间 / 悬浮按钮组且无筛选）\n',
)
