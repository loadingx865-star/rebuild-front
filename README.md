# 制造运营看板

基于 Vue 3、TypeScript 和 Vite 的制造运营前端演示项目，展示生产总览、工单查询、设备状态、人员资质等看板交互。

## 本地运行

```bash
pnpm install
pnpm dev:mock
```

演示模式使用项目内的模拟数据，不需要连接业务后端。需要本地联调时，将配置写入未跟踪的 `.env.local`，不要把真实服务地址或凭据提交到仓库。

## 技术栈

- Vue 3、TypeScript、Vite
- Vue Router、Pinia
- ECharts
- Mock Service Worker

## 展示范围

项目覆盖多看板入口、筛选联动、图表与数据表格、登录交互、实时刷新和大屏布局等前端能力。仓库中的展示内容使用演示数据。
