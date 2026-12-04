/**
 * KBN-04 SMT 扣料快照映射。
 * 纯函数，不访问网络，禁止在失败时回填演示数据。
 */

import {
  resolveKbn04DisplayTrack,
} from './kbn04PortalFilters.ts'
import { DASHBOARD_SNAPSHOT_REFRESH_MS } from '@/config/dashboardRefresh'

export interface MaterialDeductionViewModel {
  sourceUpdatedAt?: string
  sourceUpdatedAtEstimated?: boolean
  manufacturingDept: string
  lineCode: string
  workOrderNo: string
  track: string
  reviewStationRange: string
  reviewNoticeContent: string
  warningMessages: MaterialDeductionWarningItem[]
  stopLineWarnings: MaterialDeductionWarningItem[]
  materialDeduction: Array<{
    station: string
    reelNo: string
    remainingCount: number | null
    nextReelCount: number | null
    remainingTime: number | null
    nextReelNo: string | null
    rowColor: string | null
    tone: MaterialDeductionTone
  }>
}

export type MaterialDeductionTone = 'critical' | 'warning' | 'neutral' | 'success'

export type MaterialDeductionWarningTone = 'critical' | 'warning'

export interface MaterialDeductionWarningItem {
  message: string
  tone: MaterialDeductionWarningTone
  category?: 'DATA' | 'WET_SENSITIVE'
}

const FURNACE_WARNING_MESSAGES = new Set([
  '请测试回流炉炉温',
  '已超22小时请测试回流炉炉温',
  '工程未及时确认炉温曲线表',
  '质量未及时确认炉温曲线表',
])
const RECHECK_WARNING_PREFIX = '以下站位料卷十分钟内未进行复核'

/** 用户指定展示顺序；只移动原条目，保留组内顺序、重复、原文与源色。 */
export function orderMaterialDeductionWarnings(
  warnings: MaterialDeductionWarningItem[],
  stopLineWarnings: MaterialDeductionWarningItem[] = [],
): MaterialDeductionWarningItem[] {
  const entries = [...warnings, ...stopLineWarnings]
  const hasRecheckNotice = entries.some((entry) => entry.category !== 'WET_SENSITIVE'
    && entry.message.trim().startsWith(RECHECK_WARNING_PREFIX))
  const groups: MaterialDeductionWarningItem[][] = Array.from({ length: 8 }, () => [])
  for (const entry of entries) {
    const message = entry.message.trim()
    let group = 6
    if (entry.category === 'WET_SENSITIVE') group = 7
    else if (message === '请测试回流炉炉温') group = 0
    else if (FURNACE_WARNING_MESSAGES.has(message)) group = 1
    else if (message.startsWith('待复核的站位')) group = 2
    else if (message.startsWith('上一次全检物料完成时间')) group = 3
    else if (message.startsWith(RECHECK_WARNING_PREFIX)) group = 4
    // 用户 SQL fh 的独立明细：machinecode,station,feedercode,reelno。
    // 有对应提示才组成明细块；不把带逗号的普通告警归入该块。
    else if (hasRecheckNotice && /^[\w.-]+,[\w.-]+,[^,\r\n]*,[\w./-]+$/.test(message)) group = 5
    groups[group].push(entry)
  }
  return groups.flat()
}

export type MappingResult<T> =
  | { ok: true; data: T }
  | { ok: false; message: string }

type RecordValue = Record<string, unknown>

const PAGE_DEMO_MARKERS = ['105THZ3L26510001ZB', '101178259200150581', '101178258580F0100068']

export const KBN04_SNAPSHOT_REFRESH_MS = DASHBOARD_SNAPSHOT_REFRESH_MS

/**
 * SMT 扣料看板数据时效阈值：2 分钟。
 *
 * 扣料数据直接对应现场物料消耗，超过 2 分钟未更新时立即补发一次快照请求，
 * 比其它看板的默认 4 分钟更早触发后端回源。
 */
export const KBN04_SNAPSHOT_SLA_MS = 2 * 60_000

export function containsDemoFallback(value: unknown): boolean {
  const serialized = JSON.stringify(value ?? '')
  return PAGE_DEMO_MARKERS.some((marker) => serialized.includes(marker))
}

export function formatNextReelNo(nextReelNo: string | null | undefined): string {
  const value = String(nextReelNo ?? '').trim()
  return value ? value : '-'
}

export function formatMetric(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '-'
}

export function rowColorTone(
  rowColor: string | null | undefined,
  remainingTime?: number | null,
): MaterialDeductionTone {
  const time = remainingTime
  if (typeof time === 'number' && Number.isFinite(time)) {
    // 剩余时间是扣料区颜色的唯一阈值口径；负数表示已过期，沿用最紧急的红色。
    if (time <= 15) return 'critical'
    if (time <= 30) return 'warning'
    if (time <= 60) return 'neutral'
    return 'success'
  }

  const key = String(rowColor ?? '').trim().toLowerCase()
  if (key === 'red') return 'critical'
  if (key === 'yellow') return 'warning'
  if (key === 'limegreen') return 'success'
  return 'neutral'
}

export function isStencilCriticalWarning(message: string): boolean {
  const text = String(message ?? '').trim()
  if (!text.includes('钢网')) return false
  if (/钢网编码\[[^\]]+\]/.test(text)) return true
  return text.includes('钢网需要清洗')
    || text.includes('钢网已报废')
    || text.includes('钢网使用次数预警')
}

