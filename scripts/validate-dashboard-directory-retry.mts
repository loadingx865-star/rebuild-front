import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from 'axios'
import ts from 'typescript'
import { httpClient } from '../src/api/http.ts'
import {
  clearDashboardDirectoryCache,
  fetchReadyDashboardDirectory as fetchDashboardDirectory,
  fetchDashboardDirectory as fetchImmediateDashboardDirectory,
} from '../src/api/dashboardDirectory.ts'
import { clearDashboardRouteCache, fetchDashboardRoutes } from '../src/api/dashboardSnapshots.ts'
import { clearDashboardRouteCatalog } from '../src/api/dashboardFilters.ts'
import { clearZeroDefectNavigationCache, fetchZeroDefectDepartments } from '../src/api/kbn06ZeroDefectDiscovery.ts'
import { fetchMainboardRepairWorkshops } from '../src/api/kbn16MainboardRepairDiscovery.ts'
import { clearMainboardRepairWorkshopCache } from '../src/api/kbn16MainboardRepairWorkshopCache.ts'
import { getAuthCacheNamespace } from '../src/security/authCacheSession.ts'

// Browser-free contract checks: every HTTP request uses the in-memory adapter.
const tests: Array<[string, () => Promise<void>]> = []
const test = (name: string, run: () => Promise<void>) => tests.push([name, run])
const directoryUrl = '/v1/dashboards/ZERO_DEFECT/factories/LCT_MESSMT/departments'
const repairUrl = '/v1/dashboards/SMT_MAINBOARD_REPAIR/factories/LCT_MESSMT/workshops'
const originalAdapter = httpClient.defaults.adapter

function reply(config: InternalAxiosRequestConfig, data: unknown, state?: string, status = 200) {
  return {
    config, data, status, statusText: String(status),
    headers: new AxiosHeaders(state ? { 'x-kAnBaN-fIlTeR-sTaTe': state } : {}),
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

async function withClock(run: (clock: { advance: (ms: number) => Promise<void>; delays: () => number[]; elapsed: () => number }) => Promise<void>) {
  const originalNow = Date.now
  const originalSetTimeout = window.setTimeout
  const startedAt = originalNow()
  let now = startedAt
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
          if (timer.at <= now) {
            timers.delete(id)
            timer.callback()
          }
        }
        await nextTurn()
      },
      delays: () => [...timers.values()].map((timer) => timer.at - now),
      elapsed: () => now - startedAt,
    })
    assert.equal(timers.size, 0, 'all retry waits must finish')
  } finally {
    Date.now = originalNow
    window.setTimeout = originalSetTimeout
  }
}

test('200 SYNCING empty waits, shares requests, then caches FRESH data', async () => {
  await withClock(async (clock) => {
    let calls = 0
    httpClient.defaults.adapter = async (config) => reply(config,
      { code: 200, data: ++calls === 1 ? [] : ['department'] }, calls === 1 ? ' syncing ' : 'FRESH')
    const first = fetchDashboardDirectory(directoryUrl)
    const second = fetchDashboardDirectory(directoryUrl)
    await nextTurn()
    assert.equal(calls, 1)
    assert.deepEqual(clock.delays(), [2000])
    await clock.advance(2000)
    assert.deepEqual(await first, ['department'])
    assert.deepEqual(await second, ['department'])
    assert.deepEqual(await fetchDashboardDirectory(directoryUrl), ['department'])
    assert.equal(calls, 2)
  })
})

test('immediate directory readers keep SYNCING results without settling a readiness wait', async () => {
  await withClock(async (clock) => {
    let calls = 0
    httpClient.defaults.adapter = async (config) => {
      calls += 1
      return reply(config, calls <= 2 ? [] : ['ready'], calls <= 2 ? 'SYNCING' : 'FRESH')
    }
    const immediate = fetchImmediateDashboardDirectory(directoryUrl)
    const waiting = fetchDashboardDirectory(directoryUrl)
    await nextTurn()
    assert.deepEqual(await immediate, [])
    assert.equal(calls, 2)
    assert.deepEqual(clock.delays(), [2000])
    await clock.advance(2000)
    assert.deepEqual(await waiting, ['ready'])
    assert.equal(calls, 3)
  })
})

test('a late immediate response cannot overwrite the ready directory cache', async () => {
  const gate = deferred<void>()
  let calls = 0
  httpClient.defaults.adapter = async (config) => {
    calls += 1
    if (calls === 1) {
      await gate.promise
      return reply(config, ['old'], 'STALE')
    }
    return reply(config, ['current'], 'FRESH')
  }
  const immediate = fetchImmediateDashboardDirectory(directoryUrl)
  await nextTurn()
  assert.deepEqual(await fetchDashboardDirectory(directoryUrl), ['current'])
  gate.resolve()
  assert.deepEqual(await immediate, ['old'])
  assert.deepEqual(await fetchDashboardDirectory(directoryUrl), ['current'])
  assert.equal(calls, 2)
})

