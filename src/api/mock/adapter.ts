import { AxiosError, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { getMockHandlers } from './registry'
import type { MockReply, MockRequestContext } from './types'

/**
 * 所有 handler 按需加载一次。用动态 `import()` 是为了让 mock 数据只在
 * mock 模式下加载（生产构建不会把演示数据塞进入口 chunk）。
 */
let handlersReady: Promise<void> | null = null
function ensureMockHandlers(): Promise<void> {
  handlersReady ??= import('./handlers').then((module) => module.registerAllMockHandlers())
  return handlersReady
}

/** 去掉 `/api` 前缀，使 handler 里的 path 与后端接口文档一致。 */
function stripApiPrefix(pathname: string): string {
  if (pathname === '/api') return '/'
  if (pathname.startsWith('/api/')) return pathname.slice(4)
  return pathname
}

function parseBody(data: unknown): unknown {
  if (typeof data !== 'string') return data
  try {
    return JSON.parse(data)
  } catch {
    return data
  }
}

function buildContext(config: InternalAxiosRequestConfig): MockRequestContext {
  const base = config.baseURL ?? ''
  const rawUrl = config.url ?? ''
  const combined = `${base}${rawUrl}`
  const hashIndex = combined.indexOf('#')
  const withoutHash = hashIndex >= 0 ? combined.slice(0, hashIndex) : combined
  const queryIndex = withoutHash.indexOf('?')
  const rawPath = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash
  const rawQuery = queryIndex >= 0 ? withoutHash.slice(queryIndex + 1) : ''

  const query = new URLSearchParams(rawQuery)
  const params = config.params
  if (params && typeof params === 'object') {
    for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
      if (value === undefined || value === null) continue
      query.set(key, String(value))
    }
  }

  return {
    method: (config.method ?? 'get').toUpperCase(),
    path: stripApiPrefix(rawPath),
    query,
    body: parseBody(config.data),
    config,
  }
}

function toResponse(reply: MockReply, config: InternalAxiosRequestConfig): AxiosResponse {
  return {
    data: reply.data ?? null,
    status: reply.status,
    statusText: String(reply.status),
    headers: { ...(reply.headers ?? {}) } as AxiosResponse['headers'],
    config,
    request: { mock: true },
  }
}

/**
 * 复刻 axios 内置 adapter 的 settle 语义：只有 `validateStatus` 通过才 resolve，
 * 否则 reject 成 `AxiosError`（带 `response`）。否则调用方写的
 * `validateStatus: (s) => s === 200 || s === 304` 会被静默绕过。
 */
function settle(
  config: InternalAxiosRequestConfig,
  response: AxiosResponse,
): Promise<AxiosResponse> {
  const validateStatus = config.validateStatus
  if (!response.status || !validateStatus || validateStatus(response.status)) {
    return Promise.resolve(response)
  }
  const level = Math.floor(response.status / 100)
  const code = level === 4 ? AxiosError.ERR_BAD_REQUEST : AxiosError.ERR_BAD_RESPONSE
  return Promise.reject(
    new AxiosError(
      `Request failed with status code ${response.status}`,
      code,
      config,
      response.request,
      response,
    ),
  )
}

/**
 * Mock axios adapter。
 *
 * 在 `src/utils/request.ts` 里仅当 `VITE_DATA_SOURCE=mock` 时挂载，因此真实链路不变。
 */
export const mockAdapter: AxiosAdapter = async (config) => {
  await ensureMockHandlers()
  const ctx = buildContext(config as InternalAxiosRequestConfig)

  for (const handler of getMockHandlers()) {
    const reply = await handler(ctx)
    if (reply) return settle(ctx.config, toResponse(reply, ctx.config))
  }

  return settle(ctx.config, toResponse({
    status: 404,
    data: {
      code: 'MOCK_ROUTE_NOT_IMPLEMENTED',
      message: `[mock] 未实现的接口：${ctx.method} ${ctx.path}`,
      timestamp: new Date().toISOString(),
    },
  }, ctx.config))
}
