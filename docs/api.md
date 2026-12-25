# SubHub API 文档（给做前端的人/另一个 AI 用）

> 基地址：`https://sub.doulor.cn`
> 所有 `/api/*` 需要登录 cookie（`POST /api/login` 获取，HttpOnly + Secure）
> `/sub/:token` 是公开的订阅入口，用不可猜 token 鉴权，不要 cookie
> 所有响应都是 JSON（`content-type: application/json`），失败形如 `{ "ok": false, "error": "说明" }`
> 时间字段统一是**秒级 Unix 时间戳**（INTEGER），前端自行转相对时间
> 字节字段统一是**字节数**（不是 MB）

---

## 认证

### POST /api/login
```json
// 请求
{ "password": "面板口令" }
// 200
{ "ok": true }
// 401
{ "ok": false, "error": "口令不对" }
```
成功时 `Set-Cookie: subhub_session=<exp>.<hmac>; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800`

### POST /api/logout
清 cookie，返回 `{ ok: true }`

---

## 概览

### GET /api/overview
```json
{
  "ok": true,
  "totals": { "sources": 1, "nodes": 19, "missing": 0, "manualNodes": 3, "clients": 1, "groups": 1 },
  "byType": { "hysteria2": 17, "vless": 2 },
  "sources": [{
    "id": "uuid", "name": "大姨子的诱惑", "enabled": true,
    "lastStatus": "ok",              // ok | http_403 | fetch_error | parse_error | crypto_error
    "lastError": null,
    "lastFetchAt": 1793022043,
    "refreshMin": 360,
    "namePrefix": "大姨子-",
    "quotaTotal": 112742891520,      // 字节；null=上游没报
    "quotaUsed": 258349975,
    "expireAt": 0,                   // 0 = 永不过期
    "nodeCount": 16,
    "missingCount": 0
  }],
  "recentFetches": [{
    "ts": 1793022043, "clientId": "uuid|null", "clientName": "我的设备|（已删除）|null",
    "format": "clash", "country": "CN", "ua": "clash-verge/v2.0.3"
  }]
}
```
> `totals.nodes` 已包含手动节点；`byType` 也包含。

---

## 订阅源

### GET /api/sources
```json
{ "ok": true, "sources": [ /* 字段同 overview.sources，额外含 ua */ ] }
```

### POST /api/sources
```json
// 请求
{ "name": "来源名", "url": "https://…", "ua": "clash-verge/v2.0.3", "refreshMin": 360, "namePrefix": "前缀-" }
// 200（会立即拉取一次）
{ "ok": true, "id": "uuid", "diff": { "status": "ok", "added": 16, "removed": 0, "total": 16 } }
```
> **UA 很关键**：多数机场不带客户端 UA 直接 403。默认 `clash-verge/v2.0.3`。

### PATCH /api/sources/:id
```json
{ "name"?: "新名", "url"?: "新链接", "ua"?: "…", "enabled"?: 0|1, "refreshMin"?: 720, "namePrefix"?: "" }
```

### DELETE /api/sources/:id
删除源及其节点（连带覆盖规则）。

### POST /api/sources/:id/refresh
立即拉取，返回 `{ ok: true, diff: { status, added, removed, total } }`

---

## 节点

### GET /api/nodes
```json
{
  "ok": true,
  "nodes": [{
    "kind": "source_node|manual",
    "id": "uuid",
    "name": "大姨子-🇦🇺 悉尼-金碧辉煌",   // 生效名（已套前缀/覆盖/去重后缀）
    "rawName": "🇦🇺 悉尼-金碧辉煌",        // 原始名
    "type": "hysteria2|vless|vmess|trojan|ss|tuic",
    "server": "1.2.3.4", "port": 443,
    "sourceId": "uuid|null", "sourceName": "大姨子的诱惑|null",
    "missing": false,                    // true = 已从源里消失（可选择性隐藏）
    "overridden": false                  // 是否被覆盖规则改过
  }]
}
```
> 名字处理链：`原始名 → 加前缀（源级）→ 应用覆盖改名 → 同名加 (2)(3) → 跨源同 host 去重`。

