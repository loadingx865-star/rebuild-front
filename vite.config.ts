import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import legacy from '@vitejs/plugin-legacy'
import path from 'node:path'
import { viteColorMixFallback } from './scripts/postcss-color-mix-fallback.mjs'
import { viteDowngradeDepsSyntax } from './scripts/vite-downgrade-deps-syntax.mjs'
import { viteFlexGapFallback } from './scripts/vite-flex-gap-fallback.mjs'

/**
 * 车间大屏浏览器兼容基线 —— 全项目唯一的兼容性总开关。
 *
 * 取值依据（现场设备实测清单，惠州 / 南昌两基地）：
 *   - 最低内核：**QQ 浏览器 QB10（Chromium 70）** ← 决定基线
 *   - 另有未登记设备（Chrome 80 + Windows Server 2016），清单可能仍不全
 * 故基线取 chrome70。
 *
 * 该常量驱动四处（`plugin-legacy` 那处见下方 BROWSERSLIST_TARGETS）：
 *   1. build.target    —— 生产 JS 语法降级（Rolldown/oxc）
 *   2. build.cssTarget —— 产物 CSS 压缩通道（lightningcss 读这一项）
 *   3. oxc.target      —— dev 侧源码转换（见下）
 *   4. optimizeDeps    —— dev 侧依赖预构建（**当前无法生效**，另见
 *      scripts/vite-downgrade-deps-syntax.mjs）
 *
 * ⚠️ 更正一处容易想当然的说法：
 *   「降低这个常量可让 lightningcss 输出静态色值 + color-mix 回退声明」——**不成立**。
 *   实测（lightningcss 1.33.0，targets chrome70 / chrome87 对比）：
 *   本项目 233 处 `color-mix()` 里有 214 处是 `var()` 形式，编译期变量值不可知，
 *   **任何 target 下 lightningcss 都不会降级它**，原样输出。
 *   产物里的回退声明完全来自 `scripts/postcss-color-mix-fallback.mjs`。
 *   所以「调这个常量」对 color-mix 没有任何影响，别再据此推断。
 *
 *   同理，lightningcss 在 chrome70 下**确实会**自动处理这两项：
 *     · `:is(a, b)`       → 额外生成一条 `:-webkit-any(a, b)` 前置规则（该别名 Chrome 15 起可用）
 *     · `inset: 0`        → 自动展开为 top/right/bottom/left
 *   但**不会**处理：`color-mix()` / `clamp()` / `dvh` / `@container` / `aspect-ratio` /
 *   `flex gap` / `:focus-visible` / `text-wrap` / `:where()` 回退，
 *   且 `clamp()` 虽被改写成 `max(a, min(b,c))`，而 `min/max` 同为 Chrome 79 ——
 *   改写后**照样不可用**。这些只能在源码里修（见 docs/chrome70-compat.md）。
 *
 * ⚠️ 对上面 `inset` 那条的补充：
 *   **不要把 `inset` 简写的正确性建立在"lightningcss 会展开"上**。
 *   cssTarget 只作用于 `vite build`，`vite dev` 的 CSS **完全不过 lightningcss**。
 *   源码里写简写会形成「dist 正常、dev 在 Chrome<87 上整条声明被丢弃」的通道差异
 *   （现象：`.snapshot-loading-overlay` 退回 static position，加载卡片贴到左上角）。
 *   故**源码一律写 top/right/bottom/left 长写**，两个通道行为一致；
 *   上面那条 lightningcss 行为仅作为「产物侧无需担心」保留。
 *   index.html 内联 `<style>` 尤其要注意：它连 dist 都不经过 lightningcss。
 */
const BROWSER_BASELINE = ['chrome70']

/**
 * 同一个基线的 **browserslist 写法**（供 plugin-legacy 的 targets 使用）。
 *
 * ⚠️ 为什么这里是第二个字面量，而不是从上面派生：
 *   oxc / Rolldown / lightningcss 用 `'chrome70'` 这种紧凑形态，
 *   而 plugin-legacy 的 targets 走 browserslist，必须写 `'chrome >= 70'`。
 *   两者语法不同，没法共用一个字面量。
 *
 * ⚠️ 所以「改基线」实际上是**改两个常量**。只改 BROWSER_BASELINE 的后果是：
 *   语法降级按新基线走，而 Babel 仍按 70 降级 —— legacy 通道会漏掉本该降级的语法，
 *   **且不会有任何报错**，表现为「只有走 nomodule 的设备出问题」。
 *   为把这种静默漂移变成响亮的失败，下方有一道构建期自检。
 */
