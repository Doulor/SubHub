import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Check, Copy, QrCode } from "lucide-react";
import { LoadingBlock, Panel } from "../../components/ui/Primitives";
import { Button } from "../../components/ui/Button";
import { PortalShell, type PortalPage } from "../../components/layout/PortalShell";
import { formatBytes, formatRelativeTime } from "../../lib/format";
import { PortalError, portalGet, portalToken, type PortalOverview } from "../../lib/portal";
import { PortalSub } from "./PortalSub";

const PortalNodes = lazy(() => import("./PortalNodes"));
const PortalTraffic = lazy(() => import("./PortalTraffic"));
const PortalDevices = lazy(() => import("./PortalDevices"));

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2 text-[11px]">
      <span className="text-muted">{label}</span>
      <span className="text-right">{value}</span>
    </div>
  );
}

function TrafficCard({ title, up, down }: { title: string; up: number; down: number }) {
  return (
    <div className="rounded-xl border border-[#eee] bg-[#fdfcfa] p-4">
      <div className="text-[10px] text-muted">{title}</div>
      <div className="mono mt-1 text-2xl font-medium tracking-tight">{formatBytes(up + down)}</div>
      <div className="mt-2 flex items-center gap-3 text-[10px] text-muted">
        <span className="flex items-center gap-1"><ArrowUp size={11} className="text-[#6b9b87]" />{formatBytes(up)}</span>
        <span className="flex items-center gap-1"><ArrowDown size={11} className="text-[#df876d]" />{formatBytes(down)}</span>
      </div>
    </div>
  );
}

export function PortalApp({ token }: { token: string }) {
  const [tab, setTab] = useState<PortalPage>("overview");
  const [data, setData] = useState<PortalOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  const [activeToken, setActiveToken] = useState(token);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await portalGet<PortalOverview>("overview", activeToken);
      setData(next);
      setActiveToken(portalToken() ?? activeToken);
      setError(null);
    } catch (reason) {
      setError(reason instanceof PortalError ? reason.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, [activeToken]);

  useEffect(() => { void load(); }, [load]);

  const copySubscribe = async () => {
    if (!data) return;
    const base = `${window.location.origin}/sub/${activeToken}`;
    const url = data.client.format === "clash" ? base : `${base}?format=${data.client.format}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { /* 剪贴板不可用时静默失败 */ }
  };

  if (loading && !data) {
    return <div className="mx-auto max-w-3xl px-4 py-16"><LoadingBlock rows={5} /></div>;
  }

  if (error && !data) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center justify-center px-6 py-24 text-center">
        <div className="grid size-14 place-items-center rounded-2xl bg-[#fdeeea] text-2xl">⛔</div>
        <h1 className="mt-4 text-base font-medium">打不开这个订阅面板</h1>
        <p className="mt-2 text-xs text-muted">{error}</p>
        <p className="mt-6 text-[10px] text-muted">
          链接可能已被重置，或者这个订阅已被停用。请向 Doulor 索取新的面板地址。
        </p>
      </div>
    );
  }

  if (!data) return null;

  return (
    <PortalShell
      page={tab}
      onNavigate={setTab}
      onRefresh={() => void load()}
      refreshing={loading}
      clientName={data.client.name}
    >
      <div className="space-y-4">
        {tab === "overview" ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <TrafficCard title="近 30 天" up={data.traffic.month.up} down={data.traffic.month.down} />
              <TrafficCard title="近 24 小时" up={data.traffic.today.up} down={data.traffic.today.down} />
            </div>

            <div className="flex flex-wrap gap-2">
              <Button variant="primary" icon={copied ? Check : Copy} onClick={() => void copySubscribe()}>
                {copied ? "已复制" : "复制订阅链接"}
              </Button>
              <Button icon={QrCode} onClick={() => setTab("sub")}>显示二维码</Button>
            </div>

            <Panel title="订阅状态" description="客户端最近一次拉取订阅的记录">
              <div className="divide-y divide-[#f1efec] px-4 py-1">
                <Row
                  label="上次同步"
                  value={data.lastFetch ? formatRelativeTime(data.lastFetch.ts) : "还没有拉取过"}
                />
                <Row label="客户端" value={data.lastFetch?.ua ? data.lastFetch.ua.split("/")[0] : "—"} />
                <Row label="来源地区" value={data.lastFetch?.country ?? "—"} />
                <Row label="配置格式" value={data.client.format} />
              </div>
            </Panel>

            <Panel title="配置概况">
              <div className="divide-y divide-[#f1efec] px-4 py-1">
                <Row label="可用节点" value={<span className="mono">{data.nodes.total} 个</span>} />
                <Row label="分组" value={<span className="mono">{data.nodes.groups} 个</span>} />
                <Row
                  label="自建节点"
                  value={data.selfHosted
                    ? [data.selfHosted.hasHy2 ? "Hysteria2" : null, data.selfHosted.hasUuid ? "VLESS" : null].filter(Boolean).join(" · ") || "—"
                    : "未开通"}
                />
                <Row label="流量采集" value={<span className="mono">{data.traffic.samples} 个采样点</span>} />
              </div>
            </Panel>

            <p className="px-1 text-[10px] leading-relaxed text-muted">
              流量数据每 5 分钟采集一次。本页面地址就是你的凭据，不要转发给他人；
              链接泄露后可在「订阅」页重置，旧地址会立刻失效。
            </p>
          </>
        ) : null}

        {tab === "sub" ? <PortalSub token={activeToken} client={data.client} onRotated={() => void load()} /> : null}

        <Suspense fallback={tab === "nodes" || tab === "traffic" || tab === "devices" ? <LoadingBlock rows={4} /> : null}>
          {tab === "nodes" ? <PortalNodes token={activeToken} /> : null}
          {tab === "traffic" ? <PortalTraffic token={activeToken} /> : null}
          {tab === "devices" ? <PortalDevices token={activeToken} /> : null}
        </Suspense>
      </div>
    </PortalShell>
  );
}
