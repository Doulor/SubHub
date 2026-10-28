# SubHub · 节点订阅聚合面板 — 设计方案（P0 规划稿）

> 状态：**规划中，未开工**
> 日期：2026-10-26
> 目标读者：Doulor
> 结论先行：技术上完全可行；**「配置/聚合/分发」纯 Cloudflare 可完成，「自建节点流量」需韩国机出一个出站采集脚本（旁路读计数器，不影响转发性能）**

---

## 1. 目标与边界

### 要做的

| # | 能力 | 说明 |
|---|---|---|
| 1 | **多源聚合** | 自己有多个订阅链接（机场/朋友给的），加上 kr 上的自建节点，合成一个订阅 |
| 2 | **节点信息可改** | 改名、加前缀、排序、禁用、覆盖参数（套中转/换端口）、手动新增节点 |
| 3 | **分组可编排** | `select` / `url-test` / `fallback` / `load-balance`，拖拽成员 |
| 4 | **客户端与专属订阅链接** | 每台设备一条 token，可吊销；出 clash / base64 / sing-box |
| 5 | **数据面板** | 各源套餐用量（上游 `subscription-userinfo`）、节点数变化、客户端最后拉取 |
| 6 | **自建节点流量**（P2） | kr 采集 x-ui + hy2 用量，汇总成图表 |

### 不做的（明确划界）

- ❌ 不做中转/代理加速（不碰流量链路）
- ❌ 不做机场账号共享平台（只服务自己 + 少数固定设备）
- ❌ P0/P1 不改 x-ui 面板、不建 x-ui 用户（真要"一键建号"另开一期）
- ❌ 不做实时秒级流量（CF 边缘无状态，5 分钟粒度）

---

## 2. 现状盘点（已经有的东西）

| 资产 | 位置 | 能否复用 |
|---|---|---|
| 自建节点 | kr `xui.doulor.cn`：hy2:443 / vless-ws:443 `/doulorws` / vless-ws:8080 | 参数直接录进"手动节点" |
| 订阅生成器 | kr `/opt/proxy-sub/gen.py`（已打通 clash/base64/uri 三种输出） | **逻辑直接搬过来**（模板 + 分组写法已验证） |
| 流量采集口径 | kr：x-ui `client_traffics`（10s 重置，只读累计表）+ hy2 `:9999/traffic` | 直接照搬，加 `clear=0` |
| 看板雏形 | kr `/opt/ops`（登录 + 流量/域名/订阅三页） | UI 思路可参考 |
| CF 基建 | `cloud.doulor.cn` 的 Worker + D1 + wrangler 流程 | 部署链路现成 |
| 外部订阅实测 | `cd.sd/suball/…`（详见附录 A） | 已知：需 UA、18 条含 1 个假节点、105GiB 套餐 |

---

## 3. 架构

### 3.1 推荐：单一 Worker（静态前端 + API + Cron）

> ⚠️ 关键约束：**Cloudflare Pages 不支持 Cron Triggers**（定时任务只有 Worker 有）。
> 如果用 Pages 托管前端，就必须再造一个 Worker 专门跑定时拉取 —— 多一个部署单元。
> 而 Workers 现在支持 **Static Assets**（直接托管前端构建产物），所以：

```
                    ┌─────────────── Cloudflare Worker (sub.doulor.cn) ───────────────┐
浏览器 ──────────────▶│  /               静态前端（React 19 + Vite + HeroUI v3 构建产物）  │
                    │  /api/*          管理 API（登录后可用）                      │
   设备(客户端) ─────▶│  /sub/:token     订阅输出（clash / base64 / singbox）        │
                    │                                                              │
                    │  Cron */15 * * * *  →  拉取所有启用的订阅源，刷新节点快照    │
                    │  D1: 元数据 + 节点 + 客户端 + 拉取日志                       │
                    │  KV: 订阅响应缓存（可选，注意写入配额）                      │
                    │  Secret: AES 密钥（加密源 URL/凭据）、登录口令、管理密钥      │
                    └──────────────────────────────────────────────────────────────┘
                                          │  HTTPS GET（带 UA）
                                          ▼
                              外部订阅源（cd.sd 等）
```

**为什么不用 Pages**：少一个部署单元、无跨域、Cron 与 API 同源、静态资源走 CDN 一样快。

### 3.2 P2：自建节点流量（旁路，不进数据链路）

```
kr cron(5min, nice 19, ionice 3) ──POST /api/ingest（HMAC 签名）──▶ Worker ──▶ D1 traffic_snapshots
   ├─ 只读 SQLite: file:...?mode=ro  → client_traffics
   └─ GET 127.0.0.1:9999/traffic?clear=0  → 差分成增量
```

- **纯出站**，kr 不开任何入站端口
- 只读 + `clear=0` + 低优先级 → 对转发零影响（已在上一轮说明）
- Worker 侧做幂等（同一时间窗重复上报只记一次）

---

## 4. 数据模型（D1）

```sql
-- 订阅源
CREATE TABLE sources (
  id            TEXT PRIMARY KEY,          -- uuid
  name          TEXT NOT NULL,             -- 显示名，如「大姨子的诱惑」
  url_enc       TEXT NOT NULL,             -- AES-GCM 加密后的 URL
  ua            TEXT,                      -- 必需：上游无 UA 直接 403
  enabled       INTEGER DEFAULT 1,
  refresh_min   INTEGER DEFAULT 360,
  name_prefix   TEXT,                      -- 聚合时自动加的前缀
  last_fetch_at INTEGER,
  last_status   TEXT,                      -- ok / 403 / timeout / parse_error
  quota_total   INTEGER,                   -- 来自 subscription-userinfo
  quota_used    INTEGER,
  expire_at     INTEGER,
  created_at    INTEGER
);

-- 从源里解析出来的节点（每次拉取做 upsert + 标记消失）
CREATE TABLE source_nodes (
  id            TEXT PRIMARY KEY,
  source_id     TEXT NOT NULL,
  fingerprint   TEXT NOT NULL,             -- sha256(type|server|port|credential)
  name_raw      TEXT NOT NULL,
  type          TEXT NOT NULL,             -- vless / vmess / ss / trojan / hysteria2 / tuic
  params_json   TEXT NOT NULL,             -- 归一化后的完整参数
  first_seen_at INTEGER,
  last_seen_at  INTEGER,
  missing_at    INTEGER,                   -- 非空 = 已从源里消失
  UNIQUE(source_id, fingerprint)
);

-- 手动节点（自建 / 手工录入）
CREATE TABLE manual_nodes (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  type          TEXT NOT NULL,
  params_json   TEXT NOT NULL,
  enabled       INTEGER DEFAULT 1,
  sort          INTEGER DEFAULT 0
);

-- 覆盖规则（对某个节点改名/禁用/改参数）
CREATE TABLE overrides (
  ref_kind      TEXT NOT NULL,             -- source_node / manual
  ref_id        TEXT NOT NULL,
  name_override TEXT,
  enabled       INTEGER,                   -- NULL = 不干预
  sort_weight   INTEGER,
  params_patch  TEXT,                      -- JSON merge patch
  PRIMARY KEY (ref_kind, ref_id)
);

-- 策略组
CREATE TABLE groups (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL UNIQUE,
  type          TEXT NOT NULL,             -- select / url-test / fallback / load-balance
  params_json   TEXT,                      -- interval/tolerance/strategy/url
  enabled       INTEGER DEFAULT 1,
  sort          INTEGER DEFAULT 0
);

CREATE TABLE group_members (
  group_id      TEXT NOT NULL,
  ref_kind      TEXT NOT NULL,             -- member(group) / source_node / manual
  ref_id        TEXT NOT NULL,
  sort          INTEGER DEFAULT 0,
  PRIMARY KEY (group_id, ref_kind, ref_id)
);

-- 客户端（设备）
CREATE TABLE clients (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,             -- 「我的 iPhone」
  token_hash    TEXT NOT NULL UNIQUE,      -- sha256(token)，明文不落库
  group_id      TEXT,                      -- 默认用哪个组
  created_at    INTEGER,
  revoked_at    INTEGER,
  note          TEXT
);

-- 订阅拉取日志（活跃度）
CREATE TABLE fetch_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id     TEXT,
  ts            INTEGER,
  format        TEXT,
  ua            TEXT,
  country       TEXT
);

-- 自建节点流量快照（P2）
CREATE TABLE traffic_snapshots (
  ts            INTEGER,
  account       TEXT,                      -- x-ui email / hy2 用户名
  proto         TEXT,
  up_bytes      INTEGER,
  down_bytes    INTEGER,
  PRIMARY KEY (ts, account, proto)
);
```

**容量估算**：节点几十到几百，客户端 <20，日志按天清理（保留 30 天）→ 远低于 D1 免费额度（5 GB / 500 万行读/天）。

---

## 5. 聚合管线（核心逻辑）

```
① 拉取        fetch(source.url, UA=source.ua) → 记录 status/配额头
② 判定格式     content-type / 内容嗅探：clash-yaml | base64-list | singbox-json
③ 解析归一化   各协议 → 统一 Node{type,server,port,credential,transport,tls,...}
④ 清洗        · 丢掉假节点（127.0.0.1 / uuid 全 0 / 名字含「流量」「到期」「剩余」）
              · 丢掉不支持的协议（记录到"未支持"清单，页面可见）
              · 规范化 emoji/中文名（NFC 归一）
⑤ 去重        按 fingerprint 去重；同名不同节点 → 自动加 `(2)` 后缀
⑥ 覆盖        应用 overrides：改名/前缀/禁用/参数 patch
⑦ 分组        按 group_members 组装策略组；组引用组成员
⑧ 输出        按客户端请求的 format 渲染；ETag + no-store
```

**渲染顺序要点**：
1. `proxies:` 平铺所有启用节点（名字必须全局唯一，否则 mihomo 报错）
2. `proxy-groups:` 按 sort 输出；组内成员先解析成节点名
3. `rules:` 固定 `MATCH,<主组>`，主组 = 客户端指定的 group 或默认组

### 5.1 分组输出规范（2026-10-26 已定）

**一个订阅只出一个策略组** —— 不做 `PROXY` + 自动组那种双层嵌套（客户端里会变成两个菜单，已经实测被否掉）：

```yaml
proxy-groups:
  - name: "Doulor帮你选好啦㊗️㊗️"
    type: url-test            # 或 fallback / load-balance / select，由面板配置
    url: http://www.gstatic.com/generate_204
    interval: 300
    tolerance: 50
    lazy: false
    proxies: [ <节点们> ]
rules:
  - MATCH,Doulor帮你选好啦㊗️㗃️
```

- 组名、类型、成员、参数全部由面板决定
- `rules` 直接 `MATCH` 到这一个组 → 客户端里只看到 **一个菜单**
- 需要"手动锁定节点"时，把组的 `type` 改成 `select` 即可（面板里一键切换）
- kr 现有 `gen.py` 已按此规范改完（`MATCH` 直指自动组，`PROXY` 组已删除）

---

## 6. 订阅输出

### 三种格式

| 格式 | 路径 | 适用 |
|---|---|---|
| Clash / mihomo YAML | `/sub/:token?format=clash`（默认） | Clash Verge Rev、Mihomo Party、手机 Clash |
| base64 URI 列表 | `?format=base64` | v2rayN、Shadowrocket、小火箭类 |
| sing-box JSON | `?format=singbox` | sing-box / SFI |

### 响应头（已经验证过客户端认这些）

```
content-type: text/yaml; charset=utf-8
profile-title: <客户端名>
profile-update-interval: 6
subscription-userinfo: upload=…; download=…; total=…; expire=…
cache-control: no-store
etag: "<内容哈希>"
```

> `subscription-userinfo` 对聚合订阅来说是"我们自己编的"：可以填「自建不限量 + 上游配额之和」，或者干脆不填（客户端就会显示"未知"）。建议填：`total` = 各源配额之和，`upload/download` = 各源已用之和。

### base64 格式的能力缺口（必须提前说清）

base64 只是"节点列表"，**没有策略组概念**。所以：

- Clash 客户端 → 能看到 `Doulor帮你选好啦` 这种自动/故障转移组
- v2rayN / 小火箭 → 只有一堆节点，分组靠客户端自己建

如果要求两端一致，只能用 `sing-box` 或客户端侧手动配置。

---

## 7. API 设计（草案）

### 管理 API（需登录）

