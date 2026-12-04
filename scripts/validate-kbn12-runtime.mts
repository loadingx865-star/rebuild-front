import assert from 'node:assert/strict'
import { httpClient } from '../src/api/http.ts'
import { clearDashboardSnapshotCache, fetchDashboardSnapshot } from '../src/api/dashboardSnapshots.ts'
import { sameStencilRows } from '../src/utils/stencilRows.ts'

const rows = [{ stencilNo: 'A', status: '入库', tensionA: null, usedCount: 0 }]
assert.equal(sameStencilRows(rows, structuredClone(rows)), true)
assert.equal(sameStencilRows(rows, [{ ...rows[0]!, status: '使用中' }]), false)
assert.equal(sameStencilRows(rows, [{ ...rows[0]!, tensionA: 0 }]), false)
assert.equal(sameStencilRows(rows, []), false)
assert.equal(sameStencilRows([...rows, { ...rows[0]!, stencilNo: 'B' }], [{ ...rows[0]!, stencilNo: 'B' }, ...rows]), false)

const originalAdapter = httpClient.defaults.adapter
const conditional = new Map<string, boolean>()
let force304 = false
httpClient.defaults.adapter = async (config) => {
  conditional.set(config.url!, Boolean(config.headers.get('If-None-Match')))
  return {
    config, status: force304 ? 304 : 200, statusText: 'OK', headers: { ETag: 'runtime-test' },
    data: force304 ? null : { id: config.url },
  }
}
const url = (route: string) => `/v1/dashboards/STENCIL_STATUS/routes/${route}/snapshot`
try {
  clearDashboardSnapshotCache()
  // 32 entries, touch the oldest via 304, then add one more. The untouched
  // second entry must be evicted, while the touched and latest entries survive.
  for (let i = 0; i < 32; i++) await fetchDashboardSnapshot('STENCIL_STATUS', `R${i}`)
  force304 = true
  const cached = await fetchDashboardSnapshot<{ id: string }>('STENCIL_STATUS', 'R0')
  assert.equal(cached.notModified, true)
  assert.equal(cached.data?.id, url('R0'))
  force304 = false
  await fetchDashboardSnapshot('STENCIL_STATUS', 'R32')
  await fetchDashboardSnapshot('STENCIL_STATUS', 'R0')
  assert.equal(conditional.get(url('R0')), true)
  await fetchDashboardSnapshot('STENCIL_STATUS', 'R32')
  assert.equal(conditional.get(url('R32')), true)
  await fetchDashboardSnapshot('STENCIL_STATUS', 'R1')
  assert.equal(conditional.get(url('R1')), false)

  // Query combinations also consume the same finite budget.
  clearDashboardSnapshotCache('STENCIL_STATUS')
  for (let i = 0; i < 40; i++) {
    await fetchDashboardSnapshot('STENCIL_STATUS', 'ALL', { queryParams: { line: `L${i}` } })
  }
  await fetchDashboardSnapshot('STENCIL_STATUS', 'ALL', { queryParams: { line: 'L0' } })
  assert.equal(conditional.get(`${url('ALL')}?line=L0`), false)
  await fetchDashboardSnapshot('STENCIL_STATUS', 'ALL', { queryParams: { line: 'L39' } })
  assert.equal(conditional.get(`${url('ALL')}?line=L39`), true)
  await fetchDashboardSnapshot('STENCIL_STATUS', 'ALL', { queryParams: { line: 'L39' }, bypassCache: true })
  assert.equal(conditional.get(`${url('ALL')}?line=L39`), false)
  console.log('PASS steel status value reconciliation, bounded route/query cache, 304 LRU and manual refresh')
} finally {
  httpClient.defaults.adapter = originalAdapter
  clearDashboardSnapshotCache()
}
