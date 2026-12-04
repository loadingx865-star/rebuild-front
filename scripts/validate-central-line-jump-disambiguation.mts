#!/usr/bin/env node
/**
 * R62 中控看板 → 线体看板 **跳转消歧**的契约测试。
 *
 * 现场报错（2026-09-28）：
 *   `ROUTE_NOT_FOUND：线体 34S01 匹配到 4 条授权路由，请补充基地/制造部/车间后重试 (HTTP 404)`
 *
 * mock 的 KBN-01 目录每个「客户+制程段+线体」只有 1 条路由，**复现不出这个歧义**，
 * 所以这里用合成 fixture 精确复刻现场形态：同一条 34S01 在**同一基地、同一账套**下
 * 存在于 **4 个车间**（`segcode` 不同），其余维度完全相同。
 *
 * 断言的核心不变量（也是敢改这段跳转逻辑的理由）：
 *   ① 只带 `base + department` → 仍然歧义（**这就是现场那个 404**）；
 *   ② 加上 `workshop = segcode` → 唯一解析；
 *   ③ **引入 workshop 永远不会让结果变差** —— 当该车间在当前路由目录里不存在时，
 *      scoped 过滤出 0 条 → 内部回落到全局匹配 → matchCount 与「不传 workshop」完全一致。
 *
 * 用法：
 *   node --import ./scripts/register-vite-alias.mjs --experimental-strip-types \
 *     scripts/validate-central-line-jump-disambiguation.mts
 */

import { accountSetLabelFromFactoryCode, displayKbn01BigLine } from '../src/api/smtPortalFilters.ts'
import { hasPortalDashboardQuery } from '../src/config/portalEntries.ts'
import {
  buildLineBoardCandidates,
  buildLineBoardSourceQuery,
  pickResolvedLineBoardQuery,
  lookupLineBoardQuery,
  resolveCentralLineProcessSection,
  resolveLineBoardTargetWorkshop,
} from '../src/utils/centralLineBoardJump.ts'
import type { Kbn01RouteOption } from '../src/types/kbn01.ts'
import { buildSmtRouteCascadeIndex, querySmtCascadeOptions } from '../src/api/smtRouteCascadeIndex.ts'
import { createLineBoardNavigation } from '../src/utils/lineBoardNavigation.ts'
import { resolveLineBoardPreviewQuery, type PortalPreviewSession } from '../src/utils/portalPreviewSession.ts'
import { resolveSmtDashboardRouteContext } from '../src/utils/smtDashboardRoute.ts'
import { createRouter, createMemoryHistory } from 'vue-router'
import { fetchCentralControlWorkshops } from '../src/api/kbn03CentralControlDiscovery.ts'
import { httpClient } from '../src/utils/request.ts'
import { AxiosError } from 'axios'

let total = 0
let failed = 0

function check(name: string, ok: boolean, detail?: unknown): void {
  total += 1
  if (ok) {
    console.log(`  ✓ ${name}`)
    return
  }
  failed += 1
  console.log(`  ✗ ${name}${detail === undefined ? '' : `  → ${JSON.stringify(detail)}`}`)
}

/** 现场形态：惠州 · 制造一部【二期4楼】账套下，34S01 分布在 4 个车间。 */
const BASE = '惠州'
const BIGSSCODE = 'LCT_MES01'
const SOURCE_SYSTEM_CODE = 'MES_ORACLE_HZ_MD1'
const DEPARTMENT = accountSetLabelFromFactoryCode(BIGSSCODE)
const SEGCODES = ['SMT1', 'SMT2', 'SMT3', 'SMT4'] as const

const route = (segcode: string, sscode = '34S01'): Kbn01RouteOption => ({
  routeId: `KBN01_${BIGSSCODE}_SMT_${sscode}_${segcode}`,
  factoryCode: 'hz',
  bigsscode: BIGSSCODE,
  paramAlias: '制造一部',
  segcode,
  segDesc: `${segcode}车间`,
  sscode,
  kanbanType: 'SMT',
  esdApplicable: true,
  sourceSystemCode: SOURCE_SYSTEM_CODE,
})

/** 34S01 的 4 条 SMT 授权路由（同基地、同账套、同大线，只有车间不同）。 */
const FOUR_ROUTES: Kbn01RouteOption[] = SEGCODES.map((segcode) => route(segcode))

