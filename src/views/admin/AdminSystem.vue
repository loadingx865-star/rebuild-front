<script setup lang="ts">
import AdminDialogCloseButton from './AdminDialogCloseButton.vue'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { IconLock, IconClock, IconRefresh, IconAlertTriangle } from '@tabler/icons-vue'
import { useMessage } from '@/composables/useMessage'
import { getSystemSso, putSystemSso, listSystemSsoRevisions, restoreSystemSsoRevision, getSessionPolicy, putSessionPolicy, getIamSyncStatus, triggerIamSync, type SsoConfig, type SsoRevision, type SessionPolicy, type IamSyncStatus } from '@/api/admin'

const sso = ref<SsoConfig | null>(null)
const policy = ref<SessionPolicy | null>(null)
const sync = ref<IamSyncStatus | null>(null)
const errors = ref({ sso: '', policy: '', sync: '' })
const unavailable = ref({ sso: false, policy: false, sync: false })
const { showMessage } = useMessage()
const busy = ref(false)
const modal = ref<'sso' | 'history' | null>(null)
const revisions = ref<SsoRevision[]>([])
const restoringRevision = ref<number | null>(null)
const draft = ref({ enabled: false, issuer: '', authorizationEndpoint: '', tokenEndpoint: '', clientId: '', redirectUri: '', accountClaim: '', nameClaim: '', buttonLabel: '', clientSecret: '' })
const ssoFields = [
  { key: 'issuer', label: 'Issuer' }, { key: 'clientId', label: 'Client ID' },
  { key: 'redirectUri', label: '回调地址' }, { key: 'authorizationEndpoint', label: '授权端点' },
  { key: 'tokenEndpoint', label: 'Token 端点' }, { key: 'accountClaim', label: '工号取自哪个 claim' },
  { key: 'nameClaim', label: '姓名取自哪个 claim' }, { key: 'buttonLabel', label: '登录按钮文案' },
] as const
const suggestedCallback = computed(() => `${window.location.origin}/api/v1/auth/sso/callback`)
const callbackAddress = computed(() => sso.value?.redirectUri || suggestedCallback.value)
let poll: ReturnType<typeof setTimeout> | undefined
let disposed = false
const date = (value?: string | null) => value ? new Date(value).toLocaleString() : '暂无记录'
async function copyCallback(): Promise<void> {
  const value = callbackAddress.value
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      showMessage('回调地址已复制', 'success')
      return
    }
  } catch {
    // 非安全上下文或权限被拒时退回 execCommand。
  }
  const area = document.createElement('textarea')
  area.value = value
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.top = '0'
  area.style.left = '-9999px'
  document.body.appendChild(area)
  area.select()
  let copied = false
  try { copied = document.execCommand('copy') } catch { copied = false }
  document.body.removeChild(area)
  showMessage(copied ? '回调地址已复制' : '复制失败，请手动选择地址复制', copied ? 'success' : 'error')
}
function fail(section: 'sso' | 'policy' | 'sync', response: { code: number; message: string; errorCode?: string; traceId?: string }) {
  unavailable.value[section] = response.code === 503 && response.errorCode !== 'PORTAL_METADATA_BUSY'
  errors.value[section] = response.message || '操作失败，请稍后重试'
  showMessage(errors.value[section], 'error')
  if (response.traceId) console.error('系统接口 traceId:', response.traceId)
}
async function loadSso() { const r = await getSystemSso(); if (r.success && r.data) { sso.value = r.data; errors.value.sso = ''; unavailable.value.sso = false } else fail('sso', r) }
async function loadPolicy() { const r = await getSessionPolicy(); if (r.success && r.data) { policy.value = r.data; errors.value.policy = ''; unavailable.value.policy = false } else fail('policy', r) }
async function loadSync() {
  clearTimeout(poll)
  const r = await getIamSyncStatus()
  if (disposed) return
  if (r.success && r.data) { sync.value = r.data; errors.value.sync = ''; unavailable.value.sync = false; if (r.data.running) poll = setTimeout(() => { void loadSync() }, 5000) }
  else fail('sync', r)
}
function openSso() {
  if (!sso.value) return
  const c = sso.value
  draft.value = { enabled: c.enabled, issuer: c.issuer ?? '', authorizationEndpoint: c.authorizationEndpoint ?? '', tokenEndpoint: c.tokenEndpoint ?? '', clientId: c.clientId ?? '', redirectUri: c.redirectUri ?? '', accountClaim: c.accountClaim ?? '', nameClaim: c.nameClaim ?? '', buttonLabel: c.buttonLabel ?? '', clientSecret: '' }
  errors.value.sso = ''; modal.value = 'sso'
}
async function saveSso() {
  if (busy.value) return
  busy.value = true
  try {
    const { clientSecret, ...fields } = draft.value
    const r = await putSystemSso({ ...fields, ...(clientSecret.trim() ? { clientSecret } : {}) })
    if (!r.success || !r.data) { if (r.code === 409) await loadSso(); fail('sso', r); return }
    sso.value = r.data; draft.value.clientSecret = ''; modal.value = null; errors.value.sso = ''; showMessage('单点登录配置已保存', 'success')
  } finally { busy.value = false }
}
async function history() { busy.value = true; try { const r = await listSystemSsoRevisions(); if (!r.success || !r.data) return fail('sso', r); revisions.value = r.data; modal.value = 'history' } finally { busy.value = false } }
async function restore(revision: number) {
  if (busy.value) return
  if (!window.confirm(`将版本 ${revision} 恢复为新版本，确定继续？`)) return
  busy.value = true
  restoringRevision.value = revision
  try { const r = await restoreSystemSsoRevision(revision); if (!r.success || !r.data) { if (r.code === 409) await loadSso(); fail('sso', r); return }; sso.value = r.data; modal.value = null; errors.value.sso = ''; showMessage('历史配置已恢复为新版本', 'success') } finally { busy.value = false; restoringRevision.value = null }
}
async function savePolicy() {
  if (!policy.value || !Number.isInteger(policy.value.personalIdleMinutes) || policy.value.personalIdleMinutes < 1) { showMessage('闲置时间须为不小于 1 的整数分钟', 'warning'); return }
  busy.value = true
  try { const r = await putSessionPolicy({ personalIdleMinutes: policy.value.personalIdleMinutes, exemptSharedAccounts: true }); if (!r.success || !r.data) { if (r.code === 409) await loadPolicy(); fail('policy', r); return }; policy.value = r.data; errors.value.policy = ''; showMessage('会话策略已保存', 'success') } finally { busy.value = false }
}
async function runSync() {
  busy.value = true
  try { const r = await triggerIamSync(); if (!r.success || !r.data) return fail('sync', r); sync.value = r.data; errors.value.sync = ''; if (r.data.running) { showMessage('同步已启动', 'success'); poll = setTimeout(() => { void loadSync() }, 5000) } else showMessage('同步执行结果已更新', 'success') } finally { busy.value = false }
}
onMounted(() => { void loadSso(); void loadPolicy(); void loadSync() })
watch(modal, (value) => { if (value !== 'sso') draft.value.clientSecret = '' })
onUnmounted(() => { disposed = true; clearTimeout(poll); draft.value.clientSecret = '' })
</script>
<template>
    <div class="system-settings">
        <section>
            <header>
                <h2>
                    <IconLock :size="16" />单点登录（OAuth2 / OIDC）
                </h2><span class="a-tag" :class="sso?.enabled ? 'green' : 'gray'">{{ sso ? (sso.enabled ? '已启用' : '未启用') : '尚未加载' }}</span>
            </header>
            <div class="system-body">
                <div class="setting-row">
                    <div>
                        <strong>单点登录配置</strong>
                        <!-- <small>与统一身份平台（IAM）对接，启用后用户通过 IAM 登录本系统</small> -->
                    </div>
                    <button class="a-button" :disabled="busy || !sso || unavailable.sso" @click="openSso">配置</button>
                </div>
                <div class="setting-row"><strong>Issuer</strong><span>{{ sso?.issuer || '未配置' }}</span></div>
                <div class="setting-row"><strong>Client ID</strong><span>{{ sso?.clientId || '未配置' }}</span></div>
                <div class="setting-row"><strong>回调地址</strong><span>{{ callbackAddress }} <button type="button" class="a-link" @click="copyCallback">复制</button></span></div>
                <small v-if="sso && !sso.redirectUri" class="a-note">尚未保存回调地址，当前显示按访问地址生成的建议值；保存配置后请同步到 IAM 回调白名单。</small>
                <div v-if="sso" class="setting-row"><span>版本 {{ sso.revision }} · 更新于 {{ date(sso.updatedAt) }}</span><button class="a-link" :disabled="busy || unavailable.sso" @click="history">历史版本</button></div>
                <button v-if="errors.sso" class="a-button" :disabled="busy" @click="loadSso">重新加载配置</button>
            </div>
        </section>
        <section>
            <header>
                <h2>
                    <IconClock :size="16" />会话策略
                </h2><span class="a-tag gray">登录超时</span>
            </header>
            <div class="system-body"><label class="idle-label">个人账号闲置多少分钟后自动登出<input
                        v-if="policy" v-model.number="policy.personalIdleMinutes" class="a-input" type="number" min="1" step="1" :disabled="busy || unavailable.policy" /><span v-else>尚未加载</span></label><label class="check-label"><input
                        type="checkbox" checked disabled />通用账号（车间公共展示）不参与自动登出</label><p class="a-note">仅真实用户操作计入活跃；调长策略不会恢复已失效会话。</p><button
                    class="a-button" :disabled="busy || !policy || unavailable.policy" @click="savePolicy">保存</button><small v-if="policy" class="a-note">版本 {{ policy.revision }} · 更新于 {{ date(policy.updatedAt) }}</small><button v-if="errors.policy" class="a-button" @click="loadPolicy">重新加载策略</button></div>
        </section>
        <section>
            <header>
                <h2>
                    <IconRefresh :size="16" />IAM 同步状态
                </h2><span class="a-tag gray">{{ sync?.running ? '同步中' : sync?.configured ? '已接入' : '未接入' }}</span>
            </header>
            <div class="system-body">
                <div class="setting-row"><strong>上次同步</strong><span>{{ date(sync?.lastSyncedAt) }}</span></div>
                <div class="setting-row"><strong>同步人数（总数 / 成功）</strong><span>{{ sync ? `${sync.total} / ${sync.upserted}` : '尚未加载' }}</span></div>
                <div class="setting-row"><strong>失败</strong><span :class="{ error: sync && sync.failed > 0 }">{{ sync?.failed ?? '尚未加载' }}</span></div>
                <div v-if="sync" class="setting-row"><strong>执行状态</strong><span>{{ sync.runStatus || '未执行' }}{{ sync.stale ? '（状态已过期）' : '' }}{{ sync.failureCode ? ` · ${sync.failureCode}` : '' }}<small>最近尝试：{{ date(sync.lastAttemptedAt) }} · 完成：{{ date(sync.lastCompletedAt) }}</small></span></div>
                <div v-if="sync && (!sync.configured || sync.failed > 0 || sync.stale)" class="warning">
                    <IconAlertTriangle :size="17" />{{ !sync.configured ? 'IAM 同步未接入' : sync.failed > 0 ? '部分账号同步失败，请检查 IAM 同步结果；相关用户可能无法登录。' : '同步状态已过期，请检查最近执行结果。' }}
                </div><button class="a-button" :disabled="busy || !sync?.configured || sync.running || unavailable.sync" @click="runSync">{{ sync?.running ? '同步中…' : '立即同步' }}</button> <button class="a-button" :disabled="busy" @click="loadSync">刷新状态</button>
            </div>
        </section>
        <Transition name="app-dialog" appear>
        <div v-if="modal" class="a-modal-backdrop" @click.self="!busy && (modal = null)"><form class="a-modal sso-modal" role="dialog" aria-modal="true" @submit.prevent="saveSso"><header><h2>{{ modal === 'sso' ? '单点登录配置' : 'SSO 历史版本' }}</h2><AdminDialogCloseButton :disabled="busy" @click="modal = null" /></header><div class="modal-body">
          <template v-if="modal === 'sso'"><label class="check-label"><input v-model="draft.enabled" type="checkbox" />启用单点登录</label><div class="sso-grid"><label v-for="field in ssoFields" :key="field.key">{{ field.label }}<input v-model="draft[field.key]" class="a-input" :required="field.key !== 'buttonLabel'" /></label><label>Client Secret<input v-model="draft.clientSecret" class="a-input" type="password" autocomplete="new-password" :placeholder="sso?.clientSecretSet ? '已配置，留空保留原密钥' : '尚未配置'" /></label></div><small class="a-note">建议回调地址：{{ suggestedCallback }} <button type="button" class="a-link" @click="draft.redirectUri = suggestedCallback">使用当前访问地址</button></small></template>
          <template v-else><div v-for="revision in revisions" :key="revision.revision" class="setting-row"><span>版本 {{ revision.revision }} · {{ date(revision.changedAt) }}<small>{{ revision.issuer }} · {{ revision.clientId }}</small></span><button type="button" class="a-button" :aria-busy="restoringRevision === revision.revision" :disabled="busy || unavailable.sso" @click="restore(revision.revision)">恢复此版本</button></div><p v-if="!revisions.length" class="a-empty">暂无历史版本</p></template>
          </div><footer><button type="button" class="a-button" :disabled="busy" @click="modal = null">取消</button><button v-if="modal === 'sso'" class="a-button primary" type="submit" :aria-busy="busy" :disabled="busy || unavailable.sso">保存</button></footer></form></div>
        </Transition>
    </div>
