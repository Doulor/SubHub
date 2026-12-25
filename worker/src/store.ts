/**
 * D1 数据访问层。所有 SQL 集中在这里，别的模块只管调函数。
 *
 * 约定：
 *  - 时间统一用「秒级 Unix 时间戳」（INTEGER），比对方便
 *  - 敏感字段（源 URL）存加密串，加解密在调用方用 crypto.ts 做
 */
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** 面板登录口令（wrangler secret put ADMIN_PASSWORD） */
  ADMIN_PASSWORD: string;
  /** AES-GCM 密钥，base64url 32 字节（wrangler secret put CRYPTO_KEY） */
  CRYPTO_KEY: string;
  /** cookie 签名密钥（wrangler secret put COOKIE_SECRET） */
  COOKIE_SECRET: string;
  DEFAULT_FORMAT?: string;
  /** 可选：采集上报的 HMAC 密钥，缺省用 COOKIE_SECRET */
  INGEST_SECRET?: string;
}

export const now = (): number => Math.floor(Date.now() / 1000);

export interface SourceRow {
  id: string;
  name: string;
  url_enc: string;
  ua: string | null;
  enabled: number;
  refresh_min: number;
  name_prefix: string | null;
  /** 命名模板：空=沿用"前缀+原名"；非空=按模板生成，支持 {prefix} {name} {index} {index0} {type} */
  rename_template: string | null;
  last_fetch_at: number | null;
  last_status: string | null;
  last_error: string | null;
  quota_total: number | null;
  quota_used: number | null;
  expire_at: number | null;
  created_at: number;
}

export interface NodeRow {
  id: string;
  source_id: string;
  fingerprint: string;
  name_raw: string;
  type: string;
  params_json: string;
  first_seen_at: number;
  last_seen_at: number;
  missing_at: number | null;
}

export interface ManualRow {
  id: string;
  name: string;
  type: string;
  params_json: string;
  enabled: number;
  sort: number;
  created_at: number;
  /** 非空表示这是 kr 自建节点的"公共占位行"，绑定账号的设备会用模板+自己凭据替换它 */
  kr_template_id: string | null;
}

export interface GroupRow {
  id: string;
  name: string;
  type: string;
  params_json: string | null;
  enabled: number;
  sort: number;
  created_at: number;
}

export interface ClientRow {
  id: string;
  name: string;
  token_hash: string;
  group_id: string | null;
  format: string;
  kr_email: string | null;
  /** CRYPTO_KEY 加密后的 token；老数据为空，需要轮换一次 */
  token_enc: string | null;
  note: string | null;
  created_at: number;
  revoked_at: number | null;
}

/* ---------- sources ---------- */

export async function listSources(db: D1Database): Promise<SourceRow[]> {
  const { results } = await db.prepare("SELECT * FROM sources ORDER BY created_at").all<SourceRow>();
  return results;
}

export async function getSource(db: D1Database, id: string): Promise<SourceRow | null> {
  return db.prepare("SELECT * FROM sources WHERE id = ?").bind(id).first<SourceRow>();
}

