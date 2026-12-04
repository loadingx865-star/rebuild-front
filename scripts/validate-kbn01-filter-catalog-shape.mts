/**
 * KBN-01 filter-catalog 形状回归。
 *
 * 后端（`Kbn01MetadataFilterCatalog` / 文档 `KBN-01.md`）的 `linesBySegcode` 只按
 * `segcode` 成组：同一车间跨制造部时线体取并集，组上没有 `paramAlias`。
 * 前端必须接受这种形状；旧形态（组上带 `paramAlias`，按制造部+车间分别成组）仍需
 * 保持按制造部隔离线体。缺少车间线体组仍应报「筛选目录数据不完整」。
 *
 * 运行：
 *   node --import ./scripts/register-vite-alias.mjs --experimental-strip-types \
 *     scripts/validate-kbn01-filter-catalog-shape.mts
 */
import assert from 'node:assert/strict'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { httpClient } from '../src/utils/request.ts'
import { getAuthCacheNamespace } from '../src/security/authCacheSession.ts'
import {
  clearKbn01PortalCatalog,
  loadKbn01HmiScopedRoutes,
  loadKbn01PortalCascadeOptions,
  loadKbn01TblsegWorkshops,
  loadRestoredKbn01PortalCascadeOptions,
} from '../src/api/kbn01PortalFilters.ts'

type Pending = {
  config: InternalAxiosRequestConfig
  resolve: (response: AxiosResponse) => void
  reject: (error: unknown) => void
}

let requests: Pending[] = []
const originalAdapter = httpClient.defaults.adapter
httpClient.defaults.adapter = (config) => new Promise((resolve, reject) => requests.push({ config, resolve, reject }))

const bigLines = [
  { paramCode: 'HZ-MD1', paramAlias: '制造一部' },
  { paramCode: 'HZ-MD5', paramAlias: '制造五部' },
]
const workshopsByAlias = [
  {
    paramAlias: '制造一部',
    options: [
      { segcode: 'FA5', segdesc: '三期二楼组装车间' },
      { segcode: 'FA2', segdesc: '二期二楼组装车间' },
    ],
  },
  {
    paramAlias: '制造五部',
    options: [
      { segcode: 'FA5', segdesc: '三期二楼组装车间' },
      { segcode: 'FA', segdesc: '制造一厂组装车间' },
    ],
  },
]
const line = (sscode: string, routeId: string) => ({ sscode, routeId, kanbanType: 'BC', processSectionCode: '4' })

/** 当前后端形态：linesBySegcode 只按 segcode 成组，没有 paramAlias。 */
const documentedCatalog = {
  bigLines,
  workshopsByAlias,
  linesBySegcode: [
    { segcode: 'FA5', options: [line('L1', 'route-1'), line('L2', 'route-2')] },
    { segcode: 'FA2', options: [line('L3', 'route-3')] },
    { segcode: 'FA', options: [line('L4', 'route-4')] },
  ],
}

/** 旧形态：每个「制造部 + 车间」一组，组上带 paramAlias。 */
const legacyCatalog = {
  bigLines,
  workshopsByAlias,
  linesBySegcode: [
    { paramAlias: '制造一部', segcode: 'FA5', options: [line('L1', 'route-1')] },
    { paramAlias: '制造五部', segcode: 'FA5', options: [line('L2', 'route-2')] },
    { paramAlias: '制造一部', segcode: 'FA2', options: [line('L3', 'route-3')] },
    { paramAlias: '制造五部', segcode: 'FA', options: [line('L4', 'route-4')] },
  ],
}

const restoredQuery = {
  base: 'HZ',
  department: 'account-A',
  majorLine: '制造五部',
  workshop: '三期二楼组装车间',
}
let passed = 0

function owner(value: string): void {
  localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ token: value, cacheSessionId: value }))
  getAuthCacheNamespace()
}

function reset(): void {
  clearKbn01PortalCatalog()
  requests = []
}

async function until(predicate: () => boolean): Promise<void> {
  for (let index = 0; index < 100; index += 1) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  assert.fail('request did not reach the transport')
}

function respond(request: Pending, data: unknown, status = 200): void {
  request.resolve({ data, status, statusText: String(status), headers: {}, config: request.config })
}