for (const [state, data] of [['FRESH', []], ['STALE', ['last-good']], [undefined, []], ['SYNCING', ['last-good']]] as const) {
  test(`${state ?? 'legacy'} ${data.length ? 'last-good options' : 'empty directory'} is usable`, async () => {
    let calls = 0
    httpClient.defaults.adapter = async (config) => { calls += 1; return reply(config, data, state) }
    assert.deepEqual(await fetchDashboardDirectory(directoryUrl), data)
    assert.deepEqual(await fetchDashboardDirectory(directoryUrl), data)
    assert.equal(calls, 1)
  })
}

test('SYNCING budget is bounded at 20 seconds and an exhausted empty result is not cached', async () => {
  await withClock(async (clock) => {
    let calls = 0
    httpClient.defaults.adapter = async (config) => {
      calls += 1
      const response = reply(config, [], 'SYNCING')
      response.headers.set('Retry-After', '7')
      return response
    }
    const rejected = assert.rejects(fetchDashboardDirectory(directoryUrl), { code: 'DATA_WARMING_UP', status: 200 })
    await nextTurn()
    for (const delay of [7000, 7000, 6000]) {
      assert.deepEqual(clock.delays(), [delay])
      await clock.advance(delay)
    }
    await rejected
    assert.equal(clock.elapsed(), 20_000)
    assert.equal(calls, 4)
    httpClient.defaults.adapter = async (config) => { calls += 1; return reply(config, ['recovered'], 'FRESH') }
    assert.deepEqual(await fetchDashboardDirectory(directoryUrl), ['recovered'])
    assert.equal(calls, 5)
  })
})

for (const status of [202, 503]) {
  test(`${status} warmup still retries using Retry-After and preserves the retry cap`, async () => {
    await withClock(async (clock) => {
      let calls = 0
      httpClient.defaults.adapter = async (config) => {
        if (++calls > 1) return reply(config, ['ready'], 'FRESH')
        const response = reply(config, { code: status === 202 ? '200' : 'DATA_WARMING_UP', data: [], retryAfterMillis: 1 }, undefined, status)
        response.headers.set('Retry-After', '999')
        if (status === 503) throw new AxiosError('warming', 'ERR_BAD_RESPONSE', config, undefined, response)
        return response
      }
      const pending = fetchDashboardDirectory(directoryUrl)
      await nextTurn()
      assert.deepEqual(clock.delays(), [10_000])
      await clock.advance(10_000)
      assert.deepEqual(await pending, ['ready'])
      assert.equal(calls, 2)
    })
  })
}

test('invalid payloads and failed envelopes are not cached as empty success', async () => {
  for (const payload of [{ code: 200, data: null }, { code: 'REQUEST_FAILED', data: [] }]) {
    httpClient.defaults.adapter = async (config) => reply(config, payload, 'FRESH')
    await assert.rejects(fetchDashboardDirectory(directoryUrl))
  }
  httpClient.defaults.adapter = async (config) => reply(config, ['ready'], 'FRESH')
  assert.deepEqual(await fetchDashboardDirectory(directoryUrl), ['ready'])
})

test('invalidating a directory rejects its late response and preserves another board cache', async () => {
  const gate = deferred<void>()
  let calls = 0
  httpClient.defaults.adapter = async (config) => {
    calls += 1
    if (calls === 2) { await gate.promise; return reply(config, ['old'], 'STALE') }
    return reply(config, ['current'], 'FRESH')
  }
  await fetchDashboardDirectory(repairUrl)
  const old = fetchDashboardDirectory(directoryUrl)
  const cancelled = assert.rejects(old, { code: 'LOAD_CANCELLED' })
  await nextTurn()
  clearDashboardDirectoryCache('/v1/dashboards/ZERO_DEFECT/')
  assert.deepEqual(await fetchDashboardDirectory(directoryUrl), ['current'])
  gate.resolve()
  await cancelled
  assert.deepEqual(await fetchDashboardDirectory(directoryUrl), ['current'])
  assert.deepEqual(await fetchDashboardDirectory(repairUrl), ['current'])
  assert.equal(calls, 3)
})

