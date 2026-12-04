#!/usr/bin/env node
/**
 * 本地联调反向代理
 *
 * 生产环境由 Nginx 把同源 `/api/` 反代到后端（见 nginx.conf）。本地开发没有入口
 * Nginx，而直接让浏览器跨域直连后端会有两个问题：
 *   1. 后端 CORS 只允许 content-type，前端默认带的 x-requested-with 会被预检拦下；
 *   2. 需要把后端地址写进前端环境变量，容易误提交。
 *
 * 本脚本在 127.0.0.1:8080 上起一个同源代理，把 `/api/*` 原样转发到上游，
 * 与 nginx.conf 的 `location ^~ /api/` 行为保持一致。Vite dev server 的
 * VITE_DEV_PROXY_TARGET 默认值就是 http://127.0.0.1:8080，因此无需额外配置。
 *
 * 用法：
 *   npm run dev:api                       # 上游默认 https://mock.example.com
 *   UPSTREAM=https://other.host npm run dev:api
 */

import http from 'node:http'
import https from 'node:https'
import { URL } from 'node:url'

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost'])
const ALLOWED_PREFIX = '/api/'

/** Origin 只允许回环来源（含任意端口），其余一律视为跨站。 */
function isLoopbackOrigin(origin) {
  try {
    const { hostname } = new URL(origin)
    return LOOPBACK_HOSTS.has(hostname)
  } catch {
    return false
  }
}

const UPSTREAM = process.env.UPSTREAM ?? 'https://mock.example.com'
const PORT = Number(process.env.PORT ?? 8080)
const HOST = process.env.HOST ?? '127.0.0.1'

// 这是一个无鉴权的开发代理，只能监听回环地址；否则同网段任何人都能借它转发请求。
if (!LOOPBACK_HOSTS.has(HOST)) {
  console.error(`[dev-api-proxy] 拒绝监听非回环地址 HOST=${HOST}（仅允许 ${[...LOOPBACK_HOSTS].join(', ')}）`)
  process.exit(1)
}

const upstream = new URL(UPSTREAM)
const client = upstream.protocol === 'https:' ? https : http
const UPSTREAM_PORT = upstream.port || (upstream.protocol === 'https:' ? '443' : '80')

/**
 * Node 的 http server 对 `GET http://evil.example/ HTTP/1.1` 这类 absolute-form
 * 请求行会原样把绝对 URL 放进 req.url。若直接用 `new URL(req.url, upstream)`，
 * 解析结果会指向攻击者指定的主机，把本代理变成开放中继。这里只接受
 * origin-form（以 `/` 开头）的请求目标。
 */
function isOriginFormTarget(rawTarget) {
  return typeof rawTarget === 'string' && rawTarget.startsWith('/') && !rawTarget.startsWith('//')
}

/**
 * 请求目标里出现 `..` / `.` 段一律拒绝。
 *
 * 原始形态和百分号解码后的形态都要查：
 * - 原始形态挡掉字面量 `/api/../x`；
 * - 解码形态挡掉 `/api/%2e%2e/x`。WHATWG `URL` 会把 `%2e%2e` 归一成 `..`，
 *   所以下面 `target.pathname` 的前缀校验其实也能兜住，但那是依赖解析器细节，
 *   这里显式判断一次，避免换个解析实现就失效。
 */
function hasDotSegment(rawTarget) {
  const path = String(rawTarget ?? '').split('?')[0]
  if (path.split('/').some((segment) => segment === '..' || segment === '.')) return true
  let decoded = path
  try {
    decoded = decodeURIComponent(path)
  } catch {
    return true // 非法百分号编码直接拒绝
  }
  return decoded.split('/').some((segment) => segment === '..' || segment === '.')
}

function sendBadTarget(res, reason) {
  res.writeHead(400, { 'content-type': 'application/json;charset=UTF-8' })
  res.end(
    JSON.stringify({
      code: 'DEV_PROXY_BAD_TARGET',
      message: reason,
      traceId: null,
      timestamp: new Date().toISOString(),
      retryAfterMillis: null,
    }),
  )
}

