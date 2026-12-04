/**
 * Global WebSocket Manager
 *
 * Problem: Dashboard pages calling ws.close() in onUnmounted destroys
 * the global WebSocket connection, interrupting data for other pages.
 *
 * Solution: This manager provides subscribe/unsubscribe without close.
 * The connection lifecycle is managed globally, not per-component.
 *
 * Usage:
 *   import { globalWSManager } from '@/websocket/globalManager'
 *
 *   onMounted(() => {
 *     globalWSManager.subscribe(topic, handler)
 *   })
 *
 *   onUnmounted(() => {
 *     globalWSManager.unsubscribe(topic, handler)
 *     // NO MORE ws.close()!
 *   })
 */

import { ws, type TopicSubscriber } from './index'

type UnsubscribeFn = () => void

interface Subscription {
  topic: string
  callback: TopicSubscriber
  unsubscribe: UnsubscribeFn
}

class GlobalWSManager {
  private static instance: GlobalWSManager | null = null
  private subscriptions = new Map<string, Subscription>()
  private isConnected = false
  private connectionRefCount = 0

  private constructor() {}

  static getInstance(): GlobalWSManager {
    if (!GlobalWSManager.instance) {
      GlobalWSManager.instance = new GlobalWSManager()
    }
    return GlobalWSManager.instance
  }

  subscribe<TPayload = unknown>(
    topic: string,
    callback: TopicSubscriber<TPayload>,
  ): () => void {
    const normalizedTopic = topic.trim()
    if (!normalizedTopic || typeof callback !== 'function') {
      return () => {}
    }

    const subscriptionKey = `${normalizedTopic}:${callback.toString()}`

    if (this.subscriptions.has(subscriptionKey)) {
      return () => {}
    }

    if (this.connectionRefCount === 0) {
      this.connect()
    }
    this.connectionRefCount++

    const unsubscribeFromTopic = ws.subscribe(normalizedTopic, callback as TopicSubscriber)

    const subscription: Subscription = {
      topic: normalizedTopic,
      callback: callback as TopicSubscriber,
      unsubscribe: unsubscribeFromTopic,
    }
    this.subscriptions.set(subscriptionKey, subscription)

    return () => {
      this.unsubscribe(normalizedTopic, callback)
    }
  }

  unsubscribe<TPayload = unknown>(
    topic: string,
    callback: TopicSubscriber<TPayload>,
  ): void {
    const normalizedTopic = topic.trim()
    if (!normalizedTopic || typeof callback !== 'function') {
      return
    }

    const subscriptionKey = `${normalizedTopic}:${callback.toString()}`
    const subscription = this.subscriptions.get(subscriptionKey)

    if (!subscription) {
      return
    }

    subscription.unsubscribe()
    this.subscriptions.delete(subscriptionKey)
    this.connectionRefCount--

    if (this.connectionRefCount <= 0) {
      this.connectionRefCount = 0
    }
  }

  connect(): void {
    if (this.isConnected) {
      return
    }

    ws.connect()
    this.isConnected = true
  }

  send(data: unknown): boolean {
    return ws.send(data)
  }

  getSubscriptionCount(): number {
    return this.subscriptions.size
  }

  getConnectionRefCount(): number {
    return this.connectionRefCount
  }

  isActive(): boolean {
    return this.isConnected
  }
}

export const globalWSManager = GlobalWSManager.getInstance()

export { globalWSManager as default }
