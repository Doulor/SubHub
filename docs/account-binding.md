# 路线 A：设备 ↔ kr 节点账号绑定（按人统计流量）

## 问题

SubHub 下发的 3 个自建节点，凭据固定是 `doulor-kr` 的（uuid `83f80199…`、hy2 密码）。
**所有拿到订阅的人都在用同一个 x-ui 账号**，所以流量全记在 `doulor-kr` 名下，
无法按人统计、也无法按人限速/停用。

## 方案

把这 3 个节点拆成「模板 + 运行时注入凭据」：

```
kr_templates（不含凭据）
  kr-hy2 / kr-vless-443 / kr-vless-8080
        │
        ├── 设备绑定了 kr 账号 → 用该账号的 uuid / hy2 密码渲染
        └── 设备未绑定        → 沿用公共占位节点（旧行为，可回退）
```

节点 `id` 复用原公共占位行的 id，**分组成员引用不会失效**。

## 数据模型（迁移 0004）

| 表/字段 | 作用 |
|---|---|
| `kr_templates(id, name, type, port, params_json)` | 3 个节点模板，只有服务器/端口/ws 等参数 |
| `kr_accounts(email, uuid, hy2_password, synced_at)` | 由 kr 推送的账号凭据 |
| `clients.kr_email` | 设备绑定的账号 |
| `manual_nodes.kr_template_id` | 标记哪 3 行是公共占位节点 |

## 凭据算法（与 gen.py 完全一致）

```python
hy2pass(secret, email) = "h" + sha256("hy2:" + email + ":" + secret).hexdigest()[:14]
```

- hy2 用 userpass 认证，节点 `password` 必须是 `用户名:口令`
- vless 直接用 x-ui client 的 uuid

## 同步

kr 上 `/opt/traffic-collect/kr-sync.py`，cron 每 30 分钟：

```
读 x-ui inbounds.settings.clients → email + uuid
算 hy2 密码（复用 gen.py 的 secret）
POST /api/kr-sync（HMAC，密钥同 ingest）
```

SubHub 侧 `POST /api/kr-sync` upsert 到 `kr_accounts`；`GET /api/kr-accounts` 给面板用。

## 面板操作

**随身入口 → 设备卡片 → 编辑 → 节点账号**

- 选一个 x-ui 账号 → 该设备订阅里的韩国节点用这个账号的凭据
- 不选 → 共用默认（doulor-kr），流量仍无法区分

**流量 → 设备流量簿**：按 `kr_accounts.email ↔ clients.kr_email` 把账号流量归到设备；
未绑定的账号汇总为「未绑定设备」。

## 实测（2026-10-27 01:05）

| 设备绑定 | 订阅里的 uuid |
|---|---|
| `doulor-kr` | `83f80199-db43-47cd-91af-39e5f31bac85` |
| `lxy` | `7244454f-b4ec-4d52-a2a6-a499579046ee` |

设备流量簿（近 7 天）：

```
Doulor（已绑定 doulor-kr）      21.7 MB   ← hysteria2 / vless / xray 三个来源合并
未绑定设备（lzy / panda …）      65.6 MB
```

## 注意事项

1. **绑定后节点名会变**：`ε٩(๑> ₃ <)۶з 🏖` → `🇰🇷 韩国 · HY2`。客户端需重新拉订阅。
2. 未绑定的设备行为完全不变（回退到公共占位节点）。
3. 账号被多个设备共用时，流量无法拆分——绑定关系必须一对一。
4. hy2 重启 / x-ui 重置流量仍会丢那一小段（与采集器无关，见 traffic-collector.md）。
5. 新增 x-ui 账号后，等 kr-sync 跑一轮（或手动 `python3 /opt/traffic-collect/kr-sync.py`）才能在面板选到。

---

## 面板新建节点账号（2026-10-27 起，自动化）

以前只能在 3x-ui 里手工建号，再回面板绑定。现在面板可以直接发起：

```
面板「新建节点账号」→ POST /api/kr-accounts
        → 写入 kr_tasks（status=pending）
        → kr agent（cron 每分钟）拉取
        → 调 3x-ui API addClient（不重启 x-ui）
        → 往 hy2 config.yaml 加 userpass 用户 + 重启容器（1–2 秒）
        → 回写 uuid + hy2 密码 → SubHub 直接入库并出现在账号列表
```

### 涉及的文件

| 位置 | 作用 |
|---|---|
| `kr_tasks` 表（迁移 0006） | 任务队列：action / email / status / result |
| `POST /api/kr-accounts` | 面板发起，去重（同名账号、重名待办都会拒绝） |
| `GET /api/kr-tasks` | agent 拉待办（`x-kr-key` 共享密钥） |
| `POST /api/kr-tasks/:id/result` | agent 回写结果，成功则 upsert `kr_accounts` |
| `/opt/traffic-collect/kr-agent.py` | kr 侧执行器，cron 每分钟 |
| `/opt/kr-agent.conf` | x-ui 面板密码（chmod 600），不进仓库 |

### 账号名规则
字母、数字、下划线、中文、`.`、`@`、`-`，1–40 字符；不能与现有账号重名。

### 实测（01:14）
新建 `verify-agent` → x-ui 出现 client（uuid `194417b3…`）、hy2 出现 userpass 用户（`h8a0724e2b4ba43`）、
SubHub 账号列表可绑定；随后已完整清理（三处都删净）。

### 已知代价
新建账号会重启 hy2 容器一次（约 1–2 秒断线），因为 hysteria2 不支持热重载配置。
3x-ui 侧走 API，不会重启、不会断线。

---

## 轮换按钮已移除（2026-10-27）

订阅链接改为加密存储、随时可复制之后，「轮换」只剩「让旧链接失效」这一个用途，
面板上已删除该按钮及相关确认分支。

- 链接泄露时的处理方式：**封禁**（可恢复，订阅改下发空白配置、绑定的 kr 账号停用，恢复时按原 uuid 重新启用）或**永久删除设备**（不可恢复，kr 账号同样停用，但记录删掉后空白配置下发不了）
- 后端 `PATCH /api/clients/:id {action:"rotate"}` 仍保留，需要时可用 API 调用
### 修正：模板节点必须沿用用户自定义的节点名（2026-10-27）

初次实现路线 A 时，`kr_templates.name` 被我写成了通用名（`🇰🇷 韩国 · HY2 / 443 / 8080`），
结果绑定账号的设备，订阅里三个自建节点的名字全被顶掉了。

正确行为：**节点名属于"公共占位行"（manual_nodes.name），模板不参与命名。**

```ts
const placeholderRow = manual.find((row) => row.kr_template_id === t.id);
const placeholderOv  = placeholderRow ? ov.get(`manual:${placeholderRow.id}`) : null;
const displayName    = placeholderOv?.name_override || placeholderRow?.name || t.name;
```

实测联动：

| 操作 | 订阅里的名字 |
|---|---|
| 改动前 | `ε٩(๑> ₃ <)۶з 🏖` |
| 把 manual_nodes.name 改成 `…测试改名` | `ε٩(๑> ₃ <)۶з 🏖 测试改名` |
| 还原 | `ε٩(๑> ₃ <)۶з 🏖` |

所以：**在线路档案里改手动节点的名字，所有绑定该节点模板的设备订阅会立刻跟着变**。
改法：线路档案 → 找到该节点 → 编辑 → 名称 → 保存。