### PATCH /api/nodes/:kind/:id   （kind = source_node | manual）
```json
{
  "nameOverride": "新名字 | null",
  "enabled": 1,            // 0 = 禁用该节点
  "sortWeight": -10,       // 越小越靠前
  "paramsPatch": "{\"port\":8443}"   // JSON 字符串，合并到节点参数
}
```

### DELETE /api/nodes/source_node/:id
清除该节点的覆盖规则（回到原始状态）。

### DELETE /api/nodes/manual/:id
删除手动节点本体。

### POST /api/nodes/manual
```json
{
  "name": "我的自建节点",
  "type": "hysteria2|vless|vmess|trojan|ss|tuic",
  "params": {
    "server": "xui.doulor.cn", "port": 443,
    "password": "…", "sni": "xui.doulor.cn",
    "up": "200 Mbps", "down": "500 Mbps"
  }
}
```
> `params` 直接就是 Clash 节点字段（见现有节点结构），`name/type` 会自动写入。

### PATCH /api/nodes/manual/:id
```json
{ "name"?: "…", "type"?: "…", "params"?: {...}, "enabled"?: 0|1, "sort"?: 0 }
```
`params` 会与现有参数**浅合并**。

---

## 分组

### GET /api/groups
```json
{
  "ok": true,
  "groups": [{
    "id": "uuid", "name": "Doulor帮你选好啦㊗️㊗️",
    "type": "select|url-test|fallback|load-balance",
    "params": { "interval": 300, "tolerance": 50, "url": "http://www.gstatic.com/generate_204" },
    "enabled": true, "sort": 0,
    "memberCount": 19,
    "members": [{ "kind": "manual|source_node|group|source", "id": "uuid", "name": "节点名/组名/源名" }]
  }]
}
```
> 成员顺序 = 优先级（fallback 从上往下试）。第一个启用且 sort 最小的分组是**默认分组**。

### POST /api/groups
```json
{ "name": "分组名", "type": "select", "params": { "interval": 300 } }
```

### PATCH /api/groups/:id
```json
{ "name"?: "…", "type"?: "url-test", "params"?: {...}, "enabled"?: 0|1, "sort"?: 0 }
```

### DELETE /api/groups/:id
删组；引用它的客户端会自动回落到默认分组。

### POST /api/groups/:id/members
```json
{ "members": [ { "kind": "source", "id": "<订阅源 id>" }, { "kind": "manual", "id": "uuid" }, { "kind": "source_node", "id": "uuid" } ] }
```
> **数组顺序即成员顺序**，会整体覆盖。`kind` 可为 `source_node` / `manual` / `group` / `source`，重复引用会被去重，未知 kind 会被丢弃。
> `kind: "source"` 是**附属来源**：渲染订阅时该源全部在场节点（未消失、未禁用）动态并入分组并与静态成员去重，上游换机的新节点自动进组；`memberCount` 按展开后的有效成员数计。面板里附属来源在分组设置弹窗中勾选，与静态成员编排分开保存、互不覆盖；展开的节点在左侧成员列表锁定展示、不能单独取消，保存编排不会把它们写成静态成员。

### GET /api/groups/:id/members
`{ ok: true, members: [{ kind, id, sort }] }`
---

## 客户端（设备）

### GET /api/clients
```json
{
  "ok": true,
  "clients": [{
    "id": "uuid", "name": "我的设备", "format": "clash",
    "groupId": "uuid|null", "groupName": "Doulor帮你选好啦㊗️㊗️|null",
    "createdAt": 1793000000, "revokedAt": null,
    "fetchCount": 4, "lastFetchAt": 1793022043    // 最近一次拉订阅的时间（活跃度）
  }]
}
```

### POST /api/clients
```json
{ "name": "我的 iPhone", "groupId": "uuid", "format": "clash|base64|singbox" }
```
```json
// 200 —— token 只在这里返回一次，之后库里只有 sha256
{ "ok": true, "id": "uuid", "token": "G4KR0dsh…", "url": "https://sub.doulor.cn/sub/G4KR0dsh…" }
```

