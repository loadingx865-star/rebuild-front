/**
 * KBN-16 车间发现（对齐 C# `/MainboardRepair/GetSegData` → `TBLSEG`⋈`TBLFACTORY`）。
 */

import { fetchReadyDashboardDirectory as fetchDashboardDirectory } from './dashboardDirectory'
import {
  markMainboardRepairWorkshopDirectoryFailed,
  replaceDiscoveredMainboardRepairWorkshops,
  type MainboardRepairWorkshopOption,
} from './kbn16MainboardRepairWorkshopCache'

const KBN16_ENDPOINT = '/v1/dashboards/SMT_MAINBOARD_REPAIR'

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function normalizeWorkshopOption(value: unknown): MainboardRepairWorkshopOption | null {
  const record = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
  if (!record) return null
  const segcode = text(record.segcode ?? record.segCode ?? record.SEGCODE)
  if (!segcode) return null
  const segDesc = text(record.segDesc ?? record.segdesc ?? record.SEGDESC)
  return { segcode, segDesc: segDesc || undefined }
}

export async function fetchMainboardRepairWorkshops(
  factoryCode: string,
): Promise<MainboardRepairWorkshopOption[]> {
  const code = text(factoryCode)
  if (!code) return []

  // A 404/empty authoritative response is a deployment/authorization state, not a reason to
  // resurrect the previous cached workshops.
  let data: MainboardRepairWorkshopOption[]
  try {
    data = await fetchDashboardDirectory<MainboardRepairWorkshopOption>(
      `${KBN16_ENDPOINT}/factories/${encodeURIComponent(code)}/workshops`,
    )
  } catch (error) {
    markMainboardRepairWorkshopDirectoryFailed(code)
    throw error
  }
  const workshops = data.map(normalizeWorkshopOption)
    .filter((item): item is MainboardRepairWorkshopOption => Boolean(item))

  return replaceDiscoveredMainboardRepairWorkshops(code, workshops)
}

export type { MainboardRepairWorkshopOption } from './kbn16MainboardRepairWorkshopCache'
