import { onScopeDispose } from 'vue'

/** 浏览器标签页切换可见性时通知调用方（用于暂停后台轮询并在回前台时补一次刷新）。 */
export function useDocumentVisibilityRefresh(onVisible: () => void, onHidden?: () => void): void {
  if (typeof document === 'undefined') return

  const handler = () => {
    if (document.visibilityState === 'visible') onVisible()
    else onHidden?.()
  }

  document.addEventListener('visibilitychange', handler)
  onScopeDispose(() => {
    document.removeEventListener('visibilitychange', handler)
  })
}
