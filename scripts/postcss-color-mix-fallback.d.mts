/**
 * `postcss-color-mix-fallback.mjs` 的类型声明。
 *
 * vite.config.ts 由 tsconfig.node.json 纳入类型检查（`vue-tsc -b` 会构建该工程），
 * 而该构建脚本是 .mjs，需要本声明文件才能被 TS 解析。
 */
import type { PluginCreator } from 'postcss'

declare const plugin: PluginCreator<{ enabled?: boolean }>

export default plugin

/** 挂在 vite.config.ts 的 plugins 中，在产物生成后注入 color-mix 回退声明。 */
export declare function viteColorMixFallback(): {
  name: string
  enforce: 'post'
  generateBundle: (options: unknown, bundle: Record<string, unknown>) => Promise<void>
}
