import axios from 'axios'
import { httpClient } from '@/utils/request'
import { encodeRouteId } from '@/api/routeIdPath'
import { DASHBOARD_HTTP_TIMEOUT_MS } from '@/config/dashboardRefresh'
import type { Kbn01EsdStatus } from '@/types/kbn01'

const KBN01_API_PREFIX = '/v1/kbn01'

export interface Kbn01EsdReadResult {
  status: number
  data: Kbn01EsdStatus | null
  etag?: string
  notModified?: boolean
  error?: string
}

/**
 * Independent ESD read endpoint (C# `XMKB/GetESDData` separation).
 *
 * The endpoint has its own server-side cache/refresh cadence; this client does not wait for the
 * board snapshot's progressive/complete publication.
 */
export async function fetchKbn01Esd(
  routeId: string,
  date: string,
  options: { signal?: AbortSignal; etag?: string } = {},
): Promise<Kbn01EsdReadResult> {
  const id = routeId.trim()
  if (!id) return { status: 0, data: null, error: 'MISSING_ROUTE' }
  try {
    const response = await httpClient.get(
      `${KBN01_API_PREFIX}/routes/${encodeRouteId(id)}/esd`,
      {
        signal: options.signal,
        timeout: DASHBOARD_HTTP_TIMEOUT_MS,
        params: date ? { date } : undefined,
        headers: {
          'Cache-Control': 'no-cache',
          ...(options.etag ? { 'If-None-Match': options.etag } : {}),
        },
        validateStatus: (status) => status === 200 || status === 304,
      },
    )
    const headers = response.headers as unknown as { get?: unknown; [key: string]: unknown }
    const rawEtag = typeof headers.get === 'function'
      ? (headers.get as (name: string) => unknown)('etag')
      : headers.etag ?? headers.ETag
    const etag = typeof rawEtag === 'string' ? rawEtag : options.etag
    if (response.status === 304) {
      return { status: 304, data: null, etag, notModified: true }
    }
    return { status: response.status, data: response.data as Kbn01EsdStatus, etag }
  } catch (error: unknown) {
    if (axios.isAxiosError(error)) {
      return { status: error.response?.status ?? 0, data: null, error: error.message }
    }
    return { status: 0, data: null, error: error instanceof Error ? error.message : 'ESD_LOAD_FAILED' }
  }
}
