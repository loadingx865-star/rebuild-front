/**
 * Reconnect policy controls.
 * This module is intentionally decoupled from socket implementation.
 * Caller should pass reconnect callback from outside.
 */

export interface ReconnectOptions {
  onReconnect: () => void
  onMaxRetriesReached?: () => void
  maxRetries?: number
  baseDelayMs?: number
  maxDelayMs?: number
}

const DEFAULT_BASE_DELAY_MS = 1000
const DEFAULT_MAX_DELAY_MS = 30000
const DEFAULT_MAX_RETRIES = 10

let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let reconnectCount = 0

function getBackoffDelayMs(attempt: number, baseDelayMs: number, maxDelayMs: number): number {
  const delay = baseDelayMs * 2 ** (attempt - 1)
  return Math.min(delay, maxDelayMs)
}

/**
 * Schedule one reconnect attempt with exponential backoff:
 * 1s -> 2s -> 4s -> 8s ... up to 30s.
 * Returns `true` when a timer is created, otherwise `false`.
 */
export function startReconnect(options: ReconnectOptions): boolean {
  if (reconnectTimer) {
    return false
  }

  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES
  if (reconnectCount >= maxRetries) {
    options.onMaxRetriesReached?.()
    return false
  }

  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS
  const nextAttempt = reconnectCount + 1
  const delayMs = getBackoffDelayMs(nextAttempt, baseDelayMs, maxDelayMs)

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    reconnectCount = nextAttempt
    options.onReconnect()
  }, delayMs)

  return true
}

/**
 * Reset reconnect state after a successful connection
 * or when reconnect flow should be stopped.
 */
export function resetReconnect(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }

  reconnectCount = 0
}

export function getReconnectCount(): number {
  return reconnectCount
}
