/**
 * SSE 连接管理模块
 * 
 * 负责管理 EventSource 连接的创建、维护和关闭
 */

const DEFAULT_SSE_URL = import.meta.env.VITE_SSE_URL ?? ''

let eventSource: EventSource | null = null
let currentUrl = DEFAULT_SSE_URL

export function getEventSourceInstance(): {
  connect: (url?: string) => void
  close: () => void
  getRawEventSource: () => EventSource | null
  isConnected: () => boolean
} {
  return {
    connect(url?: string) {
      if (eventSource) {
        eventSource.close()
      }

      currentUrl = url || DEFAULT_SSE_URL
      eventSource = new EventSource(currentUrl, {
        withCredentials: true,
      })
    },

    close() {
      if (eventSource) {
        eventSource.close()
        eventSource = null
      }
    },

    getRawEventSource() {
      return eventSource
    },

    isConnected() {
      return eventSource !== null && eventSource.readyState === EventSource.OPEN
    },
  }
}
