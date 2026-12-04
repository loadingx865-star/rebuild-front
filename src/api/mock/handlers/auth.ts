import { MOCK_ACCESS_TOKEN, MOCK_USER } from '../mode'
import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'

function ok(data: unknown, status = 200): MockReply {
  return { status, data: { code: 0, message: 'OK', data, timestamp: new Date().toISOString() } }
}

function noContent(): MockReply {
  return { status: 204, data: null }
}

/**
 * 认证接口的 Mock：
 * - `POST /v1/auth/token`：任意非空账号口令都发同一个 token（本地演示用）。
 * - `GET  /v1/auth/me`：返回固定 profile。
 * - `POST /v1/auth/logout`：204。
 * - `PUT /v1/auth/password`：模拟改密成功，不保存或记录密码。
 *
 * 这样 Login.vue 与 router 守卫（`authStore.isLoggedIn`）无需任何改动即可进入 Portal。
 */
export function registerAuthMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext) => {
    if (ctx.method === 'POST' && ctx.path === '/v1/auth/token') {
      return ok({
        accessToken: MOCK_ACCESS_TOKEN,
        tokenType: 'Bearer',
        expiresIn: null,
        expiresAt: null,
        account: MOCK_USER.account,
        displayName: MOCK_USER.displayName,
        userId: MOCK_USER.userId,
        roleCodes: [...MOCK_USER.roleCodes],
        permissions: [...MOCK_USER.permissions],
      })
    }
    if (ctx.method === 'GET' && ctx.path === '/v1/auth/me') {
      return ok({ ...MOCK_USER, roleCodes: [...MOCK_USER.roleCodes], permissions: [...MOCK_USER.permissions] })
    }
    if (ctx.method === 'POST' && ctx.path === '/v1/auth/logout') {
      return noContent()
    }
    if (ctx.method === 'POST' && ctx.path === '/v1/auth/activity') {
      return noContent()
    }
    if (ctx.method === 'PUT' && ctx.path === '/v1/auth/password') {
      return noContent()
    }
    return undefined
  })
}
