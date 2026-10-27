-- 源级命名模板：让导入节点的显示名可以在面板统一配置。
-- 为空时沿用旧行为（name_prefix + 原始名）；非空时按模板渲染，所有客户端一致。
ALTER TABLE sources ADD COLUMN rename_template TEXT;
