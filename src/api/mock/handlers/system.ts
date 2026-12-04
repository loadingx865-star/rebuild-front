import { registerMockHandler } from '../registry'
import type { MockReply } from '../types'
import type { IamSyncStatus, SessionPolicy, SsoConfig, SsoRevision } from '@/api/admin'

const timestamp = () => new Date().toISOString()
let sso: SsoConfig = { enabled: false, issuer: '', authorizationEndpoint: '', tokenEndpoint: '', clientId: '', redirectUri: '', accountClaim: 'preferred_username', nameClaim: 'name', buttonLabel: '企业微信登录', clientSecretSet: false, revision: 1, updatedAt: timestamp() }
const revisionSnapshot = (config: SsoConfig): SsoRevision => { const { updatedAt, ...fields } = config; return { ...fields, changedAt: updatedAt } }
const revisions: SsoRevision[] = [revisionSnapshot(sso)]
let policy: SessionPolicy = { personalIdleMinutes: 120, exemptSharedAccounts: true, revision: 1, updatedAt: timestamp() }
const sync: IamSyncStatus = { configured: false, running: false, stale: false, lastSyncedAt: null, total: 0, upserted: 0, failed: 0, runStatus: null, lastAttemptedAt: null, lastCompletedAt: null, failureCode: null }
const ok = (data: unknown): MockReply => ({ status: 200, data })
const error = (status: number, code: string, message: string): MockReply => ({ status, data: { code, message } })

export function registerSystemMockHandlers() {
  registerMockHandler((ctx) => {
    if (ctx.method === 'GET' && ctx.path === '/v1/auth/sso') return ok(sso.enabled ? { enabled: true, buttonLabel: sso.buttonLabel } : { enabled: false })
    if (ctx.path === '/v1/admin/system/sso') {
      if (ctx.method === 'GET') return ok({ ...sso })
      if (ctx.method === 'PUT') {
        const body = ctx.body as Record<string, unknown>
        const required = ['enabled', 'issuer', 'authorizationEndpoint', 'tokenEndpoint', 'clientId', 'redirectUri', 'accountClaim', 'nameClaim']
        if (!body || required.some((key) => !(key in body)) || Object.keys(body).some((key) => ![...required, 'buttonLabel', 'clientSecret'].includes(key))) return error(400, 'INVALID_REQUEST', '请求缺少必填字段或包含不支持的字段')
        if (body.enabled) return error(503, 'SSO_PROVIDER_UNAVAILABLE', '单点登录暂不可用，请用本地登录')
        const { clientSecret, ...fields } = body
        sso = { ...sso, ...fields, clientSecretSet: sso.clientSecretSet || Boolean(String(clientSecret ?? '').trim()), revision: sso.revision + 1, updatedAt: timestamp() }
        revisions.unshift(revisionSnapshot(sso))
        return ok({ ...sso })
      }
    }
    if (ctx.method === 'GET' && ctx.path === '/v1/admin/system/sso/revisions') return ok(revisions.map((revision) => ({ ...revision })))
    const restore = /^\/v1\/admin\/system\/sso\/revisions\/(\d+)\/restore$/.exec(ctx.path)
    if (ctx.method === 'POST' && restore) {
      const previous = revisions.find((revision) => revision.revision === Number(restore[1]))
      if (!previous) return error(404, 'RESOURCE_NOT_FOUND', '版本不存在')
      const { changedAt: _, ...fields } = previous
      sso = { ...fields, revision: sso.revision + 1, updatedAt: timestamp() }
      revisions.unshift(revisionSnapshot(sso)); return ok({ ...sso })
    }
    if (ctx.path === '/v1/admin/system/session-policy') {
      if (ctx.method === 'GET') return ok({ ...policy })
      if (ctx.method === 'PUT') {
        const body = ctx.body as Record<string, unknown>
        if (!body || Object.keys(body).some((key) => !['personalIdleMinutes', 'exemptSharedAccounts'].includes(key)) || !Number.isInteger(body.personalIdleMinutes) || Number(body.personalIdleMinutes) < 1 || body.exemptSharedAccounts !== true) return error(400, 'INVALID_REQUEST', '个人闲置分钟须至少为 1，且共享账号必须免受个人空闲超时策略影响')
        policy = { personalIdleMinutes: Number(body.personalIdleMinutes), exemptSharedAccounts: true, revision: policy.revision + 1, updatedAt: timestamp() }; return ok({ ...policy })
      }
    }
    if (ctx.path === '/v1/admin/system/iam-sync') {
      if (ctx.method === 'GET') return ok({ ...sync })
      if (ctx.method === 'POST') return error(503, 'IAM_CONNECTOR_UNAVAILABLE', 'IAM 同步未接入')
    }
    return undefined
  })
}
