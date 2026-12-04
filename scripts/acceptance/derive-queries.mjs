#!/usr/bin/env node
/**
 * 权威筛选 query 推导（dev 模式工具）。
 *
 * ── 为什么这么做 ──────────────────────────────────────────────────────────
 * 直连看板必须带上正确的 query（基地/账套/制造部/车间/制程段/线体/routeId），否则：
 *  1) 路由守卫 `src/router/index.ts` 的 `API_REQUIRED_QUERY` 会把 URL **静默弹回 `/portal`**；
 *  2) 只给 routeId 时，真实后端下同一线体属于多个制造部/车间 → `ROUTE_NOT_FOUND：匹配到 N 条`；
 *  3) 没有 dims 时快照返回空壳（看板「能打开但没数据」）。
 *
 * 手工猜组合不可靠（本轮实测：纯 UI 自动填下拉在 14/18 个看板上填不出有效组合）。
 * 这里改为**直接调用生产代码的级联函数**：
 *   `ensureDashboardRouteCatalog` → `getRealDashboardFilterOptions` → `getRealDashboardRouteId`
 * 这些模块在 **Vite dev**（非压缩）下可由页面 `await import('/src/api/dashboardFilters.ts')` 拿到，
 * 因此**不重写任何口径**：选项、级联、routeId 解析全部走生产实现。
 * 产出的 query 再拿去**压缩构建**里验收（`harness.mjs --urls-file=`）。
 *
 * 前置：`npm run dev`（5173，`/api` 已代理到 127.0.0.1:8080）。
 *
 * 用法：
 *   ACC_USER=admin ACC_PASS=*** node scripts/acceptance/derive-queries.mjs \
 *     --base=http://127.0.0.1:5173 --out=artifacts/derived-urls
 */

import {
  arg,
  baseUrl,
  ensureDir,
  launch,
  login,
  outDir,
  BOARD_SPECS,
  writeReport,
} from './lib.mjs'

const BASE = baseUrl()
const OUT = ensureDir(outDir('derived-urls'))

async function main() {
  const account = process.env.ACC_USER ?? 'admin'
  const password = process.env.ACC_PASS
  if (!password) throw new Error('ACC_PASS 未设置（口令只从环境变量读取）')
  const { browser, page } = await launch()
  const { loginStatus } = await login(page, BASE, account, password)

  // 需要推导的看板：按**Portal 筛选 code** 去重（级联函数吃的就是这个 code）
  const targets = [...new Map(BOARD_SPECS.map((spec) => [spec.portalCode, spec])).values()].map((spec) => ({
    code: spec.portalCode,
    backendCode: spec.code,
    path: spec.path,
  }))

  const derived = await page.evaluate(async (items) => {
    const mod = await import('/src/api/dashboardFilters.ts')
    // 级联必须按依赖顺序：先组织维度，再工段/线体，最后看板私有维度。
    const PREFERRED_ORDER = [
      'customer',
      'base',
      'accountSet',
      'department',
      'majorLine',
      'workshop',
      'processSection',
      'line',
      'model',
      'dashboardType',
      'track',
      'mode',
      'process',
      'project',
      'workOrder',
    ]
    const results = []
    for (const item of items) {
      const record = { code: item.code, backendCode: item.backendCode, path: item.path, query: {}, routeId: null, error: null, passes: 0 }
      try {
        await mod.ensureDashboardRouteCatalog(item.code)
        // `fetchRealDashboardFilterOptions` 除了路由目录，还会拉取 Discovery 侧的数据
        //（板测/工序WIP/线体族的基地·车间·线体等），不先跑它，级联就只能拿到 mode 之类的片断。
        record.hydrateError = null
        try {
          await mod.fetchRealDashboardFilterOptions(item.code)
        } catch (error) {
          record.hydrateError = String(error?.message ?? error).slice(0, 200)
        }
        const query = {}
        for (let pass = 0; pass < 8; pass += 1) {
          record.passes = pass + 1
          const options = mod.getRealDashboardFilterOptions(item.code, query) || {}
          const keys = [
            ...PREFERRED_ORDER.filter((key) => key in options),
            ...Object.keys(options).filter((key) => !PREFERRED_ORDER.includes(key)),
          ]
          let changed = false
          for (const key of keys) {
            const values = options[key]
            if (!Array.isArray(values) || values.length === 0) continue
            if (query[key] && String(query[key]).trim()) continue
            query[key] = String(values[0])
            changed = true
          }
          if (!changed) break
        }
        record.query = query
        try {
          record.routeId = mod.getRealDashboardRouteId(item.code, query) || null
        } catch (error) {
          record.routeIdError = String(error?.message ?? error).slice(0, 200)
        }
        // routeId 还空着时，穷举补一个缺失字段（有些看板必须给线体才能定 routeId）。
        if (!record.routeId) {
          const lastOptions = mod.getRealDashboardFilterOptions(item.code, query) || {}
          for (const [key, values] of Object.entries(lastOptions)) {
            if (query[key] || !Array.isArray(values) || values.length === 0) continue
            const attempt = { ...query, [key]: String(values[0]) }
            try {
              const candidate = mod.getRealDashboardRouteId(item.code, attempt)
              if (candidate) {
                record.query = attempt
                record.routeId = candidate
                record.filledForRoute = key
                break
              }
            } catch {
              /* 试下一个字段 */
            }
          }
        }
      } catch (error) {
        record.error = String(error?.message ?? error).slice(0, 300)
      }
      results.push(record)
    }
    return results
  }, targets)

  const urls = {}
  for (const record of derived) {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(record.query)) {
      if (value !== undefined && value !== null && String(value).trim()) params.set(key, String(value))
    }
    if (record.routeId) params.set('routeId', record.routeId)
    for (const spec of BOARD_SPECS.filter((item) => item.portalCode === record.code)) {
      urls[spec.id] = `${spec.path}?${params.toString()}`
    }
    console.log(
      `${record.error ? 'FAIL' : 'OK  '} ${record.code.padEnd(32)} routeId=${String(record.routeId).slice(0, 40).padEnd(40)} keys=${Object.keys(record.query).join(',')}${record.error ? ' ERR=' + record.error.slice(0, 60) : ''}${record.routeIdError ? ' RIDERR=' + record.routeIdError.slice(0, 60) : ''}`,
    )
  }

  writeReport(OUT, 'urls.json', { urls })
  writeReport(OUT, 'derived.json', { generatedAt: new Date().toISOString(), base: BASE, loginStatus, derived, urls })
  await browser.close()
  console.log(`\n产出 ${Object.keys(urls).length} 条直连 URL：${OUT}/urls.json`)
  console.log('下一步：node scripts/acceptance/harness.mjs --base=http://127.0.0.1:4180 --urls-file=' + OUT + '/urls.json --viewports=2k,fhd,wxga,hd')
}

main().catch((error) => {
  console.error('推导失败：', error)
  process.exitCode = 1
})