const candidates = (workshop?: string, lineCode = '34S01') =>
  buildLineBoardCandidates({
    customers: ['示例客户'],
    processSection: 'SMT',
    lineCode,
    orgVariants: [
      ...(workshop ? [{ label: '基地+账套+车间', base: BASE, department: DEPARTMENT, workshop }] : []),
      { label: '基地+账套', base: BASE, department: DEPARTMENT },
      ...(workshop ? [{ label: '仅车间', workshop }] : []),
      { label: '无组织维度' },
    ],
  })

console.log('\n[1] 复现现场：只带 base + department')
{
  const list = candidates()
  check('候选序列里第一档不含 workshop', list[0].workshop === undefined, list[0])
  const hit = lookupLineBoardQuery(FOUR_ROUTES, list[0])
  check('base + department 仍然歧义（reason = ambiguous）', hit.reason === 'ambiguous', hit)
  check('歧义条数 = 4（与现场报错一致）', hit.matchCount === 4, { matchCount: hit.matchCount })
  const picked = pickResolvedLineBoardQuery(FOUR_ROUTES, list)
  check('无法消歧 → reason = unresolved', picked?.reason === 'unresolved', picked)
  check('无法消歧 → 仍返回最完整候选（保持旧行为，不卡住跳转）', picked?.query === list[0], picked)
  check('无法消歧 → matchCount 透出真实条数供日志使用', picked?.matchCount === 4, picked)
}

console.log('\n[2] R62 修复：加上 workshop = segcode')
{
  const list = candidates('SMT3')
  check('候选序列第一档就是「基地+账套+车间」', list[0].workshop === 'SMT3' && list[0].base === BASE, list[0])
  const hit = lookupLineBoardQuery(FOUR_ROUTES, list[0])
  check('workshop = segcode 唯一解析', hit.route !== null && hit.reason === undefined, hit)
  check('解析到的是 SMT3 那条路由', hit.route?.segcode === 'SMT3', { routeId: hit.route?.routeId })
  const picked = pickResolvedLineBoardQuery(FOUR_ROUTES, list)
  check('pickResolvedLineBoardQuery 选中第一档', picked?.reason === 'resolved' && picked?.index === 0, picked)
  check('选中的 query 带上了 workshop', picked?.query.workshop === 'SMT3', picked?.query)
  check('直达 URL 携带唯一匹配的 routeId', picked?.query.routeId === hit.route?.routeId, picked?.query)
  check('直达 URL 满足当前路由守卫要求', hasPortalDashboardQuery('/smt-production', picked?.query ?? {}), picked?.query)
}

console.log('\n[3] 安全性质：引入 workshop 永远不会让结果变差')
{
  // 车间编码在当前路由目录里不存在（两个词表不一致的最坏情况）
  const stale = candidates('NOT_A_SEGCODE')
  const staleHit = lookupLineBoardQuery(FOUR_ROUTES, stale[0])
  const plainHit = lookupLineBoardQuery(FOUR_ROUTES, candidates()[0])
  check(
    '车间不存在时：scoped 过滤出 0 条并内部回落（matchCount 与不传 workshop 相同）',
    staleHit.matchCount === plainHit.matchCount && staleHit.reason === plainHit.reason,
    { stale: staleHit, plain: plainHit },
  )
  check('最坏情况仍是 4 条歧义，不是「更差」', staleHit.matchCount === 4, staleHit)
  // 而逐档回退会救回来：第二档（基地+账套）依然会被尝试
  const picked = pickResolvedLineBoardQuery(FOUR_ROUTES, [...stale, ...candidates()])
  check('逐档回退：坏车间不会挡住后续可解析的候选', picked?.reason === 'unresolved' || picked?.query.workshop !== 'NOT_A_SEGCODE', picked)
}

