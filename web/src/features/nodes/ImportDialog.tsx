import { useMemo, useState } from "react";
import { Link2, AlertTriangle, CheckCircle2 } from "lucide-react";
import { api } from "../../lib/api";
import { useRemote } from "../../lib/hooks";
import { errorMessage } from "../../lib/format";
import { parseShareLinks } from "../../lib/share-link";
import { useApp } from "../../app/AppContext";
import { Button } from "../../components/ui/Button";
import { Dialog, FormField } from "../../components/ui/Dialog";
import { Badge } from "../../components/ui/Primitives";

const EXAMPLE = `vless://uuid@example.com:443?security=tls&type=ws&host=example.com&sni=example.com&path=%2F&encryption=none#我的节点
vmess://eyJ2IjoiMiIsInBzIjoi5rWL6K+VIiwiYWRkIjoiZXhhbXBsZS5jb20iLCJwb3J0IjoiNDQzIiwiaWQiOiJ1dWlkIiwibmV0Ijoid3MiLCJ0bHMiOiJ0bHMifQ==`;

/**
 * 从分享链接批量导入节点。
 * 支持 vless / vmess / trojan / hysteria2，一行一条，可混着贴。
 */
export function ImportDialog({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported: () => Promise<void> }) {
  const { notify } = useApp();
  const [text, setText] = useState("");
  const [group, setGroup] = useState("");
  const [busy, setBusy] = useState(false);
  const groupsRemote = useRemote(api.groups, [open]);
  const groups = (groupsRemote.data?.groups ?? []).filter((item) => item.type === "select");

  const parsed = useMemo(() => parseShareLinks(text), [text]);
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const node of parsed.nodes) map.set(node.type, (map.get(node.type) ?? 0) + 1);
    return [...map.entries()];
  }, [parsed.nodes]);

  const submit = async () => {
    if (!parsed.nodes.length) return;
    setBusy(true);
    const created: string[] = [];
    const failed: string[] = [];
    try {
      for (const node of parsed.nodes) {
        try {
          const result = await api.createManualNode({ name: node.name, type: node.type, params: node.params, enabled: 1 });
          created.push(result.id);
        } catch (reason) {
          failed.push(`${node.name}：${errorMessage(reason)}`);
        }
      }
      // 可选：把新节点追加到指定分组
      if (group && created.length) {
        try {
          const current = await api.groupMembers(group);
          const members = current.members.map((item) => ({ kind: item.kind, id: item.id }));
          for (const id of created) members.push({ kind: "manual", id });
          await api.setGroupMembers(group, members);
        } catch (reason) {
          notify("error", "节点已创建，但加入分组失败", errorMessage(reason));
        }
      }
      notify(
        failed.length ? "error" : "success",
        `导入完成：成功 ${created.length} 条`,
        failed.length ? `${failed.length} 条失败：${failed[0]}` : parsed.nodes.map((n) => n.name).join("、"),
      );
      if (created.length) {
        setText("");
        await onImported();
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="从链接导入节点"
      description="一行一条，支持 vless / vmess / trojan / hysteria2，可混着贴；重复的会自动跳过"
      wide
      footer={<>
        <Button onClick={onClose}>取消</Button>
        <Button variant="primary" loading={busy} disabled={!parsed.nodes.length} onClick={() => void submit()}>
          导入 {parsed.nodes.length ? `${parsed.nodes.length} 个节点` : ""}
        </Button>
      </>}
    >
      <div className="space-y-3">
        <textarea
          className="field mono min-h-[140px] w-full resize-y leading-5"
          value={text}
          placeholder={EXAMPLE}
          onChange={(event) => setText(event.target.value)}
          spellCheck={false}
        />

        {text.trim() ? (
          <div className="rounded-lg border border-[#eee] bg-[#fafafa] p-3 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={parsed.nodes.length ? "success" : "warning"}>
                识别到 {parsed.nodes.length} 条
              </Badge>
              {counts.map(([type, count]) => <Badge key={type} tone="info">{type} × {count}</Badge>)}
              {parsed.issues.length ? <Badge tone="danger">失败 {parsed.issues.length} 条</Badge> : null}
            </div>
            {parsed.nodes.length ? (
              <ul className="mt-2 space-y-1">
                {parsed.nodes.slice(0, 6).map((node, index) => (
                  <li key={`${node.name}-${index}`} className="flex items-center gap-1.5 text-[10px] text-[#5c574e]">
                    <CheckCircle2 size={11} className="shrink-0 text-[#6e8e77]" />
                    <span className="truncate">{node.name}</span>
                    <span className="mono shrink-0 text-[9px] text-muted">{String(node.params.server)}:{String(node.params.port)}</span>
                  </li>
                ))}
                {parsed.nodes.length > 6 ? <li className="text-[10px] text-muted">…另有 {parsed.nodes.length - 6} 条</li> : null}
              </ul>
            ) : null}
            {parsed.issues.length ? (
              <ul className="mt-2 space-y-1">
                {parsed.issues.slice(0, 3).map((issue, index) => (
                  <li key={index} className="flex items-start gap-1.5 text-[10px] text-[#b84d4d]">
                    <AlertTriangle size={11} className="mt-0.5 shrink-0" />
                    <span className="truncate">{issue.error}<span className="ml-1 text-[#b9b3a8]">（{issue.raw.slice(0, 28)}…）</span></span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : (
          <p className="flex items-center gap-1.5 text-[10px] text-muted">
            <Link2 size={12} />
            把客户端里「分享 / 复制链接」得到的地址粘进来就行，不用再手填服务器、UUID、ws 路径。
          </p>
        )}

        <FormField label="顺带加入分组（可选）" hint="只列出可手动选择的 select 组">
          <select className="field" value={group} onChange={(event) => setGroup(event.target.value)}>
            <option value="">不加入，稍后自己拖</option>
            {groups.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </FormField>
      </div>
    </Dialog>
  );
}
