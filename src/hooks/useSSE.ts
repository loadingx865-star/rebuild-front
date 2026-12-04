import { onUnmounted } from 'vue'
import { sse, type TopicSubscriber } from '@/sse'

/**
 * SSE hook for component-level subscribe/unsubscribe.
 * All subscriptions created by this hook are cleaned up on unmount.
 */
export function useSSE() {
  const localSubscriptions = new Map<string, Set<TopicSubscriber>>()

  function normalizeTopic(topic: string): string {
    return topic.trim()
  }

  function subscribe(topic: string, callback: TopicSubscriber): () => void {
    const normalizedTopic = normalizeTopic(topic)
    if (!normalizedTopic || typeof callback !== 'function') {
      return () => {}
    }

    const callbacks = localSubscriptions.get(normalizedTopic) ?? new Set<TopicSubscriber>()
    callbacks.add(callback)
    localSubscriptions.set(normalizedTopic, callbacks)

    sse.subscribe(normalizedTopic, callback)

    return () => {
      unsubscribe(normalizedTopic, callback)
    }
  }

  function unsubscribe(topic: string, callback: TopicSubscriber): void {
    const normalizedTopic = normalizeTopic(topic)
    if (!normalizedTopic || typeof callback !== 'function') {
      return
    }

    sse.unsubscribe(normalizedTopic, callback)

    const callbacks = localSubscriptions.get(normalizedTopic)
    if (!callbacks) {
      return
    }

    callbacks.delete(callback)
    if (callbacks.size === 0) {
      localSubscriptions.delete(normalizedTopic)
    }
  }

  onUnmounted(() => {
    for (const [topic, callbacks] of localSubscriptions.entries()) {
      for (const callback of callbacks) {
        sse.unsubscribe(topic, callback)
      }
    }
    localSubscriptions.clear()
  })

  return {
    subscribe,
    unsubscribe,
  }
}
