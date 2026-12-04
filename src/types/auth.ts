export interface ScopeNode {
  id: string
  name: string
}

export interface AllowedScopes {
  factories: ScopeNode[]
  workshops: ScopeNode[]
  lines: ScopeNode[]
  shifts: ScopeNode[]
}

export interface ActiveScope {
  factoryId?: string
  workshopId?: string
  lineId?: string
  shiftId?: string
}

/**
 * 后端 GET /v1/auth/me 返回的用户信息
 */
export interface UserProfile {
  userId: string
  account: string
  displayName: string
  roleCodes: string[]
  permissions: string[]
  /** 前端本地扩展：数据范围（后端无此字段，由前端 Portal 页选择后维护） */
  allowedScopes?: AllowedScopes
}

export interface AuthSnapshot {
  token: string | null
  tokenExpiresAt?: string | null
  scopeSelected: boolean
  activeScope: ActiveScope
  userProfile: UserProfile | null
}

/**
 * 后端 POST /v1/auth/token 登录响应 data 字段
 */
export interface LoginResult {
  accessToken: string
  tokenType: string
  expiresIn: number | null
  expiresAt: string | null
  account: string
  displayName: string
  userId: string
  roleCodes: string[]
  permissions: string[]
}
