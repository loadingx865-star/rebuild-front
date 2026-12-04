/**
 * SSE 重连策略模块
 * 
 * 实现指数退避重连机制
 */

const MAX_RECONNECT_ATTEMPTS = 10
const INITIAL_RECONNECT_DELAY_MS = 1000
const MAX_RECONNECT_DELAY_MS = 30000

let reconnectAttempts = 0
let reconnectTimer: ReturnType<typeof setTimeout> | null = null

export function resetReconnect(): void {
  reconnectAttempts = 0
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
}

export function startReconnect(options: {
  onReconnect: () => void
  maxAttempts?: number
}): void {
  const maxAttempts = options.maxAttempts ?? MAX_RECONNECT_ATTEMPTS

  if (reconnectAttempts >= maxAttempts) {
    console.error(`[SSE] Max reconnect attempts (${maxAttempts}) reached`)
    return
  }

  const delay = Math.min(
    INITIAL_RECONNECT_DELAY_MS * Math.pow(2, reconnectAttempts),
    MAX_RECONNECT_DELAY_MS
  )

  reconnectAttempts++

  console.log(
    `[SSE] Reconnecting in ${delay}ms (attempt ${reconnectAttempts}/${maxAttempts})`
  )

  reconnectTimer = setTimeout(() => {
    options.onReconnect()
  }, delay)
}

export function stopReconnect(): void {
  resetReconnect()
}
