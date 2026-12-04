import type { InternalAxiosRequestConfig } from 'axios'

/** 解析后的 Mock 请求上下文（path 已去掉 `/api` 前缀）。 */
export interface MockRequestContext {
  method: string
  /** 例如 `/v1/dashboards/STENCIL_STATUS/routes` */
  path: string
  /** 合并了 url query 与 axios `config.params` 的查询参数。 */
  query: URLSearchParams
  /** POST/PUT body（已尝试 JSON.parse）。 */
  body: unknown
  config: InternalAxiosRequestConfig
}

export interface MockReply {
  status: number
  data?: unknown
  /** 额外响应头（如 ETag / Retry-After）。 */
  headers?: Record<string, string>
}

/** 返回 `undefined` 表示「本 handler 不认领该请求」，交给下一个 handler。 */
export type MockHandler = (
  ctx: MockRequestContext,
) => MockReply | undefined | Promise<MockReply | undefined>
