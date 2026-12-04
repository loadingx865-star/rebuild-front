import { onScopeDispose } from 'vue'
import {
  DASHBOARD_POLL_INTERACTION_EVENTS,
  isPageHidden,
} from '@/utils/dashboardPollingPolicy'

export interface PollingActivityHandlers {
  /** 页面重新可见（含从最小化/切换标签返回）。 */
  onVisible?: () => void
  /** 页面隐藏（最小化/切到其他标签）。 */
  onHidden?: () => void
  /** 可见页上的用户交互（pointerdown/keydown/wheel/touchstart），用于重置空闲降频。 */
  onInteraction?: () => void
}

/**
 * 统一的页面可见性/交互监听。
 *
 * 所有轮询模块共用同样的语义：隐藏 → 暂停，恢复可见 → 立即补拉；
 * 交互只用于重置空闲计时，由调用方决定是否立即刷新（避免每次点击都请求）。
 */
export function usePollingActivity(handlers: PollingActivityHandlers): void {
  const onVisibilityChange = (): void => {
    if (isPageHidden()) handlers.onHidden?.()
    else handlers.onVisible?.()
  }
  const onInteraction = (): void => {
    if (isPageHidden()) return
    handlers.onInteraction?.()
  }

  const disposers: Array<() => void> = []
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', onVisibilityChange)
    disposers.push(() => document.removeEventListener('visibilitychange', onVisibilityChange))
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    for (const eventName of DASHBOARD_POLL_INTERACTION_EVENTS) {
      window.addEventListener(eventName, onInteraction, { passive: true, capture: true })
      disposers.push(() => window.removeEventListener(eventName, onInteraction, { capture: true }))
    }
  }

  onScopeDispose(() => {
    for (const dispose of disposers.splice(0)) dispose()
  })
}
