/**
 * `vite-flex-gap-fallback.mjs` 的类型声明。
 *
 * vite.config.ts 由 tsconfig.node.json 纳入类型检查（`vue-tsc -b` 会构建该工程），
 * 而该脚本是 .mjs，需要本声明文件才能被 TS 解析。
 */
import type { Plugin } from 'vite'

/** 运行时给 `<html>` 挂的类名（与 src/utils/runtimeCompat.ts 一致）。 */
export declare const FLEX_GAP_FALLBACK_CLASS: string

/** 兜底选择器前缀（门禁脚本复用）。 */
export declare const FLEX_GAP_FALLBACK_PREFIX: string

/**
 * 挂在 vite.config.ts 的 plugins 中：在产物压缩之后，为每条
 * 「flex 容器 + gap」规则追加 `html.no-flex-gap … > * + *` 形式的相邻兄弟外边距兜底。
 */
export declare function viteFlexGapFallback(): Plugin

/** PostCSS 插件工厂（供脚本 / 单测直接喂 CSS 字符串）。 */
export declare const flexGapFallbackPlugin: unknown

export default viteFlexGapFallback
