/**
 * KBN-17 车间发现（对齐 C# `/MainboardRepair/GetSegData` → `TBLSEG`⋈`TBLFACTORY`）。
 */

import {
  fetchReadyDashboardDirectoryResult,
  type DashboardDirectoryResult,
} from './dashboardDirectory'
import {
  markSmtRepairWorkOrderWorkshopDirectoryFailed,
  replaceDiscoveredSmtRepairWorkOrderWorkshops,
  type SmtRepairWorkOrderWorkshopOption,
} from './kbn17SmtRepairWorkOrderWorkshopCache'

const KBN17_ENDPOINT = '/v1/dashboards/SMT_REPAIR_WORK_ORDER'

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function normalizeWorkshopOption(value: unknown): SmtRepairWorkOrderWorkshopOption | null {
  const record = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
  if (!record) return null
  const segcode = text(record.segcode ?? record.segCode ?? record.SEGCODE)
  if (!segcode) return null
  const segDesc = text(record.segDesc ?? record.segdesc ?? record.SEGDESC)
  return { segcode, segDesc: segDesc || undefined }
}

export type SmtRepairWorkOrderWorkshopResult = {
  workshops: SmtRepairWorkOrderWorkshopOption[]
  state: 'FRESH' | 'STALE' | 'SYNCING' | null
}

export async function fetchSmtRepairWorkOrderWorkshops(
  factoryCode: string,
): Promise<SmtRepairWorkOrderWorkshopResult> {
  const code = text(factoryCode)
  if (!code) return { workshops: [], state: null }

  // Wait for a cold local directory instead of turning a 404/empty response into the previous
  // cached list. A 404 means the module/endpoint is not deployed, which must stay visible.
  let result: DashboardDirectoryResult<SmtRepairWorkOrderWorkshopOption>
  try {
    result = await fetchReadyDashboardDirectoryResult<SmtRepairWorkOrderWorkshopOption>(
      `${KBN17_ENDPOINT}/factories/${encodeURIComponent(code)}/workshops`,
    )
  } catch (error) {
    // Keep the last successful list only as explicitly stale data; never revive deleted
    // workshops as if they were a fresh complete directory.
    markSmtRepairWorkOrderWorkshopDirectoryFailed(code)
    throw error
  }
  const workshops = result.options
    .map(normalizeWorkshopOption)
    .filter((item): item is SmtRepairWorkOrderWorkshopOption => Boolean(item))

  return {
    workshops: replaceDiscoveredSmtRepairWorkOrderWorkshops(code, workshops),
    state: result.state,
  }
}

export type { SmtRepairWorkOrderWorkshopOption } from './kbn17SmtRepairWorkOrderWorkshopCache'