console.log('\n[4] 账套取值口径：库名/短名匹配不上线体看板的账套维度')
{
  const byWarehouseName = buildLineBoardCandidates({
    customers: ['示例客户'],
    processSection: 'SMT',
    lineCode: '34S01',
    orgVariants: [{ label: '库名', base: BASE, department: '惠州制造三部库' }],
  })
  const hit = lookupLineBoardQuery(FOUR_ROUTES, byWarehouseName[0])
  check(
    '未知账套保持未匹配，不跨账套回落到同名线体',
    hit.reason === 'not_found' && hit.matchCount === 0,
    { department: byWarehouseName[0].department, matchCount: hit.matchCount },
  )
  const withCanonical = buildLineBoardCandidates({
    customers: ['示例客户'],
    processSection: 'SMT',
    lineCode: '34S01',
    orgVariants: [{ label: '统称', base: BASE, department: DEPARTMENT }],
  })
  check('传客户表统称时 base+department 能收到 4 条（说明账套维度本身是对的，歧义来自车间）', lookupLineBoardQuery(FOUR_ROUTES, withCanonical[0]).matchCount === 4, {
    department: withCanonical[0].department,
  })
}

console.log('\n[5] 降级与顺序不变量')
{
  const picked = pickResolvedLineBoardQuery(null, candidates('SMT3'))
  check('路由目录未预热 → reason = no-routes', picked?.reason === 'no-routes', picked)
  check('路由目录未预热 → 返回第一档（即 R62 之前就会用的最具体候选）', picked?.query.workshop === 'SMT3', picked?.query)
  check('目录未预热时无 routeId 的 URL 仍能进入线体看板自行解析', hasPortalDashboardQuery('/smt-production', picked?.query ?? {}), picked?.query)
  check('缺少线体参数的 URL 仍被路由守卫拒绝', !hasPortalDashboardQuery('/smt-production', { processSection: 'SMT' }))

  const empty = pickResolvedLineBoardQuery(FOUR_ROUTES, [])
  check('空候选 → 返回 null（调用方取消跳转）', empty === null, empty)

  const list = candidates('SMT3')
  check(
    '候选顺序：车间档在「仅车间」与「无组织维度」之前',
    list[0].department !== undefined &&
      list.findIndex((q) => q.base === undefined && q.workshop === 'SMT3') >
        list.findIndex((q) => q.workshop === 'SMT3' && q.base !== undefined),
    list,
  )
  check(
    '候选去重：同一 query 只出现一次',
    new Set(list.map((q) => JSON.stringify(q))).size === list.length,
    { count: list.length },
  )

  // 回归断言：降级必须落到「第一个缩出结果的档」（最具体那一档），
  // 不能落到最后一档。因为「无组织维度」不带任何过滤条件，在 filterSmtRoutesByOrg 里
  // 会原样返回全部路由 → 它永远算 scoped > 0 → 取「最后一个」会恒等于它，白白丢掉基地/账套。
  const staleAndFallbacks = [...candidates('NOT_A_SEGCODE'), ...candidates()]
  const degraded = pickResolvedLineBoardQuery(FOUR_ROUTES, staleAndFallbacks)
  check('降级：reason = unresolved', degraded?.reason === 'unresolved', degraded)
  check(
    '降级：落到带基地+账套的那一档（不是「无组织维度」）',
    degraded?.query.base === BASE && degraded?.query.department === DEPARTMENT && degraded?.query.workshop === undefined,
    degraded?.query,
  )
  check('降级：matchCount 透出 4（与现场报错同一个数字）', degraded?.matchCount === 4, degraded)

  // 同一基地+账套下分布在不同车间的另一条线体同样成立
  const other = FOUR_ROUTES.map((item) => route(item.segcode, '34S02'))
  const otherList = candidates('SMT1', '34S02')
  const otherHit = lookupLineBoardQuery(other, otherList[0])
  check('换一条线体（34S02）结论一致', otherHit.route?.segcode === 'SMT1', otherHit)
}

