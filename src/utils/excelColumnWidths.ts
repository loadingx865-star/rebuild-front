/**
 * Excel 导出的列宽/文本列工具 —— 解决「导出后用 WPS/Excel 打开，时间列显示 `#######`、
 * 长条码把表头挤在一起」这类排版问题（2026-11-05 现场反馈，生产工序WIP看板 工序WIP明细）。
 *
 * ── 为什么必须在**生成文件时**定宽 ──────────────────────────────────────────────
 *
 * 1. `#######` 只有一种成因：**列宽不够**。数值/日期单元格宽度不足时 Excel/WPS 不会缩字号，
 *    而是整格显示 `#`。CSV **无法携带列宽**（格式只有 `text/csv`），所以只要还在导 CSV，
 *    列宽就永远是打开它的软件按默认 8.43 字宽猜的 —— 时间列 `2026-11-05 14:20:37` 19 个字符
 *    必然爆掉。真 xlsx 才有 `<cols>`，SheetJS 里对应 `worksheet['!cols'] = [{ wch }]`。
 * 2. 表头与数据「对不齐/挤压」本质也是列宽按默认值：列宽一旦按内容算出来，表头与数据自然对齐。
 * 3. 时间/条码/工单/料号这类**标识列**还要额外强制成字符串（`t: 's'`）：否则纯数字值会被
 *    Excel 当数值 → 变 `9.01004E+12`、丢前导 0；就算宽度够，日期格式也会被本地化改写。
 *    写成文本后 `#######` 从根上不可能出现，与列宽互为兜底。
 *
 * ── 宽度口径 ────────────────────────────────────────────────────────────────────
 *
 * `wch` 约等于「`0` 的字符宽度个数」。中日韩全角字符占 2 个，其余 1 个；
 * 再按表头与所有单元格的最大值取，加 2 个字宽内边距，最后夹在 `[min, max]` 之间
 * （`max` 防止一条超长备注把整张表撑到要横向翻页）。
 */

/** 全角/宽字符（中日韩、假名、全角符号）判定：Excel 里按 2 个字宽计。 */
const WIDE_CHAR_PATTERN = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/

/** 单元格文本的显示宽度（全角 2、半角 1）。数字/空值按 `String()` 口径。 */
export function excelTextWidth(value: unknown): number {
  if (value == null) return 0
  let width = 0
  for (const char of String(value)) {
    width += WIDE_CHAR_PATTERN.test(char) ? 2 : 1
  }
  return width
}

export interface ExcelColumnWidthOptions {
  /** 单列最小宽度（字宽），默认 6。 */
  min?: number
  /** 单列最大宽度（字宽），默认 46：再长的内容靠单元格自身截断显示，值不会被改。 */
  max?: number
  /** 左右内边距（字宽），默认 2。 */
  padding?: number
  /** 指定列（下标）的最小宽度：例如「序号」列只需要 6，但备注列希望至少 12。 */
  minByColumn?: Record<number, number>
}

/**
 * 按「表头 + 全部单元格」的实际内容算出每列宽度。
 *
 * 返回与列数等长的 `number[]`（单位：字宽），可直接映射成 SheetJS 的 `{ wch }`。
 */
export function computeExcelColumnWidths(
  header: readonly unknown[],
  body: readonly (readonly unknown[])[],
  options: ExcelColumnWidthOptions = {},
): number[] {
  const minWidth = options.min ?? 6
  const maxWidth = options.max ?? 46
  const padding = options.padding ?? 2
  return header.map((headCell, columnIndex) => {
    let widest = excelTextWidth(headCell)
    for (const row of body) {
      const width = excelTextWidth(row[columnIndex])
      if (width > widest) widest = width
    }
    const columnMin = Math.max(minWidth, options.minByColumn?.[columnIndex] ?? 0)
    const withPadding = widest <= 0 ? columnMin : widest + padding
    return Math.min(maxWidth, Math.max(columnMin, withPadding))
  })
}

/**
 * 把指定列强制写成**文本**单元格（`t: 's'` + `z: '@'`）。
 *
 * 用于时间、条码、工单、料号、工序、状态、班次、备注这类标识/枚举列：
 * 既不丢前导 0、不变科学计数法，也不会出现日期格式导致的 `#######`。
 * 顺带把「看起来像公式」的文本（`=SUM(...)`、`@xx`）写成普通字符串，Excel 不会求值。
 */
export function forceExcelTextColumns(
  sheet: Record<string, any>,
  columnIndexes: readonly number[],
  rowCount: number,
  encodeCell: (address: { r: number; c: number }) => string,
): void {
  const columns = new Set(columnIndexes)
  for (let rowIndex = 1; rowIndex <= rowCount; rowIndex += 1) {
    for (const columnIndex of columns) {
      const cell = sheet[encodeCell({ r: rowIndex, c: columnIndex })]
      if (!cell) continue
      cell.t = 's'
      cell.z = '@'
      cell.v = cell.v == null ? '' : String(cell.v)
    }
  }
}