for (const change of ['invalidate', 'session']) {
  test(`${change} during a warming wait stops the old request before another HTTP call`, async () => {
    await withClock(async (clock) => {
      let calls = 0
      httpClient.defaults.adapter = async (config) => { calls += 1; return reply(config, [], 'SYNCING') }
      const old = assert.rejects(fetchDashboardDirectory(directoryUrl), { code: 'LOAD_CANCELLED' })
      await nextTurn()
      if (change === 'invalidate') clearDashboardDirectoryCache('/v1/dashboards/ZERO_DEFECT/')
      else localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ cacheSessionId: 'directory-regression-new-session' }))
      await clock.advance(2000)
      await old
      assert.equal(calls, 1)
      httpClient.defaults.adapter = async (config) => reply(config, ['new-session'], 'FRESH')
      assert.deepEqual(await fetchDashboardDirectory(directoryUrl), ['new-session'])
    })
  })
}

const portal = await readFile(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
const script = portal.slice(portal.indexOf('>') + 1, portal.indexOf('</script>'))
const ast = ts.createSourceFile('Portal.ts', script, ts.ScriptTarget.Latest, true)
const retryNode = ast.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'retryFilterOptions')
assert.ok(retryNode, 'Portal retry function must exist')
const retrySource = ts.transpileModule(`${retryNode.getText(ast)}\nreturn retryFilterOptions`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText

function portalHarness(code: 'zero_defect' | 'motherboard_repair') {
  const events: string[] = []
  const selectedDashboard = { value: { code } as { code: string } | null }
  const filterValues = { value: { base: '惠州', department: 'LCT_MESSMT', workshop: 'SMT', process: 'SMT', line: 'L1', customerType: 'NORMAL' } }
  const filterOptionsMap = { value: { [code]: { workshop: ['old'] } } as Record<string, unknown> }
  const filterOptionsError = { value: {} as Record<string, string> }
  const filterOptionsInflight = new Map<string, Promise<void>>()
  const filterPanelInitInflight = new Map<string, Promise<void>>()
  const showFilterPanel = { value: true }
  const backendCode = code === 'zero_defect' ? 'ZERO_DEFECT' : 'SMT_MAINBOARD_REPAIR'
  const loadGate = deferred<void>()
  const workshopGate = deferred<void>()
  loadGate.resolve()
  workshopGate.resolve()
  const controls = { loadGate: loadGate.promise, workshopGate: workshopGate.promise }
  const bindings: Record<string, unknown> = {
    selectedDashboard, filterValues, filterOptionsMap, filterOptionsError,
    filterOptionsInflight, filterPanelInitInflight, showFilterPanel,
    getAuthCacheNamespace, copyRecord: (value: object) => ({ ...value }),
    clearDashboardRouteCatalog, clearZeroDefectNavigationCache,
    clearDashboardDirectoryCache, clearMainboardRepairWorkshopCache,
    zeroDefectFactoryRequestId: 0, zeroDefectOracleRequestId: 0,
    motherboardRepairWorkshopRequestId: 0, motherboardRepairSnapshotCascadeRequestId: 0,
    routeCascadeOptionsCache: { value: { [code]: {} } },
    loadFilterOptions: async (board: string, force: boolean) => {
      assert.equal(board, code)
      assert.equal(force, true)
      events.push('load')
      await controls.loadGate
      await fetchDashboardRoutes(backendCode)
    },
    loadZeroDefectOracleCascade: async (key: string, values: object) => {
      assert.equal(key, 'department')
      assert.deepEqual(values, filterValues.value)
      filterOptionsMap.value[code] = await fetchZeroDefectDepartments('LCT_MESSMT')
      events.push('cascade')
    },
    loadMainboardRepairWorkshopCascade: async (values: object) => {
      assert.deepEqual(values, filterValues.value)
      await controls.workshopGate
      filterOptionsMap.value[code] = await fetchMainboardRepairWorkshops('LCT_MESSMT')
      events.push('cascade')
    },
    restoreMainboardRepairSnapshotFilters: async (values: object, options: object) => {
      assert.deepEqual(values, filterValues.value)
      assert.deepEqual(options, { fetchIfMissing: true })
      events.push('projects')
    },
    toUserFacingFilterError: () => '筛选加载失败，请重试',
  }
  const retry = new Function(...Object.keys(bindings), retrySource)(...Object.values(bindings)) as () => void
  return {
    retry, events, selectedDashboard, filterValues, showFilterPanel, controls,
    filterOptionsInflight, filterOptionsMap, filterOptionsError,
    settle: async () => { await Promise.all([...filterPanelInitInflight.values()]); await nextTurn() },
  }
}

for (const code of ['zero_defect', 'motherboard_repair'] as const) {
  test(`${code} manual retry reloads routes and selected directory despite populated caches`, async () => {
    const calls: string[] = []
    httpClient.defaults.adapter = async (config) => {
      calls.push(config.url!)
      if (config.url!.endsWith('/routes')) return reply(config, [{ routeId: 'sample', factoryCode: 'LCT_MESSMT', segcode: 'SMT' }])
      return reply(config, code === 'zero_defect' ? ['new-department'] : [{ segcode: 'SMT', segDesc: 'new-workshop' }], 'STALE')
    }
    const backend = code === 'zero_defect' ? 'ZERO_DEFECT' : 'SMT_MAINBOARD_REPAIR'
    const url = code === 'zero_defect' ? directoryUrl : repairUrl
    await fetchDashboardRoutes(backend)
    await fetchDashboardDirectory(url)
    await fetchDashboardDirectory('/v1/dashboards/UNRELATED/factories')
    const harness = portalHarness(code)
    const values = { ...harness.filterValues.value }
    harness.retry()
    await harness.settle()
    assert.deepEqual(harness.events, code === 'zero_defect' ? ['load', 'cascade'] : ['load', 'cascade', 'projects'])
    assert.equal(calls.filter((path) => path.endsWith(`/${backend}/routes`)).length, 2)
    assert.equal(calls.filter((path) => path === url).length, 2)
    await fetchDashboardDirectory('/v1/dashboards/UNRELATED/factories')
    assert.equal(calls.length, 5, 'retry must preserve unrelated directory caches')
    assert.deepEqual(harness.filterValues.value, values)
    assert.deepEqual(harness.filterOptionsError.value, {})
    assert.deepEqual(harness.filterOptionsMap.value[code], code === 'zero_defect'
      ? ['new-department'] : [{ segcode: 'SMT', segDesc: 'new-workshop' }])
  })
}

test('repeated manual retries wait for an existing catalog load and only the latest continues', async () => {
  const harness = portalHarness('motherboard_repair')
  const gate = deferred<void>()
  harness.filterOptionsInflight.set('motherboard_repair', gate.promise)
  httpClient.defaults.adapter = async (config) => reply(config,
    config.url!.endsWith('/routes') ? [{ routeId: 'sample' }] : [{ segcode: 'SMT' }], 'FRESH')
  harness.retry()
  harness.retry()
  await nextTurn()
  assert.deepEqual(harness.events, [])
  gate.resolve()
  await harness.settle()
  assert.deepEqual(harness.events, ['load', 'cascade', 'projects'])
})

for (const change of ['board', 'parent', 'closed', 'session']) {
  test(`manual retry stops restoring cascades after ${change} changes`, async () => {
    const harness = portalHarness('motherboard_repair')
    const gate = deferred<void>()
    harness.controls.loadGate = gate.promise
    httpClient.defaults.adapter = async (config) => reply(config, [{ routeId: 'sample' }])
    harness.retry()
    await nextTurn()
    if (change === 'board') harness.selectedDashboard.value = { code: 'zero_defect' }
    if (change === 'parent') harness.filterValues.value.department = 'another-department'
    if (change === 'closed') harness.showFilterPanel.value = false
    if (change === 'session') localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ cacheSessionId: 'retry-new-session' }))
    gate.resolve()
    await harness.settle()
    assert.deepEqual(harness.events, ['load'])
  })
}

