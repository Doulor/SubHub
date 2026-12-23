import { Activity, ArrowUpRight, CheckCircle2, CircleAlert, Clock3, Network, RadioTower, Router, UsersRound } from "lucide-react";
import CountUp from "../../components/react-bits/CountUp";
import { ProtocolDonut, TrafficChart } from "../../components/charts/TrafficChart";
import { Badge, LoadingBlock, Panel, Progress } from "../../components/ui/Primitives";
import { InlineError } from "../../components/ui/Feedback";
import { useApp } from "../../app/AppContext";
import { api } from "../../lib/api";
import { formatBytes, formatDate, formatRelativeTime, percent, statusLabel } from "../../lib/format";
import { useRemote } from "../../lib/hooks";

export default function OverviewPage() {
  const { refreshKey, navigate } = useApp();
  const { data, loading, error, reload } = useRemote(
    () => Promise.all([api.overview(), api.traffic(7)]),
    [refreshKey],
  );

  if (loading && !data) return <LoadingBlock rows={7} />;
  if (error && !data) return <InlineError message={error} retry={() => void reload()} />;
  if (!data) return null;
  const [overview, traffic] = data;
  const totalTraffic = traffic.accounts.reduce((sum, account) => sum + account.up + account.down, 0);
  const healthy = overview.sources.filter((source) => source.lastStatus === "ok" && source.enabled).length;

  const stats = [
    { label: "在线节点", value: overview.totals.nodes, suffix: " 条", note: `${overview.totals.manualNodes} 条来自手动添加`, icon: Network, color: "coral" },
    { label: "订阅源", value: overview.totals.sources, suffix: " 个", note: `${healthy} 个状态健康`, icon: RadioTower, color: "mint" },
    { label: "设备钥匙", value: overview.totals.clients, suffix: " 把", note: `${overview.totals.groups} 个可用策略组`, icon: Router, color: "blue" },
    { label: "7 天流量", value: totalTraffic / 1024 ** 3, suffix: " GB", note: `${traffic.accounts.length} 个账号有记录`, icon: Activity, color: "amber", decimals: 2 },
  ];

  return (
    <div className="space-y-4">
      {error ? <InlineError message={error} retry={() => void reload()} /> : null}
      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {stats.map(({ label, value, suffix, note, icon: Icon, color, decimals }, index) => (
          <article key={label} className="paper stagger-in relative overflow-hidden p-4" style={{ animationDelay: `${index * 45}ms` }}>
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-medium tracking-wide text-muted">{label}</span>
              <span className={`flex size-7 items-center justify-center rounded-lg ${color === "coral" ? "bg-[#fff0e8] text-[#ce6a4e]" : color === "mint" ? "bg-[#e9f4ee] text-[#528975]" : color === "blue" ? "bg-[#edf3f7] text-[#6b879b]" : "bg-[#fff0e8] text-[#c77758]"}`}>
                <Icon size={14} strokeWidth={1.7} />
              </span>
            </div>
            <div className="mono mt-2 text-[26px] font-semibold tracking-[-.055em] text-[#34322d]">
              <CountUp to={value} decimals={decimals ?? 0} duration={0.65} trigger="load" />
              <span className="ml-1 font-sans text-[11px] font-normal tracking-normal text-muted">{suffix.trim()}</span>
            </div>
            <div className="mt-1.5 text-[10px] text-[#9a978d]">{note}</div>
          </article>
        ))}
      </section>

      <section className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(300px,.8fr)]">
        <Panel
          title="近 7 天的数据足迹"
          description={`共 ${formatBytes(totalTraffic)} · 按采集时间汇总上下行`}
          action={<button className="flex items-center gap-1 text-[10px] text-[#a07761] hover:text-[#c05e43]" onClick={() => navigate("traffic")}>完整流量 <ArrowUpRight size={12} /></button>}
        >
          <div className="px-4 pb-3 pt-4">
            {traffic.series.length ? <TrafficChart data={traffic.series} height={205} bucketSec={traffic.bucketSec} /> : (
              <div className="flex h-[190px] flex-col items-center justify-center text-center">
                <Activity size={24} className="mb-3 text-[#c5beb0]" />
                <div className="text-xs font-medium">流量本刚翻开</div>
                <p className="mt-1 text-[10px] text-muted">采集器每 5 分钟记录一次，有真实用量后会出现在这里。</p>
              </div>
            )}
          </div>
        </Panel>
        <Panel title="节点口味" description="按协议统计当前可用节点" action={<Badge tone="success" dot>实时</Badge>}>
          <div className="p-5"><ProtocolDonut data={overview.byType} /></div>
          <div className="mx-5 mb-5 flex items-center justify-between rounded-xl bg-[#fafafa] px-3 py-2.5 text-[10px]">
            <span className="text-muted">从上游消失的节点</span>
            <span className={`mono font-medium ${overview.totals.missing ? "text-[#b27932]" : "text-[#528975]"}`}>{overview.totals.missing}</span>
          </div>
        </Panel>
      </section>

      <section className="grid gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(340px,1fr)]">
        <Panel
          title="订阅源值班表"
          description="上游套餐量由来源方上报，不等同于实际流量统计"
          action={<button className="text-[10px] text-[#a07761] hover:text-[#c05e43]" onClick={() => navigate("sources")}>管理来源 →</button>}
        >
          <div className="divide-y divide-[#f0f0f0]">
            {overview.sources.map((source) => {
              const used = percent(source.quotaUsed, source.quotaTotal);
              return (
                <div key={source.id} className="grid gap-3 px-4 py-3.5 sm:grid-cols-[minmax(150px,1fr)_minmax(150px,.9fr)_110px] sm:items-center">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-xs font-medium">{source.name}</span>
                      <Badge tone={source.lastStatus === "ok" ? "success" : "danger"}>{statusLabel(source.lastStatus)}</Badge>
                    </div>
                    <div className="mt-1 text-[10px] text-muted">{source.nodeCount} 节点 · {formatRelativeTime(source.lastFetchAt)}更新</div>
                  </div>
                  <div>
                    <div className="mb-1.5 flex justify-between text-[9px] text-muted"><span>套餐使用</span><span className="mono">{used.toFixed(1)}%</span></div>
                    <Progress value={used} tone={used > 90 ? "coral" : "mint"} />
                    <div className="mono mt-1.5 text-[9px] text-[#99958a]">{formatBytes(source.quotaUsed)} / {formatBytes(source.quotaTotal)}</div>
                  </div>
                  <div className="flex items-center gap-2 text-[10px] text-muted sm:justify-end">
                    {source.lastStatus === "ok" ? <CheckCircle2 size={14} className="text-[#6c9b85]" /> : <CircleAlert size={14} className="text-[#c16a52]" />}
                    {source.enabled ? "自动巡检中" : "已暂停"}
                  </div>
                </div>
              );
            })}
          </div>
        </Panel>

        <Panel title="刚刚谁来过" description="最近的客户端订阅拉取" action={<Clock3 size={14} className="text-[#aaa499]" />}>
          <div className="divide-y divide-[#f0f0f0]">
            {overview.recentFetches.length ? overview.recentFetches.slice(0, 6).map((fetch, index) => (
              <div key={`${fetch.ts}-${index}`} className="flex items-center gap-3 px-4 py-2.5">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#f5f5f5] text-[#8d897e]"><UsersRound size={13} /></span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[11px] font-medium">{fetch.clientName ?? "未知设备"}</div>
                  <div className="mt-0.5 truncate text-[9px] text-muted">{fetch.ua ?? "未知客户端"}</div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-[10px] text-[#77746b]">{formatRelativeTime(fetch.ts)}</div>
                  <div className="mono mt-0.5 text-[9px] text-[#aaa69c]">{fetch.format} · {fetch.country ?? "—"}</div>
                </div>
              </div>
            )) : <div className="px-4 py-10 text-center text-xs text-muted">还没有设备来取过订阅。</div>}
          </div>
          {overview.recentFetches.length ? <div className="border-t border-[#f0f0f0] px-4 py-2 text-right text-[9px] text-muted">最近一条：{formatDate(overview.recentFetches[0].ts)}</div> : null}
        </Panel>
      </section>
    </div>
  );
}
