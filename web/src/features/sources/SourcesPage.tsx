import { useState } from "react";
import { Clock3, Edit3, Eraser, MoreHorizontal, Pause, Play, Plus, RadioTower, RefreshCw, Trash2 } from "lucide-react";
import { api, type SourceInput } from "../../lib/api";
import type { Source } from "../../lib/types";
import { useRemote } from "../../lib/hooks";
import { errorMessage, formatBytes, formatRelativeTime, percent, statusLabel } from "../../lib/format";
import { useApp } from "../../app/AppContext";
import { Button, IconButton } from "../../components/ui/Button";
import { ConfirmDialog, Dialog, FormField } from "../../components/ui/Dialog";
import { Badge, EmptyState, LoadingBlock, Panel, Progress } from "../../components/ui/Primitives";
import { InlineError } from "../../components/ui/Feedback";

const EMPTY: SourceInput = { name: "", url: "", ua: "clash-verge/v2.0.3", refreshMin: 360, namePrefix: "", renameTemplate: "" };

export default function SourcesPage() {
  const { refreshKey, notify } = useApp();
  const { data, loading, error, reload } = useRemote(api.sources, [refreshKey]);
  const [editing, setEditing] = useState<Source | "new" | null>(null);
  const [form, setForm] = useState<SourceInput>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Source | null>(null);
  const sources = data?.sources ?? [];

  const openEditor = (source: Source | "new") => {
    setEditing(source);
    setForm(source === "new" ? EMPTY : {
      name: source.name,
      url: "",
      ua: source.ua ?? "clash-verge/v2.0.3",
      refreshMin: source.refreshMin,
      namePrefix: source.namePrefix ?? "",
      renameTemplate: source.renameTemplate ?? "",
      enabled: source.enabled ? 1 : 0,
    });
  };

  const save = async () => {
    if (!form.name) return;
    if (editing === "new" && !(form.url ?? "").trim()) return;
    setSaving(true);
    try {
      if (editing === "new") {
        const result = await api.createSource(form);
        notify(result.diff.status === "ok" ? "success" : "error", "订阅源已添加", `共 ${result.diff.total} 个节点，新增 ${result.diff.added}，消失 ${result.diff.removed}${result.diff.error ? ` · ${result.diff.error}` : ""}`);
      } else if (editing) {
        const result = await api.updateSource(editing.id, form);
        if (result.diff) {
          notify(result.diff.status === "ok" ? "success" : "error", "订阅链接已更新并重新拉取",
            `共 ${result.diff.total} 个节点，新增 ${result.diff.added}，消失 ${result.diff.removed}${result.diff.error ? ` · ${result.diff.error}` : ""}`);
        } else {
          notify("success", "来源设置已保存", form.name);
        }
      }
      setEditing(null);
      await reload(true);
    } catch (reason) {
      notify("error", "保存失败", errorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  const refresh = async (source: Source) => {
    setRefreshing(source.id);
    try {
      const result = await api.refreshSource(source.id);
      notify(result.diff.status === "ok" ? "success" : "error", result.diff.status === "ok" ? "节点已更新" : "拉取没有成功", `${source.name} · 共 ${result.diff.total}，新增 ${result.diff.added}，消失 ${result.diff.removed}${result.diff.error ? ` · ${result.diff.error}` : ""}`);
      await reload(true);
    } catch (reason) {
      notify("error", "刷新失败", errorMessage(reason));
    } finally {
      setRefreshing(null);
    }
  };

  if (loading && !data) return <LoadingBlock rows={6} />;
  return (
    <div className="space-y-4">
      {error ? <InlineError message={error} retry={() => void reload()} /> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4 text-[11px] text-muted">
          <span><strong className="mono mr-1 text-sm font-medium text-ink">{sources.length}</strong>个来源</span>
          <span><strong className="mono mr-1 text-sm font-medium text-ink">{sources.reduce((sum, source) => sum + source.nodeCount, 0)}</strong>条上游节点</span>
        </div>
        <Button variant="primary" icon={Plus} onClick={() => openEditor("new")}>添加订阅源</Button>
      </div>

      <Panel>
        {sources.length ? (
          <div className="scrollbar-thin overflow-x-auto">
            <table className="data-table min-w-[1050px]">
              <thead><tr><th>来源</th><th>健康状态</th><th>节点</th><th>套餐使用</th><th>刷新策略</th><th>上次巡检</th><th className="text-right">操作</th></tr></thead>
              <tbody>
                {sources.map((source) => {
                  const used = percent(source.quotaUsed, source.quotaTotal);
                  return (
                    <tr key={source.id} className={!source.enabled ? "opacity-55" : ""}>
                      <td>
                        <div className="flex items-center gap-2.5">
                          <span className="flex size-8 items-center justify-center rounded-lg bg-[#fff3ed] text-[#9c8068]"><RadioTower size={15} /></span>
                          <div><div className="max-w-[190px] truncate font-medium">{source.name}</div><div className="mt-0.5 max-w-[190px] truncate text-[9px] text-muted">{source.renameTemplate ? `命名模板 ${source.renameTemplate}` : source.namePrefix ? `统一前缀 ${source.namePrefix}` : "保留原始名"}</div></div>
                        </div>
                      </td>
                      <td><Badge tone={source.lastStatus === "ok" ? "success" : "danger"} dot>{statusLabel(source.lastStatus)}</Badge>{source.lastError ? <div className="mt-1 max-w-[130px] truncate text-[9px] text-[#b76551]" title={source.lastError}>{source.lastError}</div> : null}</td>
                      <td><span className="mono text-sm font-medium">{source.nodeCount}</span><span className="ml-1 text-[10px] text-muted">条</span>{source.missingCount ? <div className="mt-1 text-[9px] text-[#ad7c36]">{source.missingCount} 条已消失</div> : null}</td>
                      <td><div className="w-40"><div className="mono mb-1.5 text-[10px]">{formatBytes(source.quotaUsed)} <span className="text-muted">/ {formatBytes(source.quotaTotal)}</span></div><Progress value={used} tone={used > 90 ? "coral" : "mint"} /><div className="mono mt-1 text-[9px] text-muted">{used.toFixed(1)}%</div></div></td>
                      <td><div className="flex items-center gap-1.5 text-[11px]"><Clock3 size={12} className="text-muted" />每 {source.refreshMin} 分钟</div><div className="mt-1 text-[9px] text-muted">{source.enabled ? "自动拉取已开启" : "自动拉取已暂停"}</div></td>
                      <td><div className="text-[11px]">{formatRelativeTime(source.lastFetchAt)}</div><div className="mono mt-1 max-w-[125px] truncate text-[9px] text-muted" title={source.ua}>{source.ua}</div></td>
                      <td><div className="flex items-center justify-end gap-0.5">
                        <IconButton label={refreshing === source.id ? "正在刷新" : "立即刷新"} icon={RefreshCw} className={refreshing === source.id ? "animate-spin" : ""} disabled={refreshing !== null} onClick={() => void refresh(source)} />
                        {source.missingCount ? <IconButton
                label={`清理 ${source.missingCount} 个失效节点`}
                icon={Eraser}
                disabled={Boolean(refreshing)}
                className="hover:text-[#b84d4d]"
                onClick={async () => {
                  setRefreshing(source.id);
                  try {
                    const result = await api.pruneSource(source.id);
                    notify("success", "失效节点已清理", `${source.name} · 删除 ${result.removed} 个`);
                    await reload(true);
                  } catch (reason) {
                    notify("error", "清理失败", errorMessage(reason));
                  } finally {
                    setRefreshing(null);
                  }
                }}
              /> : null}
              <IconButton label={source.enabled ? "暂停自动拉取" : "开启自动拉取"} icon={source.enabled ? Pause : Play} onClick={async () => { await api.updateSource(source.id, { enabled: source.enabled ? 0 : 1 }).then(() => reload(true)).then(() => notify("success", source.enabled ? "已暂停自动拉取" : "已恢复自动拉取", source.name)).catch((reason) => notify("error", "状态修改失败", errorMessage(reason))); }} />
                        <IconButton label="编辑来源" icon={Edit3} onClick={() => openEditor(source)} />
                        <IconButton label="删除来源" icon={Trash2} className="hover:text-[#b84d4d]" onClick={() => setDeleting(source)} />
                      </div></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <EmptyState icon={<RadioTower size={21} />} title="还没有订阅源" description="添加一个订阅链接，SubHub 会立即识别节点并读取套餐信息。" action={<Button variant="primary" icon={Plus} onClick={() => openEditor("new")}>添加第一个来源</Button>} />}
      </Panel>
      <div className="flex items-start gap-2 px-1 text-[10px] leading-5 text-muted"><MoreHorizontal size={14} className="mt-0.5 shrink-0" /><p>删除来源会同时移除它的节点和覆盖规则；手动节点不受影响。URL 在服务端加密保存，这里不回显。</p></div>

      <Dialog open={editing !== null} onClose={() => setEditing(null)} title={editing === "new" ? "收留一个新订阅源" : "编辑订阅源"} description="带客户端 UA 能避免大多数上游 403；保存后会使用新设置。">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="来源名称"><input className="field" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="比如：朋友的机场" /></FormField>
          <FormField label="节点名前缀" hint="可选，用来区分同名节点"><input className="field" value={form.namePrefix} onChange={(event) => setForm({ ...form, namePrefix: event.target.value })} placeholder="朋友-" /></FormField>
          <div className="sm:col-span-2"><FormField label="命名模板（可选）" hint="变量：{prefix} 前缀 · {name} 原名 · {index} 序号 · {index0} 两位序号 · {type} 协议。留空则保持「前缀+原名」"><input className="field mono" value={form.renameTemplate ?? ""} onChange={(event) => setForm({ ...form, renameTemplate: event.target.value })} placeholder="例如：{prefix}{index0}" /></FormField><div className="mt-1 text-[10px] leading-5 text-muted">示例：<span className="mono">{form.namePrefix || "节点-"}{"{index0}"}</span> → <span className="mono">{form.namePrefix || "节点-"}01</span> · 模板只影响显示名，不改动上游数据；单个节点的手动改名仍然优先。</div></div>
          <div className="sm:col-span-2"><FormField label="订阅链接" hint={editing === "new" ? "" : "留空则保持当前链接不变；填了新链接会在保存后立刻重拉"}><input className="field mono" type="url" value={form.url ?? ""} onChange={(event) => setForm({ ...form, url: event.target.value })} placeholder={editing === "new" ? "https://…" : "留空 = 不修改（避免明文回显）"} /></FormField></div>
          <div className="sm:col-span-2"><FormField label="User-Agent" hint="默认模拟 Clash Verge"><input className="field mono" value={form.ua} onChange={(event) => setForm({ ...form, ua: event.target.value })} /></FormField></div>
          <FormField label="刷新间隔（分钟）"><input className="field mono" type="number" min={5} max={10080} value={form.refreshMin} onChange={(event) => setForm({ ...form, refreshMin: Number(event.target.value) })} /></FormField>
        </div>
        <div className="mt-6 flex justify-end gap-2"><Button onClick={() => setEditing(null)}>取消</Button><Button variant="primary" loading={saving} disabled={!form.name || (editing === "new" && !(form.url ?? "").trim())} onClick={() => void save()}>{editing === "new" ? "添加并拉取" : "保存设置"}</Button></div>
      </Dialog>

      <ConfirmDialog open={deleting !== null} onClose={() => setDeleting(null)} title="删除这个订阅源？" description={`「${deleting?.name ?? ""}」及其 ${deleting?.nodeCount ?? 0} 个节点会被删除，相关覆盖规则也无法恢复。`} confirmText="删除来源" loading={saving} onConfirm={async () => {
        if (!deleting) return;
        setSaving(true);
        try { await api.deleteSource(deleting.id); notify("success", "订阅源已删除", deleting.name); setDeleting(null); await reload(true); }
        catch (reason) { notify("error", "删除失败", errorMessage(reason)); }
        finally { setSaving(false); }
      }} />
    </div>
  );
}
