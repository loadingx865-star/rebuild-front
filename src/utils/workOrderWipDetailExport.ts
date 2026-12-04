/**
 * 工单WIP明细导出（在制工单查询看板-HMI → 工单WIP明细新页面的右上角「导出 Excel」）。
 *
 * 2026-11-05 用户要求：「工单WIP明细表格右上角添加导出功能」。
 *
 * 口径与生产工序WIP看板的「工序WIP明细」导出保持一致（同一个 `src/utils/excelColumnWidths.ts`）：
 *
 *   1. 导出**真 xlsx**（不是 CSV）—— CSV 带不了列宽，时间/序列号列在 Excel 里会被挤成 `#######`；
 *   2. 列宽按「表头 + 全部单元格」的实际内容算，再给关键列一个下限（序列号、工单代码都很长）；
 *   3. 8 列全部强制文本单元格（`t: 's'` + `z: '@'`）：
 *      · 工单代码 / 序列号 / 工序代码 / 资源 是标识，纯数字时不能变科学计数法、不能丢前导 0；
 *      · 测试日期 `20261105`、测试时间 `130301` 是**号码式**的日期时间（后端就是数字），
 *        写成文本才不会在 Excel 里被改写成 `2026/11/5`、也不会被补成 `13:03:01` 或 `130301.0`。
 *
 * 纯函数部分（列定义 / 行取值 / 宽表）单独导出，方便 `scripts/validate-kbn13-wip-detail-page.mts`
 * 不起浏览器就能验证「列宽够宽、全部是文本单元格」。
 */

import { computeExcelColumnWidths, forceExcelTextColumns } from './excelColumnWidths'
import type { HmiWorkOrderWipDetailRow } from '@/api/kbn13HmiWorkOrderWipDetail'

export type WorkOrderWipDetailColumn = {
  /** 行数据的取值字段。 */
  key: keyof HmiWorkOrderWipDetailRow
  /** Excel / 页面表头文字。 */
  header: string
  /** 该列的最小宽度（字宽）：标识列不能太窄，否则打开就是 `#######`。 */
  minWidth: number
}

/** 列顺序与页面表格、原弹窗表格完全一致。 */
export const WORK_ORDER_WIP_DETAIL_COLUMNS: readonly WorkOrderWipDetailColumn[] = [
  { key: 'moCode', header: '工单代码', minWidth: 24 },
  { key: 'rcard', header: '序列号', minWidth: 24 },
  { key: 'opcode', header: '工序代码', minWidth: 14 },
  { key: 'actionResult', header: '状态', minWidth: 8 },
  { key: 'sscode', header: '产线', minWidth: 10 },
  { key: 'resCode', header: '资源', minWidth: 18 },
  { key: 'mdate', header: '测试日期', minWidth: 12 },
  { key: 'mtime', header: '测试时间', minWidth: 10 },
]

/** 全部列都按文本导出（见文件头第 3 条）。 */
const TEXT_COLUMN_INDEXES = WORK_ORDER_WIP_DETAIL_COLUMNS.map((_, index) => index)

/** 单元格取值：`null` / `undefined` 统一成空串，其余按 `String()`（与表格显示一致）。 */
export function workOrderWipDetailCellValue(
  row: HmiWorkOrderWipDetailRow,
  key: keyof HmiWorkOrderWipDetailRow,
): string {
  const value = row[key]
  return value == null ? '' : String(value)
}

export type WorkOrderWipDetailExportTable = {
  header: string[]
  body: string[][]
}

/** 组装成 `aoa_to_sheet` 用的二维数据（表头 + 行）。 */
export function buildWorkOrderWipDetailExportTable(
  rows: readonly HmiWorkOrderWipDetailRow[],
): WorkOrderWipDetailExportTable {
  const header = WORK_ORDER_WIP_DETAIL_COLUMNS.map((column) => column.header)
  const body = rows.map((row) =>
    WORK_ORDER_WIP_DETAIL_COLUMNS.map((column) => workOrderWipDetailCellValue(row, column.key)),
  )
  return { header, body }
}

/** 每列宽度（字宽）：内容实测宽度 + 2 字宽内边距，关键列再兜一个下限。 */
export function computeWorkOrderWipDetailColumnWidths(
  table: WorkOrderWipDetailExportTable,
): number[] {
  const minByColumn = Object.fromEntries(
    WORK_ORDER_WIP_DETAIL_COLUMNS.map((column, index) => [index, column.minWidth]),
  )
  return computeExcelColumnWidths(table.header, table.body, { minByColumn })
}

export type WorkOrderWipDetailExportResult = {
  fileName: string
  rowCount: number
  columnWidths: number[]
}

type SheetJsModule = typeof import('xlsx')

/**
 * 用 SheetJS 造出工单WIP明细工作表（列宽 + 全列文本 + 表头自动筛选）。
 *
 * 单独导出是为了让守护脚本能拿到**同一个**工作表对象做落盘回读校验，
 * 不必在测试里重抄一遍「列宽怎么设、文本列怎么强制」。
 */
export function buildWorkOrderWipDetailWorksheet(
  XLSX: SheetJsModule,
  rows: readonly HmiWorkOrderWipDetailRow[],
): { worksheet: ReturnType<SheetJsModule['utils']['aoa_to_sheet']>; table: WorkOrderWipDetailExportTable; columnWidths: number[] } {
  const table = buildWorkOrderWipDetailExportTable(rows)
  const columnWidths = computeWorkOrderWipDetailColumnWidths(table)
  const worksheet = XLSX.utils.aoa_to_sheet([table.header, ...table.body])
  // 行数含表头：`aoa_to_sheet` 的第 0 行是表头。
  forceExcelTextColumns(worksheet, TEXT_COLUMN_INDEXES, table.body.length + 1, (address) =>
    XLSX.utils.encode_cell(address),
  )
  worksheet['!cols'] = columnWidths.map((wch) => ({ wch }))
  worksheet['!autofilter'] = {
    ref: XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: Math.max(table.body.length, 1), c: table.header.length - 1 },
    }),
  }
  return { worksheet, table, columnWidths }
}

/**
 * 生成并下载工单WIP明细 xlsx。
 *
 * `xlsx` 约 460KB，只在点导出时 `await import`，不拖首屏 chunk
 * （与在制工单列表导出、生产工序WIP明细导出同一做法）。
 */
export async function exportWorkOrderWipDetail(
  rows: readonly HmiWorkOrderWipDetailRow[],
  options: { moCode: string; now?: Date },
): Promise<WorkOrderWipDetailExportResult> {
  const XLSX = await import('xlsx')
  const { worksheet, table, columnWidths } = buildWorkOrderWipDetailWorksheet(XLSX, rows)

  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, worksheet, '工单WIP明细')

  const dateStamp = formatDateStamp(options.now ?? new Date())
  const safeMoCode = options.moCode.trim() || '未知工单'
  const fileName = `工单WIP明细_${safeMoCode}_${dateStamp}.xlsx`
  XLSX.writeFile(workbook, fileName, { compression: true })
  return { fileName, rowCount: table.body.length, columnWidths }
}

function formatDateStamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
}
