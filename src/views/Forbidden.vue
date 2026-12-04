<script setup lang="ts">
import { useRouter } from 'vue-router'

const router = useRouter()
</script>

<template>
  <div class="forbidden-page">
    <div class="card">
      <h1>403</h1>
      <p>当前账号没有访问该看板的权限。</p>
      <div class="actions">
        <button @click="router.replace('/dashboards')">返回看板目录</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.forbidden-page {
  min-height: 100vh;
  /* 同 Login：本页在画布外，overflow:hidden 使超出部分无法滚动到，补 dvh 回退。 */
  min-height: 100dvh;
  display: grid;
  place-items: center;
  background: linear-gradient(160deg, #0b1730 0%, #121e38 40%, #1f2636 100%);
  color: #fff;
}

/* Chrome 70/73/75 兜底（同 Portal.vue 的 .portal-container）。 */
html.no-dvh .forbidden-page {
  min-height: var(--app-height, 100vh);
}

.card {
  width: min(460px, 92vw);
  text-align: center;
  padding: 30px 22px;
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(22, 31, 54, 0.86);
}

h1 {
  margin: 0;
  font-size: 52px;
}

p {
  margin: 8px 0 16px;
  color: #bdd6ff;
}

.actions {
  display: flex;
  justify-content: center;
  gap: 10px;
}

button {
  min-width: 110px;
  height: 38px;
  border-radius: 8px;
  border: 0;
  font-weight: 600;
  background: linear-gradient(135deg, #87e3ff, #3bbdff);
  color: #062039;
  cursor: pointer;
}

.ghost {
  background: rgba(71, 100, 136, 0.5);
  color: #d8efff;
}
</style>