function fail(request: Pending, status = 503): void {
  const response = {
    data: { code: 'DATA_TEMPORARILY_UNAVAILABLE' },
    status,
    statusText: 'Unavailable',
    headers: {},
    config: request.config,
  }
  request.reject(new AxiosError('Unavailable', 'ERR_BAD_RESPONSE', request.config, undefined, response))
}

async function test(name: string, fn: () => Promise<void>): Promise<void> {
  reset()
  await fn()
  passed += 1
  console.log(`PASS ${name}`)
}

try {
  owner('development-session-catalog-shape')
  await test('segcode-only catalog (documented backend shape) is accepted', async () => {
    const restored = loadRestoredKbn01PortalCascadeOptions(restoredQuery, [])
    await until(() => requests.length === 1)
    assert.ok(requests[0]!.config.url?.endsWith('/filter-catalog'))
    respond(requests[0]!, documentedCatalog)
    const result = await restored
    assert.deepEqual(result.failures, [])
    assert.deepEqual(result.options.majorLines, ['制造一部', '制造五部'])
    assert.deepEqual(result.options.workshops, ['三期二楼组装车间', '制造一厂组装车间'])
    // 线体按 segcode 取整个组：FA5 下两个制造部的线体都在，后端已合并。
    assert.deepEqual(result.options.lines, ['L1', 'L2'])
    assert.equal(result.options.scopedRoutes?.routes.every((route) => route.paramAlias === '制造五部'), true)
  })

  await test('legacy paramAlias groups still keep lines isolated per major line', async () => {
    const restored = loadRestoredKbn01PortalCascadeOptions(restoredQuery, [])
    await until(() => requests.length === 1)
    respond(requests[0]!, legacyCatalog)
    const result = await restored
    assert.deepEqual(result.failures, [])
    assert.deepEqual(result.options.lines, ['L2'])
    assert.equal(result.options.scopedRoutes?.routes.every((route) => route.paramAlias === '制造五部'), true)
  })

  await test('a workshop without a line group is still rejected', async () => {
    const pending = loadKbn01PortalCascadeOptions('department', { base: 'HZ', department: 'account-A' }, [])
    await until(() => requests.length === 1)
    respond(requests[0]!, {
      ...documentedCatalog,
      linesBySegcode: documentedCatalog.linesBySegcode.filter((group) => group.segcode === 'FA5'),
    })
    await assert.rejects(pending, /KBN-01 筛选目录数据不完整/)
  })

  await test('HMI projection accepts the segcode-only catalog', async () => {
    const workshops = loadKbn01TblsegWorkshops('account-A')
    await until(() => requests.length === 1)
    respond(requests[0]!, documentedCatalog)
    const projected = await workshops
    assert.equal(projected.length, 3)
    const fa5 = projected.find((workshop) => workshop.segcode === 'FA5')
    assert.equal(fa5?.ssCodes, 'L1,L2')

    const scoped = loadKbn01HmiScopedRoutes('account-A', 'HZ', '惠州-制造-制造一部', ['L1', 'L2'])
    const groups = await scoped
    assert.equal(groups.length, 1)
    assert.equal(groups[0]!.segcode, 'FA5')
    assert.deepEqual(groups[0]!.routes.map((route) => route.sscode), ['L1', 'L2'])
    // 组上无 paramAlias 时回退到车间所属制造部，不能写成空串。
    assert.equal(groups[0]!.routes.every((route) => route.paramAlias === '制造一部'), true)
  })

  await test('catalog failures remain retryable', async () => {
    const first = loadKbn01PortalCascadeOptions('department', { base: 'HZ', department: 'account-A' }, [])
    await until(() => requests.length === 1)
    fail(requests[0]!)
    await assert.rejects(first)
    const second = loadKbn01PortalCascadeOptions('department', { base: 'HZ', department: 'account-A' }, [])
    await until(() => requests.length === 2)
    respond(requests[1]!, documentedCatalog)
    assert.deepEqual((await second).majorLines, ['制造一部', '制造五部'])
  })

  console.log(`${passed} KBN01 filter-catalog shape checks passed`)
} finally {
  reset()
  httpClient.defaults.adapter = originalAdapter
}
