/**
 * HTTP 请求封装
 * 
 * 职责：统一封装 axios 请求，提供标准化的响应结构
 * 协作约定：所有接口请求必须通过此模块导出的 request 函数
 * 
 * 环境变量：
 * - VITE_API_BASE_URL: HTTP 接口基础地址，默认值 /api
 * 
 * @module utils/request
 */

import axios, {
  AxiosError,
  AxiosHeaders,
  type AxiosInstance,
  type AxiosRequestConfig,
  type AxiosResponse,
} from 'axios'
import { pinia } from '@/store'
import { getAuthSnapshotFromStorage, useAuthStore } from '@/store/auth'
import { isMockDataSource } from '@/api/mock/mode'
import { mockAdapter } from '@/api/mock/adapter'
import { buildScopeHeader, getActiveScope, isScopeSelected } from '@/security/scope'
import { DASHBOARD_HTTP_TIMEOUT_MS } from '@/config/dashboardRefresh'
import { acquireRequestSlot } from '@/utils/requestScheduler'
import { recordRequestMetric } from '@/utils/requestDiagnostics'
import {
  readFilterSyncStatus,
  recordFilterSyncStatus,
  type KanbanFilterState,
} from '@/api/filterSyncStatus'
import { getAuthCacheNamespace } from '@/security/authCacheSession'

/**
 * 统一响应结构
 * 
 * 所有接口返回此格式的数据，便于统一处理
 */
export interface HttpResponse<T = unknown> {
  /** 请求是否成功 */
  success: boolean
  /** 状态码 */
  code: number
  /** 消息 */
  message: string
  /** 数据 */
  data: T | null
  /** 请求ID（后端透传） */
  requestId?: string
  /** 时间戳（后端透传） */
  timestamp?: string
  /** 后端 ApiError.code（例如 ACCESS_DENIED）。 */
  errorCode?: string
  traceId?: string
  retryAfterMillis?: number | null
  /** 响应 ETag（若后端返回）；密码等带版本资源的写入需要原样回传。 */
  etag?: string
  /** 本地筛选目录同步状态（X-Kanban-Filter-State）。 */
  filterState?: KanbanFilterState
  /** 该 scope 上次同步完成时间（X-Kanban-Filter-Synced-At）。 */
  filterSyncedAt?: string | null
}

/**
 * 后端响应结构（原始格式）
 * 参考: POST /api/v1/auth/token 等接口的统一包裹格式
 */
interface BackendResponse<T> {
  code?: number | string
  message?: string
  msg?: string
  data?: T
  requestId?: string
  timestamp?: string
  traceId?: string
  retryAfterMillis?: number | null
  /** 本地筛选目录同步状态（X-Kanban-Filter-State）。 */
  filterState?: KanbanFilterState
  /** 该 scope 上次同步完成时间（X-Kanban-Filter-Synced-At）。 */
  filterSyncedAt?: string | null
}

/** API 基础地址，从环境变量读取 */
const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '/api'

/** 登录、登出等轻量接口默认超时（毫秒） */
const DEFAULT_HTTP_TIMEOUT_MS = 10_000

function usesDashboardDataTimeout(url: string): boolean {
  const path = url.split('?')[0] ?? ''
  return path.includes('/v1/dashboards/') || path.startsWith('/v1/kbn01/')
}

/**
 * Axios 1.x 在请求拦截器中通常传入 AxiosHeaders。直接给对象属性赋值
 * 不一定会进入最终序列化的请求头，因此统一通过 set 写入。
 */
function setRequestHeader(
  headers: NonNullable<AxiosRequestConfig['headers']>,
  name: string,
  value: string,
): void {
  if (headers instanceof AxiosHeaders) {
    headers.set(name, value)
    return
  }

  const headerRecord = headers as Record<string, string>
  headerRecord[name] = value
}

/**
 * Axios 实例
 * 
 * 配置：
 * - baseURL: 基础地址
 * - timeout: 轻量接口 10 秒；看板 routes/snapshot 在拦截器中延长至 120 秒
 * - headers: 默认请求头
 */
export const httpClient: AxiosInstance = axios.create({
  baseURL: BASE_URL,
  timeout: DEFAULT_HTTP_TIMEOUT_MS,
  headers: {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  },
  // 仅 `VITE_DATA_SOURCE=mock` 时挂载；默认走 axios 内置 adapter，真实链路不变。
  ...(isMockDataSource() ? { adapter: mockAdapter } : {}),
})

function getRequestAuthorizationToken(error: AxiosError): string | null {
  const headers = error.config?.headers as {
    get?: (name: string) => unknown
    Authorization?: unknown
    authorization?: unknown
  } | undefined
  const value = typeof headers?.get === 'function'
    ? headers.get('Authorization')
    : headers?.Authorization ?? headers?.authorization
  if (typeof value !== 'string') return null
  const match = value.match(/^Bearer\s+(.+)$/i)
  return match?.[1] ?? null
}

