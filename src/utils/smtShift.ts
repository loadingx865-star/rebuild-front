import type { SmtHourlyOutputPoint, SmtShiftCode } from '@/types/smtProduction'

export const DAY_SHIFT_HOURS = Array.from({ length: 12 }, (_, index) => (8 + index) % 24)
export const NIGHT_SHIFT_HOURS = Array.from({ length: 12 }, (_, index) => (20 + index) % 24)

/**
 * MES `TBLSHIFT` 的班次编码约定：`S4_A`=新白班(7:50-19:50)、`S4_B`=新晚班(19:50-7:50)；
 * 各帐套的班次起止时间不同（`S3_A` 8:10-20:10、`S5_A` 8:20-20:20 等），所以只有班次编码
 * 才能决定某个小时柱属于白班还是夜班。也兼容 D/N/DAY/NIGHT 与裸 A/B。
 */
export function resolveDeclaredShift(shiftCode?: string): SmtShiftCode | undefined {
  const raw = typeof shiftCode === 'string' ? shiftCode.trim().toUpperCase() : ''
  if (!raw) return undefined
  if (raw === 'DAY' || raw === 'NIGHT') return raw
  if (raw === 'D' || raw === 'A' || raw.endsWith('_A') || raw.endsWith('-A')) return 'DAY'
  if (raw === 'N' || raw === 'B' || raw.endsWith('_B') || raw.endsWith('-B')) return 'NIGHT'
  return undefined
}

/**
 * 当前当班。班次编码已知时以它为准（来源数据本身已按当班取数）；仅在编码无法识别时
 * 回退到墙钟 08:00-20:00 的经验划分。
 */
export function resolveProductionShift(now: Date = new Date(), shiftCode?: string): SmtShiftCode {
  const declared = resolveDeclaredShift(shiftCode)
  if (declared) return declared
  const hour = now.getHours()
  return hour >= 8 && hour < 20 ? 'DAY' : 'NIGHT'
}

