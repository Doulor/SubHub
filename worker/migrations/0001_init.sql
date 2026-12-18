-- SubHub 初始表结构（P0）
-- 设计原则：订阅源/节点凭据一律加密存储（AES-GCM），token 只存 sha256。

CREATE TABLE IF NOT EXISTS sources (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  url_enc       TEXT NOT NULL,              -- AES-GCM(url)
  ua            TEXT,                       -- 上游不带 UA 会 403，必须可配
  enabled       INTEGER NOT NULL DEFAULT 1,
  refresh_min   INTEGER NOT NULL DEFAULT 360,
  name_prefix   TEXT,                       -- 聚合时给节点加的前缀
  last_fetch_at INTEGER,
  last_status   TEXT,                       -- ok | forbidden | timeout | parse_error
  last_error    TEXT,
  quota_total   INTEGER,
  quota_used    INTEGER,
  expire_at     INTEGER,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS source_nodes (
  id            TEXT PRIMARY KEY,
  source_id     TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  fingerprint   TEXT NOT NULL,
  name_raw      TEXT NOT NULL,
  type          TEXT NOT NULL,
  params_json   TEXT NOT NULL,              -- 归一化参数（原样回写 YAML 用）
  first_seen_at INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL,
  missing_at    INTEGER,                    -- 非空＝已从源里消失
  UNIQUE(source_id, fingerprint)
);
CREATE INDEX IF NOT EXISTS idx_source_nodes_source ON source_nodes(source_id);

CREATE TABLE IF NOT EXISTS manual_nodes (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  type          TEXT NOT NULL,
  params_json   TEXT NOT NULL,
  enabled       INTEGER NOT NULL DEFAULT 1,
  sort          INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS overrides (
  ref_kind      TEXT NOT NULL,              -- source_node | manual
  ref_id        TEXT NOT NULL,
  name_override TEXT,
  enabled       INTEGER,                    -- NULL＝不干预
  sort_weight   INTEGER,
  params_patch  TEXT,                       -- JSON merge patch
  PRIMARY KEY (ref_kind, ref_id)
);

CREATE TABLE IF NOT EXISTS groups (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL UNIQUE,
  type          TEXT NOT NULL DEFAULT 'select',   -- select | url-test | fallback | load-balance
  params_json   TEXT,
  enabled       INTEGER NOT NULL DEFAULT 1,
  sort          INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS group_members (
  group_id      TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  ref_kind      TEXT NOT NULL,              -- group | source_node | manual | source（附属来源，动态并入该源在场节点）
  ref_id        TEXT NOT NULL,
  sort          INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (group_id, ref_kind, ref_id)
);

CREATE TABLE IF NOT EXISTS clients (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  token_hash    TEXT NOT NULL UNIQUE,
  group_id      TEXT,
  format        TEXT NOT NULL DEFAULT 'clash',
  note          TEXT,
  created_at    INTEGER NOT NULL,
  revoked_at    INTEGER
);

CREATE TABLE IF NOT EXISTS fetch_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id     TEXT,
  ts            INTEGER NOT NULL,
  format        TEXT,
  ua            TEXT,
  country       TEXT
);
CREATE INDEX IF NOT EXISTS idx_fetch_logs_ts ON fetch_logs(ts);

CREATE TABLE IF NOT EXISTS traffic_snapshots (
  ts            INTEGER NOT NULL,
  account       TEXT NOT NULL,
  proto         TEXT NOT NULL,
  up_bytes      INTEGER NOT NULL DEFAULT 0,
  down_bytes    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ts, account, proto)
);