test('manual retry does not restore projects after selection changes during workshop loading', async () => {
  const harness = portalHarness('motherboard_repair')
  const gate = deferred<void>()
  harness.controls.workshopGate = gate.promise
  httpClient.defaults.adapter = async (config) => reply(config,
    config.url!.endsWith('/routes') ? [{ routeId: 'sample' }] : [{ segcode: 'SMT' }], 'FRESH')
  harness.retry()
  await nextTurn()
  harness.filterValues.value.workshop = 'another-workshop'
  gate.resolve()
  await harness.settle()
  assert.deepEqual(harness.events, ['load', 'cascade'])
})

let failed = 0
try {
  for (const [name, run] of tests) {
    clearDashboardDirectoryCache()
    clearDashboardRouteCache()
    clearMainboardRepairWorkshopCache()
    localStorage.clear()
    getAuthCacheNamespace()
    // Any unconfigured test request fails locally rather than reaching a server.
    httpClient.defaults.adapter = async () => { throw new Error('unexpected test request') }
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
  clearDashboardDirectoryCache()
  clearDashboardRouteCache()
  clearMainboardRepairWorkshopCache()
  localStorage.clear()
  getAuthCacheNamespace()
}
process.stdout.write(`dashboard-directory-retry checks: ${tests.length - failed}/${tests.length} passed (in-memory data only)\n`)
process.exitCode = failed ? 1 : 0
