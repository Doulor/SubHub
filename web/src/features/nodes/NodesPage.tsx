import { Link2, ArrowDownUp, Check, ChevronLeft, ChevronRight, Edit3, Filter, Network, Plus, RotateCcw, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useApp } from "../../app/AppContext";
import { api, type ManualNodeInput } from "../../lib/api";
import { useDebouncedValue, useRemote } from "../../lib/hooks";
import type { NodeItem } from "../../lib/types";
import { errorMessage } from "../../lib/format";
import { Button, IconButton } from "../../components/ui/Button";
import { ImportDialog } from "./ImportDialog";
import { ConfirmDialog, Dialog, FormField } from "../../components/ui/Dialog";
import { Badge, EmptyState, LoadingBlock, Panel } from "../../components/ui/Primitives";
import { InlineError } from "../../components/ui/Feedback";

const PAGE_SIZE = 14;
type EditorState = { node: NodeItem; name: string; sortWeight: number; paramsPatch: string; enabled: boolean };
type ManualState = { id?: string; name: string; type: string; server: string; port: number; password: string; uuid: string; sni: string; username: string };
const EMPTY_MANUAL: ManualState = { name: "", type: "hysteria2", server: "", port: 443, password: "", uuid: "", sni: "", username: "" };

export default function NodesPage() {
  const { refreshKey, notify } = useApp();
  const { data, loading, error, reload } = useRemote(api.nodes, [refreshKey]);
  const [query, setQuery] = useState("");
  const [protocol, setProtocol] = useState("all");
  const [source, setSource] = useState("all");
  const [status, setStatus] = useState("active");
  const [sort, setSort] = useState<"name" | "type" | "server">("name");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [manual, setManual] = useState<ManualState | null>(null);
  const [importing, setImporting] = useState(false);
  const [deleting, setDeleting] = useState<NodeItem | null>(null);
  const [busy, setBusy] = useState(false);
  const search = useDebouncedValue(query);
  const nodes = useMemo(() => data?.nodes ?? [], [data]);
  const protocols = useMemo(() => [...new Set(nodes.map((node) => node.type))].sort(), [nodes]);
  const sources = useMemo(() => [...new Set(nodes.map((node) => node.sourceName ?? "手动添加"))].sort(), [nodes]);

  const filtered = useMemo(() => {
    const needle = search.toLowerCase();
    return nodes.filter((node) => {
      if (needle && !`${node.name} ${node.rawName} ${node.server}`.toLowerCase().includes(needle)) return false;
      if (protocol !== "all" && node.type !== protocol) return false;
      if (source !== "all" && (node.sourceName ?? "手动添加") !== source) return false;
      if (status === "missing" && !node.missing) return false;
      if (status === "overridden" && !node.overridden) return false;
      if (status === "manual" && node.kind !== "manual") return false;
      if (status === "disabled" && node.enabled) return false;
      if (status === "active" && (node.missing || !node.enabled)) return false;
      return true;
    }).sort((a, b) => String(a[sort]).localeCompare(String(b[sort]), "zh-CN", { numeric: true }));
  }, [nodes, search, protocol, source, status, sort]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const keyOf = (node: NodeItem) => `${node.kind}:${node.id}`;
  const allVisibleSelected = visible.length > 0 && visible.every((node) => selected.has(keyOf(node)));

  const mutate = async (action: () => Promise<unknown>, title: string): Promise<boolean> => {
    setBusy(true);
    try {
      await action();
      notify("success", title);
      setSelected(new Set());
      await reload(true);
      return true;
    } catch (reason) {
      notify("error", "操作失败", errorMessage(reason));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveEditor = async () => {
    if (!editor) return;
    const { node, name, sortWeight, paramsPatch, enabled } = editor;
    if (paramsPatch) {
      try { JSON.parse(paramsPatch); } catch { notify("error", "参数覆盖不是有效 JSON"); return; }
    }
    const saved = await mutate(async () => {
      if (node.kind === "manual") {
        await api.updateManualNode(node.id, { name, enabled: enabled ? 1 : 0, sort: sortWeight, ...(paramsPatch ? { params: JSON.parse(paramsPatch) as Record<string, unknown> } : {}) });
      } else {
        await api.overrideNode(node.kind, node.id, { nameOverride: name === node.rawName || name === `${node.name.split(" (")[0]}` && !node.overridden ? null : name, enabled: enabled ? 1 : 0, sortWeight, paramsPatch: paramsPatch || null });
      }
    }, "节点设置已保存");
    if (saved) setEditor(null);
  };

  const saveManual = async () => {
    if (!manual) return;
    setBusy(true);
    const params: Record<string, unknown> = { server: manual.server, port: manual.port };
    if (manual.type === "http") {
      // HTTPS 代理：mihomo 用 type: http + tls: true，字段名是 sni 而不是 servername
      params.tls = true;
      if (manual.username) params.username = manual.username;
      if (manual.password) params.password = manual.password;
      if (manual.sni) params.sni = manual.sni;
    } else {
      if (manual.type === "vless" || manual.type === "vmess") params.uuid = manual.uuid;
      else params.password = manual.password;
      if (manual.sni) params.servername = manual.sni;
    }
    if (manual.type === "vless") { params.network = "ws"; params.tls = true; params["ws-opts"] = { path: "/doulorws", headers: { Host: manual.sni || manual.server } }; }
    try {
      const input: ManualNodeInput = { name: manual.name, type: manual.type, params };
      if (manual.id) await api.updateManualNode(manual.id, input);
      else await api.createManualNode(input);
      notify("success", manual.id ? "手动节点已更新" : "手动节点已添加", manual.name);
      setManual(null);
      await reload(true);
    } catch (reason) { notify("error", "保存失败", errorMessage(reason)); }
    finally { setBusy(false); }
  };

  if (loading && !data) return <LoadingBlock rows={8} />;
  return (
    <div className="space-y-4">
      {error ? <InlineError message={error} retry={() => void reload()} /> : null}
      <Panel className="p-3">
        <div className="flex flex-col gap-2 xl:flex-row xl:items-center">
          <div className="relative min-w-0 flex-1 xl:max-w-sm"><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" /><input className="field pl-9" placeholder="搜名字、原名称或服务器…" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} /></div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:flex xl:flex-1">
            <select aria-label="协议筛选" className="field" value={protocol} onChange={(event) => { setProtocol(event.target.value); setPage(1); }}><option value="all">全部协议</option>{protocols.map((item) => <option key={item}>{item}</option>)}</select>
            <select aria-label="来源筛选" className="field" value={source} onChange={(event) => { setSource(event.target.value); setPage(1); }}><option value="all">全部来源</option>{sources.map((item) => <option key={item}>{item}</option>)}</select>
            <select aria-label="状态筛选" className="field" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="active">当前可用</option><option value="all">全部状态</option><option value="missing">已从源消失</option><option value="overridden">有覆盖规则</option><option value="disabled">已禁用</option><option value="manual">仅手动节点</option></select>
            <select aria-label="排序方式" className="field" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}><option value="name">按名称排序</option><option value="type">按协议排序</option><option value="server">按服务器排序</option></select>
          </div>
          <Button icon={Link2} onClick={() => setImporting(true)}>从链接导入</Button>
        <Button variant="primary" icon={Plus} onClick={() => setManual(EMPTY_MANUAL)}>手动节点</Button>
        </div>
      </Panel>

      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[10px] text-muted"><Filter size={12} /><span>找到 <strong className="mono text-ink">{filtered.length}</strong> 条节点</span>{search || protocol !== "all" || source !== "all" || status !== "active" ? <button className="text-[#b7664e] hover:underline" onClick={() => { setQuery(""); setProtocol("all"); setSource("all"); setStatus("active"); }}>清空筛选</button> : null}</div>
        {selected.size ? <div className="flex items-center gap-2 rounded-lg bg-[#fff0e8] px-2 py-1"><span className="mono px-1 text-[10px]">已选 {selected.size}</span><Button size="sm" icon={Check} loading={busy} onClick={() => void mutate(() => Promise.all([...selected].map((key) => { const [kind, id] = key.split(":"); return kind === "manual" ? api.updateManualNode(id, { enabled: 1 }) : api.overrideNode(kind as NodeItem["kind"], id, { enabled: 1 }); })), "所选节点已启用")}>批量启用</Button><Button size="sm" loading={busy} onClick={() => void mutate(() => Promise.all([...selected].map((key) => { const [kind, id] = key.split(":"); return kind === "manual" ? api.updateManualNode(id, { enabled: 0 }) : api.overrideNode(kind as NodeItem["kind"], id, { enabled: 0 }); })), "所选节点已禁用")}>批量禁用</Button></div> : null}
      </div>

      <Panel>
        {visible.length ? <div className="scrollbar-thin overflow-x-auto"><table className="data-table min-w-[960px]">
          <thead><tr><th className="w-10"><input type="checkbox" aria-label="选择本页全部节点" checked={allVisibleSelected} onChange={() => setSelected((current) => { const next = new Set(current); visible.forEach((node) => allVisibleSelected ? next.delete(keyOf(node)) : next.add(keyOf(node))); return next; })} /></th><th><span className="flex items-center gap-1">节点名称 <ArrowDownUp size={10} /></span></th><th>协议</th><th>服务器</th><th>归属</th><th>状态</th><th className="text-right">操作</th></tr></thead>
          <tbody>{visible.map((node) => {
            const key = keyOf(node);
            return <tr key={key} className={node.missing ? "opacity-50" : ""}>
              <td><input type="checkbox" aria-label={`选择 ${node.name}`} checked={selected.has(key)} onChange={() => setSelected((current) => { const next = new Set(current); next.has(key) ? next.delete(key) : next.add(key); return next; })} /></td>
              <td><div className="max-w-[290px] truncate font-medium" title={node.name}>{node.name}</div>{node.name !== node.rawName ? <div className="mt-0.5 max-w-[290px] truncate text-[9px] text-muted">原名：{node.rawName}</div> : null}</td>
              <td><Badge tone={node.type === "hysteria2" ? "coral" : node.type === "vless" ? "info" : "neutral"}>{node.type}</Badge></td>
              <td><div className="mono max-w-[190px] truncate text-[10px]" title={node.server}>{node.server}</div><div className="mono mt-0.5 text-[9px] text-muted">:{node.port}</div></td>
              <td><div className="max-w-[140px] truncate text-[10px]">{node.sourceName ?? "手动添加"}</div><div className="mt-0.5 text-[9px] text-muted">{node.kind === "manual" ? "自己的线路" : "跟随上游"}</div></td>
              <td><div className="flex flex-wrap gap-1">{!node.enabled ? <Badge tone="neutral">已禁用</Badge> : node.missing ? <Badge tone="warning">已消失</Badge> : <Badge tone="success" dot>可用</Badge>}{node.overridden ? <Badge tone="info">已覆盖</Badge> : null}</div></td>
              <td><div className="flex justify-end gap-0.5">
                {node.kind === "source_node" && node.overridden ? <IconButton label="清除覆盖" icon={RotateCcw} disabled={busy} onClick={() => void mutate(() => api.clearOverride(node.id), "已恢复上游原始设置")} /> : null}
                <IconButton label="编辑节点" icon={Edit3} disabled={busy} onClick={() => setEditor({ node, name: node.name, sortWeight: node.sortWeight, paramsPatch: node.paramsPatch ?? "", enabled: node.enabled })} />
                {node.kind === "manual" ? <IconButton label="删除手动节点" icon={Trash2} disabled={busy} className="hover:text-[#b84d4d]" onClick={() => setDeleting(node)} /> : null}
              </div></td>
            </tr>;
          })}</tbody>
        </table></div> : <EmptyState icon={<Network size={21} />} title="没找到这样的节点" description="换个关键词或清空筛选试试；如果节点库为空，可以先添加订阅源或手动节点。" />}
        <footer className="flex items-center justify-between border-t border-[#eeeeee] px-4 py-2.5 text-[10px] text-muted"><span>第 {currentPage} / {pages} 页 · 每页 {PAGE_SIZE} 条</span><div className="flex gap-1"><IconButton label="上一页" icon={ChevronLeft} disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} /><IconButton label="下一页" icon={ChevronRight} disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)} /></div></footer>
      </Panel>

      <Dialog open={editor !== null} onClose={() => setEditor(null)} title="调整节点" description={editor?.node.rawName}>
        {editor ? <div className="space-y-4">
          <FormField label={editor.node.kind === "manual" ? "节点名称" : "覆盖名称"} hint="订阅节点只修改本地显示，不污染上游数据"><input className="field" value={editor.name} onChange={(event) => setEditor({ ...editor, name: event.target.value })} /></FormField>
          <div className="grid grid-cols-2 gap-3"><FormField label="排序权重" hint="越小越靠前"><input className="field mono" type="number" value={editor.sortWeight} onChange={(event) => setEditor({ ...editor, sortWeight: Number(event.target.value) })} /></FormField><FormField label="使用状态"><select className="field" value={editor.enabled ? "1" : "0"} onChange={(event) => setEditor({ ...editor, enabled: event.target.value === "1" })}><option value="1">启用</option><option value="0">禁用</option></select></FormField></div>
          <FormField label="参数覆盖（JSON，可选）" hint='例如 {"port":8443}，会与节点参数浅合并'><textarea className="field mono min-h-24" value={editor.paramsPatch} onChange={(event) => setEditor({ ...editor, paramsPatch: event.target.value })} placeholder="{}" /></FormField>
          <div className="flex justify-end gap-2"><Button onClick={() => setEditor(null)}>取消</Button><Button variant="primary" loading={busy} onClick={saveEditor}>保存调整</Button></div>
        </div> : null}
      </Dialog>

      <Dialog open={manual !== null} onClose={() => setManual(null)} title="添加一条自己的线路" description="保存后立即进入节点库，可加入任意策略组。">
        {manual ? <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="节点名称"><input className="field" value={manual.name} onChange={(event) => setManual({ ...manual, name: event.target.value })} /></FormField>
          <FormField label="协议"><select className="field" value={manual.type} onChange={(event) => setManual({ ...manual, type: event.target.value })}><option>hysteria2</option><option>vless</option><option>trojan</option><option>ss</option><option value="http">http（HTTPS 代理）</option></select></FormField>
          <FormField label="服务器"><input className="field mono" value={manual.server} onChange={(event) => setManual({ ...manual, server: event.target.value })} placeholder="example.com" /></FormField>
          <FormField label="端口"><input className="field mono" type="number" value={manual.port} onChange={(event) => setManual({ ...manual, port: Number(event.target.value) })} /></FormField>
          {manual.type === "http" ? <>
            <FormField label="用户名（可选）"><input className="field mono" value={manual.username} onChange={(event) => setManual({ ...manual, username: event.target.value })} /></FormField>
            <FormField label="密码（可选）"><input className="field mono" type="password" value={manual.password} onChange={(event) => setManual({ ...manual, password: event.target.value })} /></FormField>
            <FormField label="TLS SNI（可选）" hint="一般留空；代理证书不匹配时再填"><input className="field mono" value={manual.sni} onChange={(event) => setManual({ ...manual, sni: event.target.value })} /></FormField>
          </> : manual.type === "vless" || manual.type === "vmess" ? <FormField label="UUID"><input className="field mono" value={manual.uuid} onChange={(event) => setManual({ ...manual, uuid: event.target.value })} /></FormField> : <FormField label="密码"><input className="field mono" type="password" value={manual.password} onChange={(event) => setManual({ ...manual, password: event.target.value })} /></FormField>}
          {manual.type === "http" ? null : <FormField label="SNI / Host"><input className="field mono" value={manual.sni} onChange={(event) => setManual({ ...manual, sni: event.target.value })} /></FormField>}
          <div className="flex justify-end gap-2 sm:col-span-2"><Button onClick={() => setManual(null)}>取消</Button><Button variant="primary" loading={busy} disabled={!manual.name || !manual.server || !manual.port} onClick={() => void saveManual()}>添加节点</Button></div>
        </div> : null}
      </Dialog>

      <ImportDialog
        open={importing}
        onClose={() => setImporting(false)}
        onImported={async () => { await reload(true); }}
      />

      <ConfirmDialog open={deleting !== null} onClose={() => setDeleting(null)} title="删除这条手动节点？" description={`「${deleting?.name ?? ""}」会从节点库和所有分组中失效，此操作不可撤销。`} confirmText="删除节点" loading={busy} onConfirm={() => { if (deleting) void mutate(() => api.deleteManualNode(deleting.id), "手动节点已删除").then(() => setDeleting(null)); }} />
    </div>
  );
}
