import { ArrowDown, ArrowUp, Check, Edit3, GitBranch, Group, Layers, Lock, Plus, Save, Search, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useApp } from "../../app/AppContext";
import { api } from "../../lib/api";
import { useRemote } from "../../lib/hooks";
import type { Group as GroupItem, GroupMember, MemberRef } from "../../lib/types";
import { errorMessage } from "../../lib/format";
import { Button, IconButton } from "../../components/ui/Button";
import { ConfirmDialog, Dialog, FormField } from "../../components/ui/Dialog";
import { Badge, EmptyState, LoadingBlock, Panel } from "../../components/ui/Primitives";
import { InlineError } from "../../components/ui/Feedback";

const TYPE_INFO = {
  select: { label: "手动选择", desc: "把方向盘留给自己", tone: "info" as const },
  "url-test": { label: "自动测速", desc: "定期挑选延迟更低的线路", tone: "success" as const },
  fallback: { label: "故障转移", desc: "从上往下，谁活着就用谁", tone: "warning" as const },
  "load-balance": { label: "负载均衡", desc: "把连接分摊给多个节点", tone: "coral" as const },
};

export default function GroupsPage() {
  const { refreshKey, notify } = useApp();
  const { data, loading, error, reload } = useRemote(
    () => Promise.all([api.groups(), api.nodes(), api.sources()]),
    [refreshKey],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [search, setSearch] = useState("");
  const [editor, setEditor] = useState<GroupItem | "new" | null>(null);
  const [name, setName] = useState("");
  const [type, setType] = useState<GroupItem["type"]>("select");
  const [interval, setInterval] = useState(300);
  const [attachedSourceIds, setAttachedSourceIds] = useState<string[]>([]);
  const [deleting, setDeleting] = useState<GroupItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const groups = useMemo(() => data?.[0].groups ?? [], [data]);
  const nodes = useMemo(() => data?.[1].nodes ?? [], [data]);
  const sources = useMemo(() => data?.[2].sources ?? [], [data]);
  const selected = groups.find((group) => group.id === selectedId) ?? groups[0] ?? null;
  const defaultGroup = [...groups].filter((group) => group.enabled).sort((a, b) => a.sort - b.sort)[0];

  useEffect(() => {
    if (!selected) return;
    // 附属来源在分组设置弹窗里管，编排列表只放静态成员，保存时再把来源引用拼回去。
    setMembers(selected.members.filter((member) => member.kind !== "source"));
    setDirty(false);
    // 只在用户切换分组时初始化，后台刷新不能覆盖未保存的编排。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  // 附属来源展开的节点直接进左侧成员列表，锁定展示：与渲染口径一致（在场、未禁用），
  // 按名字去重；要去掉只能在分组设置弹窗里取消勾选整个源。
  const attachedGroups = useMemo(() => {
    const seenNames = new Set<string>();
    return (selected?.members ?? [])
      .filter((member) => member.kind === "source")
      .map((member) => {
        const source = sources.find((item) => item.id === member.id);
        const items = nodes
          .filter((node) => node.kind === "source_node" && node.sourceId === member.id && !node.missing && node.enabled)
          .filter((node) => !seenNames.has(node.name) && seenNames.add(node.name));
        return { id: member.id, name: source?.name ?? member.name, items };
      });
  }, [selected, sources, nodes]);
  const attachedNames = useMemo(
    () => new Set(attachedGroups.flatMap((group) => group.items.map((node) => node.name))),
    [attachedGroups],
  );
  const attachedCount = attachedNames.size;
  // 与附属来源重名的静态成员不重复显示，左侧只留锁定那条；静态引用本身不删，
  // 取消挂源后它会重新出现。保留原始下标，增删排序仍作用在完整编排上。
  const visibleMembers = useMemo(
    () => members
      .map((member, index) => ({ member, index }))
      .filter(({ member }) => member.kind === "group" || !attachedNames.has(member.name)),
    [members, attachedNames],
  );
  const displayCount = attachedCount + visibleMembers.length;

  const available = useMemo(() => {
    const selectedKeys = new Set(members.map((member) => `${member.kind}:${member.id}`));
    const needle = search.toLowerCase();
    const candidates: GroupMember[] = [
      ...nodes.filter((node) => !node.missing && node.enabled).map((node) => ({ kind: node.kind, id: node.id, name: node.name })),
      ...groups.filter((group) => group.id !== selected?.id && group.enabled).map((group) => ({ kind: "group" as const, id: group.id, name: group.name })),
    ];
    // 已由附属来源包含的节点不再出现在右侧，避免重复添加。
    return candidates.filter((item) => !selectedKeys.has(`${item.kind}:${item.id}`) && !attachedNames.has(item.name) && (!needle || item.name.toLowerCase().includes(needle)));
  }, [nodes, groups, members, search, selected?.id, attachedNames]);

  const updateMembers = (next: GroupMember[]) => { setMembers(next); setDirty(true); };
  const addMember = (member: GroupMember) => updateMembers([...members, member]);
  const removeMember = (index: number) => updateMembers(members.filter((_, position) => position !== index));
  // 按左侧可见顺序移动：与相邻可见成员交换原始位置，被附属来源遮住的重名静态成员不参与。
  const move = (visiblePosition: number, direction: -1 | 1) => {
    const target = visibleMembers[visiblePosition + direction];
    const current = visibleMembers[visiblePosition];
    if (!target || !current) return;
    const next = [...members];
    [next[current.index], next[target.index]] = [next[target.index], next[current.index]];
    updateMembers(next);
  };

  /**
   * 调整分组本身的顺序。
   * 后端按 sort 升序排列，第一个启用组就是设备没指定分组时的默认出口。
   * 现有组的 sort 可能全是 0（历史数据），互相交换没有意义，
   * 所以按交换后的显示顺序整体归一化为 0..n-1 再写回。
   */
  const moveGroup = async (index: number, direction: -1 | 1) => {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= groups.length || busy) return;
    const ordered = [...groups];
    [ordered[index], ordered[nextIndex]] = [ordered[nextIndex], ordered[index]];
    setBusy(true);
    try {
      await Promise.all(
        ordered.map((group, position) =>
          Number(group.sort) === position ? null : api.updateGroup(group.id, { sort: position }),
        ),
      );
      const first = ordered.find((group) => group.enabled);
      notify("success", "路线顺序已更新", first ? `${first.name} 现在是默认出口` : "顺序已保存");
      await reload(true);
    } catch (reason) {
      notify("error", "排序失败", errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const saveMembers = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      // 编排只管静态成员，附属来源引用原样拼回去，不能被这次保存清掉。
      const attached: MemberRef[] = selected.members
        .filter((member) => member.kind === "source")
        .map(({ kind, id }) => ({ kind, id }));
      const refs: MemberRef[] = [...members.map(({ kind, id }) => ({ kind, id })), ...attached];
      await api.setMembers(selected.id, refs);
      notify("success", "编排已保存", `${selected.name} · ${displayCount} 个成员`);
      setDirty(false);
      await reload(true);
    } catch (reason) { notify("error", "保存失败", errorMessage(reason)); }
    finally { setBusy(false); }
  };

  const openEditor = (group: GroupItem | null) => {
    if (!group) {
      setEditor("new"); setName(""); setType("select"); setInterval(300); setAttachedSourceIds([]);
      return;
    }
    setEditor(group); setName(group.name); setType(group.type);
    setInterval(Number(group.params.interval ?? 300));
    setAttachedSourceIds(group.members.filter((member) => member.kind === "source").map((member) => member.id));
  };

  const toggleAttachedSource = (sourceId: string) =>
    setAttachedSourceIds((current) =>
      current.includes(sourceId) ? current.filter((id) => id !== sourceId) : [...current, sourceId],
    );

  const saveGroup = async () => {
    if (!name) return;
    setBusy(true);
    try {
      const value = { name, type, params: type === "select" ? {} : { interval, url: "http://www.gstatic.com/generate_204" } };
      const attached: MemberRef[] = attachedSourceIds.map((id) => ({ kind: "source" as const, id }));
      if (editor === "new") {
        const created = await api.createGroup(value);
        if (attached.length) await api.setMembers(created.id, attached);
      } else if (editor) {
        await api.updateGroup(editor.id, value);
        // 弹窗只管附属来源，静态成员原样保留；编排有未保存改动时以本地编排为准。
        const base: MemberRef[] = (editor.id === selected?.id && dirty
          ? members
          : editor.members.filter((member) => member.kind !== "source")
        ).map(({ kind, id }) => ({ kind, id }));
        await api.setMembers(editor.id, [...base, ...attached]);
        if (editor.id === selected?.id) setDirty(false);
      }
      notify("success", editor === "new" ? "新分组已创建" : "分组设置已保存", name);
      setEditor(null);
      await reload(true);
    } catch (reason) { notify("error", "保存失败", errorMessage(reason)); }
    finally { setBusy(false); }
  };

  if (loading && !data) return <LoadingBlock rows={7} />;
  return (
    <div className="space-y-4">
      {error ? <InlineError message={error} retry={() => void reload()} /> : null}
      <div className="flex items-center justify-between gap-3">
        <div className="text-[11px] text-muted"><strong className="mono mr-1 text-sm text-ink">{groups.length}</strong>个策略组 · 第一个启用组是默认出口</div>
        <Button variant="primary" icon={Plus} onClick={() => openEditor(null)}>新建分组</Button>
      </div>
      {groups.length ? <div className="grid items-start gap-4 xl:grid-cols-[280px_minmax(0,1fr)]">
        <Panel title="路线手册" description="顺序决定默认出口，点选一个组开始编排">
          <div className="space-y-1.5 p-2.5">
            {groups.map((group, index) => {
              const active = selected?.id === group.id;
              return (
                <div key={group.id} className={`flex items-stretch gap-0.5 rounded-xl border p-1.5 transition ${active ? "border-[#efbda8] bg-[#fff0e8]" : "border-transparent hover:bg-[#f7f7f7]"}`}>
                  <button
                    onClick={() => setSelectedId(group.id)}
                    aria-current={active ? "true" : undefined}
                    className="flex min-w-0 flex-1 items-start gap-2 rounded-lg p-1.5 text-left"
                  >
                    <Group size={14} className={`mt-0.5 shrink-0 ${active ? "text-[#c36a4d]" : "text-[#9a968b]"}`} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-medium">{group.name}</span>
                        {defaultGroup?.id === group.id ? <Badge>默认</Badge> : null}
                      </span>
                      <span className="mt-1.5 flex items-center gap-1.5">
                        <Badge tone={TYPE_INFO[group.type]?.tone ?? "neutral"}>{TYPE_INFO[group.type]?.label ?? group.type}</Badge>
                        <span className="mono text-[9px] text-muted">{group.memberCount} 成员</span>
                      </span>
                    </span>
                  </button>
                  <div className="flex shrink-0 flex-col justify-center gap-0.5" role="group" aria-label={`${group.name} 排序`}>
                    <IconButton
                      label={`上移 ${group.name}`}
                      icon={ArrowUp}
                      className="size-6"
                      disabled={busy || index === 0}
                      onClick={() => void moveGroup(index, -1)}
                    />
                    <IconButton
                      label={`下移 ${group.name}`}
                      icon={ArrowDown}
                      className="size-6"
                      disabled={busy || index === groups.length - 1}
                      onClick={() => void moveGroup(index, 1)}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </Panel>

        {selected ? <Panel
          title={<span className="flex items-center gap-2">{selected.name}{dirty ? <Badge tone="warning">未保存</Badge> : null}</span>}
          description={`${TYPE_INFO[selected.type]?.label ?? selected.type} · ${TYPE_INFO[selected.type]?.desc ?? ""}`}
          action={<div className="flex gap-1"><IconButton label="编辑分组" icon={Edit3} onClick={() => openEditor(selected)} /><IconButton label="删除分组" icon={Trash2} className="hover:text-[#b84d4d]" onClick={() => setDeleting(selected)} /></div>}
        >
          <div className="grid min-h-[520px] lg:grid-cols-2 lg:divide-x lg:divide-[#eeeeee]">
            <section className="flex min-w-0 flex-col p-4">
              <div className="mb-3 flex items-center justify-between"><div><h3 className="text-[11px] font-medium">出行顺序</h3><p className="mt-1 text-[9px] text-muted">fallback 从上到下尝试；也可以嵌套另一个组</p></div><span className="mono text-[10px] text-muted">{displayCount} 项{attachedCount ? ` · 附属 ${attachedCount}` : ""}</span></div>
              <div className="scrollbar-thin max-h-[450px] flex-1 space-y-1.5 overflow-y-auto pr-1">
                {attachedGroups.map((attached) => <div key={`source:${attached.id}`} className="space-y-1.5">
                  <div className="flex items-center gap-1.5 px-1 pt-1 text-[9px] text-[#b07a5f]">
                    <Layers size={11} className="shrink-0" />
                    <span className="min-w-0 flex-1 truncate font-medium">附属来源 · {attached.name}</span>
                    <span className="mono shrink-0">{attached.items.length} 条自动加入</span>
                  </div>
                  {attached.items.map((node) => <div key={node.id} title="由附属来源自动加入，在分组设置里取消勾选" className="flex items-center gap-2 rounded-lg border border-[#f0d9cc] bg-[#fff7f2] px-2.5 py-2">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-[#f7e3d7] text-[#c36a4d]"><Lock size={11} /></span>
                    <div className="min-w-0 flex-1"><div className="truncate text-[11px]">{node.name}</div><div className="mt-0.5 text-[8px] uppercase tracking-wide text-[#c09a86]">附属来源 · {attached.name}</div></div>
                    <Lock size={11} className="shrink-0 text-[#d8b49f]" aria-label="由附属来源自动加入，在分组设置里取消勾选" />
                  </div>)}
                  {!attached.items.length ? <div className="rounded-lg border border-dashed border-[#f0d9cc] px-3 py-2.5 text-[10px] text-muted">这个源现在没有在场节点，有了会自动出现在这里。</div> : null}
                </div>)}
                {visibleMembers.map(({ member, index }, position) => <div key={`${member.kind}:${member.id}`} className="group flex items-center gap-2 rounded-lg border border-[#e9e9e9] bg-[#ffffff] px-2.5 py-2">
                  <span className="mono w-5 text-center text-[9px] text-[#b2aca0]">{String(position + 1).padStart(2, "0")}</span>
                  <span className={`flex size-6 shrink-0 items-center justify-center rounded-md ${member.kind === "group" ? "bg-[#eee8f2] text-[#897492]" : "bg-[#edf2ed] text-[#738d79]"}`}>{member.kind === "group" ? <GitBranch size={12} /> : <Check size={12} />}</span>
                  <div className="min-w-0 flex-1"><div className="truncate text-[11px]">{member.name}</div><div className="mt-0.5 text-[8px] uppercase tracking-wide text-muted">{member.kind === "group" ? "嵌套策略组" : member.kind === "manual" ? "手动节点" : "订阅节点"}</div></div>
                  <div className="flex opacity-100 transition sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"><IconButton label="上移" icon={ArrowUp} className="size-6" disabled={position === 0} onClick={() => move(position, -1)} /><IconButton label="下移" icon={ArrowDown} className="size-6" disabled={position === visibleMembers.length - 1} onClick={() => move(position, 1)} /><IconButton label="移除成员" icon={X} className="size-6" onClick={() => removeMember(index)} /></div>
                </div>)}
                {!displayCount ? <div className="rounded-xl border border-dashed border-[#dddddd] px-4 py-12 text-center text-[11px] text-muted">还没有成员，从右边挑几条线路吧。</div> : null}
              </div>
              <Button variant="primary" icon={Save} loading={busy} disabled={!dirty} className="mt-4 w-full" onClick={() => void saveMembers()}>保存这个编排</Button>
            </section>
            <section className="flex min-w-0 flex-col border-t border-[#eeeeee] p-4 lg:border-t-0">
              <div className="mb-3"><h3 className="text-[11px] font-medium">可以加进来</h3><p className="mt-1 text-[9px] text-muted">节点和其他分组可以作为成员；整源自动并入去分组设置里挂附属来源</p></div>
              <div className="relative mb-3"><Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" /><input className="field pl-8" placeholder="搜索节点或分组…" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
              <div className="scrollbar-thin max-h-[470px] flex-1 space-y-1 overflow-y-auto pr-1">
                {available.map((member) => <button key={`${member.kind}:${member.id}`} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[#f7f7f7]" onClick={() => addMember(member)}>
                  <Plus size={12} className="shrink-0 text-[#a39b8d]" /><span className="min-w-0 flex-1 truncate text-[10px]">{member.name}</span><Badge tone={member.kind === "group" ? "info" : "neutral"}>{member.kind === "group" ? "组" : member.kind === "manual" ? "手动" : "节点"}</Badge>
                </button>)}
                {!available.length ? <div className="py-10 text-center text-[11px] text-muted">没有可添加的项目了。</div> : null}
              </div>
            </section>
          </div>
        </Panel> : null}
      </div> : <Panel><EmptyState icon={<Group size={21} />} title="还没有出行路线" description="创建一个策略组，把节点按你的偏好串起来。" action={<Button variant="primary" icon={Plus} onClick={() => openEditor(null)}>创建分组</Button>} /></Panel>}

      <Dialog open={editor !== null} onClose={() => setEditor(null)} title={editor === "new" ? "画一条新路线" : "分组设置"}>
        <div className="space-y-4"><FormField label="分组名称"><input className="field" value={name} onChange={(event) => setName(event.target.value)} placeholder="比如：日常自动选择" /></FormField>
          <FormField label="工作方式"><div className="grid grid-cols-2 gap-2">{Object.entries(TYPE_INFO).map(([key, info]) => <button key={key} className={`rounded-xl border p-3 text-left ${type === key ? "border-[#df9d82] bg-[#fff0e8]" : "border-[#e5e5e5] bg-[#ffffff]"}`} onClick={() => setType(key as GroupItem["type"])}><div className="text-[11px] font-medium">{info.label}</div><div className="mt-1 text-[9px] leading-4 text-muted">{info.desc}</div></button>)}</div></FormField>
          {type !== "select" ? <FormField label="测速间隔（秒）"><input className="field mono" type="number" min={30} value={interval} onChange={(event) => setInterval(Number(event.target.value))} /></FormField> : null}
          <FormField label="附属来源">
            <p className="-mt-1 mb-2 text-[9px] leading-4 text-muted">挂上后该源全部在场节点自动并入这个分组，上游整批换机时新节点自动进组，不用逐个加回。</p>
            {sources.length ? <div className="space-y-1.5">{sources.map((source) => {
              const attached = attachedSourceIds.includes(source.id);
              const present = nodes.filter((node) => node.sourceId === source.id && !node.missing && node.enabled).length;
              return <button key={source.id} type="button" aria-pressed={attached} className={`flex w-full items-center gap-2.5 rounded-xl border p-3 text-left transition ${attached ? "border-[#df9d82] bg-[#fff0e8]" : "border-[#e5e5e5] bg-[#ffffff] hover:bg-[#f7f7f7]"}`} onClick={() => toggleAttachedSource(source.id)}>
                <span className={`flex size-5 shrink-0 items-center justify-center rounded-md border ${attached ? "border-[#df9d82] bg-[#e07856] text-white" : "border-[#d8d8d8] text-transparent"}`}><Check size={12} /></span>
                <span className="min-w-0 flex-1 truncate text-[11px] font-medium">{source.name}</span>
                {!source.enabled ? <Badge>已停用</Badge> : null}
                <span className="mono shrink-0 text-[9px] text-muted">{present} 在场节点</span>
              </button>;
            })}</div> : <div className="rounded-xl border border-dashed border-[#dddddd] px-4 py-6 text-center text-[11px] text-muted">还没有订阅源，先去添加一个。</div>}
          </FormField>
          <div className="flex justify-end gap-2"><Button onClick={() => setEditor(null)}>取消</Button><Button variant="primary" loading={busy} disabled={!name} onClick={() => void saveGroup()}>保存分组</Button></div>
        </div>
      </Dialog>
      <ConfirmDialog open={deleting !== null} onClose={() => setDeleting(null)} title="删除这条路线？" description={`「${deleting?.name ?? ""}」会被删除；使用它的设备将回落到默认分组，节点本身不会删除。`} confirmText="删除分组" loading={busy} onConfirm={async () => { if (!deleting) return; setBusy(true); try { await api.deleteGroup(deleting.id); notify("success", "分组已删除", deleting.name); setDeleting(null); setSelectedId(null); await reload(true); } catch (reason) { notify("error", "删除失败", errorMessage(reason)); } finally { setBusy(false); } }} />
    </div>
  );
}