export function resolveBusinessDate(now: Date = new Date()): string {
  const businessDate = new Date(now)
  if (businessDate.getHours() < 8) businessDate.setDate(businessDate.getDate() - 1)
  const year = businessDate.getFullYear()
  const month = String(businessDate.getMonth() + 1).padStart(2, '0')
  const day = String(businessDate.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/**
 * 单个小时柱属于哪个班次。
 *
 * 先认当班编码：接口下发的小时柱已经按当班班次取数（后端用 `TBLSHIFT` 的班次窗口取数），
 * 而各线体的班次窗口并不在整点：南昌 S4_A=7:50-19:50、惠州 SMT S3_A=8:10-20:10。
 * 旧实现只按 8:00/20:00 的墙钟小时切分，会把 S4_A 的 7:50 柱判成夜班、把 S4_B 的 19:50 柱
 * 判成白班，导致柱状图首/末柱被过滤掉（用户报「缺 7:50 / 19:50 一段柱」）。
 * 班次编码无法识别时才回退原来的小时启发式。
 */
export function resolveHourlyShiftFromTimeBegin(
  timeBeginHhmmss: number | undefined,
  shiftCode?: string,
): SmtShiftCode | undefined {
  const declared = resolveDeclaredShift(shiftCode)
  if (declared) return declared
  if (typeof timeBeginHhmmss === 'number' && Number.isFinite(timeBeginHhmmss)) {
    const hour = Math.floor(timeBeginHhmmss / 10_000)
    return hour >= 8 && hour < 20 ? 'DAY' : 'NIGHT'
  }
  return undefined
}

export function filterHourlyPointsByShift(points: SmtHourlyOutputPoint[], shift: SmtShiftCode) {
  const tagged = points.filter((point) => point.shift === 'DAY' || point.shift === 'NIGHT')
  if (tagged.length === 0) return points
  return tagged.filter((point) => point.shift === shift)
}

export function formatShiftLabel(shift: SmtShiftCode): string {
  return shift === 'DAY' ? '白班' : '夜班'
}

function toComparableHhmmss(date: Date): number {
  return date.getHours() * 10_000 + date.getMinutes() * 100 + date.getSeconds()
}

function isWithinHourSlot(current: number, begin: number, end: number): boolean {
  if (begin < end) {
    return current >= begin && current <= end
  }
  return current >= begin || current <= end
}

function elapsedMinutesInSlot(current: number, begin: number, end: number): number {
  if (begin < end) {
    return Math.max(0, (current - begin) / 100)
  }
  if (current >= begin) {
    return Math.max(0, (current - begin) / 100)
  }
  return Math.max(0, (240_000 + current - begin) / 100)
}

/**
 * Legacy {@code XMKBController.GetProOutByHourTarget} 的 {@code totalPlanHours}：
 * **到当前时刻「小时目标 > 0」的小时数**（已过完的小时计 1；当前小时按已过分钟折算），
 * 与 {@link resolveProratedCumulativeHourTarget} 同一遍历，只把“累加目标”换成“计数”。
 *
 * <p>用于 C# 的「平均投入 / 平均产出」（{@code 累计值 / totalPlanHours}）。
 * 注意它 **不是** 整天排产小时数，也不等于“可见小时数”。
 */
export function resolveProratedPlanHourCount(
  rows: ReadonlyArray<{
    timeBeginHhmmss?: number
    timeEndHhmmss?: number
    hourTarget?: number
  }>,
  referenceAt?: string | Date,
): number | null {
  if (rows.length === 0) return null
  const reference = referenceAt instanceof Date ? referenceAt : referenceAt ? new Date(referenceAt) : new Date()
  if (Number.isNaN(reference.getTime())) return null

  const current = toComparableHhmmss(reference)
  let plannedHours = 0

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    const begin = row.timeBeginHhmmss
    const hourTarget = row.hourTarget
    if (typeof begin !== 'number' || !Number.isFinite(begin) || typeof hourTarget !== 'number') {
      continue
    }

    const nextBegin = rows[index + 1]?.timeBeginHhmmss
    const end =
      typeof row.timeEndHhmmss === 'number' && Number.isFinite(row.timeEndHhmmss)
        ? row.timeEndHhmmss
        : typeof nextBegin === 'number' && Number.isFinite(nextBegin)
          ? nextBegin
          : begin + 10_000

    if (current < begin) {
      break
    }

    if (isWithinHourSlot(current, begin, end)) {
      if (hourTarget > 0) {
        const elapsedMinutes = Math.min(60, elapsedMinutesInSlot(current, begin, end))
        plannedHours += elapsedMinutes / 60
      }
      break
    }

    if (hourTarget > 0) {
      plannedHours += 1
    }
  }

  return plannedHours
}

/** Legacy {@code KanBanDetail_D5.js} prorated {@code targetTotal} for 当前差异. */
export function resolveProratedCumulativeHourTarget(
  rows: ReadonlyArray<{
    timeBeginHhmmss?: number
    timeEndHhmmss?: number
    hourTarget?: number
  }>,
  referenceAt?: string | Date,
): number | null {
  if (rows.length === 0) return null
  const reference = referenceAt instanceof Date ? referenceAt : referenceAt ? new Date(referenceAt) : new Date()
  if (Number.isNaN(reference.getTime())) return null

  const current = toComparableHhmmss(reference)
  let targetTotal = 0

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    const begin = row.timeBeginHhmmss
    const hourTarget = row.hourTarget
    if (typeof begin !== 'number' || !Number.isFinite(begin) || typeof hourTarget !== 'number') {
      continue
    }

    const nextBegin = rows[index + 1]?.timeBeginHhmmss
    const end =
      typeof row.timeEndHhmmss === 'number' && Number.isFinite(row.timeEndHhmmss)
        ? row.timeEndHhmmss
        : typeof nextBegin === 'number' && Number.isFinite(nextBegin)
          ? nextBegin
          : begin + 10_000

    if (current < begin) {
      break
    }

    if (isWithinHourSlot(current, begin, end)) {
      const elapsedMinutes = Math.min(60, elapsedMinutesInSlot(current, begin, end))
      targetTotal += Math.round(hourTarget * (elapsedMinutes / 60))
      break
    }

    targetTotal += hourTarget
  }

  return targetTotal
}

/**
 * C# {@code XMKBController.GetProOutByHourTarget} 的 HMI {@code TotalTarget}：
 * 已过小时按整小时目标累加；当前小时按 `(int)已过分钟 / 10` **向下取整**的十分钟数
 * （上限 5 个），再按 C# 整数运算 `HourTarget * 十分钟数 / 6` 折算；
 * 结果不得超过当日目标（日目标为 0 时同样封顶为 0）。
 * 与 {@link resolveProratedCumulativeHourTarget} 的精确分钟算法不同，不能混用。
 */
