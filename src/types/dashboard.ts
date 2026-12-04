/**
 * 企业级标准看板类型定义
 * 
 * 遵循《实时看板标准化开发执行手册》规范
 * 
 * @module types/dashboard
 */

/**
 * 刷新模式
 * - POLL: 轮询模式
 * - WS: WebSocket 模式
 * - SSE: Server-Sent Events 模式
 */
export type RefreshMode = 'POLL' | 'WS' | 'SSE'

/**
 * 刷新等级
 */
export type RefreshLevel = 'S' | 'A'

/**
 * 组件类型
 */
export type ComponentType = 'line' | 'bar' | 'pie' | 'gauge' | 'gauge_grid' | 'scatter' | 'bubble' | 'gridHeatmap' | 'tree' | 'table' | 'kpi' | 'info' | 'form'

/**
 * 数据状态
 */
export type DataStatus = 'realtime' | 'cache' | 'fallback'

/**
 * 看板组件配置（标准）
 */
export interface DashboardComponentConfig {
  /** 组件唯一标识 */
  componentCode: string
  /** 组件类型 */
  componentType: ComponentType
  /** 指标编码 */
  metricCode: string
  /** 刷新模式 */
  refreshMode: RefreshMode
  /** 刷新间隔（毫秒） */
  refreshInterval: number
  /** 宽度（栅格单位） */
  width: number
  /** 高度（栅格单位） */
  height: number
  /** 是否启用 */
  enabled: boolean
  /** 是否可见 */
  visible: boolean
  /** 排序序号 */
  sortOrder: number
  /** 数据源标识 */
  dataSource: string
  /** 图表配置 */
  chartConfig?: Record<string, unknown>
  /** WebSocket 订阅主题 */
  subscriptionKey?: string
  /** 标题 */
  title: string
  /** 描述 */
  description?: string
  /** 组件权限标识 */
  permissionKey?: string
  /** 组件敏感字段 */
  sensitiveFields?: string[]
}

/**
 * 看板元信息（标准）
 */
export interface DashboardMeta {
  /** 看板唯一标识 */
  dashboardCode: string
  /** 看板名称 */
  name: string
  /** 看板描述 */
  description?: string
  /** 数据端点 */
  dataEndpoint: string
  /** 刷新等级 */
  refreshLevel: RefreshLevel
  /** 刷新间隔（毫秒） */
  refreshInterval: number
  /** 组件配置列表 */
  components: DashboardComponentConfig[]
  /** 是否启用 */
  enabled: boolean
  /** 是否显示在 Portal 的业务看板列表中；联调诊断页可设为 false */
  portalVisible?: boolean
  /** 看板权限标识 */
  permissionKey?: string
  /** 范围维度声明 */
  scopeDimensions?: Array<'factory' | 'workshop' | 'line' | 'shift'>
  /** 下钻策略 */
  drilldownPolicy?: 'disabled' | 'read' | 'read_sensitive'
  /** 创建时间 */
  createdAt?: string
  /** 更新时间 */
  updatedAt?: string
}

/**
 * 看板运行时配置
 */
export interface DashboardRuntime {
  /** 看板编码 */
  dashboardCode: string
  /** 组件刷新策略映射 */
  componentRefreshStrategies: Record<string, {
    refreshMode: RefreshMode
    refreshInterval: number
  }>
  /** 最后更新时间 */
  lastUpdatedAt: string
}

/**
 * 看板查询参数
 */
export interface DashboardQueryParams {
  /** 看板编码 */
  dashboardCode: string
  /** 组件编码列表 */
  componentCodes?: string[]
  /** 是否强制刷新 */
  forceRefresh?: boolean
  /** 是否严格新鲜 */
  strictFresh?: boolean
}

/**
 * 看板数据响应
 */
export interface DashboardDataResponse {
  /** 看板编码 */
  dashboardCode: string
  /** 组件数据映射 */
  componentData: Record<string, unknown>
  /** 数据状态 */
  dataStatus: DataStatus
  /** 时间戳 */
  timestamp: string
  /** 请求ID */
  requestId: string
}

/**
 * WebSocket 订阅消息
 */
export interface WSSubscribeMessage {
  type: 'subscribe'
  subscriptionKeys: string[]
  scopeContext?: {
    factoryId?: string
    workshopId?: string
    lineId?: string
    shiftId?: string
  }
}

/**
 * WebSocket 推送消息
 */
export interface WSPushMessage {
  type: 'push'
  topic: string
  data: unknown
  timestamp: string
}

/**
 * SSE 订阅消息
 */
export interface SSESubscribeMessage {
  type: 'subscribe'
  subscriptionKeys: string[]
}

/**
 * SSE 推送消息
 */
export interface SSEPushMessage {
  type: 'push'
  topic: string
  data: unknown
  timestamp: string
}

/**
 * 看板状态
 */
export interface DashboardStatus {
  /** 是否加载中 */
  loading: boolean
  /** 错误信息 */
  error: string | null
  /** 最后更新时间 */
  lastUpdatedAt: string | null
  /** 数据状态 */
  dataStatus: DataStatus
  /** 是否已连接 WebSocket */
  wsConnected: boolean
}

/**
 * 看板组件状态
 */
export interface ComponentStatus {
  /** 组件编码 */
  componentCode: string
  /** 是否加载中 */
  loading: boolean
  /** 错误信息 */
  error: string | null
  /** 最后更新时间 */
  lastUpdatedAt: string | null
  /** 数据状态 */
  dataStatus: DataStatus
}

/**
 * 看板配置映射
 */
export type DashboardConfigMap = Record<string, DashboardMeta>