console.log('\n[6] R63：账套统称匹配不上、必须靠「大线」消歧（真实后端形态）')
{
  /**
   * 2026-09-29 真实后端（惠州 31080 条 KBN-01 路由）实测形态：
   * 34S01 的 4 条 SMT 路由 **segcode 全是 `HYSMT`**（所以 workshop 消歧不了），
   * 区分它们的是 `bigsscode`/department：dep5 / dep3 / dep1 / dep6，
   * 而账套「惠州-制造-制造三部【三期】」这个**统称在四条里都不存在** →
   * scoped 过滤出 0 条 → 内部回落全局 → 4 条 → **现场报的 ambiguous 404**。
   * 而 `LCT_MES3HSMT` 的**大线**「制造六部」出现在 dep6 那条的 department 可匹配值里 → 唯一命中。
   */
  const realShape = (id: string, bigsscode: string, sourceSystemCode: string): Kbn01RouteOption => ({
    routeId: id,
    factoryCode: 'HZ',
    bigsscode,
    paramAlias: '34S01',
    segcode: 'HYSMT',
    segDesc: '',
    sscode: '34S01',
    kanbanType: 'SMT',
    esdApplicable: true,
    sourceSystemCode,
  })
  const REAL = [
    realShape('kbn01-hz-md5~HYSMT~34S01~SMT', 'dep5', 'MES_ORACLE_HZ_MD5'),
    realShape('kbn01-hz-md3~HYSMT~34S01~SMT', 'dep3', 'MES_ORACLE_HZ_MD3'),
    realShape('kbn01-hz-md1~HYSMT~34S01~SMT', 'dep1', 'MES_ORACLE_HZ_MD1'),
    realShape('kbn01-hz-smt~HYSMT~34S01~SMT', 'dep6', 'MES_ORACLE_HZ_SMT'),
  ]
  const secondPhaseAlias = lookupLineBoardQuery(REAL, {
    base: '惠州', department: 'LCT_MESSMT', processSection: 'SMT', line: '34S01',
  })
  check('二期显式LCT_MESSMT别名只匹配同源dep6', secondPhaseAlias.route?.bigsscode === 'dep6', secondPhaseAlias)
  const ACCOUNT_SET_LABEL = '惠州-制造-制造三部【三期】'
  const BIG_LINE = displayKbn01BigLine('LCT_MES3HSMT')
  check('大线映射：LCT_MES3HSMT → 制造六部', BIG_LINE === '制造六部', { BIG_LINE })

  const byCanonical = buildLineBoardCandidates({
    customers: ['示例客户'],
    processSection: 'SMT',
    lineCode: '34S01',
    orgVariants: [{ label: '基地+账套', base: '惠州', department: ACCOUNT_SET_LABEL }],
  })[0]
  const canonicalHit = lookupLineBoardQuery(REAL, byCanonical)
  check(
    '三期账套不在目录时保持未匹配，不代选二期的同名线体',
    canonicalHit.reason === 'not_found' && canonicalHit.matchCount === 0,
    canonicalHit,
  )

  const byBigLine = buildLineBoardCandidates({
    customers: ['示例客户'],
    processSection: 'SMT',
    lineCode: '34S01',
    orgVariants: [{ label: '基地+大线', base: '惠州', department: BIG_LINE }],
  })[0]
  const bigLineHit = lookupLineBoardQuery(REAL, byBigLine)
  check(
    '换成大线「制造六部」→ 唯一命中 dep6 那条',
    bigLineHit.route?.routeId === 'kbn01-hz-smt~HYSMT~34S01~SMT',
    bigLineHit,
  )

  // 顺序不变量：候选序列里「基地+大线」紧跟在「基地+账套」之后，且预检会跳过歧义的前序档
  const ordered = buildLineBoardCandidates({
    customers: ['示例客户'],
    processSection: 'SMT',
    lineCode: '34S01',
    orgVariants: [
      { label: '基地+账套+车间', base: '惠州', department: ACCOUNT_SET_LABEL, workshop: '03a0a4a7-baf9-4b9a-9457-97457f304ba1' },
      { label: '基地+账套', base: '惠州', department: ACCOUNT_SET_LABEL },
      { label: '基地+大线', base: '惠州', department: BIG_LINE },
      { label: '无组织维度' },
    ],
  })
  check('候选顺序：基地+账套(1) → 基地+大线(2)', ordered[1]?.department === ACCOUNT_SET_LABEL && ordered[2]?.department === BIG_LINE, ordered)
  const picked = pickResolvedLineBoardQuery(REAL, ordered)
  check('来源账套不存在时拒绝其他账套大线候选', picked?.reason === 'unresolved' && picked?.query.department === ACCOUNT_SET_LABEL, picked)
  check('选中的 query 带上了 base=惠州', picked?.query.base === '惠州', picked?.query)
  check('未匹配的 URL 不携带另一账套 dep6 的 routeId', !picked?.query.routeId, picked?.query)
}

