# SubHub 前端完全重构实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development or executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** 用全新代码交付浅色、轻松、数据密集的六页 SubHub 管理面板，并接入 ReactBits。

**Architecture:** 单 Worker 继续提供 API 和静态资源；前端使用共享认证壳、统一 API 类型层和页面级请求。通用组件只负责交互，页面组件负责业务，ReactBits 仅承担局部动效。

**Tech Stack:** React 19、TypeScript、Vite 8、Tailwind CSS v4、HeroUI v3、ReactBits 源码组件、Playwright。

对应规格：`docs/superpowers/specs/2026-10-26-subhub-frontend-redesign.md`

## 文件结构

- `web/src/app/`：认证、路由、全局数据刷新
- `web/src/lib/`：API 类型与请求、格式化、常量
- `web/src/components/ui/`：通用控件与反馈
- `web/src/components/layout/`：侧栏、顶栏、页面容器
- `web/src/components/charts/`：SVG 图表
- `web/src/components/react-bits/`：ReactBits 源码
- `web/src/features/<name>/`：六个业务页面及其局部组件
- `web/tests/`：格式化单测与浏览器回归脚本

## 任务

### Task 1：规格与基线

- [x] 检查旧前端、API 文档、HeroUI/ReactBits 安装方式
- [x] 确认浅色轻松但高密度的方向与六页信息架构
- [x] 写入并自检设计规格
- [ ] 保存设计文档与计划：`git add docs/superpowers/specs/2026-10-26-subhub-frontend-redesign.md docs/superpowers/plans/2026-10-26-subhub-frontend-redesign.md && git commit -m "docs: 规划 SubHub 前端完全重构"`

### Task 2：全新骨架与设计系统

**Files:** `package.json`、`src/main.tsx`、`src/styles.css`、`src/app/App.tsx`、`src/components/ui/*`、`src/components/layout/*`

- [ ] 删除旧 `src/pages` 与旧 `App.tsx` 引用，建立 `app/` 和 `features/`，不保留旧页面作为基座
- [ ] 实现暖白画布、珊瑚橙、薄荷绿、紧凑间距、等宽数字和 reduced-motion
- [ ] 实现登录、401 处理、hash 导航、移动导航、全局刷新和 Toast
- [ ] 用 `npm run build` 验证骨架
- [ ] 提交：`git add web && git commit -m "feat: 重建 SubHub 前端骨架"`

### Task 3：API、格式化与 ReactBits

**Files:** `src/lib/api.ts`、`src/lib/types.ts`、`src/lib/format.ts`、`src/components/react-bits/*`

- [ ] 为规格中的六页写完整响应/请求类型，401 统一抛认证事件
- [ ] 为字节、秒级时间、百分比写边界测试：0、null、GiB、未来时间
- [ ] 用 `npx shadcn@latest add @react-bits/CountUp-TS-TW` 等命令安装实际使用的组件；若 registry 不可用，从官方源码安装同等组件并记录
- [ ] 运行测试与构建，确认按需引入

### Task 4：概览与订阅源

**Files:** `src/features/overview/*`、`src/features/sources/*`

- [ ] 概览并行加载 overview 与 traffic，展示指标、协议、源配额、最近拉取、7 天趋势
- [ ] 订阅源实现添加、编辑、启停、刷新、删除；所有危险动作二次确认
- [ ] 用临时源验证成功和 403 失败路径，测试后删除

### Task 5：节点库与分组编排

**Files:** `src/features/nodes/*`、`src/features/groups/*`

- [ ] 节点搜索、筛选、排序、单条/批量启停、覆盖编辑、手动节点 CRUD
- [ ] 分组 CRUD、节点与子组混排、顺序调整、成员保存、默认组提示
- [ ] 用临时手动节点和父子组验证，订阅预览确认后清理

### Task 6：设备订阅与流量

**Files:** `src/features/clients/*`、`src/features/traffic/*`

- [ ] 设备 CRUD、分组/格式修改、一次性链接、轮换、吊销/恢复、拉取记录、三种格式预览
- [ ] 流量 7/30/90 天切换、SVG 趋势、账号排行、空态
- [ ] 用临时设备验证 token 轮换后旧链接 404，随后清理

### Task 7：验收、部署与文档

- [ ] TypeScript、构建、单元测试全部通过
- [ ] Playwright 验证六页无运行时错误，1440×900 与 390×844 无页面级横向溢出
- [ ] 构建并部署：`npm run build` 后在仓库根执行既定 wrangler 命令
- [ ] 线上复核六页、现有订阅输出和未登录 401
- [ ] 更新 `docs/subhub-plan.md` 的前端现状和验证记录
- [ ] 提交具体文件：`git add web docs/subhub-plan.md && git commit -m "feat: 完成 SubHub 数据密集型前端重构"`
