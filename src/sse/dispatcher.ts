/**
 * SSE 消息派发模块
 * 
 * 复用 WebSocket 的订阅派发机制
 */

import { publishTopic } from '@/websocket/subscribe'

export interface DispatchMessage {
  topic: string
  data: unknown
}

export function dispatchSSEMessage(message: DispatchMessage): void {
  publishTopic(message.topic, message.data)
}
