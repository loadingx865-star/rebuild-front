import { accountSetLabelFromFactoryCode, resolveSmtDepartmentBigsscode } from './smtPortalFilters'
import type { Kbn05OperationMaintenanceInput, Kbn05OperationMaintenanceRow } from './kbn05OperationMaintenance'

/** Same account display as the Portal filter; unknown codes keep the supplied label. */
export function operationMaintenanceAccountSetName(factoryCode: string, fallback = factoryCode): string {
  return accountSetLabelFromFactoryCode(resolveSmtDepartmentBigsscode(factoryCode)) || fallback
}

export type Kbn05OperationMaintenanceImportMode = 'replace' | 'incremental'

export const OPERATION_MAINTENANCE_MAX_ROWS = 500
export const OPERATION_MAINTENANCE_MAX_SORT_NO = 2147483647

/** 九列模板将序号与工序顺序号分开；兼容旧八列和七列。 */
export const OPERATION_MAINTENANCE_EXCEL_COLUMNS = [
  { field: 'baseCode', label: '基地', max: 16, required: true },
  { field: 'accountSet', label: '账套', max: 64, required: true },
  { field: 'departmentName', label: '制造部', max: 128, required: true },
  { field: 'customerName', label: '客户', max: 128, required: false },
  { field: 'processSection', label: '制程段', max: 128, required: false },
  { field: 'sortNo', label: '序号', max: 10, required: false },
  { field: 'sortno', label: '工序顺序号', max: 10, required: true },
  { field: 'opUnifiedName', label: '工序', max: 255, required: true },
  { field: 'opCode', label: '关联工序', max: 255, required: false },
] as const

export const OPERATION_MAINTENANCE_EXCEL_HEADERS = OPERATION_MAINTENANCE_EXCEL_COLUMNS.map((column) => column.label)
export const OPERATION_MAINTENANCE_LEGACY_EXCEL_HEADERS = OPERATION_MAINTENANCE_EXCEL_COLUMNS
  .filter((column) => column.field !== 'sortNo' && column.field !== 'sortno')
  .map((column) => column.label)

export const OPERATION_MAINTENANCE_PREVIOUS_EXCEL_HEADERS = OPERATION_MAINTENANCE_EXCEL_COLUMNS
  .filter((column) => column.field !== 'sortNo')
  .map((column) => column.label)

/** 不使用 parseInt / parseFloat，避免把小数或含非数字的值截断成有效顺序号。 */
export function parseOperationMaintenanceSortNo(value: unknown, prefix = ''): number {
  const text = typeof value === 'string' ? value.trim() : ''
  if (value === null || value === undefined || (typeof value === 'string' && !text)) {
    throw new Error(`${prefix}「工序顺序号」不能为空。`)
  }
  const number = typeof value === 'number' ? value : /^\d+$/.test(text) ? Number(text) : NaN
  if (!Number.isInteger(number) || number < 1 || number > OPERATION_MAINTENANCE_MAX_SORT_NO) {
    throw new Error(`${prefix}「工序顺序号」必须为 1–${OPERATION_MAINTENANCE_MAX_SORT_NO} 的正整数。`)
  }
  return number
}

/** 整表增删时保留已保存顺序号，维护人和维护时间仍由后端写入。 */
export function operationMaintenanceInputFromRow(row: Kbn05OperationMaintenanceRow): Kbn05OperationMaintenanceInput {
  return {
    sortNo: row.sortNo,
    sortno: row.sortno ?? row.sortNo,
    baseCode: row.baseCode,
    accountSet: operationMaintenanceAccountSetName(row.accountSet),
    departmentName: row.departmentName,
    customerName: row.customerName,
    processSection: row.processSection,
    opUnifiedName: row.opUnifiedName,
    opCode: row.opCode,
  }
}

/** 大小写不敏感的既有范围及工序名；顺序号相同允许稳定并列。 */
export function operationMaintenanceScopeKey(input: Kbn05OperationMaintenanceInput): string {
  return [
    input.baseCode,
    input.accountSet,
    input.departmentName,
    input.customerName,
    input.processSection,
    input.opUnifiedName,
  ].map((value) => value.trim().toLocaleLowerCase()).join('\u0000')
}

function validateOperationMaintenanceInput(input: Kbn05OperationMaintenanceInput, prefix = ''): void {
  for (const column of OPERATION_MAINTENANCE_EXCEL_COLUMNS) {
    if (column.field === 'sortNo' || column.field === 'sortno') continue
    const value = input[column.field]
    if (column.required && !value.trim()) throw new Error(`${prefix}「${column.label}」不能为空。`)
    if (value.length > column.max) throw new Error(`${prefix}「${column.label}」不得超过 ${column.max} 个字符。`)
  }
  if (input.sortNo !== undefined) parseOperationMaintenanceSortNo(input.sortNo, prefix)
  if (input.sortno !== undefined) parseOperationMaintenanceSortNo(input.sortno, prefix)
}

