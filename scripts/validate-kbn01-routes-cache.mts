import assert from 'node:assert/strict'
import {
  buildKbn01RoutesCacheIdentity,
  buildKbn01RoutesQueryString,
  kbn01RoutesFieldsKey,
  kbn01RoutesScopeKey,
  normalizeKbn01RoutesBigsscode,
  normalizeKbn01RoutesFields,
} from '../src/api/kbn01RoutesScope.ts'
import {
  buildKbn01RoutesPersistenceKey,
  isKbn01RoutesFullPersistenceScope,
  isKbn01RoutesPersistenceFresh,
  KBN01_ROUTES_PERSISTENCE_SCHEMA_VERSION,
  KBN01_ROUTES_PERSISTENCE_TTL_MS,
  normalizeKbn01RoutesLegacyRecord,
  normalizePersistedKbn01RoutesRecord,
  shouldBackgroundRefreshKbn01Routes,
} from '../src/api/kbn01RoutesPersistence.ts'

const now = 1_700_000_000_000

// ── scope / fields 规范化 ────────────────────────────────────────────────
assert.equal(normalizeKbn01RoutesBigsscode('  dep5  '), 'dep5', 'bigsscode should be trimmed')
assert.equal(normalizeKbn01RoutesBigsscode(' LCT_MESSMT '), 'dep6', 'second-phase SMT uses its explicit C# alias')
assert.equal(normalizeKbn01RoutesBigsscode('LCT_MES3HSMT'), 'LCT_MES3HSMT', 'third-phase SMT is a separate account')
assert.equal(normalizeKbn01RoutesBigsscode('unknown-account'), 'unknown-account', 'unknown scope must never widen to full catalog')
assert.equal(buildKbn01RoutesQueryString('LCT_MESSMT'), '?bigsscode=dep6')
assert.equal(normalizeKbn01RoutesBigsscode('   '), '', 'blank bigsscode means full catalog')
assert.equal(normalizeKbn01RoutesBigsscode(undefined), '', 'missing bigsscode means full catalog')
assert.deepEqual(
  normalizeKbn01RoutesFields([' sscode ', 'routeId', 'routeId', '']),
  ['routeId', 'sscode'],
  'fields should be trimmed, deduplicated and sorted',
)
assert.deepEqual(normalizeKbn01RoutesFields(undefined), [], 'missing fields means default projection')
assert.equal(kbn01RoutesScopeKey(''), '*', 'empty scope uses the full-catalog marker')
assert.equal(kbn01RoutesScopeKey(' dep5 '), 'dep5')
assert.equal(kbn01RoutesFieldsKey([]), '*', 'default projection uses the wildcard marker')
assert.equal(kbn01RoutesFieldsKey(['sscode', 'routeId']), 'routeId,sscode')

// ── URL 构造：全量必须保持既有 URL，切片/投影才带参数 ─────────────────────
assert.equal(buildKbn01RoutesQueryString(), '', 'full catalog keeps the existing URL')
assert.equal(buildKbn01RoutesQueryString('   '), '', 'blank scope is still the full catalog')
{
  const slice = new URLSearchParams(buildKbn01RoutesQueryString('  dep5  '))
  assert.equal(slice.get('bigsscode'), 'dep5')
  assert.equal(slice.get('fields'), null)

  const projected = new URLSearchParams(buildKbn01RoutesQueryString(
    'dep5',
    ['sscode', 'routeId', 'routeId'],
  ))
  assert.equal(projected.get('bigsscode'), 'dep5')
  assert.equal(projected.get('fields'), 'routeId,sscode', 'fields are canonicalized before the request')

  const fieldsOnly = new URLSearchParams(buildKbn01RoutesQueryString(undefined, ['routeId', 'sscode']))
  assert.equal(fieldsOnly.get('bigsscode'), null)
  assert.equal(fieldsOnly.get('fields'), 'routeId,sscode')
}

// ── 内存缓存身份：namespace + scope + fields，切片与全量互不冒充 ───────────
assert.equal(
  buildKbn01RoutesCacheIdentity('ns', '', []),
  buildKbn01RoutesCacheIdentity('ns'),
  'empty scope/fields normalize to the full-catalog identity',
)
assert.notEqual(
  buildKbn01RoutesCacheIdentity('ns', 'dep5'),
  buildKbn01RoutesCacheIdentity('ns'),
  'a slice must not share the full-catalog cache identity',
)
assert.notEqual(
  buildKbn01RoutesCacheIdentity('ns', undefined, ['routeId', 'sscode']),
  buildKbn01RoutesCacheIdentity('ns'),
  'a field projection must not share the default-projection identity',
)
assert.equal(
  buildKbn01RoutesCacheIdentity('ns', 'dep5', ['sscode', 'routeId']),
  buildKbn01RoutesCacheIdentity('ns', ' dep5 ', ['routeId', 'sscode', 'routeId']),
  'equivalent scope/fields spellings must share one identity',
)
assert.notEqual(
  buildKbn01RoutesCacheIdentity('ns-a', 'dep5'),
  buildKbn01RoutesCacheIdentity('ns-b', 'dep5'),
  'cache identities are session-namespaced',
)

