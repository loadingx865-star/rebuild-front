/**
 * Topic subscription center.
 * Data structure: Map<string, Set<callback>>
 */

export type TopicSubscriber<TPayload = unknown> = (payload: TPayload) => void

const topicSubscribers = new Map<string, Set<TopicSubscriber>>()

function normalizeTopic(topic: string): string {
  return topic.trim()
}

function isValidCallback(callback: unknown): callback is TopicSubscriber {
  return typeof callback === 'function'
}

function cleanupInvalidCallbacks(topic: string): void {
  const callbacks = topicSubscribers.get(topic)
  if (!callbacks) {
    return
  }

  for (const callback of callbacks) {
    if (!isValidCallback(callback)) {
      callbacks.delete(callback)
    }
  }

  if (callbacks.size === 0) {
    topicSubscribers.delete(topic)
  }
}

/**
 * Subscribe one callback to one topic.
 * Set structure prevents duplicate subscription automatically.
 */
export function subscribe<TPayload = unknown>(
  topic: string,
  callback: TopicSubscriber<TPayload>,
): () => void {
  const normalizedTopic = normalizeTopic(topic)
  if (!normalizedTopic || !isValidCallback(callback)) {
    return () => {}
  }

  const callbacks = topicSubscribers.get(normalizedTopic) ?? new Set<TopicSubscriber>()
  callbacks.add(callback as TopicSubscriber)
  topicSubscribers.set(normalizedTopic, callbacks)

  cleanupInvalidCallbacks(normalizedTopic)

  return () => {
    unsubscribe(normalizedTopic, callback as TopicSubscriber)
  }
}

/**
 * Unsubscribe callback from one topic.
 * Automatically clears topic entry when no subscribers left.
 */
export function unsubscribe(topic: string, callback: TopicSubscriber): void {
  const normalizedTopic = normalizeTopic(topic)
  if (!normalizedTopic || !isValidCallback(callback)) {
    return
  }

  const callbacks = topicSubscribers.get(normalizedTopic)
  if (!callbacks) {
    return
  }

  callbacks.delete(callback)
  cleanupInvalidCallbacks(normalizedTopic)
}

/**
 * Publish payload to all subscribers of a topic.
 * Invalid callbacks will be cleaned automatically.
 */
export function publishTopic<TPayload = unknown>(topic: string, payload: TPayload): void {
  const normalizedTopic = normalizeTopic(topic)
  if (!normalizedTopic) {
    return
  }

  const callbacks = topicSubscribers.get(normalizedTopic)
  if (!callbacks || callbacks.size === 0) {
    topicSubscribers.delete(normalizedTopic)
    return
  }

  for (const callback of callbacks) {
    if (!isValidCallback(callback)) {
      callbacks.delete(callback)
      continue
    }
    callback(payload)
  }

  if (callbacks.size === 0) {
    topicSubscribers.delete(normalizedTopic)
  }
}

export function clearAllSubscriptions(): void {
  topicSubscribers.clear()
}

export function getTopicSubscribers(topic: string): TopicSubscriber[] {
  const normalizedTopic = normalizeTopic(topic)
  if (!normalizedTopic) {
    return []
  }

  cleanupInvalidCallbacks(normalizedTopic)
  const callbacks = topicSubscribers.get(normalizedTopic)
  if (!callbacks) {
    return []
  }

  return Array.from(callbacks)
}