```
POST   /api/login                    口令 → 设置 HMAC cookie
GET    /api/overview                 源状态/节点数/客户端数/最近拉取

GET    /api/sources                  列表（URL 打码显示）
POST   /api/sources                  新增（URL/AU/前缀/刷新间隔）
PATCH  /api/sources/:id
DELETE /api/sources/:id
POST   /api/sources/:id/refresh      立即拉取 + 返回 diff（新增/消失/改名）
GET    /api/sources/:id/quota        套餐用量

GET    /api/nodes?source=&type=&q=   节点列表（含"已消失"标记）
PATCH  /api/nodes/:kind/:id          覆盖规则（改名/禁用/排序/参数 patch）
POST   /api/nodes/manual             手动新增节点
DELETE /api/nodes/manual/:id

GET    /api/groups
POST   /api/groups                   建组（type/params）
PATCH  /api/groups/:id               改参数/成员顺序
DELETE /api/groups/:id

GET    /api/clients
POST   /api/clients                  建客户端 → 返回明文 token（仅此一次）
POST   /api/clients/:id/rotate       换 token（旧链接立即失效）
DELETE /api/clients/:id              吊销
GET    /api/clients/:id/fetches      最近拉取记录

GET    /api/preview?group=&format=   预览生成结果（不落库）
```

### 订阅 API（公开，靠 token）

```
GET /sub/:token[?format=clash|base64|singbox]
  · 校验 token_hash 存在且未吊销
  · 403/404 不区分（防枚举）
  · 写 fetch_logs（异步，失败不影响响应）
```

### 采集 API（P2，HMAC 签名）

```
POST /api/ingest
  Header: X-Signature: hmac_sha256(secret, timestamp+body)
  Body:   { ts, accounts: [{ account, proto, up, down }] }
  · 时间窗幂等；拒绝 >10 分钟偏移
```

---

## 8. 前端（HeroUI v3 + React 19）

### 8.1 技术栈（2026-10-26 定：用 HeroUI）

| 项 | 选型 | 说明 |
|---|---|---|
| 框架 | **React 19** | HeroUI v3 要求 React 19+ |
| 构建 | **Vite** | 输出静态资源，直接交给 Worker Static Assets |
| 组件库 | **HeroUI v3**（`@heroui/react`） | v3 起**不再需要 `HeroUIProvider`** |
| 样式 | **Tailwind CSS v4** | HeroUI v3 配套；v3 已移除 `hero.ts` 与 Tailwind 插件配置 |
| 动画 | 不需要 Framer Motion | v3 已移除该依赖 |
| 图标 | `@heroui/icons` / lucide-react | 视体积取舍 |
| 数据层 | 原生 `fetch` + 轻量封装 | 不引 React Query，页面少、逻辑简单 |

### 8.2 六个页面与 HeroUI 组件映射

| 页面 | 关键交互 | 用的 HeroUI 组件 |
|---|---|---|
| **概览** | 源健康度、节点数趋势、客户端活跃、今日拉取 | `Card` `Chip`（绿黄红状态）`Progress` `Spinner` `Tooltip` |
| **订阅源** | 卡片列表 + 套餐进度条；「刷新」出 diff（+3/−1）；UA 可编辑 | `Card` `Progress` `Modal`（diff 详情）`Input` `Switch` `Button` `Toast` |
| **节点** | 大表格：来源/地区/类型/原名/生效名/启用；筛选；手动新增 | `Table` `Input`（搜索）`Select`（筛选）`Switch` `Chip`（协议徽标）`Modal`+`Form`（编辑/新增）`Snippet`（复制参数） |
| **分组** | 组卡片；成员多选 + 拖拽排序；类型切换（select/url-test/fallback/load-balance） | `Card` `Tabs`（按类型）`CheckboxGroup`/`Listbox`（成员）`NumberInput`（interval/tolerance）`RadioGroup`（类型）`Drawer`（详细参数） |
| **客户端** | 建客户端（名字+组+格式）、复制链接、二维码、最后拉取、吊销 | `Table`/`Card` 列表 `Modal`+`Form` 新建 `Snippet`（一键复制 `Button`）`Badge`（在线/吊销）`AlertDialog`（吊销确认） |
| **流量**（P2） | 自建节点日/周曲线，按 email 分 | `Card` `Tabs` `Select`（时间范围）`Progress`（配额）`Table`（明细） |

通用：顶部 `Navbar` + 左侧导航（或 `Tabs`），全局 `Toast` 出操作结果，`Modal`/`Drawer` 做表单，`Skeleton` 做加载态。

### 8.3 视觉基调

- 深色为主（跟 `/ops` 一致），HeroUI 主题变量里改 `primary` 即可
- 中文界面，术语统一（源 / 节点 / 分组 / 客户端 / 订阅）
- 打包目标：**首屏 JS < 350 KB**（HeroUI + Tailwind 比手写重，但开发速度快得多；超了就按页面动态 import）

### 8.4 目录结构（建议）

```
subhub/
├── worker/            # Worker 后端
│   ├── src/index.ts   # 路由分发：/api/* /sub/:token 静态资源
│   ├── src/aggregate.ts   # 拉取→解析→归一化→去重→覆盖
│   ├── src/render/    # clash.ts / base64.ts / singbox.ts
│   ├── src/db.ts      # D1 访问
│   └── migrations/    # 0001_init.sql …
└── web/               # 前端（Vite + React + HeroUI）
    ├── src/pages/     # overview/sources/nodes/groups/clients/traffic
    └── src/components/
```


---

## 9. 安全设计

| 风险 | 措施 |
|---|---|
| 订阅 token 泄露 | 32 字节随机；D1 只存 `sha256`；一设备一 token，可单独吊销 |
| 枚举攻击 | 无效 token 统一返回 404；按 IP 限速（Worker 侧计数器 / CF Rate Limiting） |
| 源 URL / 节点凭据泄露 | D1 里 AES-GCM 加密（密钥在 Worker Secret，不落库） |
| 面板暴露 | 口令 + HMAC cookie（复用 `/ops` 做法）；可加 TOTP |
| XSS | 前端不 eval；节点名一律转义后渲染 |
| 日志泄密 | 不记录完整 token / URL；只记 token 前 6 位 |
| 上游反爬 | `User-Agent` 可配；失败退避（指数）；连续失败自动禁用源并告警 |

---

## 10. 分期与验收

### P0（半天）· 跑通最小闭环

- [ ] D1 建库 + 迁移脚本
- [ ] 单一 Worker + 静态页骨架（空页面 + 路由）
- [ ] 源 CRUD（URL/UA/前缀/刷新间隔）
- [ ] Cron 拉取 + Clash YAML 输出
- **验收**：把 `cd.sd` 那条源 + 你的 kr 自建节点录进去，浏览器打开 `/sub/<token>` 拿到能直接导入 Clash Verge 的配置，16+3 个节点全在

