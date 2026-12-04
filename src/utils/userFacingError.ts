/**
 * 筛选 / 路由类错误的用户可见文案（唯一口径）。
 *
 * 界面文案只允许出现「用户能做什么」，且不得包含后端地址 / 部署脚本 / 环境变量与配置键 /
 * HTTP 状态码 / 看板代号 / 接口路径；诊断细节必须同时 `console.warn` 出去，
 * 精简提示不得以丢掉排障信息为代价。
 */

/** 界面文案长度上限（字），与筛选面板提示文案口径一致。 */
export const USER_FACING_ERROR_MAX_LENGTH = 11

export interface UserFacingErrorInput {
  /** 控制台诊断用的来源标识，例如 `dashboard-routes` / `kbn05-filter`。不会出现在界面上。 */
  source: string
  /** HTTP 状态码；网络错误用 `-1`，未知用 `0`。 */
  status: number
  /** 原始 message / 额外上下文，只进控制台。 */
  detail?: string
}

/**
 * 把「筛选 / 路由类失败」翻译成一句用户看得懂、且能照做的事；
 * 具体哪个接口挂了、要改哪个开关只进 console。
 */
export function formatUserFacingFilterError(input: UserFacingErrorInput): string {
  const { source, status, detail } = input
  const context = detail?.trim()
  if (context || status > 0) {
    console.warn(`[${source}] status=${status}${context ? ` — ${context}` : ''}`)
  }
  // Structured route-selection codes take precedence over their HTTP status.
  if (/SCOPE_NOT_READY|DATA_WARMING_UP/i.test(context ?? '')) return '数据准备中，请稍后重试'
  if (/NOT_AUTHORIZED|FORBIDDEN/i.test(context ?? '')) return '无权限，请重新登录'
  if (/AMBIGUOUS_ROUTE/i.test(context ?? '')) return '筛选条件匹配多条'
  if (/NO_ROUTE/i.test(context ?? '')) return '筛选条件未匹配到看板'
  if (status === 401 || status === 403) return '无权限，请重新登录'
  if (status === 404) return '该看板暂未启用'
  if (status === 202) return '数据准备中，请稍后重试'
  if (status === 502 || status === 503 || status === 504 || status === -1) {
    return '服务暂不可用，请重试'
  }
  return '筛选加载失败，请重试'
}

/**
 * 把接口层抛出的原始 message 翻译成用户可见文案。
 *
 * 原始 message 是机器可读的状态 marker，被下游与脚本消费，不能直接改写；
 * 因此只在显示边界翻译：原始 message 原样进 console，界面只看到这一句短的。
 */
export function toUserFacingFilterError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '')
  const detail = raw.trim()
  if (detail) {
    console.warn(`[filter-options] ${detail}`)
  }
  // 已经是本模块产出的用户文案（短、纯中文）→ 原样透传。
  // 否则会把 formatUserFacingFilterError 给出的「服务暂不可用，请重试」二次翻译成更含糊的
  // 「筛选加载失败，请重试」，丢掉「服务/模块不可用」这个判断。
  if (
    detail.length > 0
    && detail.length <= USER_FACING_ERROR_MAX_LENGTH
    && !/[A-Za-z]{3,}/.test(detail)
    && /^(无权限|该看板|服务暂|数据准备|筛选)/.test(detail)
  ) {
    return detail
  }
  // 后端会把预热 / 排队状态写成英文并带技术标记，例如
  // `Dashboard data is warming up [refill-enqueued]` —— 必须先于其它分支识别。
  if (/SCOPE_NOT_READY|warming|refill|enqueue|queue|busy|throttl|preheat|initializ/i.test(detail)) {
    return '数据准备中，请稍后重试'
  }
  if (/NOT_AUTHORIZED/i.test(detail)) return '无权限，请重新登录'
  if (/AMBIGUOUS_ROUTE/i.test(detail)) return '筛选条件匹配多条'
  if (/NO_ROUTE|ROUTE_MISMATCH|ROUTE_NOT_FOUND|缺少 routeId|未找到匹配|未找到请求的路由/i.test(detail)) {
    return '筛选条件未匹配到看板'
  }
  if (/HMI_ROUTE_NOT_CONFIGURED|暂未启用|未配置|未注册/i.test(detail)) return '该看板暂未启用'
  if (/DATA_WARMING_UP|正在准备|排队|预热|\b50[34]\b|\b429\b/i.test(detail)) return '数据准备中，请稍后重试'
  if (/\b401\b|\b403\b|登录|无权|FORBIDDEN|认证|unauthoriz|forbidden/i.test(detail)) return '无权限，请重新登录'
  return '筛选加载失败，请重试'
}