### PATCH /api/clients/:id
```json
{ "name"?: "…", "format"?: "base64", "groupId"?: "uuid" }   // 普通改名/改分组
{ "action": "rotate" }    // 换 token → 返回 { ok, token, url }，旧链接立即失效
{ "action": "restore" }   // 解除封禁，并排队重新启用绑定的 kr 账号 → 返回 { ok, kr }
```

### DELETE /api/clients/:id
封禁（软删除，`revokedAt` 置值，记录保留）。封禁后 `/sub/<token>` 不再返回真实节点，而是下发**合法的空白配置**（clash 只剩直连组、sing-box 只剩 direct、base64 一个本机占位节点），客户端下次自动更新时把旧节点整份替换掉；返回 404 只会让客户端保留旧配置。绑定的 kr 账号同时排队停用（x-ui `enable=false` + hy2 移除用户，kr agent 约 1 分钟内执行；账号被别的未封禁设备共用时不动）。响应 `{ ok, kr: "none" | "shared" | "queued" }`。可用 `{"action":"restore"}` 解除，kr 账号按原 uuid 重新启用。

注意：空白配置清的是正常更新的客户端；提前抄走的机场节点凭据不受影响（所有用户共用同一套上游凭据），只能靠上游轮换凭据切断。

### DELETE /api/clients/:id?purge=1
永久删除设备记录（不可恢复），绑定的 kr 账号同样排队停用。记录删掉后 token 不再被认、订阅返回 404，空白配置也下发不了——想先清空对方客户端节点，应先封禁、等它更新过再删。该设备的拉取日志保留时间/UA/地区，但 `client_id` 置空、不再关联设备。

### GET /api/clients/:id/fetches
```json
{ "ok": true, "fetches": [ { "id": 12, "client_id": "uuid", "ts": 1793022043, "format": "clash", "ua": "…", "country": "CN" } ] }
```

---

## 订阅输出（公开，给客户端用）

```
GET /sub/:token
  ?format=clash | base64 | singbox      （默认取客户端配置）
  &group=<分组 uuid>                     （覆盖默认分组）
```

响应头：

```
content-type: text/yaml | text/plain | application/json
cache-control: no-store
etag: "<内容哈希>"                       // 支持 If-None-Match → 304
profile-title: base64:<base64>           // 中文设备名走 base64（HTTP 头只能 ASCII）
profile-update-interval: 6
subscription-userinfo: upload=0; download=<各源已用之和>; total=<各源配额之和>; expire=0
```

- 无效 token → **404**；已封禁设备的 token 返回 **200 空白配置**（见上），响应头带 `x-subhub-revoked: 1`、`profile-update-interval: 1`
- `base64` 格式**没有策略组概念**，只有节点列表（v2rayN/小火箭就是这个限制）
- `singbox` 会把 `load-balance` 降级成 `urltest`（sing-box 没这个类型）

---

## 预览（需登录）

### GET /api/preview?format=clash&group=<id>
```json
{ "ok": true, "format": "clash", "groupName": "Doulor帮你选好啦㊗️㊗️", "count": 19, "unsupported": [], "content": "mixed-port: 7890\n…" }
```
> 用来在面板里"预览生成结果"，不消耗 token、不写拉取日志。`unsupported` 列的是该格式导不出的协议类型。

---

## 流量（P2，韩国机上报）

### POST /api/ingest   —— HMAC 签名，不需要 cookie
```
Header: x-signature: base64url(HMAC-SHA256(INGEST_SECRET, rawBody))
Body:   {"ts": 1793022043, "rows": [{"account":"doulor-kr","proto":"vless","up":123,"down":456}]}
```
- 时间戳与服务器差 > 600 秒拒绝
- 同一 `(ts, account, proto)` 重复上报会覆盖（幂等）
- 密钥：Worker secret `INGEST_SECRET`（未设置时回落到 `COOKIE_SECRET`）