const server = http.createServer((req, res) => {
  if (!isOriginFormTarget(req.url)) {
    sendBadTarget(res, 'absolute request-target not allowed')
    return
  }

  // 只放行 /api/*，与 nginx.conf 的 `location ^~ /api/` 保持一致。
  // 否则本进程会把任意路径转发到上游，等于一个指向固定主机的开放中继：
  // 开发机上任何网页都能通过回环地址借它探测上游所能到达的网络。
  //
  // 注意顺序：先按原始 URL 挡掉 `..`，再做 URL 归一化，**归一化之后**
  // 再校验一次 pathname。否则 `/api/../foo` 能过前缀检查，却被 new URL()
  // 归一成 `/foo` 转发出去，前缀白名单形同虚设。
  if (hasDotSegment(req.url)) {
    sendBadTarget(res, 'path traversal segment not allowed')
    return
  }

  const target = new URL(req.url, upstream)
  if (target.origin !== upstream.origin) {
    sendBadTarget(res, 'host mismatch')
    return
  }
  if (!target.pathname.startsWith(ALLOWED_PREFIX)) {
    sendBadTarget(res, `only ${ALLOWED_PREFIX}* targets are allowed`)
    return
  }

  // 正常链路（浏览器 -> Vite dev server -> 本代理）不会带 Origin：
  // Vite 的 proxy 配置已经 removeHeader('origin')，所以 Origin 缺失是正常的，
  // 不能把它当作可信信号（跨站 GET / 表单提交都不带 Origin）。
  // 改用浏览器一定会带、且跨站时取值为 `cross-site` 的 Sec-Fetch-Site 判定。
  const fetchSite = req.headers['sec-fetch-site']
  if (typeof fetchSite === 'string' && fetchSite.toLowerCase() === 'cross-site') {
    sendBadTarget(res, 'cross-site request not allowed')
    return
  }

  // Origin 存在时必须来自本机（现代浏览器的跨站非简单请求会带 Origin）。
  const origin = req.headers.origin
  if (typeof origin === 'string' && !isLoopbackOrigin(origin)) {
    sendBadTarget(res, 'cross-site origin not allowed')
    return
  }

  // 与 nginx.conf 一致：去掉浏览器来源头，由代理决定转发语义
  // （nginx 侧同样写 `proxy_set_header Origin ""`）。
  const headers = { ...req.headers }
  delete headers.origin
  delete headers.referer
  delete headers.host
  headers.host = upstream.host
  headers['x-forwarded-host'] = req.headers.host ?? `${HOST}:${PORT}`
  headers['x-forwarded-proto'] = 'http'

  const upstreamReq = client.request(
    {
      protocol: upstream.protocol,
      // 连接目标固定取 upstream，绝不取 target：target.origin 已校验过，
      // 但显式用 upstream 可以让「连到哪里」与「请求了什么」彻底解耦。
      hostname: upstream.hostname,
      port: UPSTREAM_PORT,
      path: `${target.pathname}${target.search}`,
      method: req.method,
      headers,
      servername: upstream.hostname,
    },
    (upstreamRes) => {
      // 透传状态码与响应头，保留 ETag / Retry-After / X-Kanban-* 等看板契约头。
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers)
      upstreamRes.pipe(res)
    },
  )

  upstreamReq.on('error', (error) => {
    if (res.headersSent) {
      res.destroy()
      return
    }
    res.writeHead(502, { 'content-type': 'application/json;charset=UTF-8' })
    res.end(
      JSON.stringify({
        code: 'DEV_PROXY_UPSTREAM_ERROR',
        message: `${UPSTREAM} 不可达：${error.message}`,
        traceId: null,
        timestamp: new Date().toISOString(),
        retryAfterMillis: null,
      }),
    )
  })

  req.pipe(upstreamReq)
})

server.listen(PORT, HOST, () => {
  console.log(`[dev-api-proxy] http://${HOST}:${PORT}/api/*  ->  ${UPSTREAM}`)
})
