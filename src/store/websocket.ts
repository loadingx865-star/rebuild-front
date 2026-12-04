import { defineStore } from 'pinia'
import { ws, type TopicSubscriber } from '@/websocket'
import { getWebSocketInstance } from '@/websocket/socket'

export interface WebSocketStoreMessage<TData = unknown> {
  topic: string
  data: TData
}

interface WebSocketStoreState {
  isConnected: boolean
  reconnectCount: number
  subscriptions: Record<string, number>
  lastMessage: WebSocketStoreMessage | null
}

/**
 * Topic callback registry for dedupe and cleanup.
 * key: topic -> (key: original callback, value: disposer)
 */
const topicCallbackRegistry = new Map<string, Map<TopicSubscriber, () => void>>()

function normalizeTopic(topic: string): string {
  return topic.trim()
}

export const useWebSocketStore = defineStore('websocket', {
  state: (): WebSocketStoreState => ({
    isConnected: false,
    reconnectCount: 0,
    subscriptions: {},
    lastMessage: null,
  }),
  actions: {
    setConnected(connected: boolean) {
      this.isConnected = connected
      this.reconnectCount = getWebSocketInstance().reconnectCount
    },

    updateData(message: WebSocketStoreMessage) {
      this.lastMessage = message
      this.reconnectCount = getWebSocketInstance().reconnectCount
    },

    addSubscription(topic: string, callback: TopicSubscriber): () => void {
      const normalizedTopic = normalizeTopic(topic)
      if (!normalizedTopic || typeof callback !== 'function') {
        return () => {}
      }

      const topicCallbacks = topicCallbackRegistry.get(normalizedTopic) ?? new Map<TopicSubscriber, () => void>()
      const existingDispose = topicCallbacks.get(callback)
      if (existingDispose) {
        return existingDispose
      }

      const wrappedCallback: TopicSubscriber = (payload) => {
        this.updateData({
          topic: normalizedTopic,
          data: payload,
        })
        callback(payload)
      }

      const off = ws.subscribe(normalizedTopic, wrappedCallback)
      this.subscriptions[normalizedTopic] = (this.subscriptions[normalizedTopic] ?? 0) + 1

      const dispose = () => {
        off()

        const currentCallbacks = topicCallbackRegistry.get(normalizedTopic)
        currentCallbacks?.delete(callback)

        if (currentCallbacks && currentCallbacks.size === 0) {
          topicCallbackRegistry.delete(normalizedTopic)
        }

        const nextCount = (this.subscriptions[normalizedTopic] ?? 1) - 1
        if (nextCount <= 0) {
          delete this.subscriptions[normalizedTopic]
          return
        }
        this.subscriptions[normalizedTopic] = nextCount
      }

      topicCallbacks.set(callback, dispose)
      topicCallbackRegistry.set(normalizedTopic, topicCallbacks)

      this.setConnected(getWebSocketInstance().isConnected)
      return dispose
    },
  },
})
