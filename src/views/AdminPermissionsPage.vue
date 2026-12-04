<script setup lang="ts">
import AdminFrame from './admin/AdminFrame.vue'
import AdminPermissions from './admin/AdminPermissions.vue'
import './admin/admin.css'
</script>

<template>
    <AdminFrame active="permissions" title="权限管理" description="目录权限按角色维护可访问的看板范围；数据权限按人限定其在可见看板内的数据范围；管理系统按角色维护后端支持的权限点。">
        <AdminPermissions />
    </AdminFrame>
</template>