function isLogoutRequest(error: AxiosError): boolean {
  return /\/auth\/logout(?:\?|$)/.test(error.config?.url ?? '')
}

/**
 * Recover only the session that actually authenticated the failed request.
 * This also runs for callers that use httpClient directly (for example the
 * ETag-aware KBN-01D snapshot API), not only the request() wrapper.
 */
function recoverSessionIfUnauthorized(error: AxiosError): void {
  if (error.response?.status !== 401) return
  if (isLogoutRequest(error)) return

  const requestToken = getRequestAuthorizationToken(error)
  const currentToken = getAuthSnapshotFromStorage().token
  if (!requestToken || !currentToken || requestToken !== currentToken) return

  const authStore = useAuthStore(pinia)
  authStore.initialize()
  if (authStore.token !== requestToken) return

  const backendData = error.response?.data as BackendResponse<unknown> | undefined
  authStore.handleSessionExpired(
    backendData?.message ?? backendData?.msg ?? '登录状态已失效，请重新登录',
    401,
    typeof backendData?.code === 'string' ? backendData.code : undefined,
  )
}

/**
 * 请求拦截器
 * 
 * 为所有请求添加 XMLHttpRequest 标识
 */
/**
 * Auth cache namespace captured when each request starts. A response that arrives after the
 * user switched accounts belongs to the previous session and must not publish filter state
 * into the new session's scoped map.
 */
const requestCacheNamespaces = new WeakMap<object, string>()
/** Release callbacks for the dashboard-data concurrency gate, keyed by axios config. */
const requestSchedulerReleases = new WeakMap<object, () => void>()

function releaseRequestSlot(config: unknown): void {
  if (!config || typeof config !== 'object') return
  const release = requestSchedulerReleases.get(config)
  requestSchedulerReleases.delete(config)
  release?.()
}

function toAbortSignal(value: unknown): AbortSignal | undefined {
  if (!value || typeof value !== 'object') return undefined
  const candidate = value as AbortSignal
  if (typeof candidate.aborted !== 'boolean') return undefined
  if (typeof candidate.addEventListener !== 'function') return undefined
  return candidate
}

function requestTimingConfig(config: unknown): {
  __kanbanRequestStartedAt?: number
  __kanbanQueueWaitMs?: number
} {
  return (config && typeof config === 'object'
    ? config as { __kanbanRequestStartedAt?: number; __kanbanQueueWaitMs?: number }
    : {})
}

httpClient.interceptors.request.use(
  async (config) => {
    requestCacheNamespaces.set(config, getAuthCacheNamespace())
    const requestUrl = String(config.url ?? '')
    if (usesDashboardDataTimeout(requestUrl)) {
      config.timeout = DASHBOARD_HTTP_TIMEOUT_MS
    }

    const headers = config.headers ?? new AxiosHeaders()
    setRequestHeader(headers, 'X-Requested-With', 'XMLHttpRequest')

    const snapshot = getAuthSnapshotFromStorage()
    if (snapshot.token) {
      setRequestHeader(headers, 'Authorization', `Bearer ${snapshot.token}`)
    }

    if (isScopeSelected()) {
      const scopeHeader = buildScopeHeader(getActiveScope())
      if (scopeHeader) {
        setRequestHeader(headers, 'X-Scope-Context', scopeHeader)
      }
    }

    config.headers = headers

    // 看板数据请求在浏览器侧排队；认证/管理接口不经过此闸门。
    const slot = await acquireRequestSlot(requestUrl, toAbortSignal(config.signal))
    requestSchedulerReleases.set(config, slot.release)
    const timing = config as { __kanbanRequestStartedAt?: number; __kanbanQueueWaitMs?: number }
    timing.__kanbanRequestStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
    timing.__kanbanQueueWaitMs = slot.waitMs
    return config
  },
  (error: AxiosError) => Promise.reject(error),
)

/**
 * 响应拦截器
 *
 * 直接返回响应，错误处理由 normalizeError 函数统一处理
 */
function ownedByCurrentSession(config: unknown): boolean {
  if (!config || typeof config !== 'object') return false
  const requestNamespace = requestCacheNamespaces.get(config)
  requestCacheNamespaces.delete(config)
  return requestNamespace !== undefined && requestNamespace === getAuthCacheNamespace()
}

httpClient.interceptors.response.use(
  (response) => {
    releaseRequestSlot(response.config)
    recordRequestMetric(response.config?.url, response.status, requestTimingConfig(response.config))
    if (ownedByCurrentSession(response.config)) {
      recordFilterSyncStatus(String(response.config?.url ?? ''), response.headers)
    }
    return response
  },
  (error: AxiosError) => {
    releaseRequestSlot(error.config)
    recordRequestMetric(
      error.config?.url,
      error.response?.status ?? -1,
      requestTimingConfig(error.config),
    )
    // A failed request may still carry the filter-state headers (for example a
    // 403 on one route); record them without changing the original rejection.
    if (error.response && ownedByCurrentSession(error.config)) {
      recordFilterSyncStatus(String(error.config?.url ?? ''), error.response.headers)
    }
    recoverSessionIfUnauthorized(error)
    return Promise.reject(error)
  },
)