export async function insertSource(
  db: D1Database,
  row: Pick<SourceRow, "id" | "name" | "url_enc" | "ua" | "refresh_min" | "name_prefix" | "rename_template">,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO sources (id, name, url_enc, ua, refresh_min, name_prefix, rename_template, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(row.id, row.name, row.url_enc, row.ua, row.refresh_min, row.name_prefix, row.rename_template, now())
    .run();
}

export async function patchSource(db: D1Database, id: string, patch: Record<string, unknown>): Promise<void> {
  const allowed = ["name", "url_enc", "ua", "enabled", "refresh_min", "name_prefix", "rename_template"];
  const keys = Object.keys(patch).filter((k) => allowed.includes(k));
  if (!keys.length) return;
  const sets = keys.map((k) => `${k} = ?`).join(", ");
  await db
    .prepare(`UPDATE sources SET ${sets} WHERE id = ?`)
    .bind(...keys.map((k) => patch[k] as never), id)
    .run();
}

export async function markSourceFetched(
  db: D1Database,
  id: string,
  r: { status: string; error?: string | null; quotaTotal?: number | null; quotaUsed?: number | null; expireAt?: number | null },
): Promise<void> {
  await db
    .prepare(
      `UPDATE sources SET last_fetch_at = ?, last_status = ?, last_error = ?,
        quota_total = COALESCE(?, quota_total), quota_used = COALESCE(?, quota_used),
        expire_at = COALESCE(?, expire_at) WHERE id = ?`,
    )
    .bind(now(), r.status, r.error ?? null, r.quotaTotal ?? null, r.quotaUsed ?? null, r.expireAt ?? null, id)
    .run();
}

export async function deleteSource(db: D1Database, id: string): Promise<void> {
  // 附属来源引用一并清掉，避免分组里留下指向已删源的失效成员。
  await db.prepare("DELETE FROM group_members WHERE ref_kind = 'source' AND ref_id = ?").bind(id).run();
  await db.prepare("DELETE FROM source_nodes WHERE source_id = ?").bind(id).run();
  await db.prepare("DELETE FROM sources WHERE id = ?").bind(id).run();
}

/* ---------- 节点 ---------- */

/**
 * 写入一次抓取到的节点。
 *
 * 关键：节点 id 形如 `源ID:指纹`，而指纹包含端口和凭据。上游只要换个端口，
 * 指纹就会变，旧行被标记失效、12 小时后删掉，连带把分组成员引用一起清空
 * —— 表现就是「某个分组突然变成 0 成员」。
 *
 * 所以这里对「同名 + 同服务器」的节点做认领：参数变了就更新原来那一行，
 * id 保持不变，分组引用和改名覆盖都不会断。
 */
export async function upsertSourceNodes(
  db: D1Database,
  sourceId: string,
  nodes: { fingerprint: string; name: string; type: string; paramsJson: string }[],
): Promise<{ inserted: number; updated: number; reused: number }> {
  const ts = now();
  const existing = await db
    .prepare("SELECT id, fingerprint, name_raw, params_json FROM source_nodes WHERE source_id = ?")
    .bind(sourceId)
    .all<{ id: string; fingerprint: string; name_raw: string; params_json: string }>();

  const serverOf = (paramsJson: string): string => {
    try {
      return String((JSON.parse(paramsJson) as Record<string, unknown>).server ?? "").trim();
    } catch {
      return "";
    }
  };

  const byFingerprint = new Map(existing.results.map((row) => [row.fingerprint, row]));
  // 「同名 + 同服务器」视为同一节点：这类候选用来在端口/凭据变化时复用旧 id。
  const byNameServer = new Map<string, typeof existing.results>();
  for (const row of existing.results) {
    const key = `${row.name_raw}|${serverOf(row.params_json)}`;
    const bucket = byNameServer.get(key) ?? [];
    bucket.push(row);
    byNameServer.set(key, bucket);
  }

  const claimed = new Set<string>();
  const stmts: D1PreparedStatement[] = [];
  let inserted = 0;
  let updated = 0;
  let reused = 0;

  for (const n of nodes) {
    const direct = byFingerprint.get(n.fingerprint);
    if (direct) {
      claimed.add(direct.id);
      updated += 1;
      stmts.push(
        db
          .prepare(
            `UPDATE source_nodes SET name_raw = ?, type = ?, params_json = ?, last_seen_at = ?, missing_at = NULL
             WHERE id = ?`,
          )
          .bind(n.name, n.type, n.paramsJson, ts, direct.id),
      );
      continue;
    }

    const sameName = (byNameServer.get(`${n.name}|${serverOf(n.paramsJson)}`) ?? []).find((row) => !claimed.has(row.id));
    if (sameName) {
      claimed.add(sameName.id);
      reused += 1;
      // 指纹在库里保证唯一（上面 byFingerprint 没命中，说明不会撞），可以安全改写。
      stmts.push(
        db
          .prepare(
            `UPDATE source_nodes SET fingerprint = ?, name_raw = ?, type = ?, params_json = ?, last_seen_at = ?, missing_at = NULL
             WHERE id = ?`,
          )
          .bind(n.fingerprint, n.name, n.type, n.paramsJson, ts, sameName.id),
      );
      continue;
    }

    claimed.add(`${sourceId}:${n.fingerprint}`);
    inserted += 1;
    stmts.push(
      db
        .prepare(
          `INSERT INTO source_nodes (id, source_id, fingerprint, name_raw, type, params_json, first_seen_at, last_seen_at, missing_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        )
        .bind(`${sourceId}:${n.fingerprint}`, sourceId, n.fingerprint, n.name, n.type, n.paramsJson, ts, ts),
    );
  }

  if (stmts.length) await db.batch(stmts);
  // 本次没出现：打缺失标记（保留首次缺失时间，用于判断多久后才真删）
  await db
    .prepare("UPDATE source_nodes SET missing_at = COALESCE(missing_at, ?) WHERE source_id = ? AND last_seen_at < ?")
    .bind(ts, sourceId, ts)
    .run();
  return { inserted, updated, reused };
}

/**
 * 物理删除"确认失效"的节点。
 * miss_count 达到阈值才删，避免上游偶发抽风（返回空/部分）把节点清空。
 * 删除时级联清掉改名覆盖和分组成员引用，避免留下失效引用。
 */
export async function pruneMissingNodes(db: D1Database, sourceId: string, missingBefore: number): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT id FROM source_nodes
       WHERE source_id = ? AND missing_at IS NOT NULL AND missing_at < ?`,
    )
    .bind(sourceId, missingBefore)
    .all<{ id: string }>();
  const ids = results.map((row) => row.id);
  if (!ids.length) return [];
  const stmts = ids.flatMap((id) => [
    db.prepare("DELETE FROM overrides WHERE ref_kind = 'source_node' AND ref_id = ?").bind(id),
    db.prepare("DELETE FROM group_members WHERE ref_kind = 'source_node' AND ref_id = ?").bind(id),
    db.prepare("DELETE FROM source_nodes WHERE id = ?").bind(id),
  ]);
  await db.batch(stmts);
  return ids;
}

/** 手动清理：不管次数，把当前所有缺失节点立刻删掉 */
export async function pruneAllMissingNodes(db: D1Database, sourceId: string): Promise<number> {
  const { results } = await db
    .prepare("SELECT id FROM source_nodes WHERE source_id = ? AND missing_at IS NOT NULL")
    .bind(sourceId)
    .all<{ id: string }>();
  const ids = results.map((row) => row.id);
  if (!ids.length) return 0;
  const stmts = ids.flatMap((id) => [
    db.prepare("DELETE FROM overrides WHERE ref_kind = 'source_node' AND ref_id = ?").bind(id),
    db.prepare("DELETE FROM group_members WHERE ref_kind = 'source_node' AND ref_id = ?").bind(id),
    db.prepare("DELETE FROM source_nodes WHERE id = ?").bind(id),
  ]);
  await db.batch(stmts);
  return ids.length;
}

export async function listSourceNodes(db: D1Database, sourceId: string): Promise<NodeRow[]> {
  const { results } = await db
    .prepare("SELECT * FROM source_nodes WHERE source_id = ? ORDER BY last_seen_at")
    .bind(sourceId)
    .all<NodeRow>();
  return results;
}

export async function listAllSourceNodes(db: D1Database): Promise<NodeRow[]> {
  const { results } = await db.prepare("SELECT * FROM source_nodes ORDER BY source_id, name_raw").all<NodeRow>();
  return results;
}

export async function listManualNodes(db: D1Database): Promise<ManualRow[]> {
  const { results } = await db.prepare("SELECT * FROM manual_nodes ORDER BY sort, name").all<ManualRow>();
  return results;
}

export async function insertManualNode(
  db: D1Database,
  row: { id: string; name: string; type: string; paramsJson: string },
): Promise<void> {
  await db
    .prepare("INSERT INTO manual_nodes (id, name, type, params_json, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(row.id, row.name, row.type, row.paramsJson, now())
    .run();
}

/* ---------- 覆盖规则 ---------- */

export interface OverrideRow {
  ref_kind: string;
  ref_id: string;
  name_override: string | null;
  enabled: number | null;
  sort_weight: number | null;
  params_patch: string | null;
}

export async function listOverrides(db: D1Database): Promise<OverrideRow[]> {
  const { results } = await db.prepare("SELECT * FROM overrides").all<OverrideRow>();
  return results;
}

export async function upsertOverride(db: D1Database, row: OverrideRow): Promise<void> {
  await db
    .prepare(
      `INSERT INTO overrides (ref_kind, ref_id, name_override, enabled, sort_weight, params_patch)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(ref_kind, ref_id) DO UPDATE SET
         name_override = excluded.name_override, enabled = excluded.enabled,
         sort_weight = excluded.sort_weight, params_patch = excluded.params_patch`,
    )
    .bind(row.ref_kind, row.ref_id, row.name_override, row.enabled, row.sort_weight, row.params_patch)
    .run();
}

/* ---------- 分组 ---------- */

export async function listGroups(db: D1Database): Promise<GroupRow[]> {
  const { results } = await db.prepare("SELECT * FROM groups ORDER BY sort, created_at").all<GroupRow>();
  return results;
}

export async function getDefaultGroup(db: D1Database): Promise<GroupRow | null> {
  return db.prepare("SELECT * FROM groups WHERE enabled = 1 ORDER BY sort LIMIT 1").first<GroupRow>();
}

export async function insertGroup(
  db: D1Database,
  row: { id: string; name: string; type: string; paramsJson: string | null },
): Promise<void> {
  await db
    .prepare("INSERT INTO groups (id, name, type, params_json, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(row.id, row.name, row.type, row.paramsJson, now())
    .run();
}

export async function setGroupMembers(
  db: D1Database,
  groupId: string,
  members: { refKind: string; refId: string }[],
): Promise<void> {
  await db.prepare("DELETE FROM group_members WHERE group_id = ?").bind(groupId).run();
  const stmts = members.map((m, i) =>
    db
      .prepare("INSERT INTO group_members (group_id, ref_kind, ref_id, sort) VALUES (?, ?, ?, ?)")
      .bind(groupId, m.refKind, m.refId, i),
  );
  if (stmts.length) await db.batch(stmts);
}

export interface MemberRow {
  group_id: string;
  ref_kind: string;
  ref_id: string;
  sort: number;
}

export async function listGroupMembers(db: D1Database, groupId: string): Promise<MemberRow[]> {
  const { results } = await db
    .prepare("SELECT * FROM group_members WHERE group_id = ? ORDER BY sort")
    .bind(groupId)
    .all<MemberRow>();
  return results;
}

/* ---------- 客户端 ---------- */

export async function listClients(db: D1Database): Promise<ClientRow[]> {
  const { results } = await db.prepare("SELECT * FROM clients ORDER BY created_at DESC").all<ClientRow>();
  return results;
}

export async function getClientByTokenHash(
  db: D1Database,
  hash: string,
  includeRevoked = false,
): Promise<ClientRow | null> {
  // includeRevoked 只给订阅输出用：封禁设备要能被认出来，才能下发空白配置覆盖旧节点。
  const sql = includeRevoked
    ? "SELECT * FROM clients WHERE token_hash = ?"
    : "SELECT * FROM clients WHERE token_hash = ? AND revoked_at IS NULL";
  return db.prepare(sql).bind(hash).first<ClientRow>();
}

export async function insertClient(
  db: D1Database,
  row: { id: string; name: string; tokenHash: string; tokenEnc: string | null; groupId: string | null; format: string },
): Promise<void> {
  await db
    .prepare(
      "INSERT INTO clients (id, name, token_hash, token_enc, group_id, format, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(row.id, row.name, row.tokenHash, row.tokenEnc, row.groupId, row.format, now())
    .run();
}

export async function revokeClient(db: D1Database, id: string): Promise<void> {
  await db.prepare("UPDATE clients SET revoked_at = ? WHERE id = ?").bind(now(), id).run();
}

/**
 * 永久删除设备记录（不同于封禁：封禁保留记录，才能继续下发空白配置）。
 * 拉取日志不删，只解除关联：保留历史活跃度又不留悬空外键。
 */
export async function deleteClientPermanently(db: D1Database, id: string): Promise<void> {
  await db.prepare("UPDATE fetch_logs SET client_id = NULL WHERE client_id = ?").bind(id).run();
  await db.prepare("DELETE FROM clients WHERE id = ?").bind(id).run();
}

/* ---------- 拉取日志 ---------- */

export async function logFetch(
  db: D1Database,
  r: { clientId: string; format: string; ua: string | null; country: string | null },
): Promise<void> {
  await db
    .prepare("INSERT INTO fetch_logs (client_id, ts, format, ua, country) VALUES (?, ?, ?, ?, ?)")
    .bind(r.clientId, now(), r.format, r.ua, r.country)
    .run();
}
/* ---------- P1 补齐：手动节点 / 覆盖 / 分组 / 客户端 / 流量 ---------- */

export async function getManualNode(db: D1Database, id: string): Promise<ManualRow | null> {
  return db.prepare("SELECT * FROM manual_nodes WHERE id = ?").bind(id).first<ManualRow>();
}

export async function updateManualNode(
  db: D1Database,
  id: string,
  patch: { name?: string; type?: string; paramsJson?: string; enabled?: number; sort?: number },
): Promise<void> {
  const map: Record<string, string> = {
    name: "name",
    type: "type",
    paramsJson: "params_json",
    enabled: "enabled",
    sort: "sort",
  };
  const keys = Object.keys(patch).filter((k) => k in map && patch[k as keyof typeof patch] !== undefined);
  if (!keys.length) return;
  const sets = keys.map((k) => `${map[k]} = ?`).join(", ");
  await db
    .prepare(`UPDATE manual_nodes SET ${sets} WHERE id = ?`)
    .bind(...keys.map((k) => patch[k as keyof typeof patch] as never), id)
    .run();
}

export async function deleteManualNode(db: D1Database, id: string): Promise<void> {
  await db.prepare("DELETE FROM manual_nodes WHERE id = ?").bind(id).run();
  await db.prepare("DELETE FROM overrides WHERE ref_kind = 'manual' AND ref_id = ?").bind(id).run();
}

export async function clearOverride(db: D1Database, refKind: string, refId: string): Promise<void> {
  await db.prepare("DELETE FROM overrides WHERE ref_kind = ? AND ref_id = ?").bind(refKind, refId).run();
}

export async function getGroup(db: D1Database, id: string): Promise<GroupRow | null> {
  return db.prepare("SELECT * FROM groups WHERE id = ?").bind(id).first<GroupRow>();
}

export async function patchGroup(
  db: D1Database,
  id: string,
  patch: { name?: string; type?: string; paramsJson?: string | null; enabled?: number; sort?: number },
): Promise<void> {
  const map: Record<string, string> = {
    name: "name",
    type: "type",
    paramsJson: "params_json",
    enabled: "enabled",
    sort: "sort",
  };
  const keys = Object.keys(patch).filter((k) => k in map && patch[k as keyof typeof patch] !== undefined);
  if (!keys.length) return;
  const sets = keys.map((k) => `${map[k]} = ?`).join(", ");
  await db
    .prepare(`UPDATE groups SET ${sets} WHERE id = ?`)
    .bind(...keys.map((k) => patch[k as keyof typeof patch] as never), id)
    .run();
}

export async function deleteGroup(db: D1Database, id: string): Promise<void> {
  await db.prepare("DELETE FROM group_members WHERE group_id = ?").bind(id).run();
  await db.prepare("DELETE FROM groups WHERE id = ?").bind(id).run();
  await db.prepare("UPDATE clients SET group_id = NULL WHERE group_id = ?").bind(id).run();
}

export async function getClient(db: D1Database, id: string): Promise<ClientRow | null> {
  return db.prepare("SELECT * FROM clients WHERE id = ?").bind(id).first<ClientRow>();
}

export async function rotateClientToken(
  db: D1Database,
  id: string,
  tokenHash: string,
  tokenEnc: string | null,
): Promise<void> {
  // 轮换只换链接，不解除封禁：封禁状态只能由 restore 解除（它还要重新启用 kr 账号）。
  await db
    .prepare("UPDATE clients SET token_hash = ?, token_enc = ? WHERE id = ?")
    .bind(tokenHash, tokenEnc, id)
    .run();
}

export async function restoreClient(db: D1Database, id: string): Promise<void> {
  await db.prepare("UPDATE clients SET revoked_at = NULL WHERE id = ?").bind(id).run();
}

export async function renameClient(db: D1Database, id: string, name: string, format?: string): Promise<void> {
  await db
    .prepare("UPDATE clients SET name = ?, format = COALESCE(?, format) WHERE id = ?")
    .bind(name, format ?? null, id)
    .run();
}

export interface FetchLogRow {
  id: number;
  client_id: string | null;
  ts: number;
  format: string | null;
  ua: string | null;
  country: string | null;
}

export async function listFetches(db: D1Database, clientId: string | null, limit = 50): Promise<FetchLogRow[]> {
  const q = clientId
    ? db.prepare("SELECT * FROM fetch_logs WHERE client_id = ? ORDER BY ts DESC LIMIT ?").bind(clientId, limit)
    : db.prepare("SELECT * FROM fetch_logs ORDER BY ts DESC LIMIT ?").bind(limit);
  const { results } = await q.all<FetchLogRow>();
  return results;
}

/** 清理 30 天前的拉取日志（Cron 里顺手做，避免无限增长）。 */
export async function pruneFetchLogs(db: D1Database, olderThan: number): Promise<void> {
  await db.prepare("DELETE FROM fetch_logs WHERE ts < ?").bind(olderThan).run();
}

/* ---------- P2 流量快照 ---------- */

export interface TrafficPoint {
  ts: number;
  account: string;
  proto: string;
  up: number;
  down: number;
}

export async function insertTraffic(db: D1Database, ts: number, rows: { account: string; proto: string; up: number; down: number; ts?: number }[]): Promise<void> {
  // 行可带自己的 ts：采集器补报积压时按样本真实时间分桶上报，
  // 不把几小时的流量堆成一个尖峰点。无 ts 的行用批次 ts。
  const stmts = rows.map((r) =>
    db
      .prepare(
        `INSERT INTO traffic_snapshots (ts, account, proto, up_bytes, down_bytes) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(ts, account, proto) DO UPDATE SET up_bytes = excluded.up_bytes, down_bytes = excluded.down_bytes`,
      )
      .bind(r.ts ?? ts, r.account, r.proto, r.up, r.down),
  );
  if (stmts.length) await db.batch(stmts);
}

export interface TrafficAggRow {
  account: string;
  proto: string;
  up: number;
  down: number;
}

export async function sumTraffic(db: D1Database, sinceTs: number): Promise<TrafficAggRow[]> {
  const { results } = await db
    .prepare(
      `SELECT account, proto, SUM(up_bytes) AS up, SUM(down_bytes) AS down
       FROM traffic_snapshots WHERE ts >= ? GROUP BY account, proto ORDER BY down DESC`,
    )
    .bind(sinceTs)
    .all<TrafficAggRow>();
  return results;
}

/**
 * 单个 x-ui 账号在某时间点之后的上下行合计（客户面板用）。
 * 和 sumTraffic 的区别：只算自己那一个账号。
 */
export async function sumTrafficForAccount(
  db: D1Database,
  account: string,
  sinceTs: number,
): Promise<{ up: number; down: number; samples: number }> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(up_bytes), 0) AS up, COALESCE(SUM(down_bytes), 0) AS down, COUNT(DISTINCT ts) AS samples
       FROM traffic_snapshots WHERE account = ? AND ts >= ?`,
    )
    .bind(account, sinceTs)
    .first<{ up: number; down: number; samples: number }>();
  return { up: row?.up ?? 0, down: row?.down ?? 0, samples: row?.samples ?? 0 };
}

/** 按查看跨度选聚合粒度：点数控制在 ~200 以内，曲线才看得出日常起伏。 */
export function trafficBucketSec(days: number): number {
  if (days <= 2) return 300; // 5 分钟
  if (days <= 14) return 3600; // 1 小时
  if (days <= 45) return 6 * 3600; // 6 小时
  return 86400; // 1 天
}

export async function trafficSeries(
  db: D1Database,
  sinceTs: number,
  account: string | null = null,
  bucketSec = 3600,
): Promise<{ ts: number; up: number; down: number }[]> {
  // 按时间桶聚合（ts 为桶起点）。旧版直接画 5 分钟原始点：7 天有近
  // 2000 个点，纵轴被单个突发尖峰撑满，日常几十 MB 全压成直线。
  // 传 account 时只取该账号；同一账号 xray + hy2 在桶内合并。
  const bucket = Math.max(60, Math.floor(bucketSec));
  const accountClause = account ? " AND account = ?" : "";
  const binds: (number | string)[] = account
    ? [bucket, bucket, sinceTs, account]
    : [bucket, bucket, sinceTs];
  const { results } = await db
    .prepare(
      // CAST 必须写：D1 把 JS number 按 REAL 绑定，ts/3600.0 是浮点除法，
      // 分组会退化成每个原始点一组，聚合等于没做。
      `SELECT (ts / CAST(? AS INTEGER)) * CAST(? AS INTEGER) AS ts, SUM(up_bytes) AS up, SUM(down_bytes) AS down
       FROM traffic_snapshots WHERE ts >= ?${accountClause} GROUP BY 1 ORDER BY 1`,
    )
    .bind(...binds)
    .all<{ ts: number; up: number; down: number }>();
  return results;
}
/* ---------- 全局设置 ---------- */

export async function getSetting(db: D1Database, key: string): Promise<string | null> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>();
  return row?.value ?? null;
}

/**
 * 订阅内容版本号：任何会影响订阅输出的写操作后自增。
 * 订阅缓存 key 里带上它，改了配置下一次请求就自动换新 key，
 * 不需要遍历删除缓存，也不用等缓存自然过期。
 */
export async function bumpSubVersion(db: D1Database): Promise<void> {
  await setSetting(db, "sub_ver", String(now()));
  // settings 表很小，随便读；这里不缓存到内存，保证跨 isolate 一致
}

export async function setSetting(db: D1Database, key: string, value: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(key, value, now())
    .run();
}
/* ---------- 路线 A：kr 模板与账号 ---------- */

export interface KrTemplateRow {
  id: string;
  name: string;
  type: string;
  port: number;
  params_json: string;
  enabled: number;
  sort: number;
}

export async function listKrTemplates(db: D1Database): Promise<KrTemplateRow[]> {
  const { results } = await db.prepare("SELECT * FROM kr_templates WHERE enabled = 1 ORDER BY sort").all<KrTemplateRow>();
  return results;
}

export interface KrAccountRow {
  email: string;
  uuid: string | null;
  hy2_password: string | null;
  enabled: number;
  synced_at: number;
}

export async function listKrAccounts(db: D1Database): Promise<KrAccountRow[]> {
  const { results } = await db.prepare("SELECT * FROM kr_accounts ORDER BY email").all<KrAccountRow>();
  return results;
}

export async function getKrAccount(db: D1Database, email: string): Promise<KrAccountRow | null> {
  return db.prepare("SELECT * FROM kr_accounts WHERE email = ? AND enabled = 1").bind(email).first<KrAccountRow>();
}

/** 不看 enabled 取账号行：封禁/恢复排队时要拿已停用账号的 uuid 才能原样重建。 */
export async function getKrAccountRow(db: D1Database, email: string): Promise<KrAccountRow | null> {
  return db.prepare("SELECT * FROM kr_accounts WHERE email = ?").bind(email).first<KrAccountRow>();
}

export async function setKrAccountEnabled(db: D1Database, email: string, enabled: boolean): Promise<void> {
  await db.prepare("UPDATE kr_accounts SET enabled = ? WHERE email = ?").bind(enabled ? 1 : 0, email).run();
}

/** 还有没有别的未封禁设备在用这个 kr 账号：共用账号不能因为封一台就停掉。 */
export async function countOtherActiveClientsWithKrEmail(
  db: D1Database,
  email: string,
  exceptClientId: string,
): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM clients WHERE kr_email = ? AND id != ? AND revoked_at IS NULL")
    .bind(email, exceptClientId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * 给 kr agent 排一条账号任务。disable/enable 互相覆盖：还没执行的旧指令先作废，
 * 免得封禁后马上恢复、agent 却按旧顺序把账号停掉。
 */
export async function queueKrTask(
  db: D1Database,
  action: "disable" | "enable",
  email: string,
  payload: Record<string, unknown> | null = null,
): Promise<string> {
  await db
    .prepare("DELETE FROM kr_tasks WHERE email = ? AND status = 'pending' AND action IN ('disable', 'enable')")
    .bind(email)
    .run();
  const id = crypto.randomUUID();
  const ts = now();
  await db
    .prepare("INSERT INTO kr_tasks (id, action, email, payload, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'pending', ?, ?)")
    .bind(id, action, email, payload ? JSON.stringify(payload) : null, ts, ts)
    .run();
  return id;
}

export async function upsertKrAccounts(
  db: D1Database,
  rows: { email: string; uuid: string | null; hy2Password: string | null; enabled?: boolean }[],
): Promise<void> {
  const ts = now();
  const stmts = rows.map((r) =>
    db
      .prepare(
        `INSERT INTO kr_accounts (email, uuid, hy2_password, enabled, synced_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(email) DO UPDATE SET
           uuid = excluded.uuid, hy2_password = excluded.hy2_password,
           enabled = excluded.enabled, synced_at = excluded.synced_at`,
      )
      .bind(r.email, r.uuid, r.hy2Password, r.enabled === false ? 0 : 1, ts),
  );
  if (stmts.length) await db.batch(stmts);
}

export async function setClientTokenEnc(db: D1Database, id: string, tokenEnc: string): Promise<void> {
  await db.prepare("UPDATE clients SET token_enc = ? WHERE id = ?").bind(tokenEnc, id).run();
}

export async function setClientKrEmail(db: D1Database, id: string, email: string | null): Promise<void> {
  await db.prepare("UPDATE clients SET kr_email = ? WHERE id = ?").bind(email, id).run();
}