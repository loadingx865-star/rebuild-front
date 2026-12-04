/**
 * KBN-02「在制工单查询看板」状态口径。
 *
 * ## 口径：三档**互补**（合计 = 工单行数）
 *
 * 这是旧系统**明细表**的判定式（`3.惠州下-有跨库.txt` 的「是否正常」= 黄/红/无，
 * `6.南昌下合并` 同理），也是旧系统①**没写清楚**地重叠的那两个口径的对齐版：
 *   惠州：超期 = 已执行 > 标准（标准>0）；预警 = 未超期 且 48 <= 已执行 < 60；在制 = 其余
 *   南昌：超期 = 已执行 > 标准； 预警 = 未超期 且 earlyWarningHours <= 已执行 < 标准；在制 = 其余
 *
 * ## 为什么不再用旧① 的重叠口径（历史，勿回退）
 *
 * 旧① `1.惠州左上合并-有跨库.txt` 三条判定式互相**不排斥**（在制 = 已执行 ≤ 标准，把预警行也算进去），
 * 甚至专门输出 `超期预警_工单数` 列。按它做出来的界面会出现：
 *   · 明细 35 行（生产中 28 / 预警 6 / 超期 1），卡片却是「在制 34 / 预警 6 / 超期 1」（合计 41）；
 *   · 「在制工单数」与明细表的「生产中」行数、与右侧柱状图的工单数合计都对不上。
 * 2026-09-30 用户第三次以真实筛选（惠州 / 惠州-制造-制造五部 / 1号楼四楼车间，实测 35 行）
 * 报「数据还是不一致」；用户同时明确「预警/超期/柱状图是对的」→ 即要的是**互补三档**。
 * 现在环形图、三张卡片、明细表徽标**共用本函数**，所以三者逐单一一对应：
 *   在制 + 预警 + 超期 = 明细行数 = 柱状图工单数合计；
 *   每张卡的「投入/计划/WIP/未投入」= 明细表里对应徽标行的逐行求和。
 *
 * ⚠️ 副作用（已如告知用户）：卡的「在制投入」不再等于旧①的 `在制_投入数`
 *    （旧① 把 48~60h 的预警行也算进在制），只等于明细表里「生产中」行的投入合计。
 *
 * @module api/kbn02WorkOrderStatusFlags
 */

export type WorkOrderStatusFlags = {
  /** 在制（未超标准并且不在预警窗口）。三档互补，有且只有一个为真。 */
  inProgress: boolean
  /** 预警：未超期，且进入预警区间（惠州 48~60h；南昌 earlyWarningHours~标准）。 */
  warning: boolean
  /** 超期：已执行 > 标准（惠州要求标准 > 0，对齐旧③「标准已维护」）。 */
  overdue: boolean
}

export type WorkOrderStatusFlagInput = {
  elapsedHours: number
  standardHours: number
  /** 后端下发的工作预警时长（南昌口径使用）；缺省 48。 */
  earlyWarningHours?: number | null
  nanchang: boolean
}

/** 三档互补判定式（惠州/南昌分叉）。环形图、三张卡片、明细表徽标共用本函数。 */
export function resolveWorkOrderStatusFlags(input: WorkOrderStatusFlagInput): WorkOrderStatusFlags {
  const { elapsedHours, standardHours, nanchang } = input
  const earlyWarningHours = input.earlyWarningHours ?? 48
  const overdue = nanchang ? elapsedHours > standardHours : standardHours > 0 && elapsedHours > standardHours
  const inWarningWindow = nanchang
    ? elapsedHours >= earlyWarningHours && elapsedHours < standardHours
    : elapsedHours >= 48 && elapsedHours < 60
  const warning = !overdue && inWarningWindow
  return { inProgress: !overdue && !warning, warning, overdue }
}

/**
 * 明细表「工单状态」徽标文案。
 * 三档互补后本优先级不再有“同一行两个归属”的歧义，与旧明细
 * `3.惠州下-有跨库.txt` 的「黄(预警) > 红(超期) > 无」**逐行等价**
 * （预警只在未超期时成立），因此徽标行数与卡片计数一一对应。
 */
export function workOrderDisplayStatus(flags: WorkOrderStatusFlags, moStatus: string): string {
  if (flags.overdue) return '超期'
  if (flags.warning) return '预警'
  return moStatus || '生产中'
}

export type WorkOrderStatusMatrixRow = {
  status?: string
  /** 工单号：同一工单在「南昌 UNION ALL」下可能出现两行（旧⑥ 的重叠支），卡片按工单计数。 */
  orderNo?: string
  inProgress?: boolean
  warning?: boolean
  overdue?: boolean
  planQty?: number
  inputQty?: number
  /** 汇总卡片投入：飞书口径按 min(计划, 投入) 逐行汇总；缺省回退 inputQty。 */
  summaryInputQty?: number
  notInputQty?: number
  wip?: number
}

