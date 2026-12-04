import type { Kbn01RouteOption } from '@/types/kbn01'
import {
  kbn01RoutesFieldsKey,
  kbn01RoutesScopeKey,
  type Kbn01RoutesScope,
} from './kbn01RoutesScope.ts'

/**
 * IndexedDB 中的 KBN-01 授权路由缓存。
 *
 * v4 起按 `namespace + bigsscode 切片 + fields 投影` 分区保存：
 *
 *   authorized-routes:v4:<namespace>:<scope>:<fieldsKey>
 *
 * `scope='*'` / `fieldsKey='*'` 表示全量默认字段集。读写一律精确匹配，
 * 切片不得用全量记录冒充，全量也不得用切片冒充。
 *
 * v3 及更早的 `authorized-routes:<namespace>` / `authorized-routes` 只能作为
 * **全量**记录的迁移来源：读到时写成 v4 全量记录并删除旧键；切片读取不碰它们。
 */
export const KBN01_ROUTES_PERSISTENCE_SCHEMA_VERSION = 4
export const KBN01_ROUTES_PERSISTENCE_TTL_MS = 24 * 60 * 60 * 1000

const LEGACY_SCHEMA_VERSION = 3
const DB_NAME = 'realtime-dashboard-kbn01'
const DB_VERSION = 1
const STORE_NAME = 'routes'
const RECORD_KEY = 'authorized-routes'
const V4_RECORD_PREFIX = `${RECORD_KEY}:v${KBN01_ROUTES_PERSISTENCE_SCHEMA_VERSION}`

export type Kbn01RoutesPersistenceScope = Kbn01RoutesScope

export type PersistedKbn01RoutesRecord = {
  namespace: string
  schemaVersion: number
  fetchedAt: number
  /** `bigsscode` 切片键；`*` 表示全量。 */
  scope: string
  /** 字段投影键；`*` 表示默认完整字段集。 */
  fieldsKey: string
  routes: Kbn01RouteOption[]
}

export function isKbn01RoutesPersistenceFresh(
  fetchedAt: number,
  now: number,
  ttlMs: number = KBN01_ROUTES_PERSISTENCE_TTL_MS,
): boolean {
  if (!Number.isFinite(fetchedAt) || !Number.isFinite(now) || ttlMs <= 0) return false
  return now - fetchedAt < ttlMs
}

export function shouldBackgroundRefreshKbn01Routes(
  fetchedAt: number,
  now: number,
  memoryTtlMs: number,
): boolean {
  if (!Number.isFinite(fetchedAt) || !Number.isFinite(now) || memoryTtlMs <= 0) return true
  return now - fetchedAt >= memoryTtlMs
}

/** 只有“全量 + 默认字段集”才允许把 legacy 记录当作迁移来源。 */
export function isKbn01RoutesFullPersistenceScope(scope?: Kbn01RoutesPersistenceScope): boolean {
  return kbn01RoutesScopeKey(scope?.bigsscode) === '*'
    && kbn01RoutesFieldsKey(scope?.fields) === '*'
}

/** v4 记录键；导出的纯函数同时用于测试与运行时。 */
export function buildKbn01RoutesPersistenceKey(
  namespace: string,
  scope?: Kbn01RoutesPersistenceScope,
): string {
  return [
    V4_RECORD_PREFIX,
    namespace,
    kbn01RoutesScopeKey(scope?.bigsscode),
    kbn01RoutesFieldsKey(scope?.fields),
  ].join(':')
}

function legacyNamespacedRecordKey(namespace: string): string {
  return `${RECORD_KEY}:${namespace}`
}

function havePersistedRoutes(value: unknown): value is { fetchedAt: number; routes: unknown[] } {
  if (!value || typeof value !== 'object') return false
  const record = value as { fetchedAt?: unknown; routes?: unknown }
  return typeof record.fetchedAt === 'number'
    && Number.isFinite(record.fetchedAt)
    && Array.isArray(record.routes)
}

