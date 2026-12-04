import assert from 'node:assert/strict'
import { httpClient } from '../src/utils/request.ts'
import { fetchWorkOrderQuerySnapshot, resolveWorkOrderQueryLoadTime } from '../src/api/legacyDashboardSnapshots.ts'
import { buildWorkOrderStatusMatrix } from '../src/api/kbn02WorkOrderStatusFlags.ts'

const originalAdapter = httpClient.defaults.adapter
const generatedAt = '2026-10-20T08:00:00+08:00'
const sourceUpdatedAt = '2026-10-19T08:00:00+08:00'
const rows = [
  { mocode: 'MO-NORMAL', workOrderType: 'NORMAL', moPlanQty: 100, moInputQty: 140, offMoqty: 10,
    mesCompleteQty: 25, outputQty: 99, elapsedHours: 80, standardTime: 60 },
  { mocode: 'MO-ZERO', workOrderType: 'NORMAL', moPlanQty: 50, moInputQty: 20,
    mesCompleteQty: 0, outputQty: 99, moUninputQty: 29, wipQty: 18, elapsedHours: 1, standardTime: 60 },
  { mocode: 'MO-REWORK', workOrderType: 'REWORK', moPlanQty: 500, moInputQty: 400, mesCompleteQty: 10 },
]
httpClient.defaults.adapter = async config => ({
  config, status: 200, statusText: 'OK', headers: {},
  data: { generatedAt, sourceUpdatedAt, components: { workOrderWip: { segments: [], rows } } },
})
try {
  const hz = await fetchWorkOrderQuerySnapshot({ routeId: 'metrics-hz', base: '惠州' }, { bypassCache: true })
  assert.equal(hz.error, null)
  assert.ok(hz.data)
  assert.deepEqual(hz.data.workOrderList.map(row => row.orderNo), ['MO-NORMAL', 'MO-ZERO'])
  const [first, second] = hz.data.workOrderList
  assert.equal(first.inputQty, 130, 'detail input subtracts split quantity without capping at plan')
  assert.equal(first.summaryInputQty, 100, 'card input caps each order at its plan')
  assert.equal(first.wipComplete, 25, 'MES completion prefers MOACTQTY over output quantity')
  assert.equal(first.notInputQty, -30, 'missing backend remainder allows a negative computed value')
  assert.equal(first.wip, 105)
  assert.equal(second.wipComplete, 0, 'a real zero must not fall back to output quantity')
  assert.equal(second.notInputQty, 29, 'published backend metrics remain authoritative')
  assert.equal(second.wip, 18)
  const cards = buildWorkOrderStatusMatrix(hz.data.workOrderList)
  assert.equal(cards[0].count, 2, 'first card counts all filtered orders')
  assert.equal(cards[0].metrics[0].value, 120, 'first card sums capped inputs for all orders')
  assert.equal(cards[2].count, 1)
  assert.equal(cards[2].metrics[1].value, 100)
  assert.equal(resolveWorkOrderQueryLoadTime(hz.data), generatedAt)
  assert.equal(resolveWorkOrderQueryLoadTime({ sourceUpdatedAt }), sourceUpdatedAt)

  const nc = await fetchWorkOrderQuerySnapshot({ routeId: 'metrics-nc', base: '南昌' }, { bypassCache: true })
  assert.ok(nc.data)
  assert.equal(nc.data.workOrderList.length, 5, 'Nanchang retains both NORMAL branches and its REWORK row')
  assert.equal(nc.data.workOrderList[0].inputQty, 140, 'Nanchang does not subtract split quantity')
  assert.equal(nc.data.workOrderList[0].summaryInputQty, 140, 'Nanchang does not cap summary input')
  process.stdout.write('PASS KBN-02 metrics: NORMAL filter, split quantity, card totals, MES completion, zero values and freshness\n')
} finally {
  httpClient.defaults.adapter = originalAdapter
}