console.log('\n[7] 冷启动点击：同步打开窗口，异步解析完成后才导航；双击只打开一次')
{
  const events: string[] = []
  const errors: string[] = []
  let complete!: (routes: Kbn01RouteOption[]) => void
  const routesReady = new Promise<Kbn01RouteOption[]>((resolve) => { complete = resolve })
  let clock = 0
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/smt-production', name: 'line', component: {} }],
  })
  const open = createLineBoardNavigation({
    now: () => clock,
    openWindow: () => {
      events.push('open')
      return {
        opener: {}, closed: false,
        close: () => { events.push('close') },
        location: { replace: (href: string) => { events.push(href) } } as Location,
      }
    },
    resolveQuery: async () => {
      events.push('resolve')
      return pickResolvedLineBoardQuery(await routesReady, candidates('SMT3'))
    },
    resolveHref: (query) => router.resolve({ name: 'line', query }).href,
    onError: (message) => { errors.push(message) },
  })
  const first = open('34S01')
  await open('34S01')
  check('路由尚未返回时窗口已同步打开，尚未导航', events.join(',') === 'open,resolve', events)
  const encodedRoute = { ...route('SMT3'), routeId: 'kbn01~%E5%88%B6%E9%80%A0%E4%B8%80%E9%83%A8~34S01~SMT' }
  complete([route('SMT1'), encodedRoute])
  await first
  const target = router.resolve(events[2]!)
  check('加载完成后打开线体看板而非首页', target.path === '/smt-production', target.path)
  check('目标参数通过入口守卫校验', hasPortalDashboardQuery(target.path, target.query), target.query)
  check('相同线体参数也通过 HMI 入口守卫校验', hasPortalDashboardQuery('/line-body', target.query), target.query)
  check('编码 routeId 经 URL 往返后原样保留', target.query.routeId === encodedRoute.routeId, target.query)
  check('目标保留被点击线体、制程段和车间', target.query.line === '34S01' && target.query.processSection === 'SMT' && target.query.workshop === 'SMT3', target.query)
  await open('34S01')
  check('连续单击/双击不会创建第二个标签页', events.filter((event) => event === 'open').length === 1, events)
  clock = 1000
  await open('34S01')
  check('用户稍后再次点击可以重新打开', events.filter((event) => event === 'open').length === 2, events)
  check('成功跳转没有错误提示', errors.length === 0, errors)
}

console.log('\n[8] 路由加载失败、未消歧与弹窗拦截均可重试')
{
  let opened = 0
  let closed = 0
  let navigated = 0
  const errors: string[] = []
  let mode = 'failure'
  let clock = 0
  const open = createLineBoardNavigation({
    now: () => clock,
    openWindow: () => {
      if (mode === 'blocked') return null
      opened++
      return { opener: {}, closed: false, close: () => { closed++ }, location: { replace: () => { navigated++ } } as unknown as Location }
    },
    resolveQuery: async () => {
      if (mode === 'failure') throw new Error('网络加载失败')
      if (mode === 'unresolved') return pickResolvedLineBoardQuery(FOUR_ROUTES, candidates())
      if (mode === 'no-routes') return pickResolvedLineBoardQuery(null, candidates())
      return pickResolvedLineBoardQuery(FOUR_ROUTES, candidates('SMT3'))
    },
    resolveHref: () => '/smt-production',
    onError: (message) => { errors.push(message) },
  })
  await open('34S01')
  mode = 'unresolved'
  clock = 1000
  await open('34S01')
  mode = 'no-routes'
  clock = 2000
  await open('34S01')
  check('接口失败才关闭占位页；歧义/未预热仍沿用旧版继续跳转', closed === 1 && navigated === 2, { closed, navigated })
  check('只有真实加载失败有明确提示', errors.length === 1, errors)
  mode = 'blocked'
  clock = 3000
  await open('34S01')
  check('弹窗拦截提供可操作提示', errors.at(-1)?.includes('允许浏览器弹出窗口') === true, errors)
  mode = 'success'
  clock = 4000
  await open('34S01')
  check('失败后可立即重试成功，去重状态不锁死', opened === 4 && navigated === 3, { opened, navigated })
}

