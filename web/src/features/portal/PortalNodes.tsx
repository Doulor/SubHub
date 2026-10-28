import { useEffect, useState } from "react";
import { ChevronDown, Server } from "lucide-react";
import { Badge, EmptyState, LoadingBlock, Panel } from "../../components/ui/Primitives";
import { cn } from "../../lib/utils";
import { PortalError, portalGet, type PortalNodeGroup } from "../../lib/portal";

export default function PortalNodes({ token }: { token: string }) {
  const [groups, setGroups] = useState<PortalNodeGroup[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = await portalGet<{ ok: boolean; groups: PortalNodeGroup[] }>("nodes", token);
        if (!active) return;
        setGroups(data.groups);
        // 默认把第一个分组展开，其余折叠，免得一屏几百行
        setOpen(data.groups.length ? { [data.groups[0].name]: true } : {});
      } catch (reason) {
        if (active) setError(reason instanceof PortalError ? reason.message : "加载失败");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [token]);

  if (loading) return <LoadingBlock rows={4} />;
  if (error) return <EmptyState title="看不到节点结构" description={error} />;

  return (
    <>
      <Panel
        title="配置里的节点"
        description="只展示结构，具体地址和凭据不会显示在页面上"
        action={<Badge tone="neutral">{groups.length} 个分组</Badge>}
      >
        <div className="divide-y divide-[#f1efec]">
          {groups.map((group) => {
            const expanded = Boolean(open[group.name]);
            const nodes = group.items.filter((item) => item.kind === "node");
            const children = group.items.filter((item) => item.kind === "group");
            return (
              <div key={group.name}>
                <button
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-[#fdfbf8]"
                  onClick={() => setOpen((current) => ({ ...current, [group.name]: !current[group.name] }))}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <ChevronDown
                      size={13}
                      className={cn("shrink-0 text-muted transition", expanded ? "" : "-rotate-90")}
                    />
                    <span className="truncate text-[12px] font-medium">{group.name}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="mono text-[10px] text-muted">{group.count} 个</span>
                    <Badge tone={group.type === "url-test" ? "info" : "neutral"}>{group.type}</Badge>
                  </div>
                </button>

                {expanded ? (
                  <div className="space-y-1 px-4 pb-3">
                    {children.map((child) => (
                      <div key={child.name} className="flex items-center gap-2 pl-6 text-[10px] text-muted">
                        <span className="truncate">↳ {child.name}</span>
                        <span className="shrink-0 rounded bg-[#f5f2ee] px-1.5 py-0.5 text-[9px]">子分组</span>
                      </div>
                    ))}
                    {nodes.map((node, index) => (
                      <div
                        key={`${node.name}-${index}`}
                        className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 pl-6 text-[11px] transition hover:bg-[#fdfbf8]"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Server size={11} className="shrink-0 text-[#c0b8ab]" />
                          <span className="truncate">{node.name}</span>
                        </span>
                        <span className={cn(
                          "mono shrink-0 rounded px-1.5 py-0.5 text-[9px]",
                          node.type === "hysteria2" ? "bg-[#eef5f1] text-[#4f7a66]" : "bg-[#f5f2ee] text-[#8a8378]",
                        )}>
                          {node.type}
                        </span>
                      </div>
                    ))}
                    {!nodes.length && !children.length ? (
                      <div className="pl-6 text-[10px] text-muted">这个分组是空的</div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </Panel>

      <p className="px-1 text-[10px] leading-relaxed text-muted">
        上游订阅来的节点只显示编号（如 #01），它们的名称里的域名不会展示；
        名称能看懂的（比如你自己起的备注）照原样显示。
      </p>
    </>
  );
}