### P1（1 天）· 变成"可管理"

- [ ] 节点覆盖（改名/前缀/禁用/参数 patch）+ 手动节点
- [ ] 分组 CRUD + 拖拽排序
- [ ] 客户端 token 管理 + 三种格式输出 + 拉取日志
- [ ] 面板 6 页中的 5 页（除流量）
- **验收**：能在面板里把 16 个外部节点重命名成「大姨子-东京01」，建 `🏠 我的节点(url-test)` / `🌐 机场(select)` / `🛟 兜底(fallback)` 三个组，并给 3 台设备各发一条链接

### P2（1 天）· 流量上线

- [ ] kr 采集脚本（只读、clear=0、nice 19、HMAC 上报）
- [ ] ingest API + 幂等
- [ ] 流量图表页
- **验收**：面板能看到「x-ui 各 email 日增量」+「hy2 各用户日增量」；同时 `vmstat` 的 `wa` 与 `nstat` 丢包计数在采集上线前后无明显变化

### P3（可选）

- [ ] sing-box 输出 / 订阅转换增强
- [ ] 源变更通知（TG bot 推送"某源新增 3 个节点"）
- [ ] 一键建 x-ui 客户端（需 kr 写权限，风险最高，单独评估）

---

## 11. 风险清单

| # | 风险 | 影响 | 应对 |
|---|---|---|---|
| 1 | 上游防盗链/封 CF 出口 IP | 拉取失败 | UA 可配 + 失败退避；兜底方案：**kr 拉取后转存**（kr 出口干净） |
| 2 | 机场改节点/换密码 | 订阅失真 | 定时刷新 + diff 提示 + 保留"已消失"标记 7 天 |
| 3 | 假节点混入（127.0.0.1 / 全 0 uuid） | 客户端多一个连不上的节点 | 清洗规则（已定） |
| 4 | 重名节点 | mihomo 直接报错起不来 | 强制唯一名 + 自动 `(2)` 后缀 + 保存前校验 |
| 5 | 非 BMP emoji（🏖/㊗️） | 部分老解析器崩 | 输出统一 UTF-8、`ensure_ascii=False`；名字里允许但不加控制字符 |
| 6 | KV 写配额（1000/天） | 缓存失效 | 只在"源刷新后"写缓存，不在每次请求写；或干脆不用 KV |
| 7 | D1 单查询/序列化限制 | 大订阅超限 | 节点量级 <500，一次查全量没问题；超限再加分页 |
| 8 | 上游条款 / CF ToS | 账号风险 | 只给自己和少数设备用，不做公开分发 |
| 9 | 我改错了把客户端打挂 | 全部设备连不上 | 版本化：每次输出前保存上一版配置，可在面板一键回滚 |

---

## 12. 已拍板 & 待确认

### 已定（2026-10-26）

| # | 事项 | 结论 |
|---|---|---|
| 1 | 域名 | ✅ **`sub.doulor.cn`**（独立子域，DNS 在 Cloudflare） |
| 2 | 分组形态 | ✅ **一个订阅只出一个策略组**，`rules` 直接 `MATCH` 到它（不要 `PROXY` + 自动组双层）<br>→ kr 现有订阅**已按此改完并上线**：只剩 `Doulor帮你选好啦㊗️㗃️`，`PROXY` 已删，三种格式各验一遍（clash 1315 B / base64 3 节点） |
| 3 | 前端 UI 库 | ✅ **HeroUI v3**（React 19 + Vite + Tailwind v4，无需 `HeroUIProvider`） |

### 仍待确认

| # | 问题 | 我的建议 |
|---|---|---|
| 4 | 部署形态 | 单一 Worker（Static Assets）+ 新 D1 `subhub` |
| 5 | 面板登录 | 要（单口令 + cookie，与 `/ops` 同风格） |
| 6 | 默认输出格式 | clash（`?format=base64` 给老客户端） |
| 7 | 是否要 sing-box 输出 | P1 先不做，P3 视需要 |
| 8 | kr 自建节点参数 | 按现有 `gen.py` 那套（hy2 密码 / vless uuid / `/doulorws`）直接读出来录入 —— 默认按此执行，除非你要改 |
| 9 | 以后新增的源 | 面板里自己加；若某源挑 IP，再给它单开"经 kr 拉取"开关 |


---

## 附录 A：外部订阅实测记录（2026-10-26）

```
URL      https://cd.sd/suball/<token>            （token 见对话，不入库明文）
无 UA      → 403 Forbidden
clash UA   → 200 · text/yaml · 5168 B · 含 proxy-groups
v2rayN UA  → 200 · base64 · 18 条（16 真节点 + 2 组；另含 1 个假节点）
server     cloudflare（上游本身在 CF 上）
配额        total=112742891520 (≈105 GiB) · upload=144.2 MB · download=47.6 MB · expire=0
刷新间隔    6 小时（profile-update-interval）
节点分布    🇯🇵×3 · 🇺🇸×3 · 🇦🇺×2 · 🇩🇪×2 · 🇬🇧×2 · 🇰🇷×2 · 🇸🇬×2
协议        vless / hysteria2（Clash YAML 里还含 trojan 与否需二次确认）
```

## 附录 B：kr 自建节点（待确认后录入）

| 名称 | 协议 | 端口 | 备注 |
|---|---|---|---|
| 🏖 主节点 | hysteria2 | 443 | 密码 `doulor-kr:<hash>`，sni=xui.doulor.cn，200/500 Mbps |
| 📫 邮箱 | vless + ws + tls | 443 | uuid `83f8…`，path `/doulorws` |
| 🔗 网页 | vless + ws + tls | 8080 | 同上，不同端口 |

---

## 13. 部署现状（2026-10-26 已上线）

### 线上资源

| 项 | 值 |
|---|---|
| Worker | `subhub`（`worker`） |
| 访问地址 | **https://sub.doulor.cn** ✅（另有 `subhub.2737855297.workers.dev`） |
| D1 | `subhub` · `96882f49-8b47-40bd-875c-39f3483196fa`（APAC） |
| Cron | `*/15 * * * *`（到点才拉，`refresh_min` 决定周期） |
| Secrets | `ADMIN_PASSWORD` / `CRYPTO_KEY` / `COOKIE_SECRET` |
| 代码 | `worker/src/{index,crypto,store,parse,render}.ts` |