console.log('\n[9] 旧 Portal 会话不会把中控 routeId/筛选条件带入显式线体链接')
{
  const session: PortalPreviewSession = {
    currentDashboardCode: 'central-control', currentFullscreenPath: '/central-control',
    confirmedDashboardCode: 'central_control', confirmedFilterValues: {}, confirmedSelectedFields: [],
    confirmedPreviewQuery: { customer: '通用', routeId: 'kbn03-old-central-route', workshop: '旧车间', model: '旧机型' },
  }
  const query = { customer: '示例客户', processSection: 'SMT', line: '34S01' }
  const previewQuery = resolveLineBoardPreviewQuery(query, session)
  const context = resolveSmtDashboardRouteContext({ routeQuery: query, previewQuery, defaultProcessSection: '', defaultLine: '' })
  check('显式线体链接不合并旧 routeId/车间/机型', !context.routeId && !context.workshop && !context.model, context)
  check('显式链接保持点击线体与客户', context.line === '34S01' && context.customer === '示例客户', context)
  check('没有显式线体链接时保留原有预览恢复行为', resolveLineBoardPreviewQuery({}, session) === session.confirmedPreviewQuery)
}

console.log('\n[10] 车间发现预热保留错误码与服务端重试间隔，不透传英文')
{
  const adapter = httpClient.defaults.adapter
  try {
    httpClient.defaults.adapter = async (config) => {
      throw new AxiosError('Service Unavailable', undefined, config, undefined, {
        status: 503, statusText: 'Unavailable', config,
        headers: { 'retry-after': '3' },
        data: { code: 'DATA_WARMING_UP', message: 'Dashboard data is warming up', retryAfterMillis: 2000 },
      })
    }
    let error: (Error & { code?: string; retryAfterMs?: number }) | undefined
    try { await fetchCentralControlWorkshops('LCT_MES05') } catch (value) { error = value as typeof error }
    check('预热保留 DATA_WARMING_UP', error?.code === 'DATA_WARMING_UP', error)
    check('用户提示为中文，原始英文不弹出', error?.message === '数据准备中，请稍候…', error?.message)
    check('同时尊重响应体和 Retry-After 中较长间隔', error?.retryAfterMs === 3000, error?.retryAfterMs)
    httpClient.defaults.adapter = async (config) => ({
      status: 200, statusText: 'OK', config, headers: {},
      data: { code: 0, data: [{ segcode: '1Q2F', paramCode: '一期二楼生产达成看板（BS）', processName: '组装', ssCodes: '12F07' }] },
    })
    const workshops = await fetchCentralControlWorkshops('LCT_MES05')
    check('预热后仍正确读取车间映射', workshops[0]?.segcode === '1Q2F', workshops)
  } finally { httpClient.defaults.adapter = adapter }
}

console.log('\n[11] 线体跳转预热自动重试、等待超时和关闭窗口')
{
  let clock = 0, requests = 0, navigated = 0, closed = 0
  const errors: string[] = []
  const waits: number[] = []
  const status = { textContent: '' }
  let mode = 'recover'
  let targetClosed = false
  const open = createLineBoardNavigation({
    now: () => clock, maxWaitMs: 5000,
    wait: async (delay) => { waits.push(delay); clock += delay; if (mode === 'closed') targetClosed = true; return true },
    openWindow: () => ({
      opener: null, get closed() { return targetClosed }, close: () => { closed++ },
      document: { querySelector: () => status } as unknown as Document,
      location: { replace: () => { navigated++ } } as unknown as Location,
    }),
    resolveQuery: async () => {
      requests++
      if (mode !== 'recover' || requests < 3) throw Object.assign(new Error('数据准备中'), { code: 'DATA_WARMING_UP', retryAfterMs: 2000 })
      return pickResolvedLineBoardQuery(FOUR_ROUTES, candidates('SMT3'))
    },
    resolveHref: () => '/smt-production', onError: (message) => errors.push(message),
  })
  await open('34S01')
  check('预热两次后自动跳转，保留同一窗口且不弹错', requests === 3 && navigated === 1 && closed === 0 && errors.length === 0, { requests, navigated, closed, errors })
  check('占位页显示中文自动重试状态', status.textContent.includes('自动重试'), status)
  check('等待分片不超过一秒，后端重试遵守最小间隔', waits.every((v) => v <= 1000) && clock >= 4000, waits)
  mode = 'timeout'; clock += 1000
  const before = requests
  await open('34S01')
  check('五秒预算终止等待，不永久停留加载页', clock >= 10000 && closed === 1 && errors.at(-1)?.includes('准备超时') === true && requests - before <= 3, { clock, closed, errors, requests })
  mode = 'closed'; clock += 1000
  const beforeClose = requests
  await open('34S01')
  check('用户关闭等待窗口后不继续请求、不弹错误', requests === beforeClose + 1 && errors.length === 1, { requests, errors })
}

