# SubHub 流量采集：原理、准确性、已知误差

采集器在 **kr** 上：`/opt/traffic-collect/collect.py`，cron 每 5 分钟跑一次：

```cron
*/5 * * * * nice -n 19 ionice -c3 /usr/bin/python3 /opt/traffic-collect/collect.py
```

## 1. 数据从哪来（v3，2026-10-27 起）

kr 上已有 `xray-traffic.service`（8098 看板）在采集，它每 60 秒把
**增量**写进 `/opt/xray-traffic/traffic.db` 的 `samples(ts, source, email, up, down)`：

- `source='xray'` → 来自 `xray api statsquery`（内核计数，按账号）
- `source='hy2'`  → 来自 hysteria2 `GET /traffic?clear=1`（读后清零）

SubHub 采集器只做三件事：

```
读 samples WHERE ts > 水位线
  → 按 (source, email) 聚合成增量
  → POST /api/ingest（HMAC 签名）
  → 上报成功才推进水位线
```

`state.json` 里只存一个 `last_ts` 水位线。

## 2. 为什么不再自己读 hy2 计数器

早期版本（v2）直接读 hy2 的 `?clear=0` 累计值做差，结果**严重少记**：

- 8098 看板每 60 秒用 `?clear=1` 读一次并清零
- 采集器 5 分钟后读到的累计值已被清零，差值变负 → 钳到 0 → 整段丢失
- 实测同一 15 分钟窗口，SubHub 只记到 34 MB 中的 10 MB（**-61%**）

v3 改为复用看板已经算好的增量：**同一计数器只允许一个消费者**。

## 3. 准确性实测（2026-10-27 00:35）

暂停 cron → 对齐水位线 → 等 140 秒 → 单次采集 → 对比同一区间：

| 账号 | 协议 | 期望（samples） | SubHub 收到 |
|---|---|---|---|
| doulor-kr | hysteria2 | up 498,511 / down 316,730 | — |
| doulor-kr | xray | up 344 / down 508 | — |
| lxy | xray | up 30,015 / down 17,864 | — |
| **合计** | | **863,972 字节** | **863,972 字节** |

**差额 0 字节（0.00%）**。

## 4. 方向语义（官方口径）

hysteria2 文档 *Traffic Stats API* 明确：

> `tx` — upload from the client's perspective  
> `rx` — download from the client's perspective

所以映射是 `up = tx`、`down = rx`。x-ui 的 `client_traffics.up/down` 同样是用户视角上传/下载。

## 5. 已修的三个误差源

| 问题 | 修复 |
|---|---|
| 与看板抢 hy2 计数器 → 少记 61% | 改为读 `samples` 增量，不再自己清零/做差 |
| `proto` 硬编码 `vless` | 取 `inbounds.protocol`，多 inbound 时也准确 |
| 上报失败仍推进基线 → 永久丢一段 | 先上报成功再写水位线，失败下轮自动补 |

## 6. 仍然存在的误差（无法完全消除）

1. **粒度**：采集器 5 分钟一次，趋势图按 5 分钟聚合；看板是 60 秒。想更细可改 cron 为 `* * * * *`。
2. **依赖看板服务**：`xray-traffic.service` 停了就没有增量样本；采集器会回退直接读 x-ui（只覆盖 xray 账号，hy2 缺）。
3. **计数器重置**：x-ui 面板"重置流量"、hy2 容器重启，会让看板那一段增量失真（看板按"归零"处理，会漏掉重置前未采到的部分）。
4. **同账号多协议**：`doulor-kr` 同时走 xray 和 hy2 时记为两行（`xray:doulor-kr` 与 `hysteria2:doulor-kr`），汇总相加正确，但单看一行只是一部分。
5. **口径差异**：面板里的「套餐配额」来自订阅上游自报（`subscription-userinfo`），与本采集器的实际用量是两套口径，不能相互校验。

## 7. 排障

```bash
# 最近采集日志
tail -20 /var/log/traffic-collect.log

# 当前水位线
python3 -c "import json;print(json.load(open('/opt/traffic-collect/state.json')))"

# 看板样本最新时间
sqlite3 "file:/opt/xray-traffic/traffic.db?mode=ro" \
  "select datetime(max(ts),'unixepoch','+8 hours') from samples"

# 手动跑一次
nice -n 19 ionice -c3 python3 /opt/traffic-collect/collect.py
```

---

## 按用户查看流量（2026-10-27）

流量页顶部新增账号下拉，可直接看某一个用户的曲线与总量。

```
GET /api/traffic?days=7&account=lxy
  → series 只含该账号的采集点（xray + hy2 按 ts 合并）
  → accounts 仍返回全量，供「设备流量簿」排序
```

前端表现：
- 下拉选项 = `设备名（账号名）`，映射来自 `kr_accounts ↔ clients.kr_email`
- 选中后：KPI 改为「该用户流量 / 下载 / 上传 / 采集点」，图表标题变成「<设备名> · 近 N 天流量趋势」
- 「设备流量簿」每一行可直接点击，等于快速切换该用户；再点一次取消筛选

实测（近 7 天，2026-10-27 01:40）：

| 范围 | 采集点 | 合计 |
|---|---|---|
| 全部 | 46 | 208 MB |
| doulor-kr | 45 | 48.7 MB |
| panda | 24 | 28.5 MB |
| lxy | 6 | 14.2 MB |

> 采集点数量差异 = 该账号实际有流量的采样次数；没有流量时采集器不上报，所以点数少不代表丢数据。
---

## 假尖峰修复（2026-12-23）

症状：流量曲线平时压成直线、偶尔一根单点大尖峰（如安付通
2026-12-22 03:50 单点 10.59GB），总量虚高。

根因三层：

1. **回退重复计数**：采集器在「5 分钟内没有新样本」时也触发
   x-ui 回退，用累计值减上次回退时的快照。快照只在回退时更新，
   差分覆盖一整天，而这段流量已由 samples 路径报过——重复计数，
   且全堆在一个点上。历史 `proto='vless'` 行（v3 上线后）即此
   产物，2026-12-23 已清理 575 行 / 128.19GB（备份在 VM
   `~/workspace/subhub-traffic-cleanup/`）。
2. **积压堆点**：采集器把水位线后的样本聚合成一个点上报，
   停机几小时的流量全堆在恢复那一刻。
3. **画法失真**：前端画 5 分钟原始点、横轴按点序号等距、
   纵轴被单个尖峰撑满，日常几十 MB 压成直线。

修复：

- 采集器严格区分「看板库不可用」（才回退）与「无新样本」
  （什么都不报）；x-ui 快照每轮刷新，回退基线最多旧 5 分钟；
  回退 proto 标签统一为 `xray`；样本按真实时间分 5 分钟桶、
  行带 ts 上报（ingest 允许行级 ts 回溯 30 天）。
- 后端 `/api/traffic` 按跨度聚合：≤2 天 5 分钟、≤14 天 1 小时、
  ≤45 天 6 小时、更长 1 天，响应带 `bucketSec`。
- 前端横轴按真实时间等比、采集缺口断线、纵轴带刻度、
  悬停显示每桶流量与折合平均 Mbps。
