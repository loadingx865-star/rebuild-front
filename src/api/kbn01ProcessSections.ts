import type { Kbn01RouteOption } from '@/types/kbn01'

/** User's MES_DB.TBLSS.PROCESSSECTION SQL; unknown/null codes have no section. */
export const KBN01_PROCESS_SECTION_NAMES: Readonly<Record<string, string>> = {
  '0': '贴片',
  '1': '板测',
  '2': '预组',
  '3': '组装',
  '4': '二检',
  '5': '老化',
  '6': '包装',
  '7': '入库',
}

/** Existing snapshot/layout keys remain the same; only filter names come from the SQL. */
export function legacyKbn01ProcessSection(section: string): string {
  const value = section.trim()
  return ({ 贴片: 'SMT', 板测: 'TEST', 预组: '预组段', 二检: '二测' } as Record<string, string>)[value] || value
}

export function sameKbn01ProcessSection(left: string | null, right: string): boolean {
  return left !== null && legacyKbn01ProcessSection(left) === legacyKbn01ProcessSection(right)
}

export function readKbn01ProcessSection(route: Kbn01RouteOption): string | null {
  const code = String(route.processSectionCode ?? '').trim()
  return KBN01_PROCESS_SECTION_NAMES[code] || null
}
