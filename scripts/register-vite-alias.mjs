import { register } from 'node:module'

function memoryStorage() {
  const map = new Map()
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(String(key), String(value))
    },
    removeItem: (key) => {
      map.delete(key)
    },
    clear: () => {
      map.clear()
    },
  }
}

const localStorage = memoryStorage()
Object.defineProperty(globalThis, 'localStorage', {
  value: localStorage,
  configurable: true,
  writable: true,
})
if (!globalThis.window || globalThis.window === globalThis) {
  Object.defineProperty(globalThis, 'window', { value: globalThis, configurable: true })
}
if (globalThis.window !== globalThis) {
  Object.defineProperty(globalThis.window, 'localStorage', {
    value: localStorage,
    configurable: true,
    writable: true,
  })
}
globalThis.window.setTimeout = setTimeout
globalThis.window.clearTimeout = clearTimeout
globalThis.window.setInterval = setInterval
globalThis.window.clearInterval = clearInterval
if (!globalThis.window.location) {
  const location = {
    protocol: 'http:',
    host: '127.0.0.1:5173',
    hostname: '127.0.0.1',
    href: 'http://127.0.0.1:5173/',
    origin: 'http://127.0.0.1:5173',
    pathname: '/',
    search: '',
    hash: '',
  }
  Object.defineProperty(globalThis.window, 'location', {
    value: location,
    configurable: true,
  })
}
if (typeof globalThis.btoa !== 'function') {
  globalThis.btoa = (value) => Buffer.from(String(value), 'binary').toString('base64')
}
if (typeof globalThis.atob !== 'function') {
  globalThis.atob = (value) => Buffer.from(String(value), 'base64').toString('binary')
}

globalThis.__VITE_IMPORT_META_ENV__ = {
  DEV: false,
  PROD: true,
  SSR: false,
  MODE: 'test',
  BASE_URL: '/',
  VITE_API_BASE_URL: '/api',
}

register(new URL('./vite-alias-hooks.mjs', import.meta.url))
