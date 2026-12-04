<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { fetchUserProfile, login, fetchSsoAvailability, parseSsoHandoffHash, startSsoLogin } from '@/api/auth'
import { prefetchKbn01Routes } from '@/api/kbn01'
import { clearLoginCredentials } from '@/security/authSessionRenewal'
import { useAuthStore } from '@/store'

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()

const account = ref('')
const password = ref('')
const loading = ref(false)
const error = ref('')
const ssoLabel = ref('')
function clearSsoHandoffHash(): void {
  if (typeof window === 'undefined') return
  // 原地改写地址栏，不触发路由导航：setToken 之后任何到 /login 的导航
  // 都会被路由守卫改送 /dashboards，从而丢掉 redirect。
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`)
}

async function consumeSsoHandoff(): Promise<boolean> {
  if (typeof window === 'undefined') return false
  const handoff = parseSsoHandoffHash(window.location.hash)
  if (!handoff) return false

  // 先清地址栏再等待后端，避免失败或前进/后退时 token 残留在 URL 历史中。
  clearSsoHandoffHash()
  authStore.setToken(handoff.token, handoff.expiresAt)

  const profileResp = await fetchUserProfile()
  if (!profileResp.success || !profileResp.data) {
    authStore.clearAuth()
    error.value = '单点登录失败，请重新登录'
    return false
  }

  authStore.setUserProfile(profileResp.data)
  authStore.clearScope()
  prefetchKbn01Routes()
  await router.replace(resolveLoginRedirect())
  return true
}

onMounted(async () => {
  const ssoHandoffCompleted = await consumeSsoHandoff()
  if (ssoHandoffCompleted) return
  const response = await fetchSsoAvailability()
  if (response.success && response.data?.enabled) ssoLabel.value = response.data.buttonLabel || '单点登录'
})
const sessionExpired = computed(() => route.query.reason === 'session-expired' || route.query.reason === 'session-idle-expired')

function resolveLoginRedirect(): string {
  const redirect = route.query.redirect
  return typeof redirect === 'string' && redirect.startsWith('/') && !redirect.startsWith('//') && !redirect.startsWith('/login')
    ? redirect
    : '/dashboards'
}

async function handleLogin() {
  error.value = ''

  if (!account.value.trim() || !password.value.trim()) {
    error.value = '请输入用户名和密码'
    return
  }

  loading.value = true
  try {
    const loginResp = await login({
      account: account.value.trim(),
      password: password.value,
    })

    if (loginResp.success && loginResp.data) {
      const { accessToken, displayName, userId, roleCodes, permissions } = loginResp.data
      authStore.setToken(accessToken, loginResp.data.expiresAt ?? null)
      clearLoginCredentials()
      authStore.setUserProfile({
        userId,
        account: account.value.trim(),
        displayName,
        roleCodes,
        permissions,
      })
      const profileResp = await fetchUserProfile()
      if (profileResp.success && profileResp.data) authStore.setUserProfile(profileResp.data)
    } else {
      error.value = `登录失败：${loginResp.message || '后端未返回有效认证信息'}`
      return
    }

    authStore.clearScope()
    prefetchKbn01Routes()
    await router.replace(resolveLoginRedirect())
  } catch (err) {
    error.value = `登录失败：${err instanceof Error ? err.message : '无法连接后端接口'}`
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="login-page">
    <div class="login-card">
      <h1>制造 MIOC 登录</h1>
      <p>登录后将进入Portal页面选择看板。</p>

      <label>
        用户名
        <input v-model="account" type="text" autocomplete="username">
      </label>

      <label>
        密码
        <input v-model="password" type="password" autocomplete="current-password">
      </label>

      <p v-if="sessionExpired" class="session-hint">{{ route.query.reason === 'session-idle-expired' ? '长时间未操作，登录状态已失效，请重新登录' : '登录状态已失效，请重新登录' }}</p>
      <p v-if="route.query.reason === 'password-changed'" role="status">密码修改成功，请使用新密码重新登录。</p>
      <p v-if="error" class="error">{{ error }}</p>
      <button :disabled="loading" @click="handleLogin">
        {{ loading ? '登录中...' : '登录' }}
      </button>
      <button v-if="ssoLabel" :disabled="loading" @click="startSsoLogin">{{ ssoLabel }}</button>
    </div>
  </div>
</template>

<style scoped>
.login-page {
  min-height: 100vh;
  /* 补 100dvh 回退：本页在画布外，而 html/body 的 overflow:hidden 会让
     超出视口的部分**无法滚动到**。老内核没有 dvh 时保留上面的 100vh。 */
  min-height: 100dvh;
  display: grid;
  place-items: center;
  background: radial-gradient(circle at 20% 20%, #154f8a 0, #081a33 42%, #050c18 100%);
  color: #fff;
}

/* Chrome 70/73/75 兜底（同 Portal.vue 的 .portal-container）：
   没有 dvh 时 100vh 比可见区高一条地址栏，而本页所在容器 overflow:hidden，
   超出部分**滚不到** ⇒ 登录按钮会被切掉。改用量测值 --app-height。 */
html.no-dvh .login-page {
  min-height: var(--app-height, 100vh);
}

.login-card {
  width: min(420px, 92vw);
  padding: 28px;
  border-radius: 14px;
  border: 1px solid rgba(120, 202, 255, 0.35);
  background: rgba(7, 23, 46, 0.85);
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.45);
}

h1 {
  margin: 0 0 8px;
  font-size: 24px;
}

p {
  margin: 0 0 18px;
  color: #b6d8ff;
}

label {
  display: grid;
  gap: 6px;
  margin: 10px 0;
  font-size: 14px;
}

input {
  height: 40px;
  border-radius: 8px;
  border: 1px solid rgba(122, 175, 255, 0.5);
  background: rgba(9, 26, 51, 0.8);
  color: #fff;
  padding: 0 10px;
}

button {
  width: 100%;
  height: 42px;
  margin-top: 14px;
  border: 0;
  border-radius: 8px;
  font-weight: 600;
  color: #001122;
  background: linear-gradient(135deg, #7fe0ff, #4fc3ff);
  cursor: pointer;
}

button:disabled {
  opacity: 0.7;
  cursor: not-allowed;
}

.error {
  margin: 10px 0 0;
  color: #ff8a8a;
}

.mock-hint {
  margin: 10px 0 0;
  color: #f59e0b;
  font-size: 12px;
  text-align: center;
}
</style>
