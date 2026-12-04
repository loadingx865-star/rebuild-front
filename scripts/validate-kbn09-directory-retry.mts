import assert from 'node:assert/strict'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from 'axios'
import { httpClient } from '../src/api/http.ts'
import { clearDashboardDirectoryCache, fetchDashboardDirectory } from '../src/api/dashboardDirectory.ts'
import { clearDashboardRouteCatalog, fetchRealDashboardFilterOptions } from '../src/api/dashboardFilters.ts'
import {
  clearEquipmentMaintenanceTblssLineCache,
  fetchEquipmentMaintenanceAllTblssLines,
  fetchEquipmentMaintenanceTblssLines,
  peekEquipmentMaintenanceTblssLines,
} from '../src/api/kbn09EquipmentMaintenanceMesApi.ts'
import { loadEquipmentMaintenanceLineOptions } from '../src/api/kbn09EquipmentMaintenancePortalSnapshot.ts'
import { getAuthCacheNamespace } from '../src/security/authCacheSession.ts'

// Every request uses an in-memory HTTP adapter; no browser or business source is opened.
const tests: Array<[string, () => Promise<void>]> = []
const test = (name: string, run: () => Promise<void>) => tests.push([name, run])
const scope = { factoryCode: 'HZ', departmentId: '3' }
const query = { base: '惠州', department: '当前源部门' }
const line = { sscode: 'L1', workshop: 'SMT', processSection: '' }
const originalAdapter = httpClient.defaults.adapter

function reply(config: InternalAxiosRequestConfig, data: unknown, state = 'FRESH') {
  return { config, data, status: 200, statusText: 'OK', headers: new AxiosHeaders({ 'x-kAnBaN-fIlTeR-sTaTe': state }) }
}

