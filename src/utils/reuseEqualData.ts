import { toRaw } from 'vue'

/** Reuse equal JSON data without mutating either snapshot or retaining data globally. */
export function reuseEqualData<T>(previous: T, next: T): T {
  if (Object.is(previous, next)) return previous
  if (!previous || !next || typeof previous !== 'object' || typeof next !== 'object') return next

  const old = toRaw(previous) as Record<string, unknown>
  const incoming = toRaw(next) as Record<string, unknown>
  const array = Array.isArray(incoming)
  if (Array.isArray(old) !== array) return next
  const prototype = Object.getPrototypeOf(incoming)
  if (prototype !== Object.getPrototypeOf(old)
    || (!array && prototype !== Object.prototype)) return next

  const keys = Object.keys(incoming)
  let equal = keys.length === Object.keys(old).length
    && (!array || (old as unknown as unknown[]).length === (incoming as unknown as unknown[]).length)
  let result: Record<string, unknown> | undefined
  for (const key of keys) {
    const exists = Object.prototype.hasOwnProperty.call(old, key)
    const value = reuseEqualData(old[key], incoming[key])
    if (!exists || !Object.is(value, old[key])) equal = false
    if (!Object.is(value, incoming[key])) {
      result ??= (array ? (incoming as unknown as unknown[]).slice() : { ...incoming }) as unknown as Record<string, unknown>
      result[key] = value
    }
  }
  return equal ? previous : (result ?? next) as T
}
