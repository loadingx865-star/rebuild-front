/**
 * 工段 segcode → 中文展示名（Oracle segDesc 缺失时的共享回退表）。
 * 供 KBN-01 / KBN-12 等 Portal 级联复用，避免重复维护。
 */

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function normalized(value: unknown): string {
  return text(value).toLowerCase()
}

/** Oracle segDesc 缺失时的常见工段中文名（与后端探针/实库一致）。 */
export const SMT_SEGCODE_FALLBACK_LABELS: Record<string, string> = {
  smt2: '2号楼四楼（贴片）',
  fa2: '二期二楼组装车间',
  fa: '制造一厂组装车间',
  '1q1f': '三期一楼SMT车间',
}

export function resolveWorkshopDesc(segcode: string, segDesc: string): string {
  const code = text(segcode)
  const rawDesc = text(segDesc)
  const desc = rawDesc && normalized(rawDesc) !== normalized(code) ? rawDesc : ''
  if (desc) return desc
  return SMT_SEGCODE_FALLBACK_LABELS[normalized(code)] || code
}
