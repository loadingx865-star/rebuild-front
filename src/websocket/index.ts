import { dispatchSocketMessage, type DispatchMessage } from './dispatcher'
import { isPongMessage, markHeartbeatAck, startHeartbeat, stopHeartbeat } from './heartbeat'
import { resetReconnect, startReconnect } from './reconnect'
import { getWebSocketInstance } from './socket'
import { subscribe, type TopicSubscriber, unsubscribe } from './subscribe'
import { getActiveScope, validateScope } from '@/security/scope'
import { getAuthSnapshotFromStorage } from '@/store/auth'
import { isPageHidden, jitterDelayMs } from '@/utils/dashboardPollingPolicy'

function resolveWebSocketUrl(value: string): string {
  const configuredUrl = value.trim()
  if (/^wss?:\/\//i.test(configuredUrl) || typeof window === 'undefined') {
    return configuredUrl
  }

  const path = configuredUrl.startsWith('/') ? configuredUrl : `/${configuredUrl}`
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${window.location.host}${path}`
}

const DEFAULT_WS_URL = resolveWebSocketUrl(
  import.meta.env.VITE_WS_URL ?? '/api/v1/realtime/ws',
)
const FALLBACK_POLLING_INTERVAL_MS = 5000

const socketManager = getWebSocketInstance()
const attachedSockets = new WeakSet<WebSocket>()

let currentUrl = DEFAULT_WS_URL
let isManualClosing = false
let fallbackPollingEnabled = false
let fallbackPollingTimer: ReturnType<typeof setTimeout> | null = null
let fallbackPollingInFlight = false
let fallbackPollingHandler: (() => void | Promise<void>) | null = null
let fallbackVisibilityHandler: (() => void) | null = null
let hasSocketFailure = false

function parseSocketPayload(raw: unknown): unknown {
  if (typeof raw !== 'string') {
    return raw
  }

  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

function scheduleReconnect(): void {
  hasSocketFailure = true
  startFallbackPolling()
  startReconnect({
    onReconnect: () => {
      socketManager.connect(currentUrl)
      bindSocketBridges()
    },
  })
}

function handleSocketOpen(): void {
  isManualClosing = false
  hasSocketFailure = false
  resetReconnect()
  stopFallbackPolling()
  startHeartbeat({
    sendPing: (payload) => {
      socketManager.send(payload)
    },
    onHeartbeatTimeout: () => {
      scheduleReconnect()
    },
  })
}

function handleSocketMessage(event: MessageEvent): void {
  const payload = parseSocketPayload(event.data)

  if (isPongMessage(payload)) {
    markHeartbeatAck()
    return
  }

  if (!payload || typeof payload !== 'object') {
    return
  }

  const message = payload as Partial<DispatchMessage>
  if (typeof message.topic !== 'string') {
    return
  }

  dispatchSocketMessage({
    topic: message.topic,
    data: message.data,
  })
}

function handleSocketClose(): void {
  stopHeartbeat()

  if (isManualClosing) {
    isManualClosing = false
    return
  }

  scheduleReconnect()
}

function handleSocketError(): void {
  stopHeartbeat()
  if (!isManualClosing) {
    scheduleReconnect()
  }
}

function bindSocketBridges(): void {
  const rawSocket = socketManager.getRawSocket()
  if (!rawSocket || attachedSockets.has(rawSocket)) {
    return
  }

  rawSocket.addEventListener('open', handleSocketOpen)
  rawSocket.addEventListener('message', handleSocketMessage)
  rawSocket.addEventListener('close', handleSocketClose)
  rawSocket.addEventListener('error', handleSocketError)

  attachedSockets.add(rawSocket)
}

export function connect(url: string = DEFAULT_WS_URL): void {
  currentUrl = resolveWebSocketUrl(url || DEFAULT_WS_URL)

  // WebSocket 原生 API 不支持自定请求头，将 token 以 URL 参数传递
  const snapshot = getAuthSnapshotFromStorage()
  if (snapshot.token) {
    const separator = currentUrl.includes('?') ? '&' : '?'
    currentUrl = `${currentUrl}${separator}token=${encodeURIComponent(snapshot.token)}`
  }

  isManualClosing = false
  socketManager.connect(currentUrl)
  bindSocketBridges()
}

export function send(data: unknown): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return socketManager.send(data)
  }

  const payload = { ...(data as Record<string, unknown>) }
  if (payload.type === 'subscribe' && !('scopeContext' in payload)) {
    const scope = getActiveScope()
    if (validateScope(scope)) {
      payload.scopeContext = scope
    }
  }

  return socketManager.send(payload)
}

export function close(): void {
  isManualClosing = true
  hasSocketFailure = false
  stopHeartbeat()
  resetReconnect()
  stopFallbackPolling()
  socketManager.close()
}

function startFallbackPolling(): void {
  if (!fallbackPollingEnabled || !fallbackPollingHandler || fallbackPollingTimer || fallbackVisibilityHandler) {
    return
  }

  const clearVisibilityWait = (): void => {
    if (!fallbackVisibilityHandler) return
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', fallbackVisibilityHandler)
    }
    fallbackVisibilityHandler = null
  }

  const waitForVisible = (): void => {
    if (fallbackVisibilityHandler || typeof document === 'undefined') return
    fallbackVisibilityHandler = () => {
      if (isPageHidden()) return
      clearVisibilityWait()
      // 恢复可见：立即补拉一次，而不是等下一个 5s 周期。
      scheduleNextTick(0)
    }
    document.addEventListener('visibilitychange', fallbackVisibilityHandler)
  }

  const scheduleNextTick = (delayOverrideMs?: number): void => {
    if (!fallbackPollingEnabled || !fallbackPollingHandler) return
    // 与其他轮询一致：±20% 抖动，避免多客户端在同一秒回退到 HTTP 后形成尖峰。
    const delayMs = typeof delayOverrideMs === 'number'
      ? delayOverrideMs
      : jitterDelayMs(FALLBACK_POLLING_INTERVAL_MS, Math.random, 0.2)
    fallbackPollingTimer = setTimeout(() => {
      fallbackPollingTimer = null
      if (!fallbackPollingEnabled || !fallbackPollingHandler) return
      if (isPageHidden()) {
        // 隐藏页不发起降级 HTTP 轮询，也不保留空转定时器。
        waitForVisible()
        return
      }
      if (fallbackPollingInFlight) {
        scheduleNextTick()
        return
      }
      fallbackPollingInFlight = true
      Promise.resolve(fallbackPollingHandler())
        .catch((error) => {
          console.error('[WebSocket Fallback] HTTP polling failed.', error)
        })
        .finally(() => {
          fallbackPollingInFlight = false
          scheduleNextTick()
        })
    }, delayMs)
  }

  scheduleNextTick()
}

function stopFallbackPolling(): void {
  if (fallbackPollingTimer) {
    clearTimeout(fallbackPollingTimer)
    fallbackPollingTimer = null
  }
  if (fallbackVisibilityHandler && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', fallbackVisibilityHandler)
  }
  fallbackVisibilityHandler = null
  fallbackPollingInFlight = false
}

/**
 * Register external HTTP polling task.
 * The polling task should contain concrete HTTP request logic.
 */
export function setFallbackPollingHandler(handler: (() => void | Promise<void>) | null): void {
  fallbackPollingHandler = handler
  if (!handler) {
    stopFallbackPolling()
  }
}

/**
 * Enable/disable fallback HTTP polling switch.
 * When enabled, websocket failure will auto switch to polling every 5s.
 */
export function setFallbackPollingEnabled(enabled: boolean): void {
  fallbackPollingEnabled = enabled
  if (!enabled) {
    stopFallbackPolling()
    return
  }

  if (hasSocketFailure) {
    startFallbackPolling()
  }
}

export function isFallbackPollingEnabled(): boolean {
  return fallbackPollingEnabled
}

export { subscribe, unsubscribe, type TopicSubscriber }

export const ws = {
  connect,
  subscribe,
  unsubscribe,
  send,
  close,
  setFallbackPollingHandler,
  setFallbackPollingEnabled,
  isFallbackPollingEnabled,
}
