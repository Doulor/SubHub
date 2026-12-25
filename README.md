# SubHub · 节点的中转小站

自建节点订阅聚合面板。跑在 Cloudflare Worker 上（单一 Worker：管理 API + 订阅输出 + 静态前端 + 定时任务），数据放 D1，节点在 kr 上由一组旁路脚本采集与同步。

- 线上：`https://sub.doulor.cn`

## 它解决什么

1. **多源聚合**：把别人的机场订阅和自建节点合成一条订阅下发，分好组、统一命名
2. **按人分开**：每台设备一把钥匙（订阅 token），并绑定一个节点账号，流量能归到人
3. **自己看得见**：流量按账号采集入库，面板里能按用户看曲线和用量

## 界面

六个页面，按左侧导航的顺序。截图里的黑条是脱敏：人名、上游订阅源名、节点服务器地址都盖住了，公开版只留界面本身。

### 概览

全局状态一眼看完：在线节点数、订阅源数、设备钥匙数、7 天流量，近 7 天的数据足迹曲线，协议口味分布（vless / hysteria2 / ss……），订阅源值班表（各源健康与套餐用量），以及刚刚谁来过。

![概览](docs/images/overview.jpg)

### 内容分给

订阅源管理。每个源一行：健康状态、节点数、套餐用量、刷新策略、上次巡检。删来源会同时移除它的节点和覆盖规则；URL 在服务端加密保存，这里看不到。

![内容分给](docs/images/sources.jpg)

### 线路档案

节点库。全部节点的名字、协议、服务器、归属和状态，一眼看明白。支持按名字 / 原名 / 服务器搜索，按协议、来源、状态筛选，按名称排序；手动节点和从链接导入的节点都在这里。

![线路档案](docs/images/nodes.jpg)

### 出行路线

分组编排。决定客户端首先走哪里，以及谁来做备胎：出行顺序从上到下尝试，也可以嵌套另一个组。第一个启用组是默认出口。左侧是路线手册，右侧可以把节点或分组加进来做成员。附属来源在分组设置弹窗里勾选，挂上后该订阅源的全部在场节点会动态并入分组，并直接出现在左侧成员列表里锁定展示（不能单独取消，要去掉在分组设置里取消勾选整个源），上游整批换机时新节点自动进组，不用再逐个手动加回。

![出行路线](docs/images/groups.jpg)

### 随身入口

设备订阅。每台设备一把钥匙，随时可以收回。订阅标题自定义（客户端导入后显示的那一行名字，写进 profile-title）；流量显示自定义（客户端订阅页看到的「已用 / 总量」数字，只是展示，不影响实际流量统计。留空则按接口自动汇总）。

每张卡是一台设备：订阅格式、拉取次数、最近活跃、绑定的节点账号、默认出口。钥匙可以复制链接、预览、看记录、封禁、删除。封禁后订阅改下发空白配置（客户端下次更新时节点被整份清掉），绑定的 kr 账号一并停用；恢复时账号按原凭据重新启用。

![随身入口](docs/images/clients.jpg)

### 数据足迹

流量。看最近一段时间里，字节都去了哪里。总览是 7 天上下行合计，曲线为每个采集时间点的上下行合计，悬停看明细；右侧是设备流量榜，按近 7 天总用量排序，点一行可只看这个用户。

![数据足迹](docs/images/traffic.jpg)

## 架构

```
                      ┌──────────────── Cloudflare Worker: subhub ────────────────┐
浏览器 / 客户端  ───►  │  /            → 静态前端（Vite 产物，Assets 托管）        │
                      │  /api/*       → 管理接口（口令登录，HMAC 签名 cookie）     │
                      │  /sub/<token> → 订阅输出（clash / base64 / sing-box）      │
                      │  Cron */15    → 拉取到期订阅源                             │
                      └───────────────────────────┬──────────────────────────────┘
                                                  │ D1: subhub
                                                  │
   kr 节点机（3x-ui + hysteria2）                  │
   ┌──────────────────────────────────────────────┴──────────────────────────────┐
   │ collect.py     每 5 分钟  流量增量   ──POST /api/ingest──►  traffic_snapshots │
   │ kr-sync.py     每 30 分钟 账号凭据   ──POST /api/kr-sync──►  kr_accounts       │
   │ kr-agent.py    每 1 分钟  建号任务   ──GET/POST /api/kr-tasks─►  3x-ui + hy2   │
   └─────────────────────────────────────────────────────────────────────────────┘
```

几个非显然的设计点，改代码前先读：

| 机制 | 说明 |
|---|---|
| **订阅 token 即身份** | 库里只存 token 的 sha256（校验）+ AES 加密副本（供面板"复制链接"），明文不落库 |
| **设备 ↔ 账号一一绑定** | `clients.kr_email → kr_accounts`，订阅渲染时用该账号的 uuid / hy2 密码替换模板凭据，流量才能按人统计 |
| **节点名归"占位行"** | `kr_templates` 只管参数，名字取 `manual_nodes.name`，所以管理页改名会同步到所有绑定设备 |
| **profile-title 发原文** | 中文直接写进 HTTP 头（运行时编成 UTF-8 字节）。**不要**用 `base64:` 前缀，Clash Verge 不认 |
| **强制 HTTPS** | 登录 cookie 带 `Secure`，http 下浏览器会丢弃 → 表现为"登录后被弹回" |

## 目录