### GET /api/traffic?days=7
```json
{
  "ok": true, "days": 7,
  "accounts": [ { "account": "doulor-kr", "proto": "vless", "up": 1048576, "down": 20971520 } ],
  "series":   [ { "ts": 1793022000, "up": 1572864, "down": 31457280 } ]
}
```
> `accounts` 是区间内合计（按账号+协议），`series` 是按时间点汇总（画折线用）。

---

## 前端对接注意事项（踩过的坑）

1. **token 只能拿到一次** —— `POST /api/clients` 或 `action: rotate` 的响应里才有明文；列表接口永远拿不到，所以必须当场展示 + 复制。
2. **节点名字里可能带 4 字节 emoji**（🏖 ㊗️）—— JSON 一律 UTF-8，别用 `latin1` 解析；HTTP 头里只能用 base64（`profile-title` 已经这么处理）。
3. **同名节点会被自动加 `(2)`** —— 这是 mihomo 的硬要求，前端别当成 bug。
4. **`missing: true` 的节点**默认不出现在订阅里，但列表接口会返回（`includeMissing`），适合做"该源已下架 N 个节点"的提示。
5. **概览里的 quota 是上游报的套餐量**，不是我们统计的实际用量；两者口径不同，UI 文案要写清。
6. **改任何节点/分组后订阅内容立即变化**（无缓存），客户端需要自己"更新订阅"。
7. 所有时间戳是**秒**，不是毫秒。
---

## 附：分组嵌套（v2 能力）

成员除了节点，还可以是**另一个分组**：

```json
POST /api/groups/<父组 id>/members
{ "members": [ { "kind": "group", "id": "<子组 id>" }, { "kind": "manual", "id": "<节点 id>" } ] }
```

- Clash：父组 `proxies` 里出现子组名，mihomo 原生支持嵌套
- sing-box：父 outbound 的 `outbounds` 里出现子组 tag
- 指回自己的成员会被忽略（防环）
- `GET /api/groups` 的 `members[].kind` 可能是 `group` 或 `source`（附属来源），`name` 会自动解析成组名/源名

典型用法：`🛟 兜底(fallback)` = [`⚡ 自动(url-test)`, `🏠 家宽固定节点`]
---

## 源级命名模板（2026-10-26 新增）

`POST /api/sources` 与 `PATCH /api/sources/:id` 新增字段 `renameTemplate`（字符串，空表示不启用）。

可用变量：

| 变量 | 含义 |
|---|---|
| `{prefix}` | 该源的「节点名前缀」 |
| `{name}` | 节点原始名 |
| `{index}` | 该源内序号（从 1 开始） |
| `{index0}` | 两位补零序号（01、02…） |
| `{type}` | 协议（hysteria2 / vless …） |

示例：

```
{prefix}{index0}        → 苏打水-01
{prefix}{index}         → 苏打水-1
{index0} {name}         → 01 🇯🇵 东京-石径斜阳
{type}-{index0}         → hysteria2-01
```

规则细节：

- 序号的排序键是**该源内节点原始名**（`localeCompare` + 数字感知），多次刷新不会漂移
- 优先级：**单节点手动改名（override） > 命名模板 > 前缀+原名**
- 模板只影响显示名，不改上游数据；所有客户端、所有格式共用同一份渲染结果
- 因为 override 优先，若某节点名字没跟着模板变，说明它被单独改过名，清掉覆盖即可
---

## 全局设置：订阅标题（2026-10-27 新增）

订阅标题是客户端**导入后显示的那一条订阅名称**，来自订阅响应的 `profile-title` 头，与节点名无关。

### GET /api/settings
```json
{ "ok": true, "profileTitle": "Doulor 的节点小站" }
```

### PUT /api/settings
```json
{ "profileTitle": "Doulor 的节点小站" }
```
- 上限 80 字符，传空字符串表示不启用
- 未配置时回退为**设备名**（旧行为）
- 所有设备、所有格式共用同一个标题

### 响应头行为
```
profile-title: base64:RG91bG9yIOeahOiKgueCueWwj+ermQ==
```
HTTP 头只能是 ASCII，中文/emoji 用 `base64:` 前缀（mihomo 约定），客户端会自行解码。