// ── IndexedDB v4 记录键 ───────────────────────────────────────────────────
assert.equal(KBN01_ROUTES_PERSISTENCE_SCHEMA_VERSION, 4)
assert.equal(
  buildKbn01RoutesPersistenceKey('ns'),
  'authorized-routes:v4:ns:*:*',
  'full default record key',
)
assert.equal(
  buildKbn01RoutesPersistenceKey('ns', { bigsscode: 'dep5' }),
  'authorized-routes:v4:ns:dep5:*',
  'slice record key',
)
assert.equal(
  buildKbn01RoutesPersistenceKey('ns', { fields: ['sscode', 'routeId'] }),
  'authorized-routes:v4:ns:*:routeId,sscode',
  'projected record key',
)
assert.equal(
  buildKbn01RoutesPersistenceKey('ns', { bigsscode: 'dep5', fields: ['routeId', 'sscode'] }),
  'authorized-routes:v4:ns:dep5:routeId,sscode',
  'composed slice + projection key',
)

// ── v4 记录精确匹配 scope + fields ────────────────────────────────────────
const fullRecord = {
  namespace: 'ns',
  schemaVersion: 4,
  fetchedAt: now,
  scope: '*',
  fieldsKey: '*',
  routes: [],
}
assert.ok(normalizePersistedKbn01RoutesRecord(fullRecord, 'ns'))
assert.ok(normalizePersistedKbn01RoutesRecord(fullRecord, 'ns', { bigsscode: '' }))
assert.equal(
  normalizePersistedKbn01RoutesRecord(fullRecord, 'ns', { bigsscode: 'dep5' }),
  null,
  'a full record cannot satisfy a slice read',
)
const sliceRecord = { ...fullRecord, scope: 'dep5' }
assert.ok(normalizePersistedKbn01RoutesRecord(sliceRecord, 'ns', { bigsscode: ' dep5 ' }))
assert.equal(
  normalizePersistedKbn01RoutesRecord(sliceRecord, 'ns'),
  null,
  'a slice record cannot satisfy the full read',
)
const projectedRecord = { ...fullRecord, fieldsKey: 'routeId,sscode' }
assert.ok(normalizePersistedKbn01RoutesRecord(projectedRecord, 'ns', { fields: ['sscode', 'routeId'] }))
assert.equal(
  normalizePersistedKbn01RoutesRecord(projectedRecord, 'ns'),
  null,
  'a projected record cannot satisfy the default-projection read',
)
assert.equal(normalizePersistedKbn01RoutesRecord(fullRecord, 'other-ns'), null)
assert.equal(normalizePersistedKbn01RoutesRecord({ ...fullRecord, schemaVersion: 3 }, 'ns'), null)
assert.equal(normalizePersistedKbn01RoutesRecord({ ...fullRecord, fetchedAt: Number.NaN }, 'ns'), null)

// ── legacy（schema 3 / 无 namespace）只能迁移为全量记录 ───────────────────
const legacyRecord = { namespace: 'ns', schemaVersion: 3, fetchedAt: now, routes: [] }
const migrated = normalizeKbn01RoutesLegacyRecord(legacyRecord, 'ns')
assert.ok(migrated, 'schema 3 record should migrate')
assert.equal(migrated.schemaVersion, 4)
assert.equal(migrated.scope, '*', 'legacy data is only the full default catalog')
assert.equal(migrated.fieldsKey, '*')
assert.equal(
  normalizeKbn01RoutesLegacyRecord({ ...legacyRecord, namespace: 'other-ns' }, 'ns'),
  null,
  'legacy record owned by another namespace must be ignored',
)
const unscopedLegacyRecord = { schemaVersion: 3, fetchedAt: now, routes: [] }
assert.equal(
  normalizeKbn01RoutesLegacyRecord(unscopedLegacyRecord, 'ns'),
  null,
  'namespace-less legacy key is not accepted for namespaced reads by default',
)
assert.ok(
  normalizeKbn01RoutesLegacyRecord(unscopedLegacyRecord, 'ns', { allowMissingNamespace: true }),
  'the old global key may migrate into the current namespace',
)
assert.equal(
  normalizeKbn01RoutesLegacyRecord({ ...legacyRecord, schemaVersion: 4 }, 'ns'),
  null,
  'v4 records do not take the legacy migration path',
)
assert.ok(isKbn01RoutesFullPersistenceScope())
assert.ok(isKbn01RoutesFullPersistenceScope({ bigsscode: '   ', fields: [] }))
assert.equal(isKbn01RoutesFullPersistenceScope({ bigsscode: 'dep5' }), false)
assert.equal(isKbn01RoutesFullPersistenceScope({ fields: ['routeId'] }), false)

// ── TTL / 后台刷新 ────────────────────────────────────────────────────────
assert.ok(isKbn01RoutesPersistenceFresh(now - 1_000, now, KBN01_ROUTES_PERSISTENCE_TTL_MS))
assert.equal(
  isKbn01RoutesPersistenceFresh(now - KBN01_ROUTES_PERSISTENCE_TTL_MS, now, KBN01_ROUTES_PERSISTENCE_TTL_MS),
  false,
)
assert.equal(isKbn01RoutesPersistenceFresh(now - KBN01_ROUTES_PERSISTENCE_TTL_MS - 1, now), false)
assert.equal(shouldBackgroundRefreshKbn01Routes(now - 30_000, now, 120_000), false)
assert.equal(shouldBackgroundRefreshKbn01Routes(now - 180_000, now, 120_000), true)

console.log('validate-kbn01-routes-cache: ok')
