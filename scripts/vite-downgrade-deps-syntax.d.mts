/**
 * `vite-downgrade-deps-syntax.mjs` 的类型声明。
 *
 * vite.config.ts 由 tsconfig.node.json 纳入类型检查（`vue-tsc -b` 会构建该工程），
 * 而该脚本是 .mjs，需要本声明文件才能被 TS 解析。
 */
import type { Plugin } from 'vite'

/**
 * 挂在 vite.config.ts 的 plugins 中：serve 阶段给两类脚本降级语法 ——
 * 依赖预构建产物（`node_modules/.vite/deps/*.js`）与 Vite 内置客户端运行时（`/@vite/client`）。
 */
export declare function viteDowngradeDepsSyntax(options?: {
  /** 兼容基线，默认 `['chrome70']`（与 vite.config.ts 的 BROWSER_BASELINE 一致）。 */
  target?: string | string[]
}): Plugin

export default viteDowngradeDepsSyntax
