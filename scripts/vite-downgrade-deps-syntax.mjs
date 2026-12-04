/**
 * Vite 插件：把 dev 侧**会被浏览器直接执行、但语法超纲**的脚本按兼容基线降级。
 * 覆盖两类（判据见 `needsSyntaxDowngrade`）：
 *
 *   1. `node_modules/.vite/deps/*.js` —— 依赖预构建产物（主体）
 *   2. `/@vite/client`、`/@vite/env` —— Vite 内置客户端运行时
 *
 * 第 2 类不是"顺手多管一点"：它由每个 `.vue` 静态 import，不修**同样黑屏**，
 * 详见下方 `VITE_CLIENT_DIR` 处的说明。
 *
 * ── 为什么必须有这个东西 ────────────────────────────────────────────────
 *
 * Vite 预构建 node_modules 依赖时，把 rolldown 的 transform target **写死**成
 * `ESBUILD_BASELINE_WIDELY_AVAILABLE_TARGET`（≈ 现代基线），而且是在展开用户配置**之后**赋值：
 *
 *   // node_modules/vite/dist/node/chunks/node.js（v8.0.3）
 *   transform: {
 *     ...rolldownOptions.transform,                      // 用户配置在这里
 *     target: ESBUILD_BASELINE_WIDELY_AVAILABLE_TARGET,  // ← 随后被无条件覆盖
 *     define
 *   },
 *
 * 所以 `optimizeDeps.rolldownOptions.transform.target` **永远不生效** —— 键确实被读取
 * （不是"被静默忽略"），只是值必然被覆盖，所以 `vite.config.ts` 里干脆不写这一项。
 *
 * 后果：`node_modules/.vite/deps/*.js` 里留着 ES2020/2021 语法发给浏览器。
 * Chromium 70 在**解析期**就抛 `Unexpected token '='` / `Unexpected token '.'`，
 * 懒加载的看板 chunk 整个失败，Vue 报
 *   `[Dashboard Error] … component: AsyncComponentWrapper, info: async component loader`
 * —— 现场表现为**页面加载不出来**（不是样式问题，是整个模块没执行）。
 *
 * 实测规模（master 分支 2026-09-22，该目录 20 个产物，用 acorn 逐级试解析）：
 *   ecmaVersion 2019 → 11 个文件失败      （含 `?.` / `??`）
 *   ecmaVersion 2020 → 7 个文件仍失败     （只剩 ES2021 逻辑赋值 `??=` / `||=` / `&&=`）
 *   ecmaVersion 2021 → 全部通过
 * 即：超纲的就是「可选链 / 空值合并」+「逻辑赋值」两类，手写正则改写不现实，
 * 必须交给真正的转换器。
 *
 * ── 做法 ──────────────────────────────────────────────────────────────
 *
 * 在 serve 阶段把 deps 产物过一遍 **oxc 转换器**（与 `vite.config.ts` 里 `oxc.target`
 * 管源码通道用的是同一个引擎，口径一致），显式指定 target = 兼容基线。
 *
 * 只作用于 dev：dist 通道的语法由 `build.target` + `@vitejs/plugin-legacy` 负责，
 * 故此插件 `apply: 'serve'`，对产物零影响。
 *
 * ⚠️ 为什么绕道 `createRequire(vite/package.json)` 解析 rolldown：
 * rolldown 是 Vite 的**传递依赖**，本项目 package.json 里没有它，pnpm 的严格
 * node_modules 布局下 `import 'rolldown/experimental'` 直接解析不到。从 Vite 自己的
 * 位置解析才稳定（pnpm 下 vite 是符号链接，`require.resolve` 会落到
 * `.pnpm/vite@x/node_modules/vite/package.json`，其同级 node_modules 里就有 rolldown）。
 *
 * 解析或调用失败一律**显式抛错** —— 静默跳过正是这次要修的那类失效模式
 * （构建期不报错、现场才白屏）。
 */

import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/** 依赖预构建产物的路径特征（pnpm 的 .vite/deps 目录）。 */
const DEP_BUNDLE_DIR_RE = /[\\/]node_modules[\\/]\.vite[\\/]deps[\\/]/

const require = createRequire(import.meta.url)

