import { fetchDashboardDirectory } from './dashboardDirectory'
import axios from 'axios'
import { httpClient } from './http'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'
import { normalizeSnapshotRetryAfterMs, waitForBrowserSafeTimeout } from '@/utils/dashboardSnapshotRetry'
import { formatUserFacingFilterError } from '@/utils/userFacingError'

export type WorkOrderWipSegmentOption = {
  segCode: string
  segName: string
}

/** Published TBLSEG directory (ISSHOWINKANBAN=1), independent of full work-order snapshots. */
export async function fetchWorkOrderWipSegments(routeId: string): Promise<WorkOrderWipSegmentOption[]> {
  const trimmed = routeId.trim()
  if (!trimmed) return []
  const segments = await fetchDashboardDirectory<WorkOrderWipSegmentOption>(
    `/v1/dashboards/WORK_ORDER_WIP_GENERAL/routes/${encodeURIComponent(trimmed)}/segments`,
  )
  return segments.filter((item) => item.segCode?.trim() || item.segName?.trim())
}

type SegmentLoadError = Error & { code: string; status: number; retryAfterMs?: number }

function segmentLoadError(payload: unknown, status: number, headers?: unknown): SegmentLoadError {
  const data = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {}
  return Object.assign(new Error(String(data.message || '筛选选项加载失败')), {
    code: typeof data.code === 'string' ? data.code : status === 202 ? 'DATA_WARMING_UP' : 'REQUEST_FAILED',
    status,
    retryAfterMs: normalizeSnapshotRetryAfterMs(payload, headers),
  })
}

export function workOrderSegmentErrorHint(error: unknown): string {
  const data = error as Partial<SegmentLoadError> | null
  if (data?.status === 202 || data?.code === 'DATA_WARMING_UP') return '数据准备中，请稍后重试'
  return formatUserFacingFilterError({
    source: 'kbn02-segments',
    status: data?.status ?? 0,
    detail: error instanceof Error ? error.message : String(error ?? ''),
  })
}

/** Portal's selected directory has its own cancellable lifetime; other consumers keep their shared directory cache. */
export async function fetchWorkOrderWipSegmentsWithRetry(
  routeId: string,
  options: { signal?: AbortSignal; maxElapsedMs?: number } = {},
): Promise<WorkOrderWipSegmentOption[]> {
  const trimmed = routeId.trim()
  if (!trimmed) return []
  const namespace = getAuthCacheNamespace()
  const controller = new AbortController()
  const budget = options.maxElapsedMs ?? 5 * 60_000
  let expired = false
  let lastWarming: SegmentLoadError | undefined
  const cancelled = () => Object.assign(new Error('请求已取消'), { code: 'LOAD_CANCELLED', status: 0 })
  const assertCurrent = (): void => {
    if (options.signal?.aborted || getAuthCacheNamespace() !== namespace) throw cancelled()
    if (expired) throw lastWarming ?? segmentLoadError({ message: '筛选目录加载超时' }, -1)
    if (controller.signal.aborted) throw cancelled()
  }
  const abort = () => controller.abort()
  options.signal?.addEventListener('abort', abort, { once: true })
  const removeSessionListener = onAuthCacheSessionChange(abort)
  const timer = globalThis.setTimeout(() => { expired = true; controller.abort() }, Math.max(0, budget))
  try {
    while (true) {
      assertCurrent()
      try {
        const response = await httpClient.get(
          `/v1/dashboards/WORK_ORDER_WIP_GENERAL/routes/${encodeURIComponent(trimmed)}/segments`,
          { signal: controller.signal },
        )
        assertCurrent()
        const payload: unknown = response.data
        const envelope = payload && typeof payload === 'object' && !Array.isArray(payload)
          ? payload as Record<string, unknown> : null
        const data = envelope ? envelope.data : payload
        if (response.status === 202 || (envelope?.code != null && ![0, 200, '0', '200'].includes(envelope.code as string | number))) {
          throw segmentLoadError(payload, response.status, response.headers)
        }
        if (!Array.isArray(data)) throw segmentLoadError({ message: '筛选接口返回无效目录' }, response.status)
        return (data as WorkOrderWipSegmentOption[]).filter((item) => item.segCode?.trim() || item.segName?.trim())
      } catch (error) {
        assertCurrent()
        const failure = axios.isAxiosError(error)
          ? segmentLoadError(error.response?.data, error.response?.status ?? -1, error.response?.headers)
          : error as SegmentLoadError
        if (failure.status !== 202 && failure.code !== 'DATA_WARMING_UP') throw failure
        lastWarming = failure
        await waitForBrowserSafeTimeout(Math.max(2_000, failure.retryAfterMs ?? 0), controller.signal)
        assertCurrent()
      }
    }
  } finally {
    globalThis.clearTimeout(timer)
    options.signal?.removeEventListener('abort', abort)
    removeSessionListener()
  }
}