```
subhub/
├── web/                    前端（React 19 + Vite + Tailwind v4 + HeroUI v3 + ReactBits）
│   ├── src/app/            路由与登录门
│   ├── src/features/       overview / sources / nodes / groups / clients / traffic
│   ├── src/components/     ui 基础件、layout、charts、react-bits
│   ├── src/lib/            api / types / hooks / format
│   └── tests/              playwright-cli 验收脚本（run-code）
├── worker/                 后端
│   ├── src/index.ts        全部路由（认证 / 订阅 / 节点 / 分组 / 设备 / 流量 / 设置 / kr）
│   ├── src/store.ts        D1 访问层
│   ├── src/render.ts       订阅渲染（clash / base64 / sing-box）
│   ├── src/crypto.ts       HMAC、sha256、AES（cookie / token / ingest 签名）
│   ├── migrations/         D1 迁移 0001–0006
│   └── wrangler.toml
├── docs/                   见下方索引
│   └── images/             README 截图（脱敏版）与脱敏脚本 redact.py；原片在 images/raw/，不入库
├── scripts/                kr 节点侧脚本（部署到服务器用）
│   ├── collect.py          流量增量采集
│   ├── kr-sync.py          账号凭据同步
│   └── kr-agent.py         面板建号任务执行器
└── .secrets/               本地凭据（.gitignore 全忽略）
```

## 部署

```powershell
# 1) 前端
cd web
npm install
npm run build          # 产物到 web/dist，由 Worker 的 Assets 托管

# 2) 后端（在 worker 目录执行，wrangler 装在该目录）
cd ..\worker
$env:CLOUDFLARE_API_TOKEN = (Get-Content ..\.secrets\cloudflare.token -Raw).Trim()
$env:CLOUDFLARE_ACCOUNT_ID = '<你的 Cloudflare 账号 ID>'
npx wrangler deploy --outdir .build
```

> **wrangler 必须用 `worker/` 里安装的版本（4.152.0，已在 package.json 锁定）**。
> 从别的目录跑 `npx wrangler` 会去 registry 拉最新版，其依赖的 miniflare beta 版本可能不存在而报 `ETARGET`。

> D1 迁移必须走 **OAuth 登录态**（token 没有 D1 权限）：先 `Remove-Item Env:\CLOUDFLARE_API_TOKEN`，
> 再在 `worker/` 目录执行 `npx wrangler d1 execute subhub --remote --file migrations\000X_xxx.sql`

### Worker secrets

| 名称 | 用途 |
|---|---|
| `ADMIN_PASSWORD` | 面板口令 |
| `COOKIE_SECRET` | 登录 cookie 的 HMAC 签名 |
| `CRYPTO_KEY` | token 加密、ingest 签名 |
| `INGEST_SECRET` | 采集上报 / kr 同步 / kr 建号任务的共享密钥 |

`[vars]` 里只有 `DEFAULT_FORMAT`。

## kr 节点侧（不在本仓库，跑在服务器）

| 路径 | 作用 | cron |
|---|---|---|
| `/opt/traffic-collect/collect.py` | 读采集增量 → `/api/ingest` | `*/5` |
| `/opt/traffic-collect/kr-sync.py` | 读 3x-ui 账号 → `/api/kr-sync` | `*/30` |
| `/opt/traffic-collect/kr-agent.py` | 拉建号任务 → 3x-ui API + hy2 | `*` |
| `/opt/kr-agent.conf` | 3x-ui 面板密码（600） | — |

依赖 3x-ui（`ghcr.io/mhsanaei/3x-ui`）与 hysteria2（`tobyxdd/hysteria`）两个容器。

## 两个入口

| 路径 | 给谁 | 说明 |
|---|---|---|
| / | 管理员 | 节点库、订阅源、分组、设备、流量 |
| /me/<token> | 终端用户 | 只看自己的订阅、二维码、节点结构、流量 |

## 文档索引

| 文件 | 内容 |
|---|---|
| [docs/api.md](docs/api.md) | 全部接口、订阅格式、字段说明、踩过的坑 |
| [docs/traffic-collector.md](docs/traffic-collector.md) | 流量采集原理、准确性实测、已知误差 |
| [docs/account-binding.md](docs/account-binding.md) | 设备 ↔ 节点账号绑定、面板建号流程 |
| [docs/plan.md](docs/plan.md) | 建设过程与历次变更记录（含事故复盘） |
| [docs/design/](docs/design/) | 前端重构的 spec 与 task plan |

## 常用运维

```powershell
# 看订阅实际输出
curl.exe -s -A 'clash-verge/v2.0.3' 'https://sub.doulor.cn/sub/<token>'

# 订阅命名三信号（URL 尾段 / Content-Disposition / profile-title）
curl.exe -s -D - -o NUL -A 'clash-verge/v2.0.3' 'https://sub.doulor.cn/sub/<token>'

# 节点侧日志
ssh kr 'tail -20 /var/log/traffic-collect.log'

# 手动跑一次采集 / 同步 / 建号
ssh kr 'python3 /opt/traffic-collect/collect.py'
ssh kr 'python3 /opt/traffic-collect/kr-sync.py'
ssh kr 'python3 /opt/traffic-collect/kr-agent.py'
```

## 约定

- 代码注释、提交信息用中文
- 改动了订阅渲染或认证逻辑，先在浏览器里用 iPhone 视口 + 桌面视口各验一遍（`web/tests/` 里有现成脚本）
- 涉及生产数据变更（迁移、批量改名）先备份，能回退
- 截图要换新：先把原片放 `docs/images/raw/`，跑 `docs/images/redact.py` 生成脱敏版，再提交；原片永远不入库
