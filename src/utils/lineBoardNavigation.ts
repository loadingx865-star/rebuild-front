import type { LineBoardJumpQuery, LineBoardPickResult } from './centralLineBoardJump'
import { isSnapshotRetryable, type DashboardApiError } from '@/api/dashboardSnapshots'
import {
  DEFAULT_SNAPSHOT_RETRY_BUDGET_MS, snapshotRetryDelayMs, waitForBrowserSafeTimeout,
} from './dashboardSnapshotRetry'

type LineBoardWindow = Pick<Window, 'opener' | 'closed' | 'close' | 'location'> & Partial<Pick<Window, 'document'>>

export function openLineBoardWindow(line: string): Window | null {
  const target = window.open('about:blank', '_blank')
  if (!target) return null
  target.document.title = `${line} · 正在打开线体看板`
  const body = target.document.body
  body.style.cssText = 'margin:0;min-height:100vh;display:grid;place-content:center;gap:16px;background:#030b18;color:#d9e9f7;font:20px sans-serif;text-align:center'
  const heading = target.document.createElement('h1')
  heading.textContent = `${line} 线体看板`
  const status = target.document.createElement('p')
  status.setAttribute('role', 'status')
  status.textContent = '正在加载线体路由，请稍候…'
  body.appendChild(heading)
  body.appendChild(status)
  return target
}

/** Reserve a tab synchronously, then navigate only after a unique route is ready. */
export function createLineBoardNavigation(options: {
  resolveQuery: (line: string) => Promise<LineBoardPickResult | null>
  resolveHref: (query: LineBoardJumpQuery) => string
  openWindow: (line: string) => LineBoardWindow | null
  onError: (message: string) => void
  now?: () => number
  maxWaitMs?: number
  wait?: (delayMs: number) => Promise<boolean>
}): (line: string) => Promise<void> {
  const pending = new Set<string>()
  let lastLine = ''
  let lastOpenedAt = -Infinity
  return async (line) => {
    const now = (options.now ?? Date.now)()
    if (pending.has(line) || (lastLine === line && now - lastOpenedAt < 700)) return
    const target = options.openWindow(line)
    if (!target) {
      options.onError('线体看板窗口未能打开，请允许浏览器弹出窗口后重试。')
      return
    }
    target.opener = null
    pending.add(line)
    try {
      let picked: LineBoardPickResult | null = null
      let retryCount = 0
      const startedAt = (options.now ?? Date.now)()
      const budget = options.maxWaitMs ?? DEFAULT_SNAPSHOT_RETRY_BUDGET_MS
      while (!target.closed) {
        try {
          picked = await options.resolveQuery(line)
          break
        } catch (error) {
          const retryError = error as DashboardApiError | null
          if (!isSnapshotRetryable(retryError)) throw error
          const remaining = budget - ((options.now ?? Date.now)() - startedAt)
          if (remaining <= 0) throw new Error('线体看板数据准备超时，请稍后重试。')
          const status = target.document?.querySelector('[role="status"]')
          if (status) status.textContent = '线体看板数据正在准备中，正在自动重试，请稍候…'
          // Check for a manually closed tab each second, without polling the backend early.
          let delay = Math.min(remaining, snapshotRetryDelayMs(retryError!, retryCount++))
          while (delay > 0 && !target.closed) {
            const chunk = Math.min(delay, 1_000)
            if (!await (options.wait ?? waitForBrowserSafeTimeout)(chunk)) return
            delay -= chunk
          }
          if ((options.now ?? Date.now)() - startedAt >= budget) {
            throw new Error('线体看板数据准备超时，请稍后重试。')
          }
        }
      }
      if (target.closed) return
      /*
       * 保留旧版跳转口径：只要已经生成了候选 query，就继续打开线体看板。
       *
       * `pickResolvedLineBoardQuery` 的 `unresolved` / `no-routes` 结果仍然
       * 带有 line、processSection 等入口参数，只是暂时没有 routeId。线体看板
       * 页面本身会继续按这些参数解析授权路由。此前把这两种结果当成错误，会在
       * 用户点击后关闭预留窗口，表现为“柱图无法跳转”。
       */
      if (!picked) {
        throw new Error(`线体 ${line} 的看板路由尚未加载，请稍后重试。`)
      }
      if (target.closed) return
      target.location.replace(options.resolveHref(picked.query))
      lastLine = line
      lastOpenedAt = (options.now ?? Date.now)()
    } catch (error) {
      target.close()
      options.onError(error instanceof Error ? error.message : '线体看板跳转失败，请稍后重试。')
    } finally {
      pending.delete(line)
    }
  }
}
