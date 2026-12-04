#!/usr/bin/env node
/**
 * 真实后端验收公共库（压缩构建 dist + /api 反代环境）。
 *
 * 纪律（agent.md / goal 约束）：
 *  - 只从环境变量读取口令，绝不写进脚本或产物文件；
 *  - 默认站点是 http://127.0.0.1:4180（server.cjs：dist + /api 反代 127.0.0.1:8080）；
 *  - 快照 503（DATA_WARMING_UP）/ 429（REFRESH_QUEUE_BUSY）按退避重试，不算失败。
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const require = createRequire(import.meta.url)

export const VIEWPORTS = {
  '2k': { width: 2560, height: 1440 },
  fhd: { width: 1920, height: 1080 },
  wxga: { width: 1366, height: 768 },
  hd: { width: 1280, height: 720 },
}

/**
 * 看板清单。
 *  - `code`        后端 dashboardCode（`/v1/dashboards/{code}/routes`；KBN01 走 `/v1/kbn01/routes`）
 *  - `portalCode`  Portal 筛选层 code（`src/api/dashboardFilters.ts` 的 `DASHBOARD_ROUTE_CODES` 键），
 *                  也是 `ensureDashboardRouteCatalog` / `getRealDashboardFilterOptions` 期望的入参
 *  - `portalName`  Portal 侧栏显示名（Portal 路径验收用）
 *  - `reviewed`    已通过用户审核、默认只读
 */
export const BOARD_SPECS = [
  { id: 'smt-paste-head-usage', path: '/smt-paste-head-usage', code: 'SMT_PASTE_HEAD_USAGE', portalCode: 'smt_paste_head_usage', portalName: '贴片头-吸嘴看板', reviewed: true },
  { id: 'paste-head-usage', path: '/paste-head-usage', code: 'SMT_SUCTION_NOZZLE_USAGE', portalCode: 'paste_head_usage', portalName: '贴片头-吸嘴看板', reviewed: true },
  { id: 'feeder-maintenance', path: '/feeder-maintenance', code: 'FEEDER_MAINTENANCE_WARNING', portalCode: 'feeder_maintenance', portalName: 'Feeder保养预警看板', reviewed: true },
  { id: 'motherboard-repair', path: '/motherboard-repair', code: 'SMT_MAINBOARD_REPAIR', portalCode: 'motherboard_repair', portalName: 'SMT主板维修看板', reviewed: true },
  { id: 'smt-repair-workorder', path: '/smt-repair-workorder', code: 'SMT_REPAIR_WORK_ORDER', portalCode: 'smt_repair_workorder', portalName: 'SMT维修工单看板', reviewed: true },
  { id: 'stencil-status', path: '/stencil-status', code: 'STENCIL_STATUS', portalCode: 'stencil_status', portalName: '钢网状态看板' },
  { id: 'board-test-status', path: '/board-test-status', code: 'BOARD_TEST_STATUS_MONITOR', portalCode: 'board_test_status', portalName: '板测制程段测试状态监控看板' },
  { id: 'smt-material-deduction', path: '/smt-material-deduction', code: 'SMT_MATERIAL_DEDUCTION', portalCode: 'smt_material_deduction', portalName: 'SMT扣料看板' },
  { id: 'central-control', path: '/central-control', code: 'CONTROL_CENTER_GENERAL', portalCode: 'central_control', portalName: '中控看板' },
  { id: 'packaging-production', path: '/packaging-production', code: 'CONTROL_CENTER_GENERAL', portalCode: 'packaging_production', portalName: '中控看板-HMI' },
  { id: 'work-order-query', path: '/work-order-query', code: 'WORK_ORDER_WIP_GENERAL', portalCode: 'work_order_query', portalName: '在制工单查询看板' },
  { id: 'equipment-maintenance', path: '/equipment-maintenance', code: 'EQUIPMENT_MAINTENANCE', portalCode: 'equipment_maintenance', portalName: '设备保养看板' },
  { id: 'production-process-wip', path: '/production-process-wip', code: 'PRODUCTION_PROCESS_WIP', portalCode: 'production_process_wip', portalName: '生产工序WIP看板' },
  { id: 'zero-defect', path: '/zero-defect', code: 'ZERO_DEFECT', portalCode: 'zero_defect', portalName: '零缺陷看板' },
  { id: 'personnel-qualification', path: '/personnel-qualification', code: 'ZERO_DEFECT_STAFF_QUALIFICATION', portalCode: 'personnel_qualification', portalName: '人员资质看板' },
  { id: 'key-personnel-attendance', path: '/key-personnel-attendance', code: 'KEY_POSITION_ATTENDANCE', portalCode: 'key_personnel_attendance', portalName: '线体人员出勤看板' },
  { id: 'assembly-work-order', path: '/assembly-work-order', code: 'HMI_WORK_ORDER_WIP', portalCode: 'assembly_work_order', portalName: '在制工单查询看板-HMI' },
  { id: 'line-body', path: '/line-body', code: 'KBN01', portalCode: 'hmi_line_dashboard', portalName: '线体看板-HMI' },
  { id: 'smt-production', path: '/smt-production', code: 'KBN01', portalCode: 'smt_production_achievement', portalName: '线体看板-通用' },
]

