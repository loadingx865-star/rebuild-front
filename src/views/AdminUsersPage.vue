<script setup lang="ts">
import AdminFrame from './admin/AdminFrame.vue'
import AdminUsers from './admin/AdminUsers.vue'
import './admin/admin.css'
</script>

<template>
    <AdminFrame active="users" title="用户管理"
        description="用户信息由 IAM 同步；「用户」页签维护用户角色、本地账号密码与启停（IAM 同步账号的状态只读），「角色」页签维护角色并查看其下的用户。角色可访问的看板在「权限管理 → 目录权限」中配置。">
        <AdminUsers />
    </AdminFrame>
</template>
