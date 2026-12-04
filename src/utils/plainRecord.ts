/**
 * 把「记录型」响应式对象拷成**普通对象**。
 *
 * ── 为什么不能用对象展开语法（`{ ...someRef.value }`）────────────────────────
 *
 * 2026-09-30 现场实测（Chrome 73 机顶盒 + legacy 包，`mioc-portal-tv-retest-2026-09-30.md` §5）：
 *
 *   · 在**应用自己的调用点**、对**同一个对象**、**同一次同步执行**里：
 *       Object.keys(out).length      // 15
 *       Object.keys({ ...out }).length // 0     ← 展开出来是空的
 *   · 差分实验：把那一列的 getter 返回值换成**普通对象浅拷贝**，其余一切不动 ⇒
 *     同一个写入点立刻从「写进 4 个空键」变成「16 键全保」。
 *
 * 后果链条（现场就是这条把筛选面板打死的）：
 *   `{ ...filterValues.value }` 得到 `{}` ⇒ 级联的「清下游」没有对象可清 ⇒
 *   只剩 `model` 分支补的 4 个空键被写回 ⇒ 面板 14 行变空 ⇒ 尾行再展开一次仍为空 ⇒
 *   屏幕上就是「每填一行，之前所有行都被清空」⇒ 必选项永远不能共存 ⇒ 「确认」永久置灰。
 *
 * 报告自己也标了「机理未闭合」（同一同步调用里给返回值套 Proxy，三个 trap 一次都没触发，
 * 与上述证据不一致）。所以这里**不去复述机理，只消除对它的依赖**：
 * 一律走 `Object.keys` + 下标读取 —— 这两个原语在同一个运行时上是**被实测证明可用**的
 *（探针正是靠它们读到 15 个键）。
 *
 * 语义等价性：`{ ...a, b: 1 }` 与 `{ ...copyRecord(a), b: 1 }` 对「只有字符串自有可枚举键」
 * 的记录完全一致；本项目所有被拷贝的记录都是这种形状（值统一是 `string`）。
 * 读取仍然走响应式代理 ⇒ 依赖收集不变（watch/computed 照常触发）。
 */
export function copyRecord<T extends object>(source: T | null | undefined): T {
  const out: Record<string, unknown> = {}
  if (source) {
    const from = source as Record<string, unknown>
    for (const key of Object.keys(source)) {
      out[key] = from[key]
    }
  }
  // 返回值类型与入参一致：让 `{ ...copyRecord(typedRecord), x: 1 }` 仍保留原键的类型。
  return out as T
}
