import type { Kbn01Snapshot, Kbn01WorkOrderSnapshot } from '@/types/kbn01'

/**
 * KBN-01 线体看板「项目」筛选候选。
 *
 * C# `KanBanD5` 没有项目选择器：A2「机型（即为项目）」直接取当班工单的
 * 客户项目名/通用机型。新门户仍保留可选的「项目」覆盖项（留空即用快照项目），
 * 因此候选只能来自当前线体快照的同一张工单，不跨工单、不跨项目域臆造。
 *
 * 通用候选与看板机型共用顺序：客户维护机型 → 非空通用机型 → 旧 API 产品别名 → 已解析项目码。
 * HMI 保留既有候选；去重按不区分大小写，保留首次出现的展示形式。
 */
export function readKbn01SnapshotProjectOptions(
  snapshot: Kbn01Snapshot | null | undefined,
  lineBoardVariant: 'GENERAL' | 'HMI' = 'HMI',
): string[] {
  if (!snapshot) return []
  return kbn01ProjectOptionsFromWorkOrder(
    snapshot.components?.workOrderSnapshot ?? snapshot.workOrderSnapshot,
    lineBoardVariant,
  )
}

export function kbn01ProjectOptionsFromWorkOrder(
  workOrder: Kbn01WorkOrderSnapshot | null | undefined,
  lineBoardVariant: 'GENERAL' | 'HMI' = 'HMI',
): string[] {
  if (!workOrder) return []
  if (lineBoardVariant === 'GENERAL') {
    const legacyAlias = typeof workOrder.generalModelName !== 'string'
      && typeof workOrder.productConfig === 'string'
      ? workOrder.productConfig.split(',')[0]
      : ''
    return uniqueProjectNames([
      workOrder.customerProjectName,
      workOrder.generalModelName,
      legacyAlias,
      workOrder.projectCode,
    ])
  }
  return uniqueProjectNames([
    workOrder.customerProjectName,
    workOrder.generalModelName,
    workOrder.projectCode,
    workOrder.longcheerModel,
  ])
}

function uniqueProjectNames(values: ReadonlyArray<unknown>): string[] {
  const seen = new Set<string>()
  const options: string[] = []
  for (const value of values) {
    const text = typeof value === 'string' ? value.trim() : ''
    if (!text) continue
    const key = text.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    options.push(text)
  }
  return options
}
