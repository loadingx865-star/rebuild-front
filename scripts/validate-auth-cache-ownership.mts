/** Auth cache identity contracts; in-memory storage only, no browser or network. */
import assert from 'node:assert/strict'
import { getAuthCacheNamespace, onAuthCacheSessionChange, withAuthCacheSession } from '../src/security/authCacheSession.ts'

const baseline = {
  token: 'development-cache-owner', tokenExpiresAt: null, scopeSelected: true,
  activeScope: { factoryId: 'HZ', workshopId: 'PK' },
  userProfile: {
    userId: 'development-user', account: 'development-account', displayName: 'Development User',
    roleCodes: ['ROLE_A', 'ROLE_B'], permissions: ['READ_A', 'READ_B'],
    allowedScopes: {
      factories: [{ id: 'HZ', name: 'Factory A' }, { id: 'NC', name: 'Factory B' }],
      workshops: [{ id: 'PK', name: 'Packaging' }],
      lines: [{ id: '32VP3', name: '32VP3' }, { id: '32VP4', name: '32VP4' }], shifts: [],
    },
  },
}
type Snapshot = Record<string, any>
let passed = 0
function save(snapshot: Snapshot): string {
  const before = JSON.stringify(snapshot)
  const persisted = withAuthCacheSession(snapshot)
  assert.equal(JSON.stringify(snapshot), before, 'identity normalization must not mutate the profile or its ordering')
  localStorage.setItem('mioc-auth-snapshot', JSON.stringify(persisted))
  return getAuthCacheNamespace()
}
function test(name: string, mutate: (snapshot: Snapshot) => Snapshot, changes: boolean) {
  const first = save(structuredClone(baseline))
  let notifications = 0
  const unsubscribe = onAuthCacheSessionChange(() => { notifications++ })
  try {
    const next = save(mutate(structuredClone(baseline)))
    assert.equal(next !== first, changes, name)
    assert.equal(notifications, changes ? 1 : 0, name)
    assert.equal(getAuthCacheNamespace(), next)
    assert.equal(notifications, changes ? 1 : 0, 'reading the same namespace does not notify twice')
    passed++
    console.log(`PASS ${name}`)
  } finally { unsubscribe() }
}

test('object key order is irrelevant in profile, active scope and scope nodes', (snapshot) => ({
  userProfile: {
    allowedScopes: {
      ...snapshot.userProfile.allowedScopes,
      factories: snapshot.userProfile.allowedScopes.factories.map(({ id, name }: { id: string; name: string }) => ({ name, id })),
    },
    permissions: snapshot.userProfile.permissions, roleCodes: snapshot.userProfile.roleCodes,
    displayName: snapshot.userProfile.displayName, account: snapshot.userProfile.account, userId: snapshot.userProfile.userId,
  },
  activeScope: { workshopId: 'PK', factoryId: 'HZ' },
  scopeSelected: snapshot.scopeSelected, tokenExpiresAt: snapshot.tokenExpiresAt, token: snapshot.token,
}), false)
test('roles, permissions and known allowed-scope sets ignore ordering and duplicates', (snapshot) => {
  snapshot.userProfile.roleCodes.reverse()
  snapshot.userProfile.permissions = ['READ_B', 'READ_A', 'READ_A']
  snapshot.userProfile.allowedScopes.factories.reverse()
  snapshot.userProfile.allowedScopes.lines.reverse()
  return snapshot
}, false)
test('display name refresh retains the active cache owner', (snapshot) => {
  snapshot.userProfile.displayName = 'Updated Display Name'
  return snapshot
}, false)
test('expiry metadata does not change the owner', (snapshot) => {
  snapshot.tokenExpiresAt = '2099-01-01T00:00:00Z'
  return snapshot
}, false)
for (const [name, mutate] of [
  ['token replacement', (snapshot: Snapshot) => { snapshot.token = 'development-next-token' }],
  ['logout', (snapshot: Snapshot) => { snapshot.token = null; snapshot.userProfile = null; snapshot.activeScope = {} }],
  ['user ID change', (snapshot: Snapshot) => { snapshot.userProfile.userId = 'development-next-user' }],
  ['account change', (snapshot: Snapshot) => { snapshot.userProfile.account = 'development-next-account' }],
  ['role revocation', (snapshot: Snapshot) => { snapshot.userProfile.roleCodes.pop() }],
  ['permission revocation', (snapshot: Snapshot) => { snapshot.userProfile.permissions.pop() }],
  ['active scope change', (snapshot: Snapshot) => { snapshot.activeScope.workshopId = 'OTHER' }],
  ['scope activation change', (snapshot: Snapshot) => { snapshot.scopeSelected = false }],
  ['allowed scope change', (snapshot: Snapshot) => { snapshot.userProfile.allowedScopes.lines.pop() }],
  ['unknown profile security field', (snapshot: Snapshot) => { snapshot.userProfile.dataPolicy = { version: 2 } }],
  ['unknown scope security field', (snapshot: Snapshot) => { snapshot.userProfile.allowedScopes.policyVersion = 2 }],
  ['unknown snapshot security field', (snapshot: Snapshot) => { snapshot.securityVersion = 2 }],
] as const) test(name + ' invalidates caches', (snapshot) => { mutate(snapshot); return snapshot }, true)

const extended = { ...structuredClone(baseline), userProfile: { ...baseline.userProfile, orderedPolicy: ['A', 'B'] } }
const extendedOwner = save(extended)
assert.notEqual(save({ ...extended, userProfile: { ...extended.userProfile, orderedPolicy: ['B', 'A'] } }), extendedOwner,
  'unknown arrays remain order-sensitive rather than being assumed to be sets')
passed++
console.log(`PASS unknown policy arrays retain conservative order semantics`)
console.log(`${passed} auth cache ownership development contracts passed; no real-data acceptance.`)