/** v4 记录精确匹配 namespace + scope + fields；不匹配一律视为未命中。 */
export function normalizePersistedKbn01RoutesRecord(
  value: unknown,
  namespace: string,
  scope?: Kbn01RoutesPersistenceScope,
): PersistedKbn01RoutesRecord | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Partial<PersistedKbn01RoutesRecord>
  if (record.namespace !== namespace) return null
  if (record.schemaVersion !== KBN01_ROUTES_PERSISTENCE_SCHEMA_VERSION) return null
  if (record.scope !== kbn01RoutesScopeKey(scope?.bigsscode)) return null
  if (record.fieldsKey !== kbn01RoutesFieldsKey(scope?.fields)) return null
  if (!havePersistedRoutes(record)) return null
  return {
    namespace,
    schemaVersion: KBN01_ROUTES_PERSISTENCE_SCHEMA_VERSION,
    fetchedAt: record.fetchedAt,
    scope: record.scope,
    fieldsKey: record.fieldsKey,
    routes: record.routes as Kbn01RouteOption[],
  }
}

/**
 * v3 legacy 记录 → v4 全量记录。`allowMissingNamespace` 只用于旧版全局键
 * `authorized-routes`（该键可能早于 namespace 字段存在）。
 */
export function normalizeKbn01RoutesLegacyRecord(
  value: unknown,
  namespace: string,
  options: { allowMissingNamespace?: boolean } = {},
): PersistedKbn01RoutesRecord | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Partial<PersistedKbn01RoutesRecord>
  if (record.schemaVersion !== LEGACY_SCHEMA_VERSION) return null
  if (typeof record.namespace === 'string') {
    if (record.namespace !== namespace) return null
  } else if (!options.allowMissingNamespace) {
    return null
  }
  if (!havePersistedRoutes(record)) return null
  return {
    namespace,
    schemaVersion: KBN01_ROUTES_PERSISTENCE_SCHEMA_VERSION,
    fetchedAt: record.fetchedAt,
    scope: '*',
    fieldsKey: '*',
    routes: record.routes as Kbn01RouteOption[],
  }
}

function isBrowserEnvironment(): boolean {
  return typeof indexedDB !== 'undefined'
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'))
  })
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
  })
}

function transactionToPromise(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'))
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'))
  })
}

async function readDatabaseValue(database: IDBDatabase, key: string): Promise<unknown> {
  const transaction = database.transaction(STORE_NAME, 'readonly')
  return requestToPromise(transaction.objectStore(STORE_NAME).get(key))
}

async function readDatabaseKeys(database: IDBDatabase): Promise<IDBValidKey[]> {
  const transaction = database.transaction(STORE_NAME, 'readonly')
  return requestToPromise(transaction.objectStore(STORE_NAME).getAllKeys())
}

async function migrateLegacyRecord(
  database: IDBDatabase,
  namespace: string,
): Promise<PersistedKbn01RoutesRecord | null> {
  const candidates: Array<{ key: string; allowMissingNamespace: boolean }> = [
    { key: legacyNamespacedRecordKey(namespace), allowMissingNamespace: false },
    // 旧版全局键：只在记录本身没有 namespace 时才接受（有 namespace 时必须匹配当前会话）。
    { key: RECORD_KEY, allowMissingNamespace: true },
  ]
  for (const candidate of candidates) {
    const raw = await readDatabaseValue(database, candidate.key)
    const legacy = normalizeKbn01RoutesLegacyRecord(raw, namespace, {
      allowMissingNamespace: candidate.allowMissingNamespace,
    })
    if (!legacy) continue
    // 迁移是 best-effort：即使写回失败，本次读到的记录仍可先供内存缓存使用。
    try {
      const transaction = database.transaction(STORE_NAME, 'readwrite')
      const store = transaction.objectStore(STORE_NAME)
      store.put(legacy, buildKbn01RoutesPersistenceKey(namespace))
      store.delete(candidate.key)
      await transactionToPromise(transaction)
    } catch {
      // ignore: IndexedDB 写回失败时由内存缓存继续兜底。
    }
    return legacy
  }
  return null
}

