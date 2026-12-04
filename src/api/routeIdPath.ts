/**
 * routeId → HTTP 路径片段的**唯一**转写规则（共享给所有看板）。
 *
 * 背景：后端 `/routes` 下发的 routeId 里，非 ASCII 的段已经是 `%XX` 形式
 * （例如 `kbn01-nc-shr~%E5%88%B6%E9%80%A0%E4%BA%94%E9%83%A8~N22F05~KanBanDetail`）。
 * 接口约定该字符串**原样放进路径**，因此**不能再把 `%` 编成 `%25`** ——
 * 二次编码会让 Servlet 容器在解码后得到 `%E5…` 字面量从而直接 400
 * （2026-10-08 定位：KBN-01 有 384 条此类路由，其中南昌五部 296/304 全部取不到快照）。
 *
 * 规则：
 * 1. routeId 已是「可逆的完整编码」→ 原样返回；
 * 2. 否则（含原始中文等未编码字符）→ 整体 `encodeURIComponent` 一次；
 * 3. 非法编码（`decodeURIComponent` 抛错）→ 走第 2 条兜底，避免拼出无效路径。
 */
export function encodeRouteId(routeId: string): string {
  const normalized = routeId.trim()
  try {
    if (decodeURIComponent(normalized) !== normalized && encodeURIComponent(decodeURIComponent(normalized)) === normalized) {
      return normalized
    }
  } catch {
    // 非法编码按原始 routeId 重新编码，避免拼出无效路径。
  }
  return encodeURIComponent(normalized)
}