export function validateOperationMaintenanceInputs(inputs: Kbn05OperationMaintenanceInput[]): void {
  if (inputs.length === 0 || inputs.length > OPERATION_MAINTENANCE_MAX_ROWS) {
    throw new Error(`工序维护记录数量必须在 1–${OPERATION_MAINTENANCE_MAX_ROWS} 条之间。`)
  }
  const seenKeys = new Set<string>()
  for (const input of inputs) {
    validateOperationMaintenanceInput(input)
    const key = operationMaintenanceScopeKey(input)
    if (seenKeys.has(key)) {
      throw new Error(`同一「基地+账套+制造部+客户+制程段」内工序“${input.opUnifiedName}”重复。`)
    }
    seenKeys.add(key)
  }
}

function textFromExcelCell(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim()
}

function nonEmptyCells(row: readonly unknown[]): string[] {
  const values = row.map(textFromExcelCell)
  while (values.length > 0 && !values[values.length - 1]) values.pop()
  return values
}

export type Kbn05OperationMaintenanceExcelImport = {
  operations: Kbn05OperationMaintenanceInput[]
  legacyFormat: boolean
}

/**
 * 表格数据解析，不访问浏览器或合并已有记录。
 * 文本列保持 Excel 显示值；顺序号取原始值，防止数字格式掩盖小数或溢出。
 */
export function parseOperationMaintenanceExcelRows(
  rows: readonly (readonly unknown[])[],
  rawRows: readonly (readonly unknown[])[] = rows,
): Kbn05OperationMaintenanceExcelImport {
  const header = nonEmptyCells(rows[0] ?? [])
  const matches = (expected: readonly string[]) => header.length === expected.length
    && expected.every((label, index) => header[index] === label)
  const oldSeven = matches(OPERATION_MAINTENANCE_LEGACY_EXCEL_HEADERS)
  const oldEight = matches(OPERATION_MAINTENANCE_PREVIOUS_EXCEL_HEADERS)
  const legacyFormat = oldSeven || oldEight
  if (!legacyFormat && !matches(OPERATION_MAINTENANCE_EXCEL_HEADERS)) {
    throw new Error(
      `Excel 表头必须且只能依次为“${OPERATION_MAINTENANCE_EXCEL_HEADERS.join('、')}”（共 9 列）；`
        + '兼容旧 8 列和不含「工序顺序号」的旧 7 列表头。',
    )
  }
  const columnCount = oldSeven ? 7 : oldEight ? 8 : 9
  const operations: Kbn05OperationMaintenanceInput[] = []
  const seenKeys = new Set<string>()
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex++) {
    const row = nonEmptyCells(rows[rowIndex])
    if (row.length === 0) continue
    const prefix = `第 ${rowIndex + 1} 行`
    if (row.length > columnCount) {
      throw new Error(`${prefix}超出 ${columnCount} 列；请严格使用模板中的列。`)
    }
    while (row.length < columnCount) row.push('')
    const input: Kbn05OperationMaintenanceInput = {
      baseCode: row[0],
      accountSet: row[1],
      departmentName: row[2],
      customerName: row[3],
      processSection: row[4],
      opUnifiedName: row[oldSeven ? 5 : oldEight ? 6 : 7],
      opCode: row[oldSeven ? 6 : oldEight ? 7 : 8],
    }
    if (!oldSeven) input.sortno = parseOperationMaintenanceSortNo(rawRows[rowIndex]?.[oldEight ? 5 : 6], prefix)
    if (!legacyFormat && textFromExcelCell(rawRows[rowIndex]?.[5])) {
      input.sortNo = parseOperationMaintenanceSortNo(rawRows[rowIndex]?.[5], prefix)
    }
    validateOperationMaintenanceInput(input, prefix)
    const key = operationMaintenanceScopeKey(input)
    if (seenKeys.has(key)) {
      throw new Error(`${prefix}「工序」“${input.opUnifiedName}”在同一「基地+账套+制造部+客户+制程段」内重复。`)
    }
    seenKeys.add(key)
    operations.push(input)
  }
  if (operations.length === 0) throw new Error('Excel 未包含可导入的数据行。')
  if (operations.length > OPERATION_MAINTENANCE_MAX_ROWS) {
    throw new Error(`单次最多导入 ${OPERATION_MAINTENANCE_MAX_ROWS} 条记录。`)
  }
  return { operations, legacyFormat }
}

export function operationMaintenanceExcelRowsForExport(rows: Kbn05OperationMaintenanceRow[]): Array<Array<string | number>> {
  return [
    OPERATION_MAINTENANCE_EXCEL_HEADERS,
    ...rows.map((row) => OPERATION_MAINTENANCE_EXCEL_COLUMNS.map((column) => column.field === 'sortno' ? row.sortno ?? row.sortNo
      : column.field === 'accountSet' ? operationMaintenanceAccountSetName(row.accountSet) : row[column.field])),
  ]
}

export function formatOperationMaintenanceImportResult(
  mode: Kbn05OperationMaintenanceImportMode,
  fileRowCount: number,
  totalCount: number,
  warmupQueued: number,
  legacyFormat: boolean,
): string {
  const result = mode === 'incremental'
    ? `增量导入成功，已处理文件 ${fileRowCount} 行，合并后共 ${totalCount} 条记录，文件外记录保留。`
    : `全量覆盖导入成功，已处理文件 ${fileRowCount} 行，整表保存共 ${totalCount} 条记录。`
  return `${result}已提交 ${warmupQueued} 个刷新任务。`
    + (legacyFormat ? '已识别兼容表头；未提供的序号或工序顺序号由服务端保留或自动补齐。' : '')
}