/**
 * 标准化成功响应
 * 
 * 将 axios 响应转换为统一的 HttpResponse 格式
 * 
 * @param response - Axios 响应
 * @returns 标准化的响应对象
 */
function readEtag(headers: unknown): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined
  const source = headers as { etag?: unknown; get?: (name: string) => unknown }
  const value = typeof source.get === 'function' ? source.get('etag') : source.etag
  return typeof value === 'string' && value ? value : undefined
}

function normalizeSuccess<T>(response: AxiosResponse<BackendResponse<T> | T>): HttpResponse<T> {
  const payload = response.data as BackendResponse<T> | T

  if (payload && typeof payload === 'object' && ('code' in (payload as BackendResponse<T>) || 'data' in (payload as BackendResponse<T>))) {
    const backend = payload as BackendResponse<T>
    const code = typeof backend.code === 'number' ? backend.code : response.status
    const message = backend.message ?? backend.msg ?? 'OK'
    const isSuccess = code === 0 || (code >= 200 && code < 300)
    const filterState = readFilterSyncStatus(response.headers)
    return {
      success: isSuccess,
      code,
      message,
      data: (backend.data ?? null) as T | null,
      requestId: (payload as BackendResponse<T>).requestId,
      timestamp: (payload as BackendResponse<T>).timestamp,
      errorCode: typeof backend.code === 'string' ? backend.code : undefined,
      traceId: backend.traceId,
      retryAfterMillis: backend.retryAfterMillis,
      etag: readEtag(response.headers),
      filterState: filterState?.state,
      filterSyncedAt: filterState?.syncedAt ?? null,
    }
  }

  const filterState = readFilterSyncStatus(response.headers)
  return {
    success: true,
    code: response.status,
    message: 'OK',
    data: payload as T,
    etag: readEtag(response.headers),
    filterState: filterState?.state,
    filterSyncedAt: filterState?.syncedAt ?? null,
  }
}

/**
 * 标准化错误响应
 * 
 * 将错误对象转换为统一的 HttpResponse 格式
 * 
 * @param error - 错误对象
 * @returns 标准化的响应对象
 */
function normalizeError<T>(error: unknown): HttpResponse<T> {
  if (axios.isAxiosError(error)) {
    const code = error.response?.status ?? -1
    const backendData = error.response?.data as BackendResponse<T> | undefined
    recoverSessionIfUnauthorized(error)
    const filterState = readFilterSyncStatus(error.response?.headers)
    return {
      success: false,
      code,
      message: backendData?.message ?? backendData?.msg ?? error.message ?? 'Network Error',
      data: (backendData?.data ?? null) as T | null,
      errorCode: typeof backendData?.code === 'string' ? backendData.code : undefined,
      traceId: backendData?.traceId,
      retryAfterMillis: backendData?.retryAfterMillis,
      etag: readEtag(error.response?.headers),
      filterState: filterState?.state,
      filterSyncedAt: filterState?.syncedAt ?? null,
    }
  }

  return {
    success: false,
    code: -1,
    message: error instanceof Error ? error.message : 'Unknown Error',
    data: null,
  }
}

/**
 * 统一请求方法
 * 
 * 封装 axios 请求，提供统一的错误处理和响应格式
 * 
 * @param config - Axios 请求配置
 * @returns Promise<HttpResponse<T>> 统一响应结构
 * 
 * @example
 * const response = await request<UserData>({
 *   url: '/user/1',
 *   method: 'GET'
 * })
 * 
 * if (response.success && response.data) {
 *   console.log(response.data)
 * } else {
 *   console.error(response.message)
 * }
 */
export async function request<T = unknown>(config: AxiosRequestConfig): Promise<HttpResponse<T>> {
  try {
    const response = await httpClient.request<BackendResponse<T> | T>(config)
    return normalizeSuccess(response)
  } catch (error: unknown) {
    return normalizeError(error)
  }
}

/**
 * 202 信封在 normalizeSuccess 里是 success=true 且 data=null——后端预热态，
 * 既不是成功也不是失败。所有筛选项/目录类调用方都要先识别它，避免把预热
 * 误判成「数据不完整 / 加载失败」。预热文案统一走 userFacingError 的
 * 「数据准备中，请稍后重试」。
 */
export function isWarmingEnvelope<T>(response: HttpResponse<T>): boolean {
  return response.success
    && response.data == null
    && (response.code === 202 || response.errorCode === 'DATA_WARMING_UP')
}