### 域名是怎么绑的（重要，CF 有坑）

`POST /accounts/{acct}/workers/domains` 对 API Token 返回 **405 Method not allowed for this authentication scheme**（自定义域接口只认特定认证方式），所以改走**Worker Route + DNS 占位**——和本项目 `worker/src/custom-domain.ts` 同一套：

1. DNS：`A sub.doulor.cn → 192.0.2.1`，**橙云代理**（占位 IP，只为让域名解析到 CF）
2. Worker Route：`sub.doulor.cn/*` → `subhub`

> ⚠️ 只建 Route 不建 DNS 记录 = 浏览器连不上（Route 只决定"到 CF 之后转给谁"）。反之只建 DNS 不建 Route = 502。两个都要。

### 部署命令（必须这样写）

```powershell
$env:CLOUDFLARE_API_TOKEN = (Get-Content .secrets\cloudflare.token -Raw).Trim()
$env:CLOUDFLARE_ACCOUNT_ID = "83fdea7d910cbc683e6d53fa6baf45ab"
npx wrangler deploy --config worker\wrangler.toml --outdir worker\.build
```

两个参数都不能省：

- **`--config`**：不写会在子目录下向上找到仓库根的 `wrangler.jsonc`（name=`doulor-mail`），**直接把生产邮件服务重新部署一遍**（2026-10-26 踩到，见下）
- **`--outdir`**：wrangler 默认往 `.wrangler/tmp` 写构建产物，本机沙箱拒绝；只有项目目录内可写

### API Token 权限（`.secrets/cloudflare.token`）

| 范围 | 资源 | 权限 | 用途 |
|---|---|---|---|
| Account | Workers Scripts | Edit | 部署 worker |
| Account | D1 | Edit | 迁移/查询 |
| Account | Workers KV Storage | Edit | 以后做缓存 |
| Zone `doulor.cn` | DNS | Edit | 建占位记录、管理解析 |
| Zone `doulor.cn` | Workers Routes | Edit | 绑路由 |
| Zone `doulor.cn` | Zone | Read | 读 zone |

> **生产 worker `doulor-mail-api` 里本来就有一个令牌**（secret 名 `CLOUDFLARE_API_TOKEN_SECRET`，含 dns + workers_routes），但 **CF 的 Secret 只写不可读**，且代码里写死只绑自己（`env.WORKER_NAME`），借不出来。所以必须单独持有这个 token。

### 🩸 事故记录：误部署到生产 worker

在 `worker` 目录下**不带 `--config`** 跑 `wrangler deploy`，wrangler 向上找到了仓库根的 `wrangler.jsonc`：

- 两次部署创建了 `doulor-mail` 的新版本（13:16 / 13:17 UTC）
- 3 个 secret（ADMIN_PASSWORD / CRYPTO_KEY / COOKIE_SECRET）也设到了 `doulor-mail` 上

**影响**：上传的是根项目自己的 `site-worker.js`（内容与仓库一致，git 无改动），代码等同原样；线上复查 `POST /api/tg/webhook → 401 BAD_WEBHOOK_SECRET`、`GET / → 200`，功能正常。
**已处理**：3 个 secret 已从 `doulor-mail` 删除；subhub 的 `wrangler.toml` 补了 `account_id`。

### 已验证的端到端链路

```
源「大姨子的诱惑」 → 16 节点（127.0.0.1 假节点已过滤）+ 3 个 kr 自建节点 = 19
分组「Doulor帮你选好啦㊗️㗃️」select，19 成员
/sub/<token> → HTTP 200 · 5124B · rules: MATCH,Doulor帮你选好啦㗗️㗃️
配额头：subscription-userinfo: total=112742891520（105 GiB）· 已用 258 MB
未登录 /api/* → 401；无效 token → 404
```

### 待办

- [x] **P1 前端 v1 已上线**（2026-10-26）：`web`，React 19 + Vite 8 + HeroUI 3.2.6 + Tailwind 4
      页面：登录 / 概览 / 订阅源（新增+刷新+删除）/ 节点（搜索+改名）/ 分组（建组+成员勾选）/ 客户端（建+复制链接+吊销）
      产物：JS 492 KB(gzip 153) + CSS 422 KB(gzip 40)，由 Worker Static Assets 托管
- [ ] P1 补充：节点启用/禁用开关、订阅源编辑（UA/前缀/间隔）、分组拖拽排序、客户端二维码、加载骨架
- [ ] 订阅源「改名/停用/删除」的前端入口（后端已有 PATCH/DELETE）
- [ ] 节点覆盖（改名/禁用/排序/参数 patch）的 UI（后端已有）
- [ ] 多源并发拉取 + diff 展示
- [ ] P2：kr 流量采集（只读、nice 19、出站上报）
### 后端功能完成情况（2026-10-26 晚）

全部接口已实现并逐条实测（见 `docs/subhub-api.md`）：

| 模块 | 接口 |
|---|---|
| 认证 | `POST /api/login` · `POST /api/logout` |
| 概览 | `GET /api/overview`（totals / byType / 各源状态 / 最近拉取） |
| 订阅源 | `GET|POST /api/sources` · `PATCH|DELETE /api/sources/:id` · `POST /api/sources/:id/refresh` |
| 节点 | `GET /api/nodes` · `PATCH|DELETE /api/nodes/:kind/:id`（覆盖）· `POST /api/nodes/manual` · `PATCH|DELETE /api/nodes/manual/:id` |
| 分组 | `GET|POST /api/groups` · `PATCH|DELETE /api/groups/:id` · `GET|POST /api/groups/:id/members` |
| 客户端 | `GET|POST /api/clients` · `PATCH /api/clients/:id`（改名/换分组/rotate/restore）· `DELETE`（吊销）· `GET /api/clients/:id/fetches` |
| 订阅输出 | `GET /sub/:token?format=clash\|base64\|singbox&group=<id>`（ETag/304、404 防枚举） |
| 预览 | `GET /api/preview?format=&group=` |
| 流量 | `POST /api/ingest`（HMAC）· `GET /api/traffic?days=` |

实测结论：UA 拉取 ✅ / 前缀生效 ✅ / 改名覆盖与清除 ✅ / 分组 CRUD+成员顺序 ✅ / token 轮换后旧链接 404 ✅ / 三种格式输出 ✅ / ETag 304 ✅ / ingest 签名校验（错签名 401）✅ / 流量汇总 ✅。

