-- 面板发起「新建节点账号」→ kr agent 拉取执行 → 回写结果
CREATE TABLE IF NOT EXISTS kr_tasks (
  id         TEXT PRIMARY KEY,
  action     TEXT NOT NULL,                    -- create / delete
  email      TEXT NOT NULL,
  payload    TEXT,                             -- JSON：totalGB、备注等
  status     TEXT NOT NULL DEFAULT 'pending',  -- pending / done / failed
  result     TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kr_tasks_status ON kr_tasks(status, created_at);
