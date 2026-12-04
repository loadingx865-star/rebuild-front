import type { AxiosRequestConfig } from 'axios'
import { request, isWarmingEnvelope } from './http'
import { normalizeSnapshotRetryAfterMs } from '@/utils/dashboardSnapshotRetry'
import { getAuthCacheNamespace } from '@/security/authCacheSession'

const SYNCING_WARMING_BUDGET_MS = 15_000
const WARMING_RETRY_CAP_MS = 8_000

function assertFilterRequestActive(signal: AxiosRequestConfig['signal'], namespace: string): void {
  if (signal?.aborted || getAuthCacheNamespace() !== namespace) {
    throw Object.assign(new Error('筛选请求已取消'), { code: 'LOAD_CANCELLED' })
  }
}

async function waitForFilterRetry(delay: number, config: AxiosRequestConfig, namespace: string): Promise<void> {
  assertFilterRequestActive(config.signal, namespace)
  await new Promise<void>((resolve, reject) => {
    const finish = () => {
      config.signal?.removeEventListener?.('abort', cancel)
      resolve()
    }
    const timer = window.setTimeout(finish, delay)
    const cancel = () => {
      window.clearTimeout(timer)
      config.signal?.removeEventListener?.('abort', cancel)
      reject(Object.assign(new Error('筛选请求已取消'), { code: 'LOAD_CANCELLED' }))
    }
    config.signal?.addEventListener?.('abort', cancel, { once: true })
    if (config.signal?.aborted) cancel()
  })
  assertFilterRequestActive(config.signal, namespace)
}

/**
 * 筛选项列表接口：后端已迁移为 200 + `X-Kanban-Filter-State`（空列表表示 SYNCING），
 * 不再返回 202 预热。202 仅作为未升级后端的错误处理，不再重试。
 */
export async function requestFilterOptionList<T>(
  config: AxiosRequestConfig,
  fallbackMessage: string,
): Promise<T[]> {
  const namespace = getAuthCacheNamespace()
  assertFilterRequestActive(config.signal, namespace)
  const response = await request<T[]>(config)
  assertFilterRequestActive(config.signal, namespace)
  if (isWarmingEnvelope(response)) {
    throw new Error('数据准备中，请稍后重试')
  }
  if (!response.success || !Array.isArray(response.data)) {
    throw new Error(response.message || fallbackMessage)
  }
  return response.data
}

/**
 * Interactive directory read: wait briefly for a cold SYNCING scope instead of returning an
 * empty list that looks like "no matching rows". FRESH empty remains a stable empty result.
 */
export async function requestFilterOptionListReady<T>(
  config: AxiosRequestConfig,
  fallbackMessage: string,
): Promise<T[]> {
  const namespace = getAuthCacheNamespace()
  const startedAt = Date.now()
  for (;;) {
    assertFilterRequestActive(config.signal, namespace)
    const response = await request<T[]>(config)
    assertFilterRequestActive(config.signal, namespace)
    if (isWarmingEnvelope(response)) {
      throw new Error('数据准备中，请稍后重试')
    }
    if (!response.success || !Array.isArray(response.data)) {
      throw new Error(response.message || fallbackMessage)
    }
    if (response.filterState !== 'SYNCING' || response.data.length > 0) return response.data
    const remaining = SYNCING_WARMING_BUDGET_MS - (Date.now() - startedAt)
    if (remaining <= 0) {
      throw Object.assign(new Error('数据准备中，请稍后重试'), {
        code: 'DATA_WARMING_UP',
        state: 'SYNCING',
      })
    }
    const retryAfter = normalizeSnapshotRetryAfterMs(response, undefined) ?? 2000
    const delay = Math.min(Math.max(retryAfter, 1000), WARMING_RETRY_CAP_MS, remaining)
    await waitForFilterRetry(delay, config, namespace)
  }
}