function unavailable(config: InternalAxiosRequestConfig, status = 503) {
  throw new AxiosError('directory unavailable', 'ERR_BAD_RESPONSE', config, undefined, {
    ...reply(config, { code: status === 403 ? 'ACCESS_DENIED' : 'SOURCE_UNAVAILABLE', data: null }),
    status,
  })
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

async function withClock(run: (clock: { advance: (ms: number) => Promise<void>; delays: () => number[] }) => Promise<void>) {
  const originalNow = Date.now
  const originalSetTimeout = window.setTimeout
  let now = originalNow()
  let nextId = 0
  const timers = new Map<number, { at: number; callback: () => void }>()
  Date.now = () => now
  window.setTimeout = ((callback: () => void, delay: number) => {
    const id = ++nextId
    timers.set(id, { at: now + delay, callback })
    return id
  }) as typeof window.setTimeout
  try {
    await run({
      advance: async (ms) => {
        now += ms
        for (const [id, timer] of timers) {
          if (timer.at <= now) { timers.delete(id); timer.callback() }
        }
        await nextTurn()
      },
      delays: () => [...timers.values()].map((timer) => timer.at - now),
    })
    assert.equal(timers.size, 0, 'retry waits must settle')
  } finally {
    Date.now = originalNow
    window.setTimeout = originalSetTimeout
  }
}

async function seedRoutes() {
  await fetchRealDashboardFilterOptions('equipment_maintenance')
}

function routes() {
  return [{ routeId: 'kbn09-hz-dept3-day', factoryCode: 'HZ', bigsscode: '3',
    departmentName: query.department, kanbanType: 'DayTV', segcode: 'NONE', paramAlias: 'MAINTENANCE' }]
}

test('200 SYNCING empty waits for publication before exposing line candidates', async () => {
  await withClock(async (clock) => {
    let calls = 0
    httpClient.defaults.adapter = async (config) => reply(config, ++calls === 1 ? [] : [line], calls === 1 ? ' syncing ' : 'FRESH')
    const pending = fetchEquipmentMaintenanceTblssLines(scope)
    await nextTurn()
    assert.deepEqual(clock.delays(), [2000])
    await clock.advance(2000)
    assert.deepEqual(await pending, [line])
    assert.equal(calls, 2)
  })
})

test('base and latest AMS department resolve to line options after SYNCING', async () => {
  await withClock(async (clock) => {
    let lineCalls = 0
    const paths: string[] = []
    httpClient.defaults.adapter = async (config) => {
      paths.push(config.url!)
      if (config.url!.endsWith('/routes')) return reply(config, routes())
      if (config.url!.endsWith('/workshops')) return reply(config, [])
      assert.match(config.url!, /departments\/HZ\/3\/tblss-lines$/)
      lineCalls += 1
      return reply(config, lineCalls === 1 ? [] : [line], lineCalls === 1 ? 'SYNCING' : 'FRESH')
    }
    await seedRoutes()
    const pending = loadEquipmentMaintenanceLineOptions(query)
    await nextTurn()
    assert.deepEqual(clock.delays(), [2000])
    await clock.advance(2000)
    assert.deepEqual(await pending, { line: ['L1'] })
    assert.equal(paths.filter((path) => path.endsWith('/workshops')).length, 1)
  })
})

test('exhausted SYNCING rejects after 20 seconds and recovery is fetched again', async () => {
  await withClock(async (clock) => {
    let calls = 0
    httpClient.defaults.adapter = async (config) => { calls += 1; return reply(config, [], 'SYNCING') }
    const rejected = assert.rejects(fetchEquipmentMaintenanceTblssLines(scope), { code: 'DATA_WARMING_UP' })
    void rejected.catch(() => {})
    await nextTurn()
    for (let retry = 0; retry < 10; retry += 1) await clock.advance(2000)
    await rejected
    assert.equal(calls, 11)
    assert.deepEqual(peekEquipmentMaintenanceTblssLines(scope), [])
    httpClient.defaults.adapter = async (config) => { calls += 1; return reply(config, [line]) }
    assert.deepEqual(await fetchEquipmentMaintenanceTblssLines(scope), [line])
    assert.equal(calls, 12)
  })
})

for (const [state, data] of [['FRESH', []], ['STALE', [line]], ['SYNCING', [line]]] as const) {
  test(`${state} ${data.length ? 'last-good lines' : 'empty directory'} remains usable`, async () => {
    let calls = 0
    httpClient.defaults.adapter = async (config) => { calls += 1; return reply(config, data, state) }
    assert.deepEqual(await fetchEquipmentMaintenanceTblssLines(scope), data)
    assert.deepEqual(await fetchEquipmentMaintenanceTblssLines(scope), data)
    assert.equal(calls, 1)
  })
}

test('successful line cache expires so later publications are visible', async () => {
  await withClock(async (clock) => {
    let calls = 0
    httpClient.defaults.adapter = async (config) => reply(config, [{ ...line, sscode: `L${++calls}` }])
    assert.equal((await fetchEquipmentMaintenanceTblssLines(scope))[0]!.sscode, 'L1')
    await clock.advance(30_001)
    assert.deepEqual(peekEquipmentMaintenanceTblssLines(scope), [])
    assert.equal((await fetchEquipmentMaintenanceTblssLines(scope))[0]!.sscode, 'L2')
    assert.equal(calls, 2)
  })
})

test('parallel dropdowns share one fan-out, retaining workshop-only lines', async () => {
  const paths: string[] = []
  httpClient.defaults.adapter = async (config) => {
    paths.push(config.url!)
    return reply(config, config.url!.endsWith('/workshops') ? [{ workshop: 'SMT' }]
      : config.url!.includes('?') ? [{ ...line, sscode: 'L2', processSection: '贴片' }] : [line])
  }
  const [first, second] = await Promise.all([
    fetchEquipmentMaintenanceAllTblssLines(scope, { force: true }),
    fetchEquipmentMaintenanceAllTblssLines(scope, { force: true }),
  ])
  assert.deepEqual(first.map((item) => item.sscode), ['L1', 'L2'])
  assert.deepEqual(second, first)
  assert.equal(paths.length, 3)
  assert.equal(new Set(paths).size, 3)
})

test('factory, department and workshop caches remain isolated', async () => {
  let calls = 0
  httpClient.defaults.adapter = async (config) => reply(config, [{ ...line, sscode: `L${++calls}` }])
  const selections = [
    [scope, {}], [scope, { workshop: 'SMT' }],
    [{ ...scope, departmentId: '5' }, {}], [{ ...scope, factoryCode: 'NC' }, {}],
  ] as const
  for (const [index, [selection, options]] of selections.entries()) {
    assert.equal((await fetchEquipmentMaintenanceTblssLines(selection, options))[0]!.sscode, `L${index + 1}`)
  }
  assert.equal((await fetchEquipmentMaintenanceTblssLines(scope))[0]!.sscode, 'L1')
  assert.equal(calls, 4)
})

test('authentication changes discard both remembered lines and old responses', async () => {
  const gate = deferred()
  let calls = 0
  httpClient.defaults.adapter = async (config) => {
    if (++calls === 1) { await gate.promise; return reply(config, [{ ...line, sscode: 'OLD' }]) }
    return reply(config, [{ ...line, sscode: 'NEW' }])
  }
  const old = assert.rejects(fetchEquipmentMaintenanceTblssLines(scope), { code: 'LOAD_CANCELLED' })
  void old.catch(() => {})
  await nextTurn()
  localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ cacheSessionId: 'kbn09-regression-new-session' }))
  assert.deepEqual(peekEquipmentMaintenanceTblssLines(scope), [])
  assert.equal((await fetchEquipmentMaintenanceTblssLines(scope))[0]!.sscode, 'NEW')
  gate.resolve()
  await old
  assert.equal(peekEquipmentMaintenanceTblssLines(scope)[0]!.sscode, 'NEW')
})

