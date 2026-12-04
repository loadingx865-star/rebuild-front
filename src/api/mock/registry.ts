import type { MockHandler } from './types'

/**
 * 全局 handler 注册表。
 *
 * handler 按注册顺序依次尝试，第一个返回非 `undefined` 的认领该请求。
 * 新增看板只追加 handler，不修改已有逻辑 —— 降低互相踩踏的风险。
 */
const handlers: MockHandler[] = []

export function registerMockHandler(handler: MockHandler): void {
  handlers.push(handler)
}

export function getMockHandlers(): readonly MockHandler[] {
  return handlers
}
