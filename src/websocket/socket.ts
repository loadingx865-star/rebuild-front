/**
 * Global socket lifecycle management.
 * This module provides a singleton websocket manager.
 */

export type WebSocketStatus = 'idle' | 'connecting' | 'connected' | 'disconnected'

export interface SocketMessage<TPayload = unknown> {
  channel: string
  topic?: string
  payload: TPayload
  timestamp?: number
}

type SocketEventHandler = (event: Event) => void
type SocketMessageHandler = (event: MessageEvent) => void

export class WebSocketManager {
  private static singleton: WebSocketManager | null = null
  private socket: WebSocket | null = null
  private currentUrl = ''
  private manualClose = false

  public isConnected = false
  public reconnectCount = 0

  private constructor() {}

  static getInstance(): WebSocketManager {
    if (!WebSocketManager.singleton) {
      WebSocketManager.singleton = new WebSocketManager()
    }
    return WebSocketManager.singleton
  }

  connect(url: string): void {
    if (!url) {
      return
    }

    if (this.socket && this.socket.readyState === WebSocket.OPEN && this.currentUrl === url) {
      return
    }

    if (this.socket && this.socket.readyState === WebSocket.CONNECTING && this.currentUrl === url) {
      return
    }

    if (this.socket) {
      this.reconnectCount += 1
      this.safeCloseCurrentSocket(1000, 'replace socket connection')
    }

    this.currentUrl = url
    this.manualClose = false
    this.socket = new WebSocket(url)
    this.bindSocketEvents(this.socket)
  }

  send(data: any): boolean {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return false
    }

    const payload = typeof data === 'string' ? data : JSON.stringify(data)
    this.socket.send(payload)
    return true
  }

  close(): void {
    this.manualClose = true
    this.safeCloseCurrentSocket(1000, 'manual close')
    this.isConnected = false
  }

  getRawSocket(): WebSocket | null {
    return this.socket
  }

  getStatus(): WebSocketStatus {
    if (!this.socket) {
      return 'idle'
    }
    if (this.socket.readyState === WebSocket.CONNECTING) {
      return 'connecting'
    }
    if (this.socket.readyState === WebSocket.OPEN) {
      return 'connected'
    }
    return 'disconnected'
  }

  private bindSocketEvents(target: WebSocket): void {
    const handleOpen: SocketEventHandler = () => {
      this.isConnected = true
    }

    const handleMessage: SocketMessageHandler = (_event) => {
      // Message dispatching will be handled by dispatcher module in next steps.
    }

    const handleClose: SocketEventHandler = () => {
      this.isConnected = false
      this.socket = null
      if (!this.manualClose) {
        this.reconnectCount += 1
      }
    }

    const handleError: SocketEventHandler = () => {
      this.isConnected = false
    }

    target.onopen = handleOpen
    target.onmessage = handleMessage
    target.onclose = handleClose
    target.onerror = handleError
  }

  private safeCloseCurrentSocket(code: number, reason: string): void {
    if (!this.socket) {
      return
    }

    if (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING) {
      this.socket.close(code, reason)
    }

    this.socket = null
  }
}

export function getWebSocketInstance(): WebSocketManager {
  return WebSocketManager.getInstance()
}
