#!/usr/bin/env node
/**
 * 导出 KBN-01（线体看板-通用 / 线体看板-HMI）后端路由目录为本地 CSV。
 *
 * 数据来源：`GET /api/v1/kbn01/routes`（一次返回全部授权路由，前端再按
 * 基地/账套/制造部/车间/线体/工段级联筛选）。
 *
 * 口令纪律（见 agent.md）：本脚本不内置口令，从 `--pass` / `ACC_PASS` / `KBN01_PASS`
 * 读取；不要把口令写进脚本或提交到仓库。
 *
 * 用法：
 *   ACC_PASS='***' node scripts/export-kbn01-routes-csv.mjs
 *   ACC_PASS='***' node scripts/export-kbn01-routes-csv.mjs --out=artifacts/kbn01/routes.csv
 *   ACC_PASS='***' node scripts/export-kbn01-routes-csv.mjs --factory=HZ --segcode=FA2 --kanban=SMT
 *   ACC_PASS='***' node scripts/export-kbn01-routes-csv.mjs --base=http://192.0.2.171:8080
 *
 * ⚠️ macOS 上 Node/Python 直连 LAN 会被「本地网络」隐私权限拦成 EHOSTUNREACH
 * （curl 有权限、Node 没有）。脚本会在直连失败时自动改走本机 `npm run dev:api`
 * 的同源代理 `http://127.0.0.1:8080`，无需手动换 --base。
 *
 * 参数：
 *   --base   后端地址，默认 http://192.0.2.20:8080
 *   --user   账号，默认 admin
 *   --pass   口令（优先 --pass，其次 ACC_PASS / KBN01_PASS）
 *   --out    输出路径，默认 artifacts/kbn01-routes/kbn01-routes.csv
 *   --factory / --segcode / --sscode / --kanban / --source / --bigsscode  可选过滤
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const COLUMNS = [
  'routeId',
  'sourceSystemCode',
  'factoryCode',
  'bigsscode',
  'paramAlias',
  'segcode',
  'segDesc',
  'sscode',
  'kanbanType',
  'esdApplicable',
]

function arg(name, fallback = '') {
  const hit = process.argv.find((value) => value.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const BASE = arg('base', process.env.KBN01_BASE || 'http://192.0.2.20:8080').replace(/\/$/, '')
const USER = arg('user', process.env.ACC_USER || process.env.KBN01_USER || 'admin')
const PASS = arg('pass', process.env.ACC_PASS || process.env.KBN01_PASS || '')
const OUT = resolve(arg('out', 'artifacts/kbn01-routes/kbn01-routes.csv'))
const FILTERS = {
  factoryCode: arg('factory'),
  segcode: arg('segcode'),
  sscode: arg('sscode'),
  kanbanType: arg('kanban'),
  sourceSystemCode: arg('source'),
  bigsscode: arg('bigsscode'),
}

if (!PASS) {
  console.error('[kbn01-csv] 缺少口令：请用 --pass=*** 或环境变量 ACC_PASS / KBN01_PASS 提供')
  process.exit(1)
}

function text(value) {
  return value === undefined || value === null ? '' : String(value).trim()
}

/** CSV 单元格转义：含逗号/引号/换行时加引号，引号翻倍。 */
function csvCell(value) {
  const raw = text(value)
  return /[",\n\r]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw
}

/** 直连后端失败时，回退到本机 dev:api 同源代理（macOS Node 无 LAN 权限的场景）。 */
const LOCAL_PROXY_BASE = 'http://127.0.0.1:8080'

function isNetworkError(error) {
  const code = error?.cause?.code || error?.code
  return error instanceof TypeError || code === 'EHOSTUNREACH' || code === 'ECONNREFUSED' || code === 'ENETUNREACH'
}

let activeBase = BASE

async function fetchText(path, init = {}) {
  const request = (base) => fetch(`${base}${path}`, {
    ...init,
    headers: { Accept: 'application/json', ...(init.headers || {}) },
  })
  try {
    return await request(activeBase)
  } catch (error) {
    if (isNetworkError(error) && activeBase !== LOCAL_PROXY_BASE) {
      console.warn(`[kbn01-csv] 直连 ${activeBase} 失败（${error?.cause?.code || error.message}），改走本机代理 ${LOCAL_PROXY_BASE}`)
      activeBase = LOCAL_PROXY_BASE
      return request(activeBase)
    }
    throw error
  }
}

async function api(path, init = {}) {
  const response = await fetchText(path, init)
  const body = await response.text()
  if (!response.ok) {
    throw new Error(`${path} -> HTTP ${response.status}: ${body.slice(0, 300)}`)
  }
  return body ? JSON.parse(body) : null
}

const login = await api('/api/v1/auth/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ account: USER, password: PASS }),
})
const token = login?.accessToken || login?.data?.accessToken
if (!token) throw new Error(`登录失败，未取到 accessToken：${JSON.stringify(login).slice(0, 300)}`)

const routes = await api('/api/v1/kbn01/routes', {
  headers: { Authorization: `Bearer ${token}` },
})
if (!Array.isArray(routes)) throw new Error(`/v1/kbn01/routes 返回格式异常：${typeof routes}`)

const activeFilters = Object.entries(FILTERS).filter(([, value]) => value)
const rows = routes.filter((route) => activeFilters.every(([key, value]) =>
  text(route[key]).toLowerCase() === value.toLowerCase()))

const lines = [COLUMNS.join(',')]
for (const route of rows) lines.push(COLUMNS.map((column) => csvCell(route[column])).join(','))

mkdirSync(dirname(OUT), { recursive: true })
// UTF-8 BOM：Excel 直接双击打开中文不乱码。
writeFileSync(OUT, '\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8')

console.log(`[kbn01-csv] 后端 ${activeBase}`)
console.log(`[kbn01-csv] 路由总数 ${routes.length}${activeFilters.length ? `，过滤后 ${rows.length}` : ''}`)
if (activeFilters.length) {
  console.log(`[kbn01-csv] 过滤条件 ${activeFilters.map(([k, v]) => `${k}=${v}`).join(', ')}`)
}
console.log(`[kbn01-csv] 已写入 ${OUT}`)
