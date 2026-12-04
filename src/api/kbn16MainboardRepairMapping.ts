/**
 * KBN-16 SMT 主板维修快照映射。纯函数，失败时不回填演示数据。
 */

export type MappingResult<T> =
  | { ok: true; data: T }
  | { ok: false; message: string }

export interface MainboardRepairViewModel {
  sourceUpdatedAt?: string
  headerInfo: {
    workshopCode: string
    attendance: number
    avgRepairCount: number
    totalRepairCount: number
    projectCode: string
  }
  dailyTrend: {
    categories: string[]
    inbound: number[]
    outbound: number[]
    waiting: number[]
    repairRate: number[]
    legend: string[]
    axis?: { countMax: number; pctMax: number }
  }
  hourlyRepair: {
    categories: string[]
    inbound: number[]
    repairing: number[]
    repairRate: number[]
    legend: string[]
    axis?: { countMax: number; pctMax: number }
  }
  /** 南昌基地展示 8H 及时维修率；后端未返回 trend8h 时为 null。 */
  hourlyRepair8h: {
    categories: string[]
    inbound: number[]
    repairing: number[]
    repairRate: number[]
    legend: string[]
    axis?: { countMax: number; pctMax: number }
  } | null
  kpiMonitor: Array<{
    employeeId: string
    repairer: string
    inputCount: number
    outputCount: number
    stationMip: number
    repairCount: number
    repairRate: string
    kpi: number
    inputToday: number | null
  }>
  wipRows: Array<{
    projectName: string
    totalCount: number
    time0_12h: number
    time12_24h: number
    time1_3d: number
    time3_7d: number
    time7dPlus: number
  }>
  projectOptions: string[]
  showInputQtyToday: boolean
}

type RecordValue = Record<string, unknown>

function asRecord(value: unknown): RecordValue {
  return value && typeof value === 'object' ? (value as RecordValue) : {}
}

function asArray(value: unknown): RecordValue[] {
  return Array.isArray(value) ? value.filter((item): item is RecordValue => Boolean(item && typeof item === 'object')) : []
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function number(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return null
}

function numbers(value: unknown): number[] {
  return Array.isArray(value)
    ? value.map((item) => number(item) ?? 0)
    : []
}

function texts(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => text(item)).filter(Boolean) : []
}

function unwrapSnapshot(value: unknown): RecordValue {
  const root = asRecord(value)
  const payload = asRecord(root.payload)
  return Object.keys(payload).length > 0 ? payload : root
}

function extractMainboardRepair(root: RecordValue): RecordValue | null {
  const components = asRecord(root.components)
  const nested = asRecord(components.mainboardRepair)
  if (Object.keys(nested).length > 0) return nested
  if (root.dailyTrend || root.kpi || root.wip || root.headerContext) return root
  return null
}

function splitUserName(userName: string): { employeeId: string; repairer: string } {
  const value = userName.trim()
  if (!value || value.toUpperCase() === 'ALL') return { employeeId: 'ALL', repairer: '维修员' }
  const index = value.indexOf('-')
  if (index <= 0) return { employeeId: value, repairer: value }
  return { employeeId: value.slice(0, index), repairer: value.slice(index + 1) || value }
}

function axisMax(axis: RecordValue, key: string): number | undefined {
  const value = number(axis[key])
  return value === null ? undefined : value
}

/** C# GetDayRepairData 用进出板数算修复率；看板展示精确到一位小数。 */
export function mainboardRepairRatePct(inQty: number, outQty: number): number {
  if (!(inQty > 0) || !Number.isFinite(inQty) || !Number.isFinite(outQty)) return 0
  return Math.round((outQty * 1000) / inQty) / 10
}

export const MAINBOARD_REPAIR_8H_DAY_COUNT = 8
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000

type HourlyRepairTrend = NonNullable<MainboardRepairViewModel['hourlyRepair8h']>

function shanghaiCalendarDate(value: Date): { year: number; month: number; day: number } {
  const shifted = new Date(value.getTime() + SHANGHAI_OFFSET_MS)
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  }
}

function calendarUtcDate(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day))
}

function addUtcDays(date: Date, days: number): Date {
  return calendarUtcDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate() + days)
}