const BROWSERSLIST_TARGETS = ['chrome >= 70']

/**
 * 构建期自检：两个基线常量必须指向同一个 Chrome 主版本号。
 *
 * 「规则表与基线脱钩」是一类不会自己报警的失效模式，所以凡是
 * 「同一个事实写两遍」的地方，都要用一个断言把它钉住。
 * 不满足时直接在配置加载阶段抛错，构建根本起不来
 * （而不是产出一个悄悄不一致、只有老内核才会暴露问题的包）。
 */
{
  const compact = /^chrome(\d+)$/.exec(BROWSER_BASELINE[0] ?? '')
  const browserslist = /^chrome\s*>=\s*(\d+)$/.exec(BROWSERSLIST_TARGETS[0] ?? '')
  if (!compact || !browserslist) {
    throw new Error(
      `[vite.config] 基线常量格式无法解析：BROWSER_BASELINE=${JSON.stringify(BROWSER_BASELINE)}、` +
        `BROWSERSLIST_TARGETS=${JSON.stringify(BROWSERSLIST_TARGETS)}。` +
        `期望形如 ['chrome70'] 与 ['chrome >= 70']。`,
    )
  }
  if (compact[1] !== browserslist[1]) {
    throw new Error(
      `[vite.config] 兼容基线不一致：BROWSER_BASELINE 指向 Chrome ${compact[1]}，` +
        `而 BROWSERSLIST_TARGETS 指向 Chrome ${browserslist[1]}。` +
        `两者必须同步修改，否则 legacy 通道会漏掉本该降级的语法且不报错。`,
    )
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const devProxyTarget = env.VITE_DEV_PROXY_TARGET ?? 'http://127.0.0.1:8080'

  return {
    plugins: [
      vue(),

      /**
       * plugin-legacy 在本项目中的定位与常规用法不同：
       *
       * 常规用途是「给不支持 ES Module 的老浏览器兜底」，但 Chromium 70 已原生支持
       * ES Module（61+），所以 nomodule 包在现场那些设备上**几乎不会被触发** ——
       * 它只是清单外未知设备的保险，零运行时代价。
       *
       * 这里启用它的真正目的是两件事：
       *
       *   1. **语法降级**：`build.target` 只把语法降到 chrome70 支持的形态；
       *      Babel 负责去掉 ES2016+ 的语法（`?.` / `??` / `::` 等）。
       *      这正是「白屏」的根因所在 —— 产物里留着 `??`(1239 处) / `?.`(825 处) /
       *      逻辑赋值(5 处)，Chromium 70 在**解析期**就抛 SyntaxError，整包不执行。
       *   2. **modernPolyfills**：给 chrome70 补 core-js。
       *
       * ⚠️ modernPolyfills 为什么是这 4 条：
       *   逐项扫过本项目源码后确认，`Object.fromEntries` 有 **16 处**调用
       *   （`src/api/dashboardQuery.ts`、`src/api/dashboardSnapshotScope.ts`、
       *   `src/views/Portal.vue` 等），照搬最小集 `['stable/global-this']` 会在
       *   chrome70 上直接 TypeError。4 条 = 「core-js 能补 + chrome70 缺失 + 本项目真的在调」：
       *     · `stable/global-this`        Chrome 71 —— 源码 3 处（`src/utils/dashboardSnapshotRetry.ts`）
       *     · `stable/object/from-entries` Chrome 73 —— 源码 16 处
       *     · `stable/string/replace-all`  Chrome 85 —— 源码 2 处
       *       （`src/api/kbn05ProductionProcessWipStationWip.ts:171,172`）
       *     · `stable/queue-microtask`     Chrome 71 —— 源码 1 处（`src/views/Portal.vue`）
       *   都还没到「已经没人调用」的地步，**不要精简**。
       *   已知仍有缺口：`Array.prototype.at()`（Chrome 92，`src/components/dashboard/
       *   ReferenceWorkOrderBoard.vue` 1 处）core-js 的 stable 里没有对应模块，
       *   需在源码侧改写成下标访问。
       *
       * ⚠️ 路径格式易错：含 "/" 的条目补 `core-js/` 前缀，
       *   不含 "/" 的补 `core-js/modules/{名}.js`。
       *   **不能**写全路径 'core-js/stable/global-this'，否则拼成 core-js/core-js/… 解析失败。
       */
      legacy({
        targets: BROWSERSLIST_TARGETS,
        modernTargets: BROWSERSLIST_TARGETS,
        modernPolyfills: [
          'stable/global-this', // Chrome 71 —— Vue 运行时 + 本项目 3 处
          'stable/object/from-entries', // Chrome 73 —— 本项目 16 处
          'stable/string/replace-all', // Chrome 85 —— 本项目 2 处
          'stable/queue-microtask', // Chrome 71 —— 本项目 1 处
        ],
        renderModernChunks: true,
      }),

      viteColorMixFallback(),

      /**
       * flex `gap` 的老内核兜底（Chrome 84 才有 flex gap）。
       *
       * 本项目 231 条「flex 容器 + gap」规则在 Chrome 70/73/75 上间距**全部塌成 0**
       * （`CSS.supports('gap','10px')` 会撒谎说支持 —— 它测的是属性名，grid 的 gap 支持
       * 让它为真，所以 `@supports` 兜底根本写不出来）。这里在**产物压缩之后**，
       * 为每条这样的规则追加一条 `html.no-flex-gap … > * + * { margin-…: … }`。
       * 类名由 src/utils/runtimeCompat.ts 用**真实布局探测**决定是否挂上，
       * 新内核不挂 ⇒ 这些规则一条都不命中，现代浏览器样式零变化。
       */
      viteFlexGapFallback(),

      /**
       * dev 侧**超纲语法**的降级（`apply: 'serve'`，不影响产物）。
       *
       * 覆盖两类，**两条都是登录页黑屏的独立成因，缺一不可**：
       *   1. `node_modules/.vite/deps/*.js`（依赖预构建产物）——里面带着 ES2020/2021
       *      语法（`?.` / `??` / `??=`），Chromium 70 解析期即失败，懒加载的看板 chunk
       *      挂掉并报 `[Dashboard Error] … async component loader`。
       *   2. `/@vite/client`（Vite 内置客户端运行时）——**每个 `.vue` 都静态 import 它**
       *      （Vite 给含 `import.meta.hot` 的模块注入），入口链
       *      `main.ts → AppLayout.vue → /@vite/client` 里它解析失败就会整条链失败，
       *      入口模块根本不执行。所以这里「丢的」不是 HMR，是整页。
       * 详见该脚本头部的实测数据与 Vite 内部原因。
       */
      viteDowngradeDepsSyntax({ target: BROWSER_BASELINE }),
    ],

    /**
     * ── dev 侧源码的语法降级（build.target 管不到这里）──────────────────
     *
     * `build.target` 只作用于 `vite build`。`vite dev` 的两条转换通道都不读它，
     * Vite 8 的默认值分别是「不转换（esnext）」与「chrome111」：
     *
     *   1. **源码通道**（本项管的就是它）：oxc 的 `target` 默认 `esnext`，即不降级。
     *      源码里的 `?.` / `??` 会原样发给浏览器 → Chromium 70 报
     *      `Uncaught SyntaxError: Unexpected token '?'`。
     *      `oxc.target` 是**有效选项**（rolldown 的 TransformOptions 确实有
     *      `target?: string | Array<string>`），设为 BROWSER_BASELINE 即可对齐。
     *   2. **依赖预构建通道**：**无法**通过配置降级，见下方 optimizeDeps 处的说明。
     *      它是「产物没问题、dev 白屏」这类问题在本地复现不出来的原因。
     *
     * ⚠️ 本节两项都**不在任何自动门禁的覆盖范围内**（门禁扫 dist，dev 产物不在其中），
     * 将来升级 Vite 时不会被兜住，需**人工复核**。
     */
    oxc: {
      target: BROWSER_BASELINE,
    },

    /**
     * ⚠️ `optimizeDeps.rolldownOptions.transform.target` **不要写** —— 它必然被 Vite 覆盖。
     *
     * 这个键确实会被读取（**不是**"被静默忽略"），但 Vite 8.0.3 在展开用户配置**之后**
     * 又无条件赋了它自己的常量，用户值永远无效（已核对源码
     * `node_modules/vite/dist/node/chunks/node.js`）：
     *
     *   transform: {
     *     ...rolldownOptions.transform,                      // 用户配置
     *     target: ESBUILD_BASELINE_WIDELY_AVAILABLE_TARGET,  // ← 无条件覆盖，且无配置项可干预
     *     define
     *   }
     *
     * 所以 dev 侧依赖预构建的降级改由 **`scripts/vite-downgrade-deps-syntax.mjs`**
     * 在 serve 阶段补做（注册见上面的 plugins，与 `oxc.target` 管源码通道形成两条腿）。
     *
     * 现场症状与被修掉的东西：deps 产物里带着 ES2020/2021 语法（`?.` / `??` / `??=`），
     * Chromium 70 在**解析期**就失败，懒加载的看板 chunk 整块挂掉，Vue 报
     *   `[Dashboard Error] … component: AsyncComponentWrapper, info: async component loader`
     * —— 表现为**整页加载不出来**（不是样式问题，是模块根本没执行）。
     * 实测规模（master 分支 2026-09-22，20 个 deps 产物，acorn 逐级试解析）：
     *   ecmaVersion 2019 → 11 个文件失败（含 `?.` / `??`）
     *   ecmaVersion 2020 → 7 个文件仍失败（只剩 ES2021 逻辑赋值 `??=` / `||=` / `&&=`）
     *   ecmaVersion 2021 → 全部通过
     *
     * 另一条通道不受影响：**dist** 的语法由 `build.target` + `@vitejs/plugin-legacy` 降级，
     * 可用 `npm run verify:chrome70` 复核（见 scripts/verify-chrome70-syntax.mjs）。
     */

    resolve: {
      alias: {
        '@': path.resolve(__dirname, 'src'),
      },
    },
    build: {
      // 显式固定兼容基线，避免 Vite 未来调整默认值（Vite 8 默认为
      // 'baseline-widely-available' ≈ chrome111）后大屏兼容性被静默放宽。
      target: BROWSER_BASELINE,
      // 真正决定产物 CSS 的是这一项：lightningcss 的压缩通道读取 build.cssTarget，
      // 而不是 css.lightningcss.targets。
      cssTarget: BROWSER_BASELINE,

      // minify 保持默认 'oxc'（Rust 实现，由 Vite 内置，无需额外依赖）。
      // cssMinify 保持默认 'lightningcss'。二者都无需显式配置。

      chunkSizeWarningLimit: 800,

      // Vite 8 基于 Rolldown：build.rollupOptions 已废弃，改用 rolldownOptions。
      rolldownOptions: {
        output: {
          // Rolldown 的分包 API 是 codeSplitting
          // （advancedChunks / manualChunks 均为已废弃别名）。
          codeSplitting: {
            groups: [
              {
                // pnpm 下模块 id 为 .pnpm/echarts@6.0.0/node_modules/echarts/...，
                // 该正则同时匹配符号链接与真实路径两种形态。
                // 注意不要写成 /echarts/，否则会误捕获项目自身的 src/plugins/echarts.ts。
                name: 'echarts',
                test: /node_modules[\\/](echarts|zrender)[\\/]/,
                priority: 30,
                minSize: 20000,
              },
              {
                name: 'vue-vendor',
                test: /node_modules[\\/](vue|@vue|vue-router|pinia)[\\/]/,
                priority: 20,
              },
              // 刻意**不**加 `test: /node_modules/` 的兜底 vendor 分组。
              // 分组会强制把命中模块并入同一个具名 chunk；而该 chunk 一旦同时含有
              // 入口所需模块，就会整体变成首屏加载 —— 会把 xlsx（已改为动态 import）
              // 重新拖回首屏。让 rolldown 自动分包，动态引入的依赖才会自然落到独立的
              // 懒加载 chunk。
            ],
          },
        },
      },
    },
    css: {
      // 注意：这里刻意**不**使用 css.transformer: 'lightningcss'，也**不**把
      // color-mix 回退插件挂在 css.postcss 上。
      //
      // 原因（均已实测）：
      //  1. 本项目 233 处 color-mix() 里 214 处是 var() 形式，lightningcss 编译期
      //     无法求值，target 设多低都不会降级；而 css.transformer 又被 Vite 标注
      //     @experimental。故保留默认的 postcss 转换通道。
      //  2. 挂在 css.postcss 上的回退注入会被 lightningcss 压缩通道合并掉
      //     （把同属性重复声明当作覆盖优化），master 分支实测 246 条里有 24 条被吞。
      //     因此改由 viteColorMixFallback 插件在 generateBundle 阶段注入，
      //     确保发生在压缩之后。
    },
    server: {
      host: '0.0.0.0',
      port: 5173,
      allowedHosts: ['abc.example.com'],
      proxy: {
        '/api/v1/realtime/ws': {
          target: devProxyTarget,
          changeOrigin: true,
          ws: true,
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq) => {
              proxyReq.removeHeader('origin')
              proxyReq.removeHeader('referer')
            })
          },
          rewrite: (requestPath) => requestPath.replace(/^\/api\/v1\/realtime\/ws/, '/ws'),
        },
        '/api': {
          target: devProxyTarget,
          changeOrigin: true,
          ws: true,
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq) => {
              proxyReq.removeHeader('origin')
              proxyReq.removeHeader('referer')
            })
          },
        },
      },
    },
  }
})
