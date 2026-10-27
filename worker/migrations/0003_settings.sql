-- 全局设置（键值表）。首个用途：订阅标题 profile_title，
-- 会被写进订阅响应的 profile-title 头，客户端导入后显示为订阅名称。
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