本轮修掉的 bug：
1. 源级 `namePrefix` 存了但没生效（节点名没加前缀）
2. `byType` 统计漏掉手动节点
3. `/api/logout` 缺失（前端点了 404）
4. HeroUI v3 的 `Table` 用错（`Table.Column cannot be rendered outside a collection`）→ 节点页改用原生 table，避免整页崩溃

前端现状：5 个页面均可用、无控制台错误（无头浏览器逐页验证）。**视觉/交互升级交给另一个 AI**，接口契约见 `docs/subhub-api.md`。
### 流量采集（P2）已上线 —— 2026-10-26

**kr 侧**：`/opt/traffic-collect/collect.py`（145 行，python3.6 兼容）

| 项 | 值 |
|---|---|
| 数据源 1 | `/opt/x-ui/x-ui.db` → `client_traffics`（只读打开：`file:...?mode=ro`） |
| 数据源 2 | `http://127.0.0.1:9999/traffic?clear=0`（hy2 统计，**不清零**） |
| 上报 | `POST https://sub.doulor.cn/api/ingest`，HMAC-SHA256 签名（密钥 `/opt/traffic-collect/ingest.secret`，600） |
| 增量逻辑 | `/opt/traffic-collect/state.json` 存上次累计值，做差；负数钳到 0（容器重启计数归零） |
| 定时 | `*/5 * * * * nice -n 19 ionice -c3 python3 /opt/traffic-collect/collect.py` |
| 日志 | `/var/log/traffic-collect.log` |

**踩坑 ①：hy2 的 `trafficStats` 段会被 `gen.py` 冲掉**
`/opt/proxy-sub/gen.py` 的 `write_hy2_users()` 是整份重写 `config.yaml`，模板里没有 `trafficStats` → 每跑一次生成器统计端点就消失（表现为 9999 端口 Connection refused）。
已修：模板里固化了

```yaml
trafficStats:
  listen: 127.0.0.1:9999
  secret: "<读 /opt/hy2/.stats-secret>"
```
并加了 `stats_secret()` 辅助函数。改完重启 hy2 生效。

**踩坑 ②：python urllib 打 Cloudflare 边缘被 403**
同一个 body + 同一个签名，`curl` 200、`urllib` 403（TLS/握手特征差异，kr 上是 python3.6.8 + OpenSSL 1.0.2）。已把上报改成 `subprocess.run(["curl", ...])`，稳定。

**实测（真实数据，非构造）**：

```
"panda [vless] up=3.2KB down=11.3KB"   ← kr 采集器第一次真实上报
GET /api/traffic?days=7 → accounts:1 series:1
```

### 分组嵌套（已上线）

一个组的成员可以是节点，也可以是另一个组（`ref_kind = "group"`）：

- Clash：`proxy-groups[].proxies` 直接写子组名（mihomo 原生支持）
- sing-box：父 outbound 的 `outbounds` 写子组 tag
- 防环：`buildGroups()` 里跳过指向自己的成员

实测：父组 `fallback` 成员 = [子组 url-test, 一个节点]，clash 与 sing-box 都正确输出两级引用；`rules: MATCH,<父组>`。

### 权限备注

- 新 API Token **没有 D1 权限**（`code 7403 not authorized`），所以数据库操作（迁移/临时查询）必须用 `wrangler login` 的 OAuth 登录态，跑命令前要**清掉** `CLOUDFLARE_API_TOKEN` 环境变量。
- 部署 Worker 用新 token 没问题（Workers Scripts + Routes 已授权）。
### 2026-10-26 深夜：面板可用性修正

| 项 | 内容 |
|---|---|
| 浅色主题 | 从米黄暖色调改为**橙白**：纯白画布/卡片 + 极浅中性灰线条，橙色只用于主按钮、当前导航、重点状态；锁定 `class="light"`、`data-theme="light"`、`color-scheme: light only`，并让 HTML 走 `no-store`，避免旧版 `class="dark"` 被边缘缓存 |
| 输入框图标重叠 | 根因是 `.field` 的 `padding` 简写写在**无 @layer** 顶层，优先级高于 Tailwind 的 `pl-*`，把图标位置吃掉。把所有组件基础样式收进 `@layer components`，登录框（40px）、节点搜索（36px）、分组搜索（32px）实测均不重叠 |
| 分组排序 | 「路线手册」每个分组加上移/下移按钮，按交换后的顺序把 `sort` 归一化为 0..n-1 写回（历史数据 sort 全是 0，直接交换值无效）；第一个启用组即默认出口，排序后 Toast 会说明新的默认出口 |
| 设备永久删除 | 新增 `DELETE /api/clients/:id?purge=1` 与卡片上的「删除」按钮；与「吊销」明确区分：吊销可恢复，删除不可恢复且订阅 404。拉取日志保留但解除设备关联 |
| 面板口令 | 改为用户指定口令（`ADMIN_PASSWORD` secret），旧口令实测 401、新口令 200 |
---

## 手机登录后被弹回登录页（2026-10-27 已修）

### 现象
手机输入口令后立刻回到登录页，桌面端正常。

### 根因
登录 cookie 是 `subhub_session=...; HttpOnly; Secure; SameSite=Lax`。
`Secure` 意味着浏览器**只在 HTTPS 页面下才保存它**。

而 `http://sub.doulor.cn` 当时**没有跳转 https**（CF 的 Always Use HTTPS 是 off），
于是手机上走 http 时：
1. 登录 POST 成功，服务器下发带 `Secure` 的 cookie
2. 浏览器直接丢弃
3. 后续每个请求都不带 cookie → 401 → 前端 401 处理器把页面切回登录页

桌面端多半是手动敲了 https 或命中 HSTS，所以看不出问题。

### 修复（两层）
1. **Zone 级**：Cloudflare `always_use_https = on`，http 一律 301 到 https
2. **Worker 内兜底**：`fetch` 开头检测 `url.protocol === "http:"` 时返回 308（localhost 放行）

### 验证
- `http://sub.doulor.cn/` → 301 → `https://sub.doulor.cn/` → 200
- 用 iPhone UA + 390×844 视口完整跑登录：cookie 写入成功、刷新后会话仍在（`survivedReload: true`）

