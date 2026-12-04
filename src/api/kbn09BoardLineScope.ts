import { ref } from 'vue'
import { getAuthCacheNamespace } from '@/security/authCacheSession'
import type { DashboardFilterOptions } from '@/types/filterOptions'

/**
 * 设备保养看板当前页签（日/周/月季年）**实际显示**的线体，供 Portal 的「线体」筛选对齐。
 *
 * 背景（用户 2026-10-26 裁定）：线体下拉必须与当前看板一致——日页签只列日点检线体，
 * 切到周/月季年时联动刷新。制造部全量目录（日/周/月季年并集）仍作为看板加载前的兜底，
 * 看板数据到达后以本 scope 为准。
 */
export type EquipmentMaintenanceBoardLineScope = {
  namespace: string
  base: string
  department: string
  dateType: string
  lines: string[]
}

export const equipmentMaintenanceBoardLineScope = ref<EquipmentMaintenanceBoardLineScope | null>(null)

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function sameStringSequence(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

/** 看板发布当前页签线体；同一 scope 重复发布时不更新引用，避免筛选项无谓重算。 */
export function publishEquipmentMaintenanceBoardLineScope(input: {
  base?: unknown
  department?: unknown
  dateType?: unknown
  lines: readonly unknown[]
}): void {
  const base = text(input.base)
  const department = text(input.department)
  const dateType = text(input.dateType)
  const lines = [...new Set(input.lines.map(text).filter(Boolean))]
  const current = equipmentMaintenanceBoardLineScope.value
  const namespace = getAuthCacheNamespace()
  if (
    current
    && current.namespace === namespace
    && current.base === base
    && current.department === department
    && current.dateType === dateType
    && sameStringSequence(current.lines, lines)
  ) return
  equipmentMaintenanceBoardLineScope.value = { namespace, base, department, dateType, lines }
}

export function clearEquipmentMaintenanceBoardLineScope(namespace = getAuthCacheNamespace()): void {
  const current = equipmentMaintenanceBoardLineScope.value
  if (!current || current.namespace !== namespace) return
  equipmentMaintenanceBoardLineScope.value = null
}

/**
 * 匹配当前筛选范围（基地/制造部）的看板线体 scope。
 * 只认完全一致的基地/制造部，避免上一账套/制造部的线体串档。
 */
export function equipmentMaintenanceBoardLineScopeFor(
  values: { base?: unknown; department?: unknown },
  namespace = getAuthCacheNamespace(),
): EquipmentMaintenanceBoardLineScope | null {
  const scope = equipmentMaintenanceBoardLineScope.value
  if (!scope || scope.namespace !== namespace) return null
  if (scope.base !== text(values.base)) return null
  if (scope.department !== text(values.department)) return null
  return scope
}

/** 线体选项以看板当前页签为准；没有匹配 scope 时沿用目录（看板加载前的兜底）。 */
export function withEquipmentMaintenanceBoardLineOptions(
  options: DashboardFilterOptions,
  values: { base?: unknown; department?: unknown },
): DashboardFilterOptions {
  const scope = equipmentMaintenanceBoardLineScopeFor(values)
  return scope ? { ...options, line: scope.lines } : options
}

/** 选中线体不在当前页签时清掉该值，避免下拉显示一个不存在的选项。 */
export function pruneEquipmentMaintenanceBoardLineValue(
  values: Record<string, string>,
): Record<string, string> {
  const scope = equipmentMaintenanceBoardLineScopeFor(values)
  if (!scope) return values
  const raw = (values.line || '').trim()
  if (!raw) return values
  const allowed = new Set(scope.lines)
  const parts = raw.split(',').map((value) => value.trim()).filter(Boolean)
  const kept = parts.filter((value) => allowed.has(value))
  return kept.length === parts.length ? values : { ...values, line: kept.join(',') }
}
