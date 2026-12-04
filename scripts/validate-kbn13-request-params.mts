import assert from 'node:assert/strict'
import { fetchDashboardSnapshot } from '../src/api/dashboardSnapshots.ts'
import { fetchHmiWorkOrderSnapshot } from '../src/api/legacyDashboardSnapshots.ts'
import { httpClient } from '../src/api/http.ts'

// Development-only transport contract: the adapter never opens a connection.
const previousAdapter = httpClient.defaults.adapter
const observedUrls: string[] = []
httpClient.defaults.adapter = async (config) => {
  observedUrls.push(String(config.url))
  return {
    config,
    status: 200,
    statusText: 'OK',
    headers: {},
    data: { header: { processVariant: 'SMT' }, workOrderTable: { kind: 'SMT', rows: [] } },
  }
}

try {
  await fetchHmiWorkOrderSnapshot({
    routeId: 'KBN13_SYNTHETIC_SMT',
    bigsscode: ' Workshop（贴片） ',
    SSCODE: ' A,A,,B ',
    process: '贴片',
  })
  const raw = new URL(observedUrls.at(-1)!, 'http://development.invalid')
  assert.equal(raw.searchParams.get('bigsscode'), ' Workshop（贴片） ')
  assert.equal(raw.searchParams.get('SSCODE'), ' A,A,,B ')
  assert.equal(raw.searchParams.get('process'), '贴片')

  await fetchDashboardSnapshot('HMI_WORK_ORDER_WIP', 'KBN13_SYNTHETIC_SMT', {
    queryParams: { SSCODE: '' },
  })
  const empty = new URL(observedUrls.at(-1)!, 'http://development.invalid')
  assert.equal(empty.searchParams.has('SSCODE'), true)
  assert.equal(empty.searchParams.get('SSCODE'), '')

  await fetchDashboardSnapshot('SMT_MAINBOARD_REPAIR', 'KBN16_SYNTHETIC', {
    queryParams: { projectCode: ' PROJECT ', empty: '' },
  })
  const legacy = new URL(observedUrls.at(-1)!, 'http://development.invalid')
  assert.equal(legacy.searchParams.get('projectCode'), 'PROJECT')
  assert.equal(legacy.searchParams.has('empty'), false)
  assert.equal(observedUrls.length, 3)
  console.log('PASS: HMI raw parameters, explicit empty scope, other-dashboard compatibility (3 development checks)')
} finally {
  httpClient.defaults.adapter = previousAdapter
}
