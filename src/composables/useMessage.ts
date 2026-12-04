import { readonly, ref } from 'vue'

export type MessageType = 'success' | 'error' | 'warning' | 'info'
export interface AppMessage {
  id: number
  type: MessageType
  text: string
  duration: number
}

const messages = ref<AppMessage[]>([])
const timers = new Map<number, ReturnType<typeof setTimeout>>()
let nextMessageId = 0

export function useMessage() {
  function closeMessage(id: number) {
    clearTimeout(timers.get(id))
    timers.delete(id)
    messages.value = messages.value.filter((item) => item.id !== id)
  }

  function showMessage(text: string, type: MessageType = 'info', duration = 3200) {
    const id = ++nextMessageId
    messages.value.push({ id, type, text, duration })
    if (duration > 0) timers.set(id, setTimeout(() => closeMessage(id), duration))
    return id
  }

  return {
    messages: readonly(messages),
    showMessage,
    closeMessage,
  }
}
