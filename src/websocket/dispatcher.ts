/**
 * Message dispatcher for backend payload:
 * { topic: string, data: any }
 * Supports throttled dispatch and per-callback error isolation.
 */

import { getTopicSubscribers } from './subscribe'

export interface DispatchMessage<TData = unknown> {
  topic: string
  data: TData
}

export type DispatchListener = (message: DispatchMessage) => void

const dispatchListeners = new Set<DispatchListener>()
const pendingMessages = new Map<string, unknown>()
const DEFAULT_THROTTLE_MS = 100

let throttleMs = DEFAULT_THROTTLE_MS
let flushTimer: ReturnType<typeof setTimeout> | null = null

function isDispatchMessage(payload: unknown): payload is DispatchMessage {
  if (!payload || typeof payload !== 'object') {
    return false
  }

  const message = payload as Partial<DispatchMessage>
  return typeof message.topic === 'string'
}

function scheduleFlush(): void {
  if (flushTimer) {
    return
  }

  flushTimer = setTimeout(() => {
    flushTimer = null
    flushPendingMessages()
  }, throttleMs)
}

function flushPendingMessages(): void {
  if (pendingMessages.size === 0) {
    return
  }

  const batchedEntries = Array.from(pendingMessages.entries())
  pendingMessages.clear()

  for (const [topic, data] of batchedEntries) {
    const message: DispatchMessage = { topic, data }

    for (const listener of dispatchListeners) {
      try {
        listener(message)
      } catch (error) {
        console.error('[WebSocket Dispatcher] listener callback failed.', error)
      }
    }

    const subscribers = getTopicSubscribers(topic)
    for (const callback of subscribers) {
      try {
        callback(data)
      } catch (error) {
        console.error(`[WebSocket Dispatcher] topic callback failed: ${topic}`, error)
      }
    }
  }
}

/**
 * Enqueue incoming socket payload and dispatch with throttling.
 * For the same topic within one throttle window, only latest data is kept.
 */
export function dispatchSocketMessage(payload: DispatchMessage): void {
  if (!isDispatchMessage(payload)) {
    return
  }

  const topic = payload.topic.trim()
  if (!topic) {
    return
  }

  pendingMessages.set(topic, payload.data)
  scheduleFlush()
}

export function addDispatchListener(listener: DispatchListener): () => void {
  dispatchListeners.add(listener)
  return () => {
    removeDispatchListener(listener)
  }
}

export function removeDispatchListener(listener: DispatchListener): void {
  dispatchListeners.delete(listener)
}

export function setDispatchThrottle(ms: number): void {
  if (!Number.isFinite(ms) || ms < 0) {
    return
  }
  throttleMs = ms
}

export function clearDispatchQueue(): void {
  pendingMessages.clear()
  if (flushTimer) {
    clearTimeout(flushTimer)
    flushTimer = null
  }
}
