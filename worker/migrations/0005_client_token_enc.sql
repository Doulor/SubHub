-- 订阅链接可复制：把 token 用 CRYPTO_KEY 加密存一份，
-- 面板随时能取回链接，但数据库里不落明文（仍是签名校验用 token_hash）。
ALTER TABLE clients ADD COLUMN token_enc TEXT;