</template>
<style scoped>
.system-settings {
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: grid;
    grid-auto-rows: max-content;
    align-content: start;
    gap: 16px;
    overflow: auto;
    overscroll-behavior: contain
}

.system-settings section {
    border: 1px solid var(--a-border);
    border-radius: 8px;
    background: var(--a-surface);
    overflow: hidden
}

.system-settings header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 13px 18px;
    background: var(--a-surface2);
    border-bottom: 1px solid var(--a-border)
}

.system-settings h2 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-size: 15px
}

.system-settings h2 svg {
    color: var(--a-blue)
}

.system-body {
    padding: 8px 18px 18px
}

.setting-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 15px;
    min-height: 48px;
    padding: 7px 0;
    border-bottom: 1px solid var(--a-border)
}
.sso-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}.sso-grid label{display:grid;gap:6px}.sso-grid small{font-weight:400}.sso-toggle{margin-bottom:4px}.sso-modal{width:min(760px,100%)}
.system-body>small{display:block;margin-top:10px}.sso-modal .modal-body{min-height:0;padding:18px;overflow:auto}.sso-grid input{width:100%;min-width:0;box-sizing:border-box}
.admin-app .a-modal.sso-modal{width:calc(100vw - 32px);max-width:760px;box-sizing:border-box}.admin-app .sso-modal .check-label{display:flex;align-items:center}.admin-app .sso-modal .check-label input{width:auto;margin:0}.sso-grid label{min-width:0}
@media(max-width:650px){.sso-grid{grid-template-columns:1fr}}

.setting-row:last-child {
    border-bottom: 0
}

.setting-row small {
    display: block;
    margin-top: 3px;
    color: var(--a-muted)
}

.setting-row>span {
    color: var(--a-muted);
    overflow-wrap: anywhere
}

.setting-row .error {
    color: #fb767b
}

.idle-label {
    display: grid;
    gap: 7px;
    max-width: 350px;
    margin: 12px 0
}

.check-label {
    display: flex;
    align-items: center;
    gap: 7px;
    margin: 14px 0
}

.warning {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 15px 0;
    padding: 10px 12px;
    border: 1px solid #55452f;
    border-radius: 5px;
    background: #322719;
    color: #f4b55b
}

.a-button:disabled {
    opacity: .5;
    cursor: not-allowed
}

@media(max-width:650px) {
    .setting-row {
        align-items: flex-start;
        flex-direction: column
    }
}
</style>
