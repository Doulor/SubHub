-- 分组附属来源：group_members.ref_kind 新增 'source'，
-- ref_id 指向 sources.id，渲染时该源全部在场节点动态并入分组。
-- 表结构无需变更（ref_kind 本就是自由文本），这里只补索引方便按引用清理/查询。
CREATE INDEX IF NOT EXISTS idx_group_members_ref ON group_members(ref_kind, ref_id);
