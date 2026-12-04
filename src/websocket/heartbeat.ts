/**
 * Heartbeat controls for connection health checks.
 * This module is intentionally decoupled from socket implementation.
 */

export interface HeartbeatOptions {
  sendPing: (payload: { type: 'ping' }) => void
  onHeartbeatTimeout: () => void
  pingIntervalMs?: number
  pongTimeoutMs?: number
}

const DEFAULT_PING_INTERVAL_MS = 30_000
const DEFAULT_PONG_TIMEOUT_MS = 60_000

let pingTimer: ReturnType<typeof setInterval> | null = null
let watchdogTimer: ReturnType<typeof setInterval> | null = null
let lastPongAt = 0
let timeoutTriggered = false

/**
 * Start heartbeat loop:
 * - send { type: "ping" } every 30 seconds
 * - if no pong is received for 60 seconds, trigger reconnect callback
 */
export function startHeartbeat(options: HeartbeatOptions): void {
  stopHeartbeat()

  const pingIntervalMs = options.pingIntervalMs ?? DEFAULT_PING_INTERVAL_MS
  const pongTimeoutMs = options.pongTimeoutMs ?? DEFAULT_PONG_TIMEOUT_MS

  timeoutTriggered = false
  lastPongAt = Date.now()

  pingTimer = setInterval(() => {
    options.sendPing({ type: 'ping' })
  }, pingIntervalMs)

  watchdogTimer = setInterval(() => {
    const elapsed = Date.now() - lastPongAt
    if (elapsed <= pongTimeoutMs || timeoutTriggered) {
      return
    }

    timeoutTriggered = true
    options.onHeartbeatTimeout()
  }, 1000)
}

export function stopHeartbeat(): void {
  if (pingTimer) {
    clearInterval(pingTimer)
    pingTimer = null
  }

  if (watchdogTimer) {
    clearInterval(watchdogTimer)
    watchdogTimer = null
  }

  timeoutTriggered = false
  lastPongAt = 0
}

/**
 * Mark pong/ack received timestamp.
 * Caller should invoke this when receiving { type: "pong" }.
 */
export function markHeartbeatAck(): void {
  lastPongAt = Date.now()
  timeoutTriggered = false
}

export function isPongMessage(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') {
    return false
  }

  const message = payload as { type?: unknown }
  return message.type === 'pong'
}
