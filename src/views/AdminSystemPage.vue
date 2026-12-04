<script setup lang="ts">
import AdminFrame from './admin/AdminFrame.vue'
import AdminSystem from './admin/AdminSystem.vue'
import './admin/admin.css'
</script>

<template>
    <AdminFrame active="system" title="系统管理" description="配置单点登录（含回调地址）与会话策略，并查看 IAM 账号同步状态。">
        <AdminSystem />
    </AdminFrame>
</template>