export function arg(name, fallback = null) {
  const hit = process.argv.find((value) => value.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

export function baseUrl() {
  return (arg('base', process.env.ACC_BASE ?? 'http://127.0.0.1:4180')).replace(/\/$/, '')
}

export function outDir(prefix = 'acceptance') {
  return resolve(
    arg('out', `artifacts/${prefix}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`),
  )
}

export function selectSpecs() {
  const only = (arg('boards', '') || '').split(',').map((value) => value.trim()).filter(Boolean)
  return BOARD_SPECS.filter((spec) => only.length === 0 || only.includes(spec.id))
}

export function selectViewports() {
  const names = (arg('viewports', '2k') || '').split(',').map((value) => value.trim()).filter(Boolean)
  return names.map((name) => ({ name, ...VIEWPORTS[name] }))
}

export function resolvePlaywright() {
  const candidates = [
    process.env.PW_MODULE,
    resolve(process.cwd(), 'node_modules/playwright'),
    '/Users/developer/Documents/ppt/work/node_modules/playwright',
  ].filter(Boolean)
  for (const candidate of candidates) {
    try {
      return require(candidate)
    } catch {
      /* 找下一个 */
    }
  }
  throw new Error('未找到 playwright 模块；用 PW_MODULE=/path/to/playwright 指定')
}

export function resolveChromium() {
  if (process.env.PW_CHROME) return process.env.PW_CHROME
  const root = '/Users/developer/Library/Caches/ms-playwright'
  if (existsSync(root)) {
    const versions = readdirSync(root)
      .filter((name) => name.startsWith('chromium_headless_shell-'))
      .sort()
      .reverse()
    for (const version of versions) {
      const exe = resolve(root, version, 'chrome-headless-shell-mac-arm64/chrome-headless-shell')
      if (existsSync(exe)) return exe
    }
  }
  throw new Error('未找到 chromium headless shell；用 PW_CHROME=<path> 指定')
}

export async function launch({ viewport = VIEWPORTS['2k'] } = {}) {
  const { chromium } = resolvePlaywright()
  const executablePath = resolveChromium()
  const browser = await chromium.launch({ executablePath })
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 })
  const page = await context.newPage()
  const state = { consoleErrors: [], pageErrors: [], dialogs: [], apiErrors: [] }
  page.on('console', (message) => {
    if (message.type() === 'error') state.consoleErrors.push(message.text().slice(0, 400))
  })
  page.on('pageerror', (error) => state.pageErrors.push(String(error.message ?? error).slice(0, 300)))
  page.on('dialog', async (dialog) => {
    state.dialogs.push(`${dialog.type()}: ${dialog.message().slice(0, 300)}`)
    await dialog.accept().catch(() => {})
  })
  page.on('response', (response) => {
    if (!response.url().includes('/api/')) return
    if (response.status() >= 400) {
      state.apiErrors.push({ status: response.status(), url: response.url().slice(0, 220) })
    }
  })
  return { browser, context, page, state, executablePath }
}

