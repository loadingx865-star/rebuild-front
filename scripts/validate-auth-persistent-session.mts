import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { revokeAndClearSession } from '../src/security/logout.ts'

const [authApi, loginView, portalView, requestSource, renewalSource, mainSource] = await Promise.all([
  readFile(new URL('../src/api/auth.ts', import.meta.url), 'utf8'),
  readFile(new URL('../src/views/Login.vue', import.meta.url), 'utf8'),
  readFile(new URL('../src/views/Portal.vue', import.meta.url), 'utf8'),
  readFile(new URL('../src/utils/request.ts', import.meta.url), 'utf8'),
  readFile(new URL('../src/security/authSessionRenewal.ts', import.meta.url), 'utf8'),
  readFile(new URL('../src/main.ts', import.meta.url), 'utf8'),
])

assert.match(authApi, /export async function logoutSession\(\)/)
assert.match(authApi, /httpClient\.post\(['"]\/v1\/auth\/logout['"]\)/)
assert.match(authApi, /response\.status !== 204/)
assert.match(authApi, /expiresIn:\s*number\s*\|\s*null/)
assert.match(authApi, /expiresAt:\s*string\s*\|\s*null/)

assert.doesNotMatch(loginView, /saveLoginCredentials|scheduleAuthRenewal/)
assert.doesNotMatch(requestSource, /trySilentTokenRenewal|_authRetried/)
assert.match(requestSource, /if \(isLogoutRequest\(error\)\) return/)
assert.match(renewalSource, /localStorage\.removeItem\(AUTH_CREDENTIALS_STORAGE_KEY\)/)

// Authentication calls must stay within the documented server contract.
const authPaths = [...authApi.matchAll(/(?:url:\s*|httpClient\.post\()['"]([^'"]+)['"]/g)]
  .map((match) => match[1]).sort()
assert.deepEqual(authPaths, ['/v1/auth/activity', '/v1/auth/logout', '/v1/auth/me', '/v1/auth/password', '/v1/auth/sso', '/v1/auth/token'])
assert.doesNotMatch(renewalSource, /setInterval|setTimeout|reportActivity|fetch\(/, 'startup must not fabricate user activity or probe new endpoints')
const activityStart = mainSource.indexOf('const onActivity = (event: Event) =>')
assert.notEqual(activityStart, -1)
const activitySource = mainSource.slice(activityStart, mainSource.indexOf('\n  }', activityStart))
assert.match(activitySource, /!event\.isTrusted \|\| !useAuthStore\(pinia\)\.isLoggedIn/)
assert.match(activitySource, /Date\.now\(\) - lastActivityAt < 60_000/)
assert.match(activitySource, /reportActivity\(\)/)

const logoutStart = portalView.indexOf('async function logout()')
assert.notEqual(logoutStart, -1)
const logoutSource = portalView.slice(logoutStart, logoutStart + 500)
assert.match(logoutSource, /revokeAndClearSession\([\s\S]*logoutSession,[\s\S]*clearAuthSession/)

for (const failure of [
  new Error('401'),
  new Error('500'),
  new Error('503'),
  new TypeError('network unavailable'),
]) {
  let cleared = 0
  let navigated = 0
  const completed = await revokeAndClearSession(
    () => Promise.reject(failure),
    () => {
      cleared += 1
    },
    async () => {
      navigated += 1
    },
  )
  assert.equal(completed, false)
  assert.equal(cleared, 0)
  assert.equal(navigated, 0)
}

const events: string[] = []
assert.equal(
  await revokeAndClearSession(
    async () => {
      events.push('revoke')
    },
    () => {
      events.push('clear')
    },
    async () => {
      events.push('navigate')
    },
  ),
  true,
)
assert.deepEqual(events, ['revoke', 'clear', 'navigate'])

process.stdout.write('persistent auth session validation passed\n')