export type WorkOrderStatusMatrixMetric = { label: string; value: number }

export type WorkOrderStatusMatrixGroup = {
  key: 'normal' | 'warning' | 'overdue'
  tone: 'primary' | 'warning' | 'danger'
  label: string
  /** 口径说明（悬浮提示）：避免「同一个工单同时算在制又算预警」被当成 bug。 */
  hint: string
  count: number
  metrics: WorkOrderStatusMatrixMetric[]
}

/**
 * 取行上的旧①标记；旧负载（WebSocket / mock 占位）没有标记时按排他 status 回退，
 * 保证历史上线路径的观感不变。
 */
export function resolveRowStatusFlags(row: WorkOrderStatusMatrixRow): WorkOrderStatusFlags {
  if (typeof row.inProgress === 'boolean' || typeof row.warning === 'boolean' || typeof row.overdue === 'boolean') {
    return {
      inProgress: row.inProgress === true,
      warning: row.warning === true,
      overdue: row.overdue === true,
    }
  }
  return {
    inProgress: row.status !== '预警' && row.status !== '超期',
    warning: row.status === '预警',
    overdue: row.status === '超期',
  }
}

type Bucket = { count: number; plan: number; input: number; wip: number; notInput: number }

/**
 * 「工单状态投入明细」三张卡片。
 *
 * 第一张「在制工单数」按用户 2026-10-20 口径展示**当前筛选下全部工单**及
 * **全部投入合计**；预警/超期卡片仍按各自徽标行统计，是全部工单的子集。
 */
export function buildWorkOrderStatusMatrix(rows: readonly WorkOrderStatusMatrixRow[]): WorkOrderStatusMatrixGroup[] {
  const groups: { warning: Bucket; overdue: Bucket } = {
    warning: { count: 0, plan: 0, input: 0, wip: 0, notInput: 0 },
    overdue: { count: 0, plan: 0, input: 0, wip: 0, notInput: 0 },
  }

  /** 全部工单（去重后）与全部投入合计。 */
  let totalCount = 0
  let totalInput = 0

  const countedOrders = new Set<string>()
  rows.forEach((row) => {
    // 同一工单只计一次（南昌旧⑥ 的 UNION ALL 会让极少数工单出现两行：标准未维护且已执行 > 72h）。
    const orderNo = (row.orderNo || '').trim()
    if (orderNo) {
      if (countedOrders.has(orderNo)) return
      countedOrders.add(orderNo)
    }
    const flags = resolveRowStatusFlags(row)
    const plan = row.planQty ?? 0
    const input = row.summaryInputQty ?? row.inputQty ?? 0
    const notInput = row.notInputQty ?? 0
    const wip = row.wip ?? 0
    totalCount += 1
    totalInput += input
    const buckets = [
      flags.warning ? groups.warning : null,
      flags.overdue ? groups.overdue : null,
    ]
    buckets.forEach((bucket) => {
      if (!bucket) return
      bucket.count += 1
      bucket.plan += plan
      bucket.input += input
      bucket.wip += wip
      bucket.notInput += notInput
    })
  })

  return [
    {
      key: 'normal',
      tone: 'primary',
      label: '在制工单数',
      hint: '在制工单数 = 当前筛选下的全部工单；预警/超期为其中子集，投入 = 全部工单投入合计',
      count: totalCount,
      metrics: [{ label: '投入', value: totalInput }],
    },
    {
      key: 'warning',
      tone: 'warning',
      label: '预警工单数',
      hint: '预警 = 未超期且进入预警区间（惠州 48~60h；南昌按后端 earlyWarningHours ~ 标准执行时长）',
      count: groups.warning.count,
      metrics: [
        { label: '计划', value: groups.warning.plan },
        { label: '投入', value: groups.warning.input },
        { label: 'WIP', value: groups.warning.wip },
        { label: '未投入', value: groups.warning.notInput },
      ],
    },
    {
      key: 'overdue',
      tone: 'danger',
      label: '超期工单数',
      hint: '超期 = 已执行时长 > 标准执行时长（标准已维护时）',
      count: groups.overdue.count,
      metrics: [
        { label: '计划', value: groups.overdue.plan },
        { label: '投入', value: groups.overdue.input },
        { label: 'WIP', value: groups.overdue.wip },
        { label: '未投入', value: groups.overdue.notInput },
      ],
    },
  ]
}
