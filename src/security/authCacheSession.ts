// Opaque cache ownership; authentication credentials never become cache keys.
function createCacheSessionId(): string {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), (value) => value.toString(16).padStart(8, '0')).join('')
}

const STORAGE_KEY = 'mioc-auth-snapshot'
let identity: string | undefined
let namespace: string = createCacheSessionId()
const listeners = new Set<() => void>()

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, canonical(item)]))
  }
  return value
}

function canonicalSet(value: unknown): unknown {
  return Array.isArray(value)
    ? [...new Set(value.map((item) => JSON.stringify(canonical(item))))].sort()
    : value
}

function owner(snapshot: Record<string, unknown>): string {
  // Keep unknown fields in the security identity; omit only known session metadata/cosmetics.
  const owned = Object.fromEntries(Object.entries(snapshot).filter(([key]) =>
    !['cacheSessionId', 'tokenExpiresAt'].includes(key)))
  let profile = snapshot.userProfile ?? null
  if (profile && typeof profile === 'object' && !Array.isArray(profile)) {
    const fields = Object.fromEntries(Object.entries(profile).filter(([key]) => key !== 'displayName'))
    for (const key of ['roleCodes', 'permissions']) {
      if (Object.prototype.hasOwnProperty.call(fields, key)) fields[key] = canonicalSet(fields[key])
    }
    if (fields.allowedScopes && typeof fields.allowedScopes === 'object' && !Array.isArray(fields.allowedScopes)) {
      fields.allowedScopes = Object.fromEntries(Object.entries(fields.allowedScopes).map(([key, value]) =>
        [key, ['factories', 'workshops', 'lines', 'shifts'].includes(key) ? canonicalSet(value) : value]))
    }
    profile = fields
  }
  return JSON.stringify(canonical({
    ...owned, token: snapshot.token ?? null, scopeSelected: Boolean(snapshot.scopeSelected),
    activeScope: snapshot.activeScope ?? {}, userProfile: profile,
  }))
}

function storedSnapshot(): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

export function withAuthCacheSession<T extends object>(snapshot: T): T & { cacheSessionId: string } {
  const previous = storedSnapshot()
  const unchanged = owner(previous) === owner(snapshot as Record<string, unknown>)
  return {
    ...snapshot,
    cacheSessionId: unchanged && typeof previous.cacheSessionId === 'string'
      ? previous.cacheSessionId : createCacheSessionId(),
  }
}

export function getAuthCacheNamespace(): string {
  const snapshot = storedSnapshot()
  const nextIdentity = JSON.stringify([owner(snapshot), snapshot.cacheSessionId ?? null])
  if (nextIdentity !== identity) {
    identity = nextIdentity
    namespace = typeof snapshot.cacheSessionId === 'string' ? snapshot.cacheSessionId : createCacheSessionId()
    for (const listener of listeners) listener()
  }
  return namespace
}

export function onAuthCacheSessionChange(listener: () => void): () => void {
  getAuthCacheNamespace()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY || event.key === null) getAuthCacheNamespace()
  })
}