### 注意
开通 Always Use HTTPS 会覆盖 doulor.cn 下**所有**子域。
检查过 37 个代理子域，都能正常建立 TLS；`map.doulor.cn`（源站 443 不通、80 自己跳 https）
和 `aft.tyu.me.doulor.cn`（Cloudflare Tunnel 不可达）在开关之前就是坏的，与本改动无关。
若之后需要某个子域**只走 http**，要在 CF 用 Configuration Rules 单独关掉强制跳转（当前 API token 无 Page Rules 权限）。
---

## 2026-10-28：迁出为独立目录

SubHub 原先寄生在 `Doulor-mail`（公开仓库）的 `subhub/` 子目录里，工作区里一直是未跟踪状态，
但随时可能被 `git add -A` 带进公开仓库 —— `wrangler.toml` 里有 account_id / D1 id。

已迁到独立目录：`D:\build\GitLocal\subhub`（与 `Doulor-mail` 平级）。

同时做了这些事：

| 项 | 处理 |
|---|---|
| 目录 | `Doulor-mail/subhub` → `GitLocal/subhub`（36713 个文件一一对应，395.6 MB） |
| 文档 | `Doulor-mail/docs/*subhub*` 等 6 份迁入 `subhub/docs/`，并批量修正路径引用 |
| 凭据 | `admin-password.txt` / `ingest.secret` / `cloudflare.token` 在 `subhub/.secrets/` 自持一份，`.gitignore` 全忽略 |
| 脚本 | `collect.py` / `kr-sync.py` / `kr-agent.py` 复制到 `subhub/scripts/`（已确认不含硬编码口令） |
| 防护 | `Doulor-mail/.gitignore` 增加 `/subhub/`，实测 `git check-ignore` 命中 |
| 部署 | wrangler 从借 `Doulor-mail` 的 node_modules 改为 `worker/` 自带，版本锁定 4.152.0 |

**踩坑记录**：迁移后首次 `npx wrangler deploy` 报 `ETARGET No matching version found for miniflare@5.20261023.1-beta` ——
原因是站在 `subhub/` 根目录跑 npx，本地没有 wrangler，就去 registry 拉最新版。
解决：在 `worker/` 目录跑（那里有 `node_modules/wrangler`），并把 `package.json` 里的 `^4.0.0` 锁定为 `4.152.0`。
---

## 2026-10-28：修好 edgetunnel（Pages 项目 xray）

### 症状
`doulor.dpdns.org/sub?token=…` 导入 Clash 失败：
- clash 系 UA → `400 订阅转换后端异常：Bad Request`
- v2rayN / 无 UA → `500 error code: 1101`

换多少个订阅转换后端都没用（试了 5 个）。

### 定位过程
1. 排除了 Worker（该账号只有 tgproxy，是 Telegram 代理）
2. 发现是 **Cloudflare Pages 项目 `xray`**（`dash.cloudflare.com/<acct>/pages/view/xray`）
3. 配置存在 KV（namespace `deec1e1c…` 的 `config.json`），改 KV 即时生效
4. `wrangler pages deployment tail` 抓到真实异常：

```
InvalidCharacterError: btoa() can only operate on characters in the Latin1 (ISO/IEC 8859-1) range.
```

`btoa()` 不接受非 ASCII 字符。节点列表/节点名里有中文 → 编码时抛异常 → Worker 1101；
转换分支拿到的是空列表 → subconverter 回 `No nodes were found!` → 被转述成"订阅转换后端异常"。

### 修复
`_worker.js`（来自 `edgetunnel-main.zip`）三处 `btoa()` 改成 UTF-8 安全实现：

```js
// 原来
订阅内容 = btoa(订阅内容);
// 改成（分块 fromCharCode，避免大字符串爆栈）
订阅内容 = (function(s){try{const b=new TextEncoder().encode(s);let r='';const c=0x8000;
  for(let i=0;i<b.length;i+=c){r+=String.fromCharCode.apply(null,b.subarray(i,i+c));}
  return btoa(r);}catch(e){return s;}})(订阅内容);
```

另外两处 SOCKS5 `Proxy-Authorization` 的 `btoa(username:password)` 也一并加固。

修好的文件留在 `.secrets/edgetunnel-fix/_worker.js`。

### 部署

```powershell
$env:CLOUDFLARE_ACCOUNT_ID = '106bb1ee340c66f4690d67e73dcd2b78'
cd .secrets\edgetunnel-fix      # 内含 _worker.js + index.html
wrangler pages deploy . --project-name xray --branch main --commit-dirty=true
```

### 结果
- `doulor.dpdns.org/sub` → 200 · 238 KB clash YAML · **90 个节点**
- v2rayN UA → 200 · base64 节点列表
- 已作为订阅源接进 SubHub：**79 个节点**（去重后），独立分组 `edgetunnel 🚀`

### 注意
- 这是 Pages 项目，**改环境变量必须重新部署**才生效；改 KV 里的 config.json 则即时生效
- 以后如果要改 edgetunnel 配置，走 admin 面板（写 KV）最快
---

## 2026-10-28：失效节点自动清理 + 新节点自动加入

### 行为

| 情况 | 处理 |
|---|---|
| 上游出现**新节点** | 自动 INSERT 并加入节点库（原逻辑，`upsertSourceNodes`） |
| 节点**消失** | 先打 `missing_at` 标记，订阅输出里不出现（软删除） |
| 消失**超过 12 小时** | 自动物理删除（连带清理改名覆盖、分组成员引用） |
| 手动点「清理失效」 | 立刻删除当前所有 `missing_at` 节点，不等 12 小时 |

### 为什么不用「次数」而用「时间」

一开始想用「连续 3 次刷新都没出现才删」，但那要加一列 `miss_count`。
D1 迁移当时受权限所限跑不了，而 `missing_at` 本身已经记录了首次缺失时间，
用它算「消失了多久」等价且零迁移成本，所以改成：

```ts
// 消失超过 12 小时才硬删
await pruneMissingNodes(env.DB, sourceId, now() - 12 * 3600);
```

12 小时 ≈ 两次刷新（默认 360 分钟），足够过滤上游偶发抽风，
又不会让废节点在库里堆积太久。

### 接口

```
POST /api/sources/:id/prune   → { ok, removed }   // 立刻清理该源所有失效节点
```

### 面板

订阅源列表里，当某个源有失效节点时，操作列会多出一个「橡皮」按钮，
点击即清理；数量显示在"节点数"那一列的红色标记上。

### 实测