/**
 * Vite 内置客户端运行时（浏览器请求 `/@vite/client`、`/@vite/env`）的目录。
 *
 * 由 `vite/package.json` 的位置推导，不写死 pnpm 的 `.pnpm/vite@x/node_modules/...`
 * 形态。Vite 把这两个虚拟模块解析成该目录下的真实文件，故 transform 钩子拿到的
 * id 形如 `…/node_modules/vite/dist/client/client.mjs`（**不是** `/@vite/client`），
 * 用目录前缀判即可。
 *
 * ⚠️ 为什么连 Vite 自己的客户端也要降级 ——「它挂了只是丢 HMR」是**错的**：
 *   Vite 给**每个引用 `import.meta.hot` 的模块**注入静态 import
 *     `import { createHotContext as __vite__createHotContext } from "/@vite/client"`
 *   而 `@vitejs/plugin-vue` 为每个 SFC 生成 `import.meta.hot.accept`，
 *   所以**本项目所有 `.vue` 都命中**。于是入口是一条**静态 import 链**：
 *     `src/main.ts → src/layouts/AppLayout.vue → /@vite/client`
 *   被静态 import 的模块**解析失败会让整条链失败**（ES Module 语义），
 *   入口模块整个不执行 → 同样是**登录页黑屏**，与 deps 产物超纲是两处独立成因。
 *
 *   实测 2026-09-23（dev server 真实响应 + acorn 判语法）：
 *     · `/@vite/client` = 13 处 `?.` + 8 处 `??`，`ecmaVersion: 2019` 解析失败
 *     · 同一时刻入口静态图其余 52 个模块全部通过（deps 通道由本插件覆盖后）
 *   即：不覆盖它，deps 修好了照样黑屏。
 *
 * ⚠️ `dist/client/` 是 Vite 的内部布局。升级 Vite 时要**人工复核**这两条路径还在 ——
 *   本插件不在任何自动门禁覆盖范围内（门禁扫的是 `dist`，dev 产物不在其中）。
 *   复核方式：起 `npm run dev`，把 dev server 吐出的 `/@vite/client` 抓下来用
 *   **AST**（acorn，`ecmaVersion: 2022`）数 `ChainExpression` /
 *   `LogicalExpression{operator:'??'}` / `AssignmentExpression{operator:'??=|'||=|'&&='}`，
 *   三类都必须为 0。**别用 grep** —— 字符串与正则里的 `??` 会误报。
 */
const VITE_CLIENT_DIR = `${path
  .dirname(require.resolve('vite/package.json'))
  .split(path.sep)
  .join('/')}/dist/client/`

let oxcTransformPromise

/**
 * 惰性加载 oxc 转换器。
 *
 * 用 `createRequire(vite/package.json)` 再解析 `rolldown/experimental`：
 * 前者是本项目的直接依赖（devDependency），后者是它的依赖，这样解析不依赖提升布局。
 */
function loadOxcTransform() {
  oxcTransformPromise ??= (async () => {
    let entry
    try {
      entry = createRequire(require.resolve('vite/package.json')).resolve('rolldown/experimental')
    } catch (error) {
      throw new Error(
        '[vite-downgrade-deps-syntax] 无法从 Vite 的依赖里解析 `rolldown/experimental`：' +
          `${error instanceof Error ? error.message : String(error)}。\n` +
          '本插件依赖它给依赖预构建产物降级语法；缺失时 dev 在 chrome70 这类内核上会因 ' +
          'deps 里的 ES2020/2021 语法解析失败（`Unexpected token`）而整页加载不出来。',
      )
    }
    const mod = await import(pathToFileURL(entry).href)
    if (typeof mod.transform !== 'function') {
      throw new Error(
        `[vite-downgrade-deps-syntax] ${entry} 未导出 transform()，rolldown 版本可能不兼容。`,
      )
    }
    return mod.transform
  })()
  return oxcTransformPromise
}

/**
 * 该 id 是否属于「dev 侧需要按基线降级语法」的脚本。
 *
 * 只处理 JS：deps 目录里也有 CSS 产物，别喂给 oxc。
 * 取 id 的路径部分（去掉 `?v=…`、`?import` 这类查询串）后再判。
 */
function needsSyntaxDowngrade(id) {
  const pathname = id.split('?')[0] ?? ''
  if (!/\.(m?js)$/.test(pathname)) return false
  return DEP_BUNDLE_DIR_RE.test(pathname) || pathname.startsWith(VITE_CLIENT_DIR)
}

/**
 * @param {{ target?: string | string[] }} [options]
 *   target 默认 `['chrome70']`，与 vite.config.ts 的 BROWSER_BASELINE 保持一致。
 */
export function viteDowngradeDepsSyntax(options = {}) {
  const target = options.target ?? ['chrome70']

  return {
    name: 'vite-downgrade-deps-syntax',
    apply: 'serve',

    async transform(code, id) {
      if (!needsSyntaxDowngrade(id)) return null
      const transform = await loadOxcTransform()
      // lang: 'js' —— 这两类产物一定是 JS；sourcemap 关掉，dev 下这些模块不需要映射回源码。
      const result = await transform(id.split('?')[0], code, {
        lang: 'js',
        target,
        sourcemap: false,
      })
      return { code: result.code, map: null }
    },
  }
}

export default viteDowngradeDepsSyntax
