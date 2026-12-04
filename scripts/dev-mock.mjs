#!/usr/bin/env node
/**
 * Mock 模式开发服务器。
 *
 * 与 `npm run dev` 的唯一区别是把 `VITE_DATA_SOURCE=mock` 传给 Vite —— 于是
 * `src/utils/request.ts` 会挂载 `src/api/mock/adapter.ts` 的 axios adapter，
 * 所有 `/api/**` 请求都在浏览器内被 Mock 数据应答，**不需要任何后端进程**。
 *
 * 真实链路完全不受影响：未设置该变量时 adapter 不挂载，行为与今天一致。
 *
 * 用法：
 *   npm run dev:mock                # http://localhost:5173
 *   npm run dev:mock -- --port 5199
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const viteBin = path.join(repoRoot, 'node_modules', '.bin', process.platform === 'win32' ? 'vite.cmd' : 'vite')

if (!existsSync(viteBin)) {
  console.error('[dev:mock] 找不到 node_modules/.bin/vite，请先执行 npm install')
  process.exit(1)
}

const passthrough = process.argv.slice(2)
const child = spawn(viteBin, passthrough, {
  stdio: 'inherit',
  cwd: repoRoot,
  env: {
    ...process.env,
    VITE_DATA_SOURCE: 'mock',
    // Mock 模式不需要真实代理；显式清掉以免误连到某个 half-up 的上游。
    VITE_DEV_PROXY_TARGET: '',
  },
})

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal)
  else process.exit(code ?? 0)
})