test('manual invalidation fences a late response and preserves other boards', async () => {
  const gate = deferred()
  let calls = 0
  httpClient.defaults.adapter = async (config) => {
    if (!config.url!.includes('EQUIPMENT_MAINTENANCE')) return reply(config, ['unrelated'])
    if (++calls === 1) { await gate.promise; return reply(config, [{ ...line, sscode: 'OLD' }]) }
    return reply(config, [{ ...line, sscode: 'NEW' }])
  }
  const unrelatedPath = '/v1/dashboards/UNRELATED/factories'
  await fetchDashboardDirectory(unrelatedPath)
  const old = assert.rejects(fetchEquipmentMaintenanceTblssLines(scope), { code: 'LOAD_CANCELLED' })
  void old.catch(() => {})
  await nextTurn()
  clearEquipmentMaintenanceTblssLineCache()
  assert.equal((await fetchEquipmentMaintenanceTblssLines(scope))[0]!.sscode, 'NEW')
  gate.resolve()
  await old
  assert.equal(peekEquipmentMaintenanceTblssLines(scope)[0]!.sscode, 'NEW')
  httpClient.defaults.adapter = async () => { throw new Error('unrelated cache was cleared') }
  assert.deepEqual(await fetchDashboardDirectory(unrelatedPath), ['unrelated'])
})

test('every caller sharing a fan-out rejects after invalidation during workshop loading', async () => {
  const gate = deferred()
  httpClient.defaults.adapter = async (config) => {
    if (config.url!.endsWith('/workshops')) { await gate.promise; return reply(config, []) }
    return reply(config, [line])
  }
  const rejected = [
    assert.rejects(fetchEquipmentMaintenanceAllTblssLines(scope), { code: 'LOAD_CANCELLED' }),
    assert.rejects(fetchEquipmentMaintenanceAllTblssLines(scope), { code: 'LOAD_CANCELLED' }),
  ]
  for (const pending of rejected) void pending.catch(() => {})
  await nextTurn()
  clearEquipmentMaintenanceTblssLineCache()
  gate.resolve()
  await Promise.all(rejected)
})

test('an empty department cannot turn a failed workshop branch into incomplete success', async () => {
  httpClient.defaults.adapter = async (config) => {
    if (config.url!.endsWith('/workshops')) return reply(config, [{ workshop: 'SMT' }, { workshop: 'PACK' }])
    if (config.url!.includes('workshop=PACK')) return unavailable(config)
    return reply(config, config.url!.includes('workshop=SMT') ? [line] : [])
  }
  await assert.rejects(fetchEquipmentMaintenanceAllTblssLines(scope), { code: 'SOURCE_UNAVAILABLE' })
})

test('failed discovery is propagated through the selected line loader', async () => {
  httpClient.defaults.adapter = async (config) => config.url!.endsWith('/routes')
    ? reply(config, routes()) : unavailable(config)
  await seedRoutes()
  await assert.rejects(loadEquipmentMaintenanceLineOptions(query), { code: 'SOURCE_UNAVAILABLE', status: 503 })
  httpClient.defaults.adapter = async (config) => reply(config, config.url!.endsWith('/workshops') ? [] : [line])
  assert.deepEqual(await loadEquipmentMaintenanceLineOptions(query), { line: ['L1'] })
})

test('a usable department directory remains available if workshop enrichment fails', async () => {
  httpClient.defaults.adapter = async (config) => config.url!.endsWith('/workshops')
    ? unavailable(config) : reply(config, [line])
  assert.deepEqual(await fetchEquipmentMaintenanceAllTblssLines(scope), [line])
})

test('access failure is propagated instead of falling back to another directory', async () => {
  let calls = 0
  httpClient.defaults.adapter = async (config) => { calls += 1; return unavailable(config, 403) }
  await assert.rejects(fetchEquipmentMaintenanceAllTblssLines(scope), { status: 403 })
  assert.equal(calls, 1)
})

let failed = 0
try {
  for (const [name, run] of tests) {
    localStorage.clear()
    getAuthCacheNamespace()
    clearEquipmentMaintenanceTblssLineCache()
    clearDashboardDirectoryCache()
    clearDashboardRouteCatalog('EQUIPMENT_MAINTENANCE')
    httpClient.defaults.adapter = async () => { throw new Error('unexpected regression request') }
    try {
      await run()
      process.stdout.write(`PASS ${name}\n`)
    } catch (error) {
      failed += 1
      console.error(`FAIL ${name}`, error)
    }
  }
} finally {
  httpClient.defaults.adapter = originalAdapter
  clearEquipmentMaintenanceTblssLineCache()
  clearDashboardDirectoryCache()
  clearDashboardRouteCatalog('EQUIPMENT_MAINTENANCE')
  localStorage.clear()
  getAuthCacheNamespace()
}
process.stdout.write(`KBN-09 directory regressions: ${tests.length - failed}/${tests.length} passed (in-memory data only)\n`)
process.exitCode = failed ? 1 : 0
