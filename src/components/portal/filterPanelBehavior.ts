/**
 * FilterPanel 确认/输入/父级变更的纯函数接线，供面板与 Portal 共用。
 */

import { copyRecord } from '@/utils/plainRecord'

export function isCascadeParentBlocking(input: {
  parentValue: string
  parentRequired?: boolean
  parentOptions?: string[]
  /**
   * 子字段显式声明：**必须等父级有值**（父级为空则本字段禁用）。
   *
   * 为什么需要它：`parentOptions` 只覆盖「父级选项已算出、但父级未选」这一种情况。
   * 在多级组织链（基地 → 账套 → 制造部 → 车间 → 线体）里，**父级的选项本身又依赖祖父级有值**
   *（`querySmtCascadeOptions`：`filters.majorLine` 才产出车间、`filters.workshop` 才产出线体），
   * 所以祖父级未选时父级 `options` 恒为空 → 子字段被误判成「不阻塞」→
   * 出现「可点可用但候选恒为空」的死角（用户敲线体编码只得到「无匹配选项」，
   * 工段拿不到候选，确认按钮永久灰掉 → 看板打不开）。
   * 声明该标记后，禁用状态不再依赖异步选项到达时序。
   */
  requireParentValue?: boolean
}): boolean {
  if (input.parentValue.trim()) return false
  if (input.requireParentValue) return true
  if (input.parentRequired) return true
  return (input.parentOptions || []).length > 0
}

export function comboboxAllowsFreeInput(allowInput?: boolean): boolean {
  return allowInput !== false
}

/**
 * 该字段是否应该走「不可输入」的展示层（`div[role=combobox]` + 下拉）。
 *
 * 安卓智能电视的 Chrome 只要筛选框是**可聚焦的文本控件**，点击（或代码 `.focus()`）就会拉起
 * 系统软键盘——键盘遮住看板，遥控器也打不了字。所以凡是从候选列表里挑值的筛选项，一律不渲染
 * `<input>`，只保留下拉选择 + 方向键 / 遥控器导航。
 *
 * ⚠️ 判据**不看 `searchable`**：searchable 也不默认弹键盘，只在需要时唤起（见
 * `needsOnDemandKeyboard`）。
 */
export function usesNonTypableCandidateDisplay(input: {
  /**
   * 该字段最终是否由 `Combobox` 渲染（含 `fieldType === 'combobox'`、`readonly === true`，
   * 以及 SMT 线体族把 `select` 改写成 `Combobox` 的分支）。
   * 必须由调用方按**模板里的真实分支**算出：谓词与实际控件一旦错位，筛选框形态就会与预期不符。
   */
  rendersAsCombobox: boolean
}): boolean {
  return input.rendersAsCombobox
}

/**
 * 该字段是否需要「按需唤起键盘」的入口（默认只读展示，点了键盘 icon 才切出可输入的输入框）。
 *
 * 只给**真的需要打字**的字段：
 *   - `number` / `date`：没有候选列表，只能手输 / 手选；
 *   - `searchable`：靠关键字过滤长候选（线体 / 工单 / 料号等）。
 * 只读字段（`readonly === true`）不给：它本来就不可改。
 */
export function needsOnDemandKeyboard(field: {
  fieldType?: string
  searchable?: boolean
  readonly?: boolean
}): boolean {
  if (field.readonly === true) return false
  if (field.fieldType === 'number' || field.fieldType === 'date') return true
  return field.searchable === true
}

/**
 * 「纯提示」看板口径：筛选字段的占位提示**恒为**「请选择{label}」，与级联/禁用/搜索态无关。
 *
 * 用户 2026-09-27 报案（设备保养看板 / 人员资质看板 / 零缺陷看板）：
 * 「筛选项的提示 无论在什么情况下都是 请选择XXX，不要出现技术用语」。
 * 改前同一个格子会出现三种文案，且多含接户口径：
 *   - 未选父级：「请先选择基地」；
 *   - 已选父级：「账套（AMS 编号经 sourceSystemCode 映射为客户统称）」/「选择基地后加载账套（factoryCode）」
 *     /「选择制造部后加载生产车间（segcode，对齐 C# fac）」/「输入线体关键字模糊查询，不选则默认全部」；
 *   - 搜索态：「输入X关键字模糊查询」。
 * 现场看不懂 sourceSystemCode/bigsscode/factoryCode/segcode/sscode 这类代号。
 *
 * 字段声明 `plainPlaceholder: true` 后，**忽略 `field.placeholder`**，一律返回「请选择{label}」。
 */
export function applyPlainPlaceholder(
  field: { label: string; plainPlaceholder?: boolean },
  placeholder: string,
): string {
  return field.plainPlaceholder ? `请选择${field.label}` : placeholder
}

export function isFilterPanelConfirmDisabled(input: {
  hasSelectedFields: boolean
  hasMissingRequiredFields: boolean
  filterOptionsLoading?: boolean
  showFilterOptionsError?: boolean
  extraConfirmDisabled?: boolean
}): boolean {
  return !input.hasSelectedFields
    || input.hasMissingRequiredFields
    || Boolean(input.filterOptionsLoading)
    || Boolean(input.showFilterOptionsError)
    || Boolean(input.extraConfirmDisabled)
}

export function applyFilterPanelParentChange(input: {
  dashboardCode: string
  values: Record<string, string>
  changedKey: string
  nextValue: string
}): Record<string, string> {
  // 不要写成 `{ ...input.values, ... }`：`input.values` 是 Portal 的响应式对象，
  // 而现场实测该运行时上「展开 reactive 对象」会得到空对象（见 utils/plainRecord.ts）。
  return { ...copyRecord(input.values), [input.changedKey]: input.nextValue }
}

export function buildClearedFilterPanelValues(fieldKeys: string[]): Record<string, string> {
  return Object.fromEntries(fieldKeys.map((key) => [key, '']))
}

export function hasClearableFilterPanelValues(
  fields: Array<{ key: string }>,
  values: Record<string, string>,
): boolean {
  return fields.some((field) => Boolean(values[field.key]?.trim()))
}

export function isFilterFieldClearable(input: {
  disabled: boolean
  readonly?: boolean
  value: string
}): boolean {
  if (input.disabled || input.readonly) return false
  return Boolean(input.value.trim())
}