> 注意：多数客户端只在**首次导入**时读取 `profile-title`，已导入的订阅可能仍显示旧标题，需要重新导入或刷新订阅。
### 订阅命名的三个信号（2026-10-27）

不同客户端给订阅起名的方式不一样，所以响应里同时给了三份信息：

```
GET /sub/<token>/<URL编码的标题>.yaml      ← ① 链接尾段（客户端最常用）
Content-Disposition: attachment;
  filename="subhub";
  filename*=UTF-8''%E5%96%9C...            ← ② 标准文件名（支持 RFC 5987 的客户端）
profile-title: base64:5Zac5b+n...          ← ③ mihomo 约定头
```

优先级（各客户端自行决定）：

| 客户端行为 | 实际显示 |
|---|---|
| 取 URL 最后一段并 decode | 标题（中文正常） |
| 读 `filename*=UTF-8''` | 标题（中文正常） |
| 只读 `profile-title` | 标题（base64 自动解码） |
| 都不支持 | `filename` 的 ASCII 回退 `subhub` |

- 尾段只是命名用途，`/sub/<token>/任意名字` 都能拉到同一份订阅，鉴权只看第一段
- 旧链接（`/sub/<token>`）依然可用，只是尾段没有可读名
- 面板创建/轮换设备时返回的链接**已自动带尾段**（标题 + `.yaml`）
### 修正：profile-title 必须发原始 UTF-8（2026-10-27）

对照 kr 上 3x-ui + Caddy 的做法（`/etc/caddy/Caddyfile`）：

```
header Profile-Title "🏖Doulor的小小订阅ε٩(๑> ₃ <)۶з"
header Content-Disposition `attachment; filename=xiyoubanbaikai.xml; filename*=UTF-8''...`
```

它的 `Profile-Title` 是**明文中文**，客户端导入后直接显示中文。

之前 SubHub 发的是 `base64:<...>`（mihomo 分支对非 ASCII 头的约定写法），**Clash Verge 不认**，
于是退回用 URL 尾段（token）命名，表现就是"导入名字还是字母"。

修复方式（一行）：

```ts
"profile-title": title,   // 直接把中文交给运行时，Workers 会编码成 UTF-8 字节发出去
```

实测响应原始字节：

```
profile-title: 喜忧半半开🏖️
  → b'\xe5\x96\x9c\xe5\xbf\xa7\xe5\x8d\x8a\xe5\x8d\x8a\xe5\xbc\x80\xf0\x9f\x8f\x96\xef\xb8\x8f'
```

与 Caddy 的输出一致。同时：

- 订阅链接恢复为简洁形式 `/sub/<token>`，不再拼接 URL 编码的中文尾段
- `Content-Disposition` 的 `filename*` 仍保留，作为第二命名信号
- 复现要点：自定义头部值含中文时**不要**做 base64 或 latin1 转码，直接传字符串
---

## 订阅链接可随时复制（2026-10-27）

### 做法
token 用 `CRYPTO_KEY` 加密后存进 `clients.token_enc`，数据库里不落明文；
面板点「复制链接」时由接口解密返回。签名校验仍用 `token_hash`，两套并存。

```
创建 / 轮换 → token_enc = encryptText(token, CRYPTO_KEY)
GET  /api/clients/:id/link → 解密 → { url }
POST /api/clients/:id/link → 老设备补录：校验 sha256(token) === token_hash 后加密存入
```

### 旧设备
迁移前创建的设备 `token_enc` 为空，点「复制链接」会提示
「这台设备创建于旧版本，轮换一次即可启用链接复制」。
若手上还有明文链接，可用 POST 补录（不轮换、旧链接不失效）：

```bash
curl -b cookie.txt -X POST https://sub.doulor.cn/api/clients/<id>/link \
  -H 'content-type: application/json' -d '{"token":"<明文>"}'
```

### 站内点击火花
`ClickSpark`（ReactBits）从登录页扩展到整个站内：`App.tsx` 用
`<ClickSpark sparkColor="#df8a6f" ...>` 包住 `<Shell>`，与登录页参数一致。