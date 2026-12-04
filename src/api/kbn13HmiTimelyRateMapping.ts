/** KBN-13 快照中的及时率矩阵 → 及时率页面显示模型。 */

type RecordValue = Record<string, unknown>
export type TimelyRateMode = 'exit' | 'repair'

export type TimelyRateDisplayRow = {
  name: string
  summary: string
  days: string[]
}

export type TimelyRateDisplay = {
  monthSummary: string
  days: string[]
  rows: TimelyRateDisplayRow[]
}

function record(value: unknown): RecordValue {
  return value && typeof value === 'object' ? value as RecordValue : {}
}

function records(value: unknown): RecordValue[] {
  return Array.isArray(value) ? value.filter((item): item is RecordValue => Boolean(item && typeof item === 'object')) : []
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

/** C# `ToString("0.##") + "%"`; null is its `NA` denominator marker. */
export function formatHmiTimelyRate(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'NA'
  const numeric = typeof value === 'number' ? value : Number(value)
  if (Number.isFinite(numeric)) return `${Number(numeric.toFixed(2))}%`
  return text(value)
}

function monthSummary(month: string): string {
  const match = month.match(/^\d{4}-(\d{1,2})$/)
  return match ? `${Number(match[1])}月汇总` : month ? `${month}汇总` : '月汇总'
}

function daysInMonth(month: string): number {
  const match = month.match(/^(\d{4})-(\d{1,2})$/)
  if (!match) return 0
  const year = Number(match[1])
  const monthNumber = Number(match[2])
  if (!Number.isFinite(year) || monthNumber < 1 || monthNumber > 12) return 0
  // 第 0 日即上个月最后一天，可自动覆盖闰年二月。
  return new Date(year, monthNumber, 0).getDate()
}

/**
 * 日期列由快照月份推导（当月天数，01..31 补零），不再直接沿用后端下发的列头：
 * 后端只给到报表日，若照抄就会出现“固定 22 日”的列。超出的日期列由 `row()` 补 `NA`。
 */
export function timelyRateDayColumns(month: string): string[] {
  const total = daysInMonth(month)
  if (total === 0) return []
  const days: string[] = []
  for (let day = 1; day <= total; day += 1) days.push(day < 10 ? `0${day}` : String(day))
  return days
}

/**
 * 行名优先取「客户机型 / 客户项目名」类字段，老快照回退到 `key`。
 *
 * 现状：`repairByProject.rows[].key` 是制造机型码，且可能是 `P15,P15X,P15P,P15XR,P15XR1`
 * 这类复合串（后端 `HmiWorkOrderTimelyRates.projectKey()` 的产物），客户机型字段缺失是
 * 后端待补项（`memory.md` D3）。这里把兼容读取先做好：后端一补字段，页面即换成客户机型，
 * 不会因为字段名不同再走一轮前端改动。
 */
const TIMELY_ROW_NAME_KEYS = [
  'customerProjectName',
  'customerModel',
  'customerProjectCode',
  'projectName',
  'displayName',
  'name',
  'key',
] as const

function timelyRowName(source: RecordValue): string {
  for (const key of TIMELY_ROW_NAME_KEYS) {
    const value = text(source[key])
    if (value) return value
  }
  return ''
}

function row(source: RecordValue, days: string[]): TimelyRateDisplayRow | null {
  const name = timelyRowName(source)
  if (!name) return null
  const rates = Array.isArray(source.dayRatePct) ? source.dayRatePct : []
  // 按推导出的日期列取值：缺失的日期补 NA，多出的日值自然截断。
  return {
    name,
    summary: formatHmiTimelyRate(source.monthRatePct),
    days: days.map((_, index) => formatHmiTimelyRate(rates[index])),
  }
}

/**
 * Returns null when the route snapshot has no timelyRate section.  It never
 * substitutes historical sample rows, because a missing real snapshot is not a
 * zero/NA business result.
 */
export function mapHmiTimelyRate(value: unknown, mode: TimelyRateMode): TimelyRateDisplay | null {
  const timelyRate = record(value)
  const month = text(timelyRate.month)
  const days = timelyRateDayColumns(month)
  const matrix = record(mode === 'repair' ? timelyRate.repairByProject : timelyRate.returnByLine)
  if (!month || days.length === 0 || Object.keys(matrix).length === 0) return null

  const rows = records(matrix.rows)
    .map((item) => row(item, days))
    .filter((item): item is TimelyRateDisplayRow => item !== null)
  if (mode === 'repair') {
    const total = row(record(matrix.total), days)
    if (total) rows.push(total)
  }
  return { monthSummary: monthSummary(month), days, rows }
}
