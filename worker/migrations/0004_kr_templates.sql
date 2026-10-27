-- 路线 A：kr 自建节点模板 + 按设备凭据注入
-- 目标：每个 SubHub 设备用自己的 x-ui 账号（uuid / hy2 密码），流量才能按设备统计。

-- 1) kr 节点模板（不含任何凭据）
CREATE TABLE IF NOT EXISTS kr_templates (
  id          TEXT PRIMARY KEY,          -- kr-hy2 / kr-vless-443 / kr-vless-8080
  name        TEXT NOT NULL,
  type        TEXT NOT NULL,
  port        INTEGER NOT NULL,
  params_json TEXT NOT NULL,             -- 除 uuid / password 外的全部参数
  enabled     INTEGER NOT NULL DEFAULT 1,
  sort        INTEGER NOT NULL DEFAULT 0
);

-- 2) kr 账号（由 kr 侧脚本推送：email -> uuid + hy2 密码）
CREATE TABLE IF NOT EXISTS kr_accounts (
  email       TEXT PRIMARY KEY,
  uuid        TEXT,
  hy2_password TEXT,
  enabled     INTEGER NOT NULL DEFAULT 1,
  synced_at   INTEGER NOT NULL
);

-- 3) 设备绑定 kr 账号
ALTER TABLE clients ADD COLUMN kr_email TEXT;

-- 4) 标记现有 3 个公共自建节点属于哪个模板
--    有绑定的设备渲染时用模板+自己凭据替换它们；没绑定的设备继续沿用（可回退）
ALTER TABLE manual_nodes ADD COLUMN kr_template_id TEXT;

UPDATE manual_nodes SET kr_template_id = 'kr-hy2'
 WHERE type = 'hysteria2'
   AND json_extract(params_json, '$.server') = 'xui.doulor.cn'
   AND json_extract(params_json, '$.port') = 443;

UPDATE manual_nodes SET kr_template_id = 'kr-vless-443'
 WHERE type = 'vless'
   AND json_extract(params_json, '$.server') = 'xui.doulor.cn'
   AND json_extract(params_json, '$.port') = 443;

UPDATE manual_nodes SET kr_template_id = 'kr-vless-8080'
 WHERE type = 'vless'
   AND json_extract(params_json, '$.server') = 'xui.doulor.cn'
   AND json_extract(params_json, '$.port') = 8080;

-- 5) 三个模板种子（参数取自现有节点，凭据由运行时注入）
INSERT OR IGNORE INTO kr_templates (id, name, type, port, params_json, enabled, sort) VALUES
  ('kr-hy2', '🇰🇷 韩国 · HY2', 'hysteria2', 443,
   '{"server":"xui.doulor.cn","sni":"xui.doulor.cn","up":"200 Mbps","down":"500 Mbps"}', 1, 0),
  ('kr-vless-443', '🇰🇷 韩国 · 443', 'vless', 443,
   '{"server":"xui.doulor.cn","network":"ws","ws-opts":{"path":"/doulorws","headers":{"Host":"xui.doulor.cn"}},"tls":true,"servername":"xui.doulor.cn","client-fingerprint":"chrome","udp":true}', 1, 1),
  ('kr-vless-8080', '🇰🇷 韩国 · 8080', 'vless', 8080,
   '{"server":"xui.doulor.cn","network":"ws","ws-opts":{"path":"/doulorws","headers":{"Host":"xui.doulor.cn"}},"tls":true,"servername":"xui.doulor.cn","client-fingerprint":"chrome","udp":true}', 1, 2);