大姨子 / 小苏打 上游换了端口（`3.24.137.155:27212` → `:14166`），
旧 fingerprint 被标失效、新节点自动加入，手动清理后：

```
大姨子的诱惑  16 节点 · 失效 0
小苏打        4 节点 · 失效 0
Cloudflare   79 节点 · 失效 0
订阅输出      104 个节点
```
---

## 2026-10-28：资源占用优化（订阅/节点/流量三层缓存）

### 优化前的实测

`wrangler tail` 抓到订阅渲染 **34–46 ms CPU**、**230–410 ms** 总耗时，
每次要读 300 行左右的 D1（节点 + 分组 + 成员 + 设备 + 设置 + 源配额）。

### 做法：边缘缓存 + 版本号失效

用 **Cache API**（`caches.default`，不消耗 KV 额度）缓存成品响应：

```
订阅  /sub/:token        key 含 sub_ver + format + group，TTL 300s
节点  /api/nodes         key 含 sub_ver，TTL 300s
流量  /api/traffic       key 含「分钟时间桶」，TTL 60s
```

失效机制：`settings` 表里存一个 `sub_ver`，任何影响配置的写操作后自增。
缓存 key 里带它 → 版本一变 key 就变 → 天然失效，不用遍历删缓存，也不用等 TTL。
`refreshSource` 内部也补了一次 bump（cron 刷新不经过 fetch 拦截）。

### 优化后

| 路径 | 改前 CPU | 改后 CPU | 说明 |
|---|---|---|---|
| `/sub` clash | 45 ms | **2–7 ms** | miss 时 45ms，命中 1–7ms |
| `/sub` sing-box | 46 ms | **3 ms** | |
| `/sub` base64 | 34 ms | **1 ms** | |
| `/api/nodes` | 7 ms | **1–2 ms** | |
| `/api/traffic` | 1 ms（但读数万行） | **1 ms / 60s 内不再读表** | |

D1 行读：订阅一次 300 行 → 2 行（`client` + `sub_ver`），降 99%。

### 注意

- Cache API 是 **per-colo** 的：不同地区客户端各自 miss 一次，之后都命中。
- 响应头 `x-subhub-cache: hit|miss` 可直接观察命中情况。
- 缓存副本用 `cache-control: public, max-age=N`（Cache API 拒绝 no-store），
  返给客户端的仍是 `no-store`，避免客户端再存一份。
---

## 2026-10-28：客户面板（/me/<token>，token 即身份）

### 定位

给终端用户看自己的东西，不引入用户体系、不做 OIDC、不用密码。
**订阅 token 就是身份**：拿到链接就能进，没有链接就进不来。

### 路由

```
https://sub.doulor.cn/me/<token>      客户面板（SPA，走 assets 的 fallback）
https://sub.doulor.cn/sub/<token>     原来的订阅输出（客户端用）
```

管理端「设备」列表每行多一个「面板」按钮，点了复制 `/me/<token>`。

### 接口（都在 isAuthed 守卫之前，走 token 鉴权）

```
GET  /api/me/overview?token=   设备名、今日/30天流量、上次拉取、节点/分组数、是否有自建节点
GET  /api/me/traffic?token=&days=7   流量曲线 + 合计（只查自己绑定的 kr 账号）
GET  /api/me/nodes?token=      分组与节点「结构」，脱敏
POST /api/me/rotate            { token } → { token: 新的 }  用户自助重置
```

### 脱敏规则（重点）

`/api/me/nodes` **不返回** server / 端口 / uuid / 密码 / ws path / reality key。
只返回：分组名、分组类型、节点名、协议、数量。

节点名处理：
- 自建节点（manual）→ 原名（人起的名字有意义）
- 上游节点（source_node）→ 按组内顺序编号 `#01`、`#02`…
- 被管理端改过名的上游节点 → 原名（那是人起的）

原因：edgetunnel 那批优选节点的名字本身就是域名（`mfa.gov.ua`、`bestcf.030101.xyz`），
原样显示等于公开优选域名，所以统一编号。

### 自助重置

用户能自己在「订阅」页点「我要重置」→ 二次确认 → 旧 token 立刻失效（订阅 404 + 面板 404），
同时把浏览器地址 `location.replace` 到新 `/me/<new token>`，避免历史里留着旧链接。

### 实测

```
临时设备 → 面板可读 → 重置 → 旧 token 面板 false / 订阅 404
                              新 token 面板 true  / 订阅 200
脱敏检查：/api/me/nodes 响应里没有 server、uuid、password、域名、端口
无效 token：显示「订阅不存在或已停用」错误页，不泄露细节
```

### 安全

- `index.html` 加了 `<meta name="referrer" content="no-referrer">`，防止 token 经 Referer 外泄
- 面板能看到的和订阅链接能做的完全一致（订阅链接本身就含全部节点和凭据），没有扩大攻击面
- 链接泄露 → 用户自己重置，或管理端轮换
---

## 2026-10-28：统一登录入口（一个输入框，两种凭据）

### 之前的问题

```
/            → 管理员密码框（用户打开会懵）
/me/<token>  → 用户面板（只有拿到链接才进得去）
```

两个入口互相不知道对方存在。

### 现在

`/` 只有一个输入框，自动识别输入的内容：

| 输入 | 识别 | 结果 |
|---|---|---|
| `Hu182241764.` 之类 | 不是链接 | POST /api/login → 管理面板 |
| `https://sub.doulor.cn/sub/xxxx` | 含 `/sub/` | 验证 token → 跳 `/me/<token>` |
| `https://sub.doulor.cn/me/xxxx` | 含 `/me/` | 同上 |
| 裸 token（32+ 位） | 纯 base64url | 同上 |
| 无效链接 | 识别为链接但 token 无效 | 「这个订阅链接无效，或者已经被停用」 |
| 错口令 | — | 「口令不对」 |

输入框类型会跟着变：**输口令时遮蔽（password），粘链接时明文（text）**，
方便用户核对链接有没有粘全。按钮文案也跟着变：「进入小站」/「打开我的面板」。

### 顺手修的 bug

原来 `request()` 把**所有 401** 都当成会话失效：

```ts
if (response.status === 401) {
  window.dispatchEvent(new Event("subhub:unauthorized"));  // 会把人踢回登录页
  throw new ApiError(401, "登录状态已失效");
}
```

所以口令输错时显示的是「登录状态已失效」而不是「口令不对」。
现在登录接口的 401 单独放行，不再误判。