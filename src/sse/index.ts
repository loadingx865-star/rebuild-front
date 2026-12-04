/**
 * SSE 模块主入口
 *
 * 提供统一的 SSE 连接管理、订阅、重连等功能
 */

import { dispatchSSEMessage, type DispatchMessage } from './dispatcher'
import { getEventSourceInstance } from './connection'
import { resetReconnect, startReconnect } from './reconnect'
import { subscribe, type TopicSubscriber, unsubscribe } from '@/websocket/subscribe'
import { getActiveScope, buildScopeHeader } from '@/security/scope'

const DEFAULT_SSE_URL = import.meta.env.VITE_SSE_URL ?? 'http://localhost:8080/v1/realtime/sse'

const sseManager = getEventSourceInstance()
const attachedEventSources = new WeakSet<EventSource>()

let currentUrl = DEFAULT_SSE_URL
let isManualClosing = false

function parseSSEPayload(raw: unknown): unknown {
  if (typeof raw !== 'string') {
    return raw
  }

  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

function buildUrlWithScope(url: string): string {
  const activeScope = getActiveScope()
  const scopeHeader = buildScopeHeader(activeScope)

  if (!scopeHeader) {
    return url
  }

  try {
    const urlObj = new URL(url)
    urlObj.searchParams.set('scope', scopeHeader)
    return urlObj.toString()
  } catch {
    return `${url}${url.includes('?') ? '&' : '?'}scope=${scopeHeader}`
  }
}

function scheduleReconnect(): void {
  startReconnect({
    onReconnect: () => {
      const urlWithScope = buildUrlWithScope(currentUrl)
      sseManager.connect(urlWithScope)
      bindEventSourceListeners()
    },
  })
}

function handleEventSourceOpen(): void {
  isManualClosing = false
  resetReconnect()
  console.log('[SSE] Connection established')
}

function handleEventSourceMessage(event: MessageEvent): void {
  const payload = parseSSEPayload(event.data)

  if (!payload || typeof payload !== 'object') {
    return
  }

  const message = payload as Partial<DispatchMessage>
  if (typeof message.topic !== 'string') {
    return
  }

  dispatchSSEMessage({
    topic: message.topic,
    data: message.data,
  })
}

function handleEventSourceError(): void {
  console.error('[SSE] Connection error')

  if (isManualClosing) {
    return
  }

  scheduleReconnect()
}

function bindEventSourceListeners(): void {
  const rawEventSource = sseManager.getRawEventSource()
  if (!rawEventSource || attachedEventSources.has(rawEventSource)) {
    return
  }

  rawEventSource.addEventListener('open', handleEventSourceOpen)
  rawEventSource.addEventListener('message', handleEventSourceMessage)
  rawEventSource.addEventListener('error', handleEventSourceError)

  attachedEventSources.add(rawEventSource)
}

export function connect(url: string = DEFAULT_SSE_URL): void {
  currentUrl = url || DEFAULT_SSE_URL
  isManualClosing = false

  const urlWithScope = buildUrlWithScope(currentUrl)
  sseManager.connect(urlWithScope)
  bindEventSourceListeners()
}

export function close(): void {
  isManualClosing = true
  resetReconnect()
  sseManager.close()
}

export function isConnected(): boolean {
  return sseManager.isConnected()
}

export { subscribe, unsubscribe, type TopicSubscriber }

export const sse = {
  connect,
  close,
  isConnected,
  subscribe,
  unsubscribe,
}
