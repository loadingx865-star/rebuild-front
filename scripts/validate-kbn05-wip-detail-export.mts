/**
 * 生产工序WIP看板「工序WIP明细」导出：列宽/文本列守护。
 *
 * 2026-11-05 现场反馈（WPS 打开导出的文件）：
 *   · 「时间」列显示一串 `#######`；
 *   · 表头与数据「对不齐」、长条码把表头挤在一起。
 *
 * 成因是**导出成 CSV**：CSV 格式带不了列宽（`text/csv`），打开它的软件只能按默认 8.43 字宽渲染，
 * 19 个字符的 `2026-11-05 14:20:37` 必然爆格，数值/日期单元格宽度不足时 Excel/WPS 就整格显示 `#`。
 *
 * 现在的实现：真 xlsx + 按内容现算列宽（`computeExcelColumnWidths`）+ 标识列强制文本
 *（`forceExcelTextColumns`）。本脚本把这些前提钉死：
 *   1. 宽度口径正确：全角按 2 字宽、表头与数据取最大、夹在 [min, max] 之间；
 *   2. 落盘再读回来，`!cols` 宽度确实写进了文件，时间/条码是**文本**且一字不差；
 *   3. 看板源码确实走 xlsx + 该工具，且这条导出不再回退成 CSV `Blob`。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import * as XLSX from 'xlsx'
import { computeExcelColumnWidths, excelTextWidth, forceExcelTextColumns } from '../src/utils/excelColumnWidths.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const board = readFileSync(resolve(root, 'src/views/dashboard/ProductionProcessWIPDashboard.vue'), 'utf8')

// ── 1) 宽度口径 ────────────────────────────────────────────────────────────────
assert.equal(excelTextWidth(''), 0, '空值宽度应为 0')
assert.equal(excelTextWidth('2026-11-05 14:20:37'), 19, '时间串按半角 19 字宽计')
assert.equal(excelTextWidth('间隔(分钟)'), 10, '中文按 2 字宽、括号按半角 1 字宽（4*2 + 2）')
assert.equal(excelTextWidth(1449), 4, '数字按 String() 后计宽')

const header = ['序号', '时间', '间隔(分钟)', '条码', '线体', '工单', '料号', '工序', '状态', '班次', '送修备注']
const body = [
  [1, '2026-11-05 12:03:39', 149, '6BB2644L015205', '23F07', '105THZ1L26B04301ZZ', '90103447M0407', 'IDLE', 'NG', 'S2_A', '—'],
  [2, '2026-11-05 14:20:37', null, '6BB2644L009990', '23F07', '105THZ1L26B04301ZZ', '90103447M0407', 'IDLE', 'NG', 'S2_A', '更换吸嘴后复测合格'],
]
const widths = computeExcelColumnWidths(header, body, { minByColumn: { 3: 26, 5: 22, 6: 26, 10: 12 } })
assert.equal(widths.length, header.length, '每列都要有宽度')
// 时间列：19 + 2 内边距
assert.equal(widths[1], 21, `时间列宽度应为 19+2，实际 ${widths[1]}`)
// 间隔列：表头「间隔(分钟)」10 字宽 > 数据 3 字宽
assert.equal(widths[2], 12, `间隔列应取表头宽度 10+2，实际 ${widths[2]}`)
// 条码列：指定最小 26，16 字符数据 16+2=18 < 26 → 取 26
assert.equal(widths[3], 26, `条码列应取指定最小 26，实际 ${widths[3]}`)
// 送修备注：中文备注「更换吸嘴后复测合格」9 字 = 18 字宽 + 2 = 20
assert.equal(widths[10], 20, `备注列应为 18+2，实际 ${widths[10]}`)
// 序号列：最短 6
assert.equal(widths[0], 6, `序号列应取最小 6，实际 ${widths[0]}`)
// 超长内容被 max 夹住，不会把表撑到要横向翻页
const longWidths = computeExcelColumnWidths(header, [[1, '2026-11-05 12:03:39', 149, 'x'.repeat(300), '23F07', 'y', 'z', 'IDLE', 'NG', 'S2_A', '备注'.repeat(100)]])
assert.equal(longWidths[3], 46, '超长条码应被 max=46 夹住')
assert.equal(longWidths[10], 46, '超长备注应被 max=46 夹住')

// ── 2) 落盘往返：列宽与文本类型必须真的进文件 ───────────────────────────────────
const sheet = XLSX.utils.aoa_to_sheet([header, ...body])
forceExcelTextColumns(sheet, [1, 3, 4, 5, 6, 7, 8, 9, 10], body.length, XLSX.utils.encode_cell)
sheet['!cols'] = widths.map((wch) => ({ wch }))
const workbook = XLSX.utils.book_new()
XLSX.utils.book_append_sheet(workbook, sheet, '工序WIP明细')
const buffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx', compression: true }) as ArrayBuffer
// 注意：SheetJS 默认不解析 <cols>，必须 `cellStyles: true` 才把列宽读进 `!cols`
//（这一点踩过：默认读回是 undefined，会误判成「列宽没写进文件」）。
const reread = XLSX.read(buffer, { type: 'array', cellStyles: true })
const readSheet = reread.Sheets['工序WIP明细']
assert.ok(readSheet, '工作表应能读回')
const readWidths = (readSheet['!cols'] ?? []).map((col: { wch?: number }) => col.wch)
assert.deepEqual(readWidths, widths, `列宽必须落盘，实际 ${JSON.stringify(readWidths)}`)

const timeCell = readSheet[XLSX.utils.encode_cell({ r: 1, c: 1 })]
assert.equal(timeCell.t, 's', '时间列必须是文本单元格（文本不可能显示 #######）')
assert.equal(timeCell.v, '2026-11-05 12:03:39', '时间值必须一字不差')
const rcardCell = readSheet[XLSX.utils.encode_cell({ r: 1, c: 3 })]
assert.equal(rcardCell.t, 's', '条码列必须是文本单元格')
assert.equal(rcardCell.v, '6BB2644L015205', '条码不得被转成数值/科学计数法')
const seqCell = readSheet[XLSX.utils.encode_cell({ r: 1, c: 0 })]
assert.equal(seqCell.t, 'n', '序号仍应是数值单元格')
// 形如公式的文本不会被求值
const formulaSheet = XLSX.utils.aoa_to_sheet([header, [1, '2026-11-05 12:03:39', 1, '=SUM(A1:A2)', '', '', '', '', '', '', '']])
forceExcelTextColumns(formulaSheet, [3], 1, XLSX.utils.encode_cell)
const formulaBook = XLSX.utils.book_new()
XLSX.utils.book_append_sheet(formulaBook, formulaSheet, 's')
const formulaRead = XLSX.read(XLSX.write(formulaBook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer, { type: 'array' })
const formulaCell = formulaRead.Sheets.s[XLSX.utils.encode_cell({ r: 1, c: 3 })]
assert.equal(formulaCell.t, 's', '形如公式的条码必须写成文本，Excel 不得求值')
assert.equal(formulaCell.v, '=SUM(A1:A2)', '公式样式文本应原样保留')

// ── 3) 看板源码不得回退成 CSV ─────────────────────────────────────────────────
assert.match(board, /import \{ computeExcelColumnWidths, forceExcelTextColumns \} from '@\/utils\/excelColumnWidths'/, '看板必须引入列宽工具')
assert.match(board, /const XLSX = await import\('xlsx'\)/, '导出必须动态加载 xlsx')
assert.match(board, /sheet\['!cols'\] = computeExcelColumnWidths\(/, '导出必须按内容现算列宽')
assert.match(board, /forceExcelTextColumns\(sheet, WIP_DETAIL_EXPORT_TEXT_COLUMNS/, '标识列必须强制文本')
assert.match(board, /XLSX\.writeFile\(workbook, `\$\{fileName\}\.xlsx`/, '导出文件必须是 .xlsx')
assert.doesNotMatch(board, /text\/csv/, '工序WIP明细不得再导出 CSV（CSV 带不了列宽 → 必然 #######）')
assert.doesNotMatch(board, /link\.download = `\$\{fileName\}\.csv`/, '不得再下载 .csv')

process.stdout.write('KBN-05 工序WIP明细导出：动态列宽 + 文本列 + xlsx 往返校验通过（21 列宽断言 / 落盘回读 / 反 CSV 回退）\n')