export function resolveHmiCumulativeHourTarget(
  rows: ReadonlyArray<{
    timeBeginHhmmss?: number
    timeEndHhmmss?: number
    hourTarget?: number
  }>,
  referenceAt?: string | Date,
  planQty?: number | null,
): number | null {
  if (rows.length === 0) return null
  const reference = referenceAt instanceof Date ? referenceAt : referenceAt ? new Date(referenceAt) : new Date()
  if (Number.isNaN(reference.getTime())) return null

  const current = toComparableHhmmss(reference)
  let itemIndex = -1
  for (let index = 0; index < rows.length; index += 1) {
    const begin = rows[index].timeBeginHhmmss
    if (typeof begin !== 'number' || !Number.isFinite(begin)) continue
    const end = rows[index].timeEndHhmmss
      ?? rows[index + 1]?.timeBeginHhmmss
      ?? begin + 10_000
    if (isWithinHourSlot(current, begin, end)) {
      itemIndex = index
      break
    }
  }
  if (itemIndex < 0) return 0

  let totalTarget = 0
  for (let index = 0; index < itemIndex; index += 1) {
    const hourTarget = rows[index].hourTarget
    // C# `totalTarget += (int)models[i].HourTarget`。
    if (typeof hourTarget === 'number' && Number.isFinite(hourTarget)) totalTarget += Math.trunc(hourTarget)
  }

  const row = rows[itemIndex]
  const begin = row.timeBeginHhmmss!
  const end = row.timeEndHhmmss
    ?? rows[itemIndex + 1]?.timeBeginHhmmss
    ?? begin + 10_000
  let overMinutes = (begin < end ? current - begin : 240_000 + current - begin) / 100
  if (overMinutes > 60) overMinutes -= 40
  // C# `((int)overMinutes) / 10`：先截断分钟再整数除法，不能向上取整。
  let overMinutesValue = Math.floor(overMinutes / 10)
  if (overMinutesValue >= 6) overMinutesValue = 5
  const hourTarget = typeof row.hourTarget === 'number' && Number.isFinite(row.hourTarget) ? row.hourTarget : 0
  // C# `((int)HourTarget) * overMinutesValue / 6` 全程为 int 运算。
  totalTarget += Math.trunc(Math.trunc(hourTarget) * overMinutesValue / 6)
  if (typeof planQty === 'number' && Number.isFinite(planQty) && totalTarget > planQty) {
    totalTarget = planQty
  }
  return totalTarget
}

/** KanBanDetail_D5.js uses each slot's standard-UPH target and GetProOutByHourD5.HourMinutes. */
export function resolveGeneralCumulativeHourTarget(
  rows: ReadonlyArray<{
    timeBeginHhmmss?: number
    timeEndHhmmss?: number
    hourTarget?: number
    generalHourMinutes?: number
  }>,
  referenceAt?: string | Date,
): number | null {
  if (rows.length === 0 || rows.some((row) => typeof row.hourTarget !== 'number' || !Number.isFinite(row.hourTarget))) return null
  if (rows.every((row) => typeof row.generalHourMinutes === 'number' && Number.isFinite(row.generalHourMinutes))) {
    return rows.reduce((total, row) => total + Math.round(row.hourTarget! * (row.generalHourMinutes! / 60)), 0)
  }
  const reference = referenceAt instanceof Date ? referenceAt : referenceAt ? new Date(referenceAt) : new Date()
  if (Number.isNaN(reference.getTime())) return null
  const current = toComparableHhmmss(reference)
  const currentIndex = rows.findIndex((row, index) => {
    const begin = row.timeBeginHhmmss
    const end = row.timeEndHhmmss ?? rows[index + 1]?.timeBeginHhmmss ?? (begin === undefined ? undefined : begin + 10_000)
    return typeof begin === 'number' && Number.isFinite(begin)
      && typeof end === 'number' && Number.isFinite(end) && isWithinHourSlot(current, begin, end)
  })
  if (currentIndex < 0) return 0
  let target = rows.slice(0, currentIndex).reduce((total, row) => total + row.hourTarget!, 0)
  const row = rows[currentIndex]!
  const begin = row.timeBeginHhmmss!
  const end = row.timeEndHhmmss ?? rows[currentIndex + 1]?.timeBeginHhmmss ?? begin + 10_000
  // Preserve the controller's HHmmss arithmetic and integer HourMinutes, including its
  // legacy midnight branch. Do not silently change the C# schedule definition here.
  let minutes = (begin < end ? current - begin : 240_000 + current - begin) / 100
  if (minutes > 60) minutes -= 40
  target += Math.round(row.hourTarget! * (Math.trunc(minutes) / 60))
  return target
}