console.log('\n[12] 当前中控筛选和点击线体决定目标上下文')
{
  const source = buildLineBoardSourceQuery({
    customer: '通用', base: BASE, accountSet: DEPARTMENT, department: '制造一部',
    workshop: '二期四楼生产达成看板（包装）', date: '2026-10-14', model: 'M149',
    routeId: 'kbn03-central', line: '旧线体', processSection: 'SMT', editDashboard: 'central_control',
  }, 'PK4')
  check('中控账套与制造部分别传给线体账套与制造部', source.department === DEPARTMENT && source.majorLine === '制造一部', source)
  check('车间传 MES 编码，保留基地、日期与项目', source.workshop === 'PK4' && source.base === BASE && source.date === '2026-10-14' && source.model === 'M149', source)
  check('不继承中控 routeId、客户、旧线体和旧工段', !source.routeId && !source.customer && !source.line && !source.processSection && !source.editDashboard, source)
  const section = resolveCentralLineProcessSection('24KFD03', 'SMT', 'PK4')
  check('截图线体 24KFD03 自动带出包装工段', section === '包装', section)
  const general = buildLineBoardCandidates({ customers: [''], lineCode: '24KFD03', processSection: section, orgVariants: [{ label: '当前筛选', ...source }] })[0]
  check('通用跳转不再强行携带示例客户客户', !('customer' in general), general)
  const context = resolveSmtDashboardRouteContext({ routeQuery: general, defaultProcessSection: '', defaultLine: '' })
  check('动态线体无客户参数时可直接渲染，保持线体与工段', context.line === '24KFD03' && context.processSection === '包装' && context.customer === 'OV', context)
  const hmi = buildLineBoardCandidates({ customers: ['示例客户'], lineCode: '24KFD03', processSection: section, orgVariants: [{ label: '当前筛选', ...source }] })[0]
  check('HMI 跳转仍使用示例客户上下文和同一组织范围', hmi.customer === '示例客户' && hmi.majorLine === source.majorLine && hmi.workshop === 'PK4', hmi)
  check('未入业务台账的线体可使用车间工段，不能凭空默认为贴片', resolveCentralLineProcessSection('UNKNOWN', '组装') === '组装' && resolveCentralLineProcessSection('UNKNOWN', '') === '')
  const sameWorkshopDifferentMajorLines = [route('SMT3'), { ...route('SMT3'), routeId: 'other-major-line', paramAlias: '制造五部' }]
  const scoped = buildLineBoardCandidates({ customers: ['示例客户'], lineCode: '34S01', processSection: 'SMT', orgVariants: [{ label: '当前筛选', base: BASE, department: DEPARTMENT, majorLine: '制造一部', workshop: 'SMT3' }] })
  check('同名线体消歧同时使用制造部维度', pickResolvedLineBoardQuery(sameWorkshopDifferentMajorLines, scoped)?.query.routeId === route('SMT3').routeId)
}

