/**
 * Portal chrome **固定标题**表 —— 筛选面板标题（#2 `.panel-dashboard-name`）与
 * 看板顶部标题（#3 `h2.dashboard-title`）**不随筛选条件变化**的入口名单。
 *
 * ── 为什么需要这张表 ─────────────────────────────────────────────────────
 *
 * 「线体族」是**一个入口、七个制程段视图**：点「确认」后 `Portal.vue` 的
 * `previewSelectedDashboard()` 会把 `currentDashboardCode` 换成按制程段的路径键
 * （`smt-patch` / `board-test` / `预组段` …），于是 #3 会跟着**筛选条件**变成
 * 「板测生产达成看板」等，而同样口径的 #2 也会一起漂移。
 *
 * 用户裁定（与 2026-09-27 的 HMI 在制工单同一口径）：
 *   - #2 / #3 一律**固定为入口名**（= 左侧目录名 #1），**不随筛选条件变化**；
 *   - **只有看板内部标题**（#4，`ProductionDashboardRenderer.vue` 的 h1）随制程段变化。
 *
 *   例：入口「线体看板-通用」→ #1=#2=#3 恒为「线体看板-通用」；选板测后看板内 h1 为
 *   「板测生产达成看板」（`src/config/smtLayoutProfiles.ts` 的 `PROCESS_SECTION_TITLE_MAP`）。
 *
 * ── 单一来源，构造上不可能分叉 ───────────────────────────────────────────
 *
 * `Portal.vue` 的 `portalDashboardNameOverrides` **直接展开本表**，而 #2 与 #3 都通过
 * `resolveFixedPortalChromeTitle()` 取同一个值 ⇒ #1（侧栏）/ #2（面板）/ #3（顶部）
 * 三者同源。新增「固定 chrome 标题」的入口时**只改这一处**。
 *
 * ⚠️ 未命中的入口行为完全不变（#3 仍取 `dashboardTitleMap[currentDashboardCode]`）。
 * 契约测试：`scripts/validate-portal-chrome-title.mts`。
 */

/** 入口 code（`Dashboard.code`，即 Portal 侧栏使用的 code）→ 固定 chrome 标题。 */
export const PORTAL_FIXED_CHROME_TITLES: Readonly<Record<string, string>> = {
  /**
   * 通用线体看板。侧栏名固定「线体看板-通用」（R35①，2026-09-24 用户裁定），
   * 2026-09-28 用户裁定把同一个名字同步给 #2/#3。
   */
  smt_production_achievement: '线体看板-通用',
  /**
   * WIP 线体看板：与通用同族、同一条结论（该入口 `portalVisible=false`，
   * 不参与侧栏，仅作旧链接/历史预览会话的兼容入口，故取它自己的入口名）。
   */
  line_body_wip: '线体看板-WIP',
}

/**
 * 取入口的固定 chrome 标题。
 *
 * @param portalCode Portal 入口 code（`Dashboard.code` 口径，如 `smt_production_achievement`）
 * @returns 命中固定表时返回该固定名；未命中（或未传入）返回 `null`，调用方按原逻辑回落
 */
export function resolveFixedPortalChromeTitle(portalCode?: string | null): string | null {
  if (!portalCode) return null
  return PORTAL_FIXED_CHROME_TITLES[portalCode] ?? null
}
