#!/usr/bin/env node
/**
 * 体检：**索引（`.git/index`）有没有被「回滚」**。
 *
 * ── 为什么需要它 ────────────────────────────────────────────────────────
 *
 * 本仓库所在的目录挂着**文件同步客户端**，而它的同步范围**包含 `.git/` 本身**
 *（实测：仓库根下 `.git/` 里堆积了 **93 个** `index 2` … `index 93` 副本，
 * 这是同步客户端对同一文件产生「冲突副本」的典型产物）。
 *
 * 后果是：客户端会把**过期的 `.git/index`** 覆盖回来，于是
 *
 *   · `HEAD` 与工作区都是**新的**（内容逐字节一致）；
 *   · 但**索引回到了提交之前的状态** ⇒ `git status` 显示「一批变更被暂存」，
 *     而那些「变更」其实是**上一次提交的逆向**（新文件显示成 `D`、改动显示成反方向的 `M`）。
 *
 * 危险点：此时任何人跑一次 `git commit`（不带路径）或 `git commit -a`，
 * 就会把上一次提交**整批回退掉**，而且提交信息还写着「修复」。
 * 2026-09-30 实际发生过两次（都是 `fix(portal): 不再对响应式对象用展开语法` 那一次提交）。
 *
 * 本脚本把这种状态**判出来并给出修复命令**，把静默隐患变成响亮失败。
 *
 * 判据（只认**确凿**的形态，避免误报）：
 *   1. 索引里标记为 `D`（删除），但该文件**在磁盘上仍然存在**；
 *   2. 索引里相对 `HEAD` 有变更，但该路径的**工作区内容与 `HEAD` 完全一致**
 *      （正常暂存不可能是这个形态：正常暂存时工作区 = 索引 ≠ HEAD）。
 * 两者都指向同一件事：索引被换成了旧副本。
 *
 * 用法：`npm run check:git-index`
 * 退出码：0 = 索引正常；1 = 检测到索引被回滚（并打印 `git reset` 修复命令）。
 */

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function git(args) {
  try {
    return execFileSync('git', args, { cwd: rootDir, encoding: 'utf8' })
  } catch (error) {
    console.error(`[check:git-index] git ${args.join(' ')} 执行失败：`, error.message)
    process.exit(2)
  }
}

const cached = git(['diff', '--cached', '--name-status'])
  .split('\n')
  .map((line) => line.trim())
  .filter(Boolean)
  .map((line) => {
    const [status, ...rest] = line.split('\t')
    return { status, file: rest.join('\t') }
  })

if (cached.length === 0) {
  console.log('[check:git-index] ok：索引与 HEAD 一致，没有可疑的暂存内容。')
  process.exit(0)
}

/** 工作区与 HEAD 是否完全一致（用于判定「索引被换成旧副本」）。 */
function worktreeMatchesHead(file) {
  try {
    execFileSync('git', ['diff', '--quiet', 'HEAD', '--', file], { cwd: rootDir })
    return true
  } catch {
    return false
  }
}

const rolledBack = []
for (const { status, file } of cached) {
  const exists = existsSync(path.join(rootDir, file))
  if (status.startsWith('D') && exists) {
    rolledBack.push({ file, reason: '索引说「已删除」，但文件在磁盘上仍然存在' })
    continue
  }
  if (!status.startsWith('D') && worktreeMatchesHead(file)) {
    rolledBack.push({ file, reason: '索引里有改动，但工作区内容与 HEAD 完全一致（正常暂存不可能是这个形态）' })
  }
}

if (rolledBack.length === 0) {
  console.log(
    `[check:git-index] ok：索引里有 ${cached.length} 条暂存变更，逐条核对未发现「回滚」形态。`,
  )
  process.exit(0)
}

console.error('\n[check:git-index] ✗ 检测到索引被回滚（疑似文件同步客户端覆盖了 .git/index）：\n')
for (const item of rolledBack) {
  console.error(`  · ${item.file}\n      ${item.reason}`)
}
console.error(
  '\n  ⚠️ 此时**不要**直接 `git commit` / `git commit -a` —— ' +
    '那会把上一次提交整批回退掉。\n' +
    '  先用下面这条把索引恢复成 HEAD（不动工作区）：\n\n' +
    `    git reset -- ${rolledBack.map((item) => item.file).join(' ')}\n\n` +
    '  根治办法：把 `.git/` 从文件同步客户端的同步范围里排除，或把仓库移出同步目录。\n',
)
process.exit(1)