export function resolveWarningMessageTone(
  message: string,
  level?: unknown,
  { stopLine = false }: { stopLine?: boolean } = {},
): MaterialDeductionWarningTone {
  const text = String(message ?? '').trim()
  if (!text) return 'warning'
  if (stopLine) return 'critical'
  const normalizedLevel = String(level ?? '').trim().toUpperCase()
  if (normalizedLevel === 'RED') return 'critical'
  if (normalizedLevel === 'YELLOW') return 'warning'
  if (isStencilCriticalWarning(text)) return 'critical'
  if (/停线|暂停线体|暂停工单投入|湿敏超时/.test(text)) return 'critical'
  return 'warning'
}

export function shouldEnforceSnapshotSla(estimated?: boolean): boolean {
  return estimated !== true
}

export function mapMaterialDeduction(
  raw: unknown,
  query: Record<string, unknown> = {},
  route?: Record<string, unknown>,
  resolvedRouteId = '',
): MappingResult<MaterialDeductionViewModel> {
  const root = unwrapSnapshot(raw)
  const value = extractMaterialDeduction(root)
  if (!value) {
    return { ok: false, message: 'SMT_MATERIAL_DEDUCTION 快照缺少 components.materialDeduction' }
  }
  if (!Array.isArray(value.items) || !Array.isArray(value.warningMessages)) {
    return { ok: false, message: 'SMT_MATERIAL_DEDUCTION 快照缺少 components.materialDeduction.items/warningMessages' }
  }
  const items = asArray(value.items)
  const warningMessages = warningEntries(value.warningMessages)
  const stopLineWarnings = warningEntries(value.stopLineWarnings, { stopLine: true })
  const firstItem = items[0] ?? {}
  const trackLabel = resolveKbn04DisplayTrack({
    snapshotTrack: firstText(value, 'track'),
    route,
    resolvedRouteId: resolvedRouteId || firstText(query, 'routeId'),
    query,
  })
  return {
    ok: true,
    data: {
      sourceUpdatedAt: sourceUpdatedAt(root, value),
      sourceUpdatedAtEstimated: estimatedFlag(root) || estimatedFlag(value),
      manufacturingDept: firstText(value, 'manufacturingDept', 'departmentName', 'department', 'bigsscode')
        || firstText(root, 'manufacturingDept', 'departmentName', 'department', 'bigsscode')
        || firstText(query, 'department', 'bigsscode', 'accountSet')
        || firstText(query, 'base', 'factory', 'factoryCode'),
      lineCode: firstText(firstItem, 'sscode') || firstText(query, 'line', 'lineCode', 'sscode'),
      workOrderNo: firstText(value, 'moCode', 'workOrderNo'),
      track: trackLabel,
      reviewStationRange: firstText(value, 'reviewStationRange'),
      reviewNoticeContent: warningMessages[0]?.message || '',
      warningMessages,
      stopLineWarnings,
      materialDeduction: items.map((row) => {
        const rowColor = firstText(row, 'rowColor') || null
        const remainingTime = firstNumber(row, 'timeRemaining', 'remainingTime')
        return {
          station: firstText(row, 'machinestationcode', 'machineStationCode', 'station'),
          reelNo: firstText(row, 'reelno', 'reelNo'),
          remainingCount: firstNumber(row, 'reelnoLeftCount', 'reelNoLeftCount'),
          nextReelCount: firstNumber(row, 'nextReelnoCount', 'nextReelCount'),
          remainingTime,
          nextReelNo: firstText(row, 'nextreelno', 'nextReelNo') || null,
          rowColor,
          tone: rowColorTone(rowColor, remainingTime),
        }
      }),
    },
  }
}

function asRecord(value: unknown): RecordValue {
  return value && typeof value === 'object' ? (value as RecordValue) : {}
}

function asArray(value: unknown): RecordValue[] {
  return Array.isArray(value) ? value.filter((item): item is RecordValue => Boolean(item && typeof item === 'object')) : []
}

function warningEntries(
  value: unknown,
  options: { stopLine?: boolean } = {},
): MaterialDeductionWarningItem[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (typeof item === 'string' || typeof item === 'number') {
      const message = String(item).trim()
      return message
        ? [{ message, tone: resolveWarningMessageTone(message, undefined, options) }]
        : []
    }
    if (!item || typeof item !== 'object') return []
    const record = item as RecordValue
    const message = text(record.message).trim()
    if (!message) return []
    return [{
      message,
      tone: resolveWarningMessageTone(message, record.level, options),
      ...(record.category === 'WET_SENSITIVE' || record.category === 'DATA'
        ? { category: record.category } : {}),
    }]
  })
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

function number(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return null
}

function firstNumber(record: RecordValue, ...keys: string[]): number | null {
  for (const key of keys) {
    const value = number(record[key])
    if (value !== null) return value
  }
  return null
}

function firstText(record: RecordValue, ...keys: string[]): string {
  for (const key of keys) {
    const value = text(record[key]).trim()
    if (value) return value
  }
  return ''
}

function unwrapSnapshot(value: unknown): RecordValue {
  const root = asRecord(value)
  const payload = asRecord(root.payload)
  if (Object.keys(payload).length > 0) return payload
  const nested = asRecord(root.data)
  if (Object.keys(asRecord(nested.components)).length > 0 || Array.isArray(nested.items)) {
    return nested
  }
  return root
}

function extractMaterialDeduction(root: RecordValue): RecordValue | null {
  const components = asRecord(root.components)
  if (!Object.prototype.hasOwnProperty.call(components, 'materialDeduction')) {
    return null
  }
  return asRecord(components.materialDeduction)
}

function sourceUpdatedAt(root: RecordValue, value: RecordValue): string | undefined {
  const candidate = firstText(root, 'sourceUpdatedAt', 'generatedAt') || firstText(value, 'sourceUpdatedAt')
  return candidate || undefined
}

function estimatedFlag(record: RecordValue): boolean {
  const value = record.sourceUpdatedAtEstimated
  return value === true || value === 'true'
}