console.log('\n[13] HMI 中控 → 线体看板：车间换成目标 TBLSEG 名称，不透传 zkkbsscode GUID')
{
  const HMI_GUID = '0b35ed31-2382-4c43-816f-4a198b3ee448'
  const HMI_BASE = '南昌'
  const HMI_DEPARTMENT = '南昌-制造-制造五部'
  /* 现场路由：routeId 用 C# 旧工段名 KanBanDetail，接口返回的 kanbanType 是内部枚举 ZZ。 */
  const hmiRoute: Kbn01RouteOption = {
    routeId: 'kbn01-nc-shr~NCFA~N22F19~KanBanDetail',
    factoryCode: 'NC',
    bigsscode: 'LCT_MESNCSHR',
    paramAlias: 'N22F19',
    segcode: 'NCFA',
    segDesc: '南昌组装车间',
    sscode: 'N22F19',
    kanbanType: 'ZZ',
    esdApplicable: true,
    sourceSystemCode: 'MES_ORACLE_NC_RY',
  }
  const list = buildLineBoardCandidates({
    customers: ['示例客户'],
    processSection: '组装',
    lineCode: 'N22F19',
    orgVariants: [
      { label: '基地+账套+车间', base: HMI_BASE, department: HMI_DEPARTMENT, workshop: HMI_GUID },
      { label: '基地+账套', base: HMI_BASE, department: HMI_DEPARTMENT },
      { label: '无组织维度' },
    ],
  })
  const picked = pickResolvedLineBoardQuery([hmiRoute], list)
  check('来源车间是 GUID 也能解析到目标 KBN-01 路由', picked?.query.routeId === hmiRoute.routeId, picked)
  check('目标路由按内部工段枚举 ZZ 解析', hmiRoute.kanbanType === 'ZZ' && picked?.reason === 'resolved', picked)

  const targetWorkshop = resolveLineBoardTargetWorkshop([hmiRoute], picked?.query.routeId)
  check('目标车间取 KBN-01 路由的 TBLSEG 名称', targetWorkshop === '南昌组装车间', targetWorkshop)
  check('目标车间不是 zkkbsscode GUID', targetWorkshop !== HMI_GUID, targetWorkshop)
  const finalQuery = {
    ...picked?.query,
    ...buildLineBoardSourceQuery({
      base: HMI_BASE,
      accountSet: HMI_DEPARTMENT,
      department: HMI_DEPARTMENT,
      workshop: '二期二楼生产达成看板（组装）',
      customer: '示例客户',
      routeId: `kbn03-nc-ry-demoCustomer~${HMI_GUID}`,
    }, targetWorkshop),
  }
  check(
    '最终跳转 URL：车间=目标 TBLSEG 名称，账套/线体/routeId 保持正确',
    finalQuery.workshop === '南昌组装车间'
      && finalQuery.department === HMI_DEPARTMENT
      && finalQuery.line === 'N22F19'
      && finalQuery.routeId === hmiRoute.routeId,
    finalQuery,
  )
  check('最终跳转 URL 不再携带 zkkbsscode GUID 或中控 routeId', !JSON.stringify(finalQuery).includes(HMI_GUID), finalQuery)
  check(
    '路由目录未预热/未命中时返回空串（调用方删除 workshop）',
    resolveLineBoardTargetWorkshop(null, hmiRoute.routeId) === ''
      && resolveLineBoardTargetWorkshop(undefined, hmiRoute.routeId) === ''
      && resolveLineBoardTargetWorkshop([hmiRoute], undefined) === ''
      && resolveLineBoardTargetWorkshop([hmiRoute], 'unknown~route~id') === '',
  )
  check('segDesc 缺失时回退到 segcode（仍是线体看板可匹配的车间键）', resolveLineBoardTargetWorkshop(
    [{ ...hmiRoute, segDesc: '' }],
    hmiRoute.routeId,
  ) === 'NCFA')
  check('目标路由自身也是 GUID 时不回填（避免再次显示一串数码）', resolveLineBoardTargetWorkshop(
    [{ ...hmiRoute, segcode: HMI_GUID, segDesc: '' }],
    hmiRoute.routeId,
  ) === '')

  /* 复现用户看到的提示：车间取 GUID 时线体候选为空；换成 TBLSEG 名称后恢复。 */
  const index = buildSmtRouteCascadeIndex([hmiRoute])
  const byGuid = querySmtCascadeOptions(index, {
    base: HMI_BASE, department: HMI_DEPARTMENT, workshop: HMI_GUID,
  }, [])
  const byTarget = querySmtCascadeOptions(index, {
    base: HMI_BASE, department: HMI_DEPARTMENT, workshop: '南昌组装车间',
  }, [])
  check('车间=GUID 时线体候选为空（复现“当前车间下没有线体”）', byGuid.lines.length === 0, byGuid)
  check('车间=TBLSEG 名称时可列出 N22F19', byTarget.lines.includes('N22F19'), byTarget)
}

console.log(`\n== 跳转消歧契约测试：${total} 条 / ${failed} 条失败 ==`)
process.exit(failed > 0 ? 1 : 0)