/** 真实 UI 登录（登录页 + admin/口令），返回 token 与 localStorage 快照。 */
export async function login(page, base, account, password) {
  await page.goto(`${base}/login`, { waitUntil: 'domcontentloaded' })
  await page.fill('input[type="text"]', account)
  await page.fill('input[type="password"]', password)
  const [response] = await Promise.all([
    page.waitForResponse((item) => item.url().includes('/v1/auth/token'), { timeout: 30000 }),
    page.click('button'),
  ])
  const loginStatus = response.status()
  await page.waitForFunction(() => !!window.localStorage.getItem('mioc-auth-snapshot'), null, { timeout: 30000 })
  const raw = await page.evaluate(() => window.localStorage.getItem('mioc-auth-snapshot'))
  let parsed = raw
  for (let index = 0; index < 4 && typeof parsed === 'string'; index += 1) parsed = JSON.parse(parsed)
  const token = parsed?.token ?? parsed?.accessToken ?? parsed?.state?.token
  if (!token) throw new Error(`登录快照里没有 token：${String(raw).slice(0, 200)}`)
  return { token, snapshot: raw, loginStatus, displayName: parsed?.displayName ?? null }
}

export async function apiFetch(base, path, token) {
  const response = await fetch(`${base}${path}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
  return { status: response.status, text: await response.text() }
}

function pickRoute(records) {
  const usable = records.filter((record) => {
    const routeId = record.routeId ?? record.id
    return typeof routeId === 'string' && routeId.trim() && !routeId.includes('ALL_LINES')
  })
  if (usable.length === 0) return null
  const preferred =
    usable.find((record) => /SMT|MESSMT|MES3HSMT/i.test(String(record.routeId ?? record.id))) ?? usable[0]
  const query = { routeId: String(preferred.routeId ?? preferred.id) }
  for (const key of ['base', 'department', 'workshop', 'line', 'processSection', 'accountSet', 'customer']) {
    const value = preferred[key]
    if (typeof value === 'string' && value.trim()) query[key] = value
  }
  return { routeId: query.routeId, query, raw: preferred }
}

/** 拉取每个 dashboardCode 的真实 routes 目录，并挑出一条可用路由。 */
export async function discoverRoutes(base, token, specs = BOARD_SPECS) {
  const codes = [...new Set(specs.map((spec) => spec.code))]
  const catalog = {}
  for (const code of codes) {
    const path = code === 'KBN01' ? '/api/v1/kbn01/routes' : `/api/v1/dashboards/${code}/routes`
    const { status, text } = await apiFetch(base, path, token)
    let records = []
    if (status === 200) {
      try {
        const parsed = JSON.parse(text)
        const list = Array.isArray(parsed) ? parsed : (parsed.data ?? parsed.routes ?? parsed.items ?? [])
        records = Array.isArray(list) ? list : []
      } catch {
        records = []
      }
    }
    catalog[code] = { status, count: records.length, picked: pickRoute(records) }
  }
  return catalog
}

export function directUrl(spec, catalog, portalUrls = null, explicitUrls = null) {
  // 优先级：显式覆盖 > Portal 确认过的 query > 目录首条 routeId
  const explicit = explicitUrls?.[spec.id]
  if (explicit) {
    return {
      url: explicit,
      routeId: new URLSearchParams(explicit.split('?')[1] ?? '').get('routeId'),
      source: 'explicit',
    }
  }
  const fromPortal = portalUrls?.[spec.id]
  if (fromPortal) return { url: fromPortal, routeId: new URLSearchParams(fromPortal.split('?')[1] ?? '').get('routeId'), source: 'portal' }
  const picked = catalog[spec.code]?.picked
  if (!picked) return { url: spec.path, routeId: null, source: 'path-only' }
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(picked.query)) params.set(key, value)
  return { url: `${spec.path}?${params.toString()}`, routeId: picked.routeId, source: 'catalog-first' }
}

/** `--urls-file=<json>`：手写「看板 id → 直连 path+query」覆盖表（用于探针实验）。 */
export function loadExplicitUrls(path) {
  if (!path) return null
  const file = resolve(path)
  if (!existsSync(file)) throw new Error(`--urls-file 指向的文件不存在：${file}`)
  const parsed = JSON.parse(readFileSync(file, 'utf8'))
  return parsed.urls ?? parsed
}

/**
 * 读 Portal 验收产出的 direct-urls.json（每个看板经 Portal 确认过的权威 query）。
 * 直连验收优先用它：guard（API_REQUIRED_QUERY）与级联所需的维度只有 Portal 能确定。
 */
export function loadPortalUrls(path) {
  if (!path) return null
  const file = resolve(path)
  if (!existsSync(file)) throw new Error(`--from-portal-report 指向的文件不存在：${file}`)
  const parsed = JSON.parse(readFileSync(file, 'utf8'))
  const urls = parsed.urls ?? parsed
  return typeof urls === 'object' && urls ? urls : null
}

/** 采集当前页面的看板指标（对直连看板与 Portal 内嵌预览都适用）。
 *  rootSelector 支持选择器列表：SMT 线体族（KBN01/18）的根是 `.smt-production-page`，
 *  标准看板族是 `.tech-dashboard`，`querySelector` 传逗号列表即可两者通吃。 */
export async function collectMetrics(page, rootSelector = '.tech-dashboard, .smt-production-page') {
  return page.evaluate((selector) => {
    const root = document.querySelector(selector)
    const errorNode = document.querySelector('.dashboard-error')
    const text = (document.body.innerText || '').replace(/\s+/g, ' ').trim()
    const scrollHeavy = [...document.querySelectorAll('*')]
      .filter((element) => element.scrollWidth - element.clientWidth > 8 && element.clientWidth > 200)
      .slice(0, 6)
      .map((element) => ({
        tag: element.tagName.toLowerCase(),
        cls: String(element.className || '').slice(0, 80),
        overflow: element.scrollWidth - element.clientWidth,
      }))
    return {
      href: location.href,
      root: !!root,
      rootSize: root ? { width: root.clientWidth, height: root.clientHeight } : null,
      errorText: errorNode ? errorNode.innerText.slice(0, 400) : null,
      emptyMarkers: ['暂无数据', '无数据', '暂无', '缺少 routeId', 'ROUTE_NOT_FOUND', 'ROUTE_MISMATCH'].filter((marker) =>
        text.includes(marker),
      ),
      // 真实后端首次访问会返回 503 DATA_WARMING_UP，页面自己会显示「数据正在初始化 / 排队中」；
      // 这不是空数据也不是错误，必须与「真的没数据」区分开，否则会把预热当成缺陷。
      warmingMarkers: ['数据正在初始化', '看板数据正在准备中', '排队中', '加载中'].filter((marker) =>
        text.includes(marker),
      ),
      failureMarkers: [
        '加载失败',
        'ROUTE_NOT_FOUND',
        'HMI_ROUTE_NOT_CONFIGURED',
        '未配置',
        '无法加载',
        // 路由/筛选失败现在给的是用户口径文案（页面文本里不再出现内部代号），
        // 判态 marker 必须与之一致，否则「筛选条件未匹配到看板」会被误判成空态。
        '筛选条件未匹配到看板',
        '该看板暂未启用',
        '筛选加载失败',
      ].filter(
        (marker) => text.includes(marker),
      ),
      httpErrorCodes: (text.match(/\(HTTP (\d{3})\)/g) ?? []).map((hit) => hit.replace(/\D/g, '')),
      // 真实数据的可靠代理指标：页面上出现的正整数个数（比 textLength 稳，紧凑表格不会被误判为空）。
      positiveNumbers: (text.match(/(?<![\d.])\d{1,3}(?:,\d{3})*(?:\.\d+)?(?![\d%])/g) ?? []).filter(
        (token) => Number(token.replace(/,/g, '')) > 0,
      ).length,
      textLength: text.length,
      canvases: document.querySelectorAll('canvas').length,
      chartInstances: document.querySelectorAll('[_echarts_instance_]').length,
      tables: document.querySelectorAll('table').length,
      tableRows: document.querySelectorAll('tbody tr').length,
      docOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      bodyOverflowX: document.body.scrollWidth - document.body.clientWidth,
      heavyOverflow: scrollHeavy,
      sample: text.slice(0, 300),
    }
  }, rootSelector)
}

/**
 * 已知的可忽略 API 错误（不计入看板失败）。
 *
 * 当前唯一一条：`GET /api/v1/personnel-photos/{工号}.jpg` 在本地后端普遍 404
 *（后端没有人像文件）——它只影响头像图片，看板数据完整。实测证据：
 * `/line-body?...line=22F03` 在头像 404 的同时正常渲染「维修生产达成看板」
 * 线别 22F03 / 机型 SOMALIAA / 总产出 2,558 / 工单 105THZ1L26923204ZZ。
 * 把这种情况归为「资源缺失告警」而不是「看板失败」，否则会把后端素材缺失误报成前端缺陷。
 */
export function isIgnorableApiError(item) {
  const url = String(item?.url ?? '')
  return url.includes('/personnel-photos/') && Number(item?.status) === 404
}

/**
 * 对一次采集做三态分类（不要用 textLength 判空——紧凑表格与预热页都会误判）：
 *  - `error`   页面报错 / HTTP 4xx / ROUTE_NOT_FOUND 等硬失败
 *  - `warming` 503 DATA_WARMING_UP / 429 REFRESH_QUEUE_BUSY，需继续退避重试
 *  - `data`    看板根节点存在且有真实内容（正整数 / 表格行 / 图表）
 *  - `empty`   根节点存在、无报错，但内容确实为空（应归因于后端数据）
 */
export function classify(metrics, apiErrors = [], errorText = metrics.errorText) {
  const fatal = apiErrors.filter((item) => !isIgnorableApiError(item))
  const apiWarming = fatal.some((item) => item.status === 503 || item.status === 429)
  const http4xx = fatal.some((item) => item.status >= 400 && item.status !== 503 && item.status !== 429)
  const warming =
    apiWarming ||
    (metrics.warmingMarkers ?? []).length > 0 ||
    (metrics.httpErrorCodes ?? []).some((code) => code === '503' || code === '429')
  const failed =
    !!errorText ||
    (metrics.failureMarkers ?? []).length > 0 ||
    http4xx ||
    (metrics.httpErrorCodes ?? []).some((code) => code.startsWith('4'))
  if (failed && !warming) {
    return {
      state: 'error',
      reason: errorText || metrics.failureMarkers?.[0] || `HTTP ${metrics.httpErrorCodes?.[0] ?? '4xx'}`,
    }
  }
  if (warming) return { state: 'warming', reason: '503/429 预热或排队' }
  if (!metrics.root) return { state: 'error', reason: '看板根节点未渲染' }
  // 数据判据：优先看**真实内容**（正整数 / 表格行）。
  // 不能只凭 `canvas > 0` 判为有数据——空态图表（如 0% 的仪表盘）同样会画 canvas。
  // 实测：人员资质看板 canvas=3 但 nums=0/rows=0、且带「暂无」标记（后端该
  // dashboardCode 为 0 路由）→ 应归为 EMPTY 而不是 DATA。
  const hasNumericContent = metrics.positiveNumbers > 0 || metrics.tableRows > 0
  if (hasNumericContent) {
    return {
      state: 'data',
      reason: `${metrics.positiveNumbers} 个正整数 / ${metrics.tableRows} 行 / ${metrics.canvases} canvas`,
    }
  }
  if ((metrics.emptyMarkers ?? []).length > 0) {
    return { state: 'empty', reason: metrics.emptyMarkers[0] }
  }
  if (metrics.canvases > 0 || metrics.chartInstances > 0) {
    // 纯图表看板：数值画在 canvas 里（DOM 取不到），只能按「图表已绘制且无空态标记」判。
    return { state: 'data', reason: `仅图表绘制（${metrics.canvases} canvas，数值在 canvas 内）` }
  }
  return { state: 'empty', reason: '无正向数值/行/图表' }
}

export const STATE_LABEL = { data: 'DATA', empty: 'EMPTY', warming: 'WARM', error: 'FAIL' }

export function ensureDir(path) {
  mkdirSync(path, { recursive: true })
  return path
}

export function writeReport(dir, name, report) {
  ensureDir(dir)
  const file = `${dir}/${name}`
  writeFileSync(file, JSON.stringify(report, null, 2))
  return file
}

/**
 * 让筛选面板在每个视口/每块看板都从**空状态**开始。
 *
 * 为什么必须显式做：看板会把「上次筛选值」写进 localStorage（`portal-filter-last-preset-v1`，
 * 见 `src/utils/filterLastPreset.ts`），而验收脚本每换一档视口就 `page.goto` 重进看板 →
 * 上一档选过的值被恢复，于是「初始态必须禁用/必须是空提示」的断言在后三档全变成假红
 * （实测 2026-09-27 线体看板验收：2k 全绿，fhd/wxga/hd 各 9 条 FAIL，根因就是这个）。
 * 用 `addInitScript` 在**页面脚本之前**清掉该键，每次导航都生效。
 */
export async function isolateFilterPreset(page) {
  await page.addInitScript(() => {
    try {
      window.localStorage.removeItem('portal-filter-last-preset-v1')
      window.localStorage.removeItem('portal-filter-recent-v1')
    } catch {
      /* ignore */
    }
  })
}