export async function readPersistedKbn01Routes(
  namespace = 'unscoped',
  scope?: Kbn01RoutesPersistenceScope,
): Promise<PersistedKbn01RoutesRecord | null> {
  if (!isBrowserEnvironment()) return null
  let database: IDBDatabase | undefined
  try {
    database = await openDatabase()
    const raw = await readDatabaseValue(database, buildKbn01RoutesPersistenceKey(namespace, scope))
    const record = normalizePersistedKbn01RoutesRecord(raw, namespace, scope)
    if (record) return record
    // legacy 只能补全量默认字段集；切片读取直接视为未命中。
    if (!isKbn01RoutesFullPersistenceScope(scope)) return null
    return await migrateLegacyRecord(database, namespace)
  } catch {
    return null
  } finally {
    database?.close()
  }
}

export async function writePersistedKbn01Routes(
  routes: readonly Kbn01RouteOption[],
  fetchedAt: number = Date.now(),
  namespace = 'unscoped',
  isCurrent: () => boolean = () => true,
  scope?: Kbn01RoutesPersistenceScope,
): Promise<void> {
  if (!isBrowserEnvironment()) return
  let database: IDBDatabase | undefined
  try {
    database = await openDatabase()
    if (!isCurrent()) return
    const record: PersistedKbn01RoutesRecord = {
      namespace,
      schemaVersion: KBN01_ROUTES_PERSISTENCE_SCHEMA_VERSION,
      fetchedAt,
      scope: kbn01RoutesScopeKey(scope?.bigsscode),
      fieldsKey: kbn01RoutesFieldsKey(scope?.fields),
      routes: [...routes],
    }
    const transaction = database.transaction(STORE_NAME, 'readwrite')
    const store = transaction.objectStore(STORE_NAME)
    store.put(record, buildKbn01RoutesPersistenceKey(namespace, scope))
    if (isKbn01RoutesFullPersistenceScope(scope)) {
      // 全量记录已经覆盖 legacy 的数据，顺手清掉旧键，避免下次再迁移一遍。
      store.delete(legacyNamespacedRecordKey(namespace))
      store.delete(RECORD_KEY)
    }
    await transactionToPromise(transaction)
  } catch {
    // IndexedDB 不可用/异常时静默回退内存缓存，不影响主流程。
  } finally {
    database?.close()
  }
}

/**
 * 不传 scope 时清理该 namespace 的**全部切片**（会话切换语义）；
 * 传 scope 时只清理精确匹配的那一条（过期记录清理）。
 */
export async function clearPersistedKbn01Routes(
  namespace = 'unscoped',
  scope?: Kbn01RoutesPersistenceScope,
): Promise<void> {
  if (!isBrowserEnvironment()) return
  let database: IDBDatabase | undefined
  try {
    database = await openDatabase()
    if (scope) {
      const transaction = database.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).delete(buildKbn01RoutesPersistenceKey(namespace, scope))
      await transactionToPromise(transaction)
      return
    }

    const prefix = `${V4_RECORD_PREFIX}:${namespace}:`
    const legacyKeys = new Set([legacyNamespacedRecordKey(namespace), RECORD_KEY])
    const keys = await readDatabaseKeys(database)
    const transaction = database.transaction(STORE_NAME, 'readwrite')
    const store = transaction.objectStore(STORE_NAME)
    for (const key of keys) {
      if (typeof key === 'string' && (key.startsWith(prefix) || legacyKeys.has(key))) {
        store.delete(key)
      }
    }
    await transactionToPromise(transaction)
  } catch {
    // 清理失败不应阻塞会话切换；下一次读取仍按 namespace 隔离。
  } finally {
    database?.close()
  }
}
