/**
 * 看板筛选选项相关类型定义
 *
 * 该文件定义了 Portal 筛选面板与后端接口的标准化数据结构
 * 用于 mock 数据接入与未来真实接口的无缝切换
 *
 * 设计原则:
 *  - 单一数据源 (Single Source of Truth): 所有选项数据结构在此集中定义
 *  - 接口无关: 与具体 HTTP 客户端/请求方式解耦
 *  - 类型安全: 字段 key 与看板 queryFields 一一对应
 */

/**
 * 看板筛选选项响应数据
 *
 * 字段名 (key) 与看板内 queryFields[].key 保持完全一致,
 * 字段值为该下拉/输入控件的可选值列表 (string[]).
 *
 * 后端接口建议返回格式 (未来对接):
 * ```json
 * {
 *   "code": 200,
 *   "message": "success",
 *   "data": {
 *     "base": ["惠州"],
 *     "department": ["制造一部", "制造二部", "制造三部", "制造四部"],
 *     "workshop": ["SMT一车间", "SMT二车间", "SMT三车间", "SMT四车间"],
 *     "processSection": ["二检", "三检", "终检", "回流焊", "AOI"],
 *     "line": ["线体01", "线体02", "线体03", "线体04", "线体05"],
 *     "model": ["QM254", "QM255", "QM256", "QM257", "QM258"]
 *   }
 * }
 * ```
 *
 * 注意: number 类型字段 (出勤人数/出勤人数标准/当天目标值/每小时标准产出)
 *       与 date 类型字段 (日期) 不需要选项, 因此不在此结构中体现
 */
export interface DashboardFilterOptions {
  /** 客户 */
  customer?: string[]
  /** 基地 */
  base?: string[]
  /** 制造部 */
  department?: string[]
  /** 车间 */
  workshop?: string[]
  /** 制程段 */
  processSection?: string[]
  /** 线体 */
  line?: string[]
  /** 机型 */
  model?: string[]
  /** 预留: 未来其他字段可在此扩展 */
  [key: string]: string[] | undefined
}

/**
 * 看板筛选选项请求参数
 */
export interface FetchFilterOptionsParams {
  /** 看板编码 (如 smt_production_achievement) */
  dashboardCode: string
}

/**
 * 看板筛选选项异步加载结果包装
 * 便于统一处理 loading / error 状态
 */
export interface FilterOptionsState {
  /** 是否正在加载 */
  loading: boolean
  /** 错误信息 (成功时为 null) */
  error: string | null
  /** 选项数据 */
  data: DashboardFilterOptions
}