function formatMmDd(date: Date): string {
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${month}/${day}`
}

function latestShanghaiDate(sourceUpdatedAt?: string): Date {
  const parsed = sourceUpdatedAt ? Date.parse(sourceUpdatedAt) : Number.NaN
  const instant = Number.isFinite(parsed) ? new Date(parsed) : new Date()
  const calendar = shanghaiCalendarDate(instant)
  return calendarUtcDate(calendar.year, calendar.month, calendar.day)
}

function parseTrendDayLabel(label: string, end: Date): Date | null {
  const trimmed = label.trim()
  const iso = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/)
  if (iso) {
    return calendarUtcDate(Number(iso[1]), Number(iso[2]), Number(iso[3]))
  }
  const monthDay = trimmed.match(/^(\d{1,2})[/-](\d{1,2})$/)
  if (!monthDay) return null
  const month = Number(monthDay[1])
  const day = Number(monthDay[2])
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const yearHint = end.getUTCFullYear()
  return [yearHint - 1, yearHint, yearHint + 1]
    .map((year) => calendarUtcDate(year, month, day))
    .reduce((closest, candidate) => (
      Math.abs(candidate.getTime() - end.getTime()) < Math.abs(closest.getTime() - end.getTime())
        ? candidate
        : closest
    ))
}

function lastNDays(end: Date, count: number): Date[] {
  return Array.from({ length: count }, (_, index) => addUtcDays(end, index - (count - 1)))
}

function alignSeriesToLatestDays(values: number[], count: number): number[] {
  if (values.length >= count) return values.slice(values.length - count)
  return [...Array.from({ length: count - values.length }, () => 0), ...values]
}

/** 8H 及时维修率横轴：以最新时间（快照时间，东八区）往前共 8 个自然日。 */
export function mainboardRepairLatest8hDayLabels(sourceUpdatedAt?: string): string[] {
  return lastNDays(latestShanghaiDate(sourceUpdatedAt), MAINBOARD_REPAIR_8H_DAY_COUNT).map(formatMmDd)
}

function alignHourlyRepairToLatestDays(
  trend: HourlyRepairTrend,
  sourceUpdatedAt?: string,
): HourlyRepairTrend {
  const end = latestShanghaiDate(sourceUpdatedAt)
  const days = lastNDays(end, MAINBOARD_REPAIR_8H_DAY_COUNT)
  const categories = days.map(formatMmDd)
  const dated = trend.categories
    .map((label, index) => ({
      date: parseTrendDayLabel(label, end),
      inbound: trend.inbound[index] ?? 0,
      repairing: trend.repairing[index] ?? 0,
      repairRate: trend.repairRate[index] ?? 0,
    }))
    .filter((item): item is typeof item & { date: Date } => item.date !== null)

  if (dated.length > 0) {
    const byKey = new Map(dated.map((item) => [formatMmDd(item.date), item]))
    return {
      ...trend,
      categories,
      inbound: days.map((day) => byKey.get(formatMmDd(day))?.inbound ?? 0),
      repairing: days.map((day) => byKey.get(formatMmDd(day))?.repairing ?? 0),
      repairRate: days.map((day) => byKey.get(formatMmDd(day))?.repairRate ?? 0),
    }
  }

  return {
    ...trend,
    categories,
    inbound: alignSeriesToLatestDays(trend.inbound, MAINBOARD_REPAIR_8H_DAY_COUNT),
    repairing: alignSeriesToLatestDays(trend.repairing, MAINBOARD_REPAIR_8H_DAY_COUNT),
    repairRate: alignSeriesToLatestDays(trend.repairRate, MAINBOARD_REPAIR_8H_DAY_COUNT),
  }
}

function ratesFromCounts(inQty: number[], outQty: number[], fallback: number[]): number[] {
  const length = Math.max(inQty.length, outQty.length, fallback.length)
  return Array.from({ length }, (_, index) => {
    const inbound = inQty[index]
    if (inbound > 0) return mainboardRepairRatePct(inbound, outQty[index] ?? 0)
    return Number(fallback[index] ?? 0)
  })
}

function mapHourlyRepairTrend(source: RecordValue): MainboardRepairViewModel['hourlyRepair'] | null {
  if (!Array.isArray(source.labels)) return null
  const inbound = numbers(source.inQty)
  const repairing = numbers(source.timelyRepairQty)
  const axis = asRecord(source.axis)
  return {
    categories: texts(source.labels),
    inbound,
    repairing,
    repairRate: ratesFromCounts(inbound, repairing, numbers(source.timelyRatePct)),
    legend: texts(source.legendLabels),
    axis: {
      countMax: axisMax(axis, 'countMax') ?? 0,
      pctMax: axisMax(axis, 'pctMax') ?? 0,
    },
  }
}

export function mapMainboardRepairSnapshot(raw: unknown): MappingResult<MainboardRepairViewModel> {
  const root = unwrapSnapshot(raw)
  const value = extractMainboardRepair(root)
  if (!value) {
    return { ok: false, message: 'SMT_MAINBOARD_REPAIR 快照缺少 components.mainboardRepair' }
  }

  const dailyTrend = asRecord(value.dailyTrend)
  const trend24h = asRecord(value.trend24h)
  const trend8h = asRecord(value.trend8h)
  const kpi = asRecord(value.kpi)
  const wip = asRecord(value.wip)
  const attendance = asRecord(value.attendance)
  const perCapita = asRecord(value.perCapita)
  const headerContext = asRecord(value.headerContext)
  const projectOptions = asRecord(value.projectOptions)
  const dailyAxis = asRecord(dailyTrend.axis)
  if (!Array.isArray(dailyTrend.labels) || !Array.isArray(kpi.rows) || !Array.isArray(wip.rows)) {
    return { ok: false, message: 'SMT_MAINBOARD_REPAIR 快照缺少 dailyTrend/kpi/wip' }
  }

  const hourlyRepair = mapHourlyRepairTrend(trend24h)
  if (!hourlyRepair) {
    return { ok: false, message: 'SMT_MAINBOARD_REPAIR 快照缺少 trend24h.labels' }
  }

  const mapped8h = mapHourlyRepairTrend(trend8h)
  const sourceUpdatedAt = text(value.sourceUpdatedAt) || text(root.sourceUpdatedAt) || undefined
  const hourlyRepair8h = mapped8h
    ? alignHourlyRepairToLatestDays(mapped8h, sourceUpdatedAt)
    : null

  const selectedProject = text(projectOptions.selectedProjectCode) || text(value.projectCode)
  const dailyInbound = numbers(dailyTrend.inQty)
  const dailyOutbound = numbers(dailyTrend.outQty)

  return {
    ok: true,
    data: {
      sourceUpdatedAt,
      headerInfo: {
        workshopCode: text(headerContext.segcode) || text(value.segcode),
        attendance: number(attendance.attendanceQty) ?? 0,
        avgRepairCount: number(perCapita.repairQtyPerPerson) ?? 0,
        totalRepairCount: number(perCapita.repairQtyWill) ?? 0,
        projectCode: selectedProject || 'ALL',
      },
      dailyTrend: {
        categories: texts(dailyTrend.labels),
        inbound: dailyInbound,
        outbound: dailyOutbound,
        waiting: numbers(dailyTrend.repairingQty),
        repairRate: ratesFromCounts(dailyInbound, dailyOutbound, numbers(dailyTrend.repairRatePct)),
        legend: texts(dailyTrend.legendLabels),
        axis: {
          countMax: axisMax(dailyAxis, 'countMax') ?? 0,
          pctMax: axisMax(dailyAxis, 'pctMax') ?? 0,
        },
      },
      hourlyRepair,
      hourlyRepair8h,
      kpiMonitor: asArray(kpi.rows).map((row) => {
        const names = splitUserName(text(row.userName))
        const rate = number(row.rerepairRate) ?? 0
        return {
          employeeId: names.employeeId,
          repairer: names.repairer,
          inputCount: number(row.inputQty) ?? 0,
          outputCount: number(row.outputQty) ?? 0,
          stationMip: number(row.wip) ?? 0,
          repairCount: number(row.rerepairQty) ?? 0,
          repairRate: `${rate}%`,
          kpi: number(row.kpi) ?? 0,
          inputToday: number(row.inputQtyToday),
        }
      }),
      wipRows: asArray(wip.rows).map((row) => ({
        projectName: text(row.projectCode) || text(row.projectCodeRaw) || 'ALL',
        totalCount: number(row.totalWip) ?? 0,
        time0_12h: number(row.wip0T12) ?? 0,
        time12_24h: number(row.wip12T24) ?? 0,
        time1_3d: number(row.wip24T72) ?? 0,
        time3_7d: number(row.wip72T168) ?? 0,
        time7dPlus: number(row.wip168T) ?? 0,
      })),
      projectOptions: texts(projectOptions.options),
      showInputQtyToday: Boolean(kpi.showInputQtyToday),
    },
  }
}
