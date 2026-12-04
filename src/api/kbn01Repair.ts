import { httpClient } from './http'
import { encodeRouteId } from './routeIdPath'
import type { Kbn01RepairControl } from '@/types/kbn01'

interface Kbn01RepairEnvelope {
  status?: string
  repairControl?: Kbn01RepairControl
}

/**
 * 读取 NC_XM 的车间级维修表 overlay。
 *
 * 主快照（KBN-01 snapshot）在 `repairControl.repairDeferred === true` 时只下发空表并标记
 * 待补；维修员明细由独立的车间 overlay 发布。202 PENDING 表示后台尚未发布，按空表处理，
 * 下一个轮询周期再取，不触发任何刷新或报错。
 */
export async function fetchKbn01RepairControl(
  routeId: string,
  options: { signal?: AbortSignal } = {},
): Promise<Kbn01RepairControl | null> {
  try {
    const response = await httpClient.get<Kbn01RepairEnvelope>(
      `/v1/kbn01/routes/${encodeRouteId(routeId)}/repair`,
      {
        signal: options.signal,
        headers: { Accept: 'application/json' },
      },
    )
    if (response.status !== 200) return null
    return response.data?.repairControl ?? null
  } catch {
    // A deferred/repair-table miss must never fail the line board itself.
    return null
  }
}
