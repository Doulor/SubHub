import { Activity, ArrowDown, ArrowUp, Database, Info, UsersRound } from "lucide-react";
import { useMemo, useState } from "react";
import { useApp } from "../../app/AppContext";
import { api } from "../../lib/api";
import { useRemote } from "../../lib/hooks";
import { formatBytes } from "../../lib/format";
import { TrafficChart } from "../../components/charts/TrafficChart";
import { Badge, EmptyState, LoadingBlock, Panel, Progress } from "../../components/ui/Primitives";
import { InlineError } from "../../components/ui/Feedback";

const DAY_OPTIONS = [7, 30, 90];

export default function TrafficPage() {
  const { refreshKey } = useApp();
  const [days, setDays] = useState(7);
  // 空字符串 = 全部设备；否则只看这一个节点账号（即某个用户）
  const [account, setAccount] = useState("");
  const { data, loading, error, reload } = useRemote(
    () => api.traffic(days, account || undefined),
    [days, account, refreshKey],
  );
  // email -> 设备名 的映射，用来把「节点账号流量」归到「站内设备」
  const kr = useRemote(api.getKrAccounts, [refreshKey]);
  const ownerOf = useMemo(() => {
    const map = new Map<string, string>();
    for (const account of kr.data?.accounts ?? []) {
      if (account.boundTo) map.set(account.email, account.boundTo);
    }
    return map;
  }, [kr.data]);

  // 按设备聚合（未绑定的账号归到「未绑定设备」）
  const byDevice = useMemo(() => {
    const map = new Map<string, { label: string; up: number; down: number; accounts: string[] }>();
    for (const account of data?.accounts ?? []) {
      const owner = ownerOf.get(account.account);
      const key = owner ?? "__unbound__";
      const entry = map.get(key) ?? { label: owner ?? "未绑定设备", up: 0, down: 0, accounts: [] };
      entry.up += account.up;
      entry.down += account.down;
      entry.accounts.push(`${account.account}·${account.proto}`);
      map.set(key, entry);
    }
    return [...map.entries()]
      .map(([key, value]) => ({ key, ...value }))
      .sort((a, b) => b.up + b.down - (a.up + a.down));
  }, [data, ownerOf]);
  const accounts = data?.accounts ?? [];
  const series = data?.series ?? [];
  // 用曲线本身汇总：未筛选时等于全量，选中账号时就是该用户的总量
  const up = series.reduce((sum, point) => sum + point.up, 0);
  const down = series.reduce((sum, point) => sum + point.down, 0);
  const total = up + down;
  const max = Math.max(1, ...accounts.map((account) => account.up + account.down));

  if (loading && !data) return <LoadingBlock rows={7} />;
  return (
    <div className="space-y-4">
      {error ? <InlineError message={error} retry={() => void reload()} /> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-[10px] text-muted"><Database size={13} /><span>来自韩国机旁路采集 · 每 5 分钟增量上报</span></div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="field h-8 w-auto py-0 text-[10px]"
            value={account}
            onChange={(event) => setAccount(event.target.value)}
            aria-label="按用户查看"
          >
            <option value="">全部设备</option>
            {(kr.data?.accounts ?? []).map((item) => (
              <option key={item.email} value={item.email}>
                {item.boundTo ? `${item.boundTo}（${item.email}）` : item.email}
              </option>
            ))}
          </select>
          <div className="flex rounded-lg border border-[#e5e5e5] bg-[#ffffff] p-1">{DAY_OPTIONS.map((option) => <button key={option} className={`rounded-md px-3 py-1.5 text-[10px] transition ${days === option ? "bg-[#fff0e8] text-[#584d40]" : "text-muted hover:text-ink"}`} onClick={() => setDays(option)}>近 {option} 天</button>)}</div>
        </div>
      </div>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: account ? "该用户流量" : "总流量", value: formatBytes(total), icon: Activity, note: account ? `${account} · 近 ${days} 天` : `${days} 天上下行合计` },
          { label: "下载", value: formatBytes(down), icon: ArrowDown, note: `${total ? ((down / total) * 100).toFixed(1) : 0}% 的总流量` },
          { label: "上传", value: formatBytes(up), icon: ArrowUp, note: `${total ? ((up / total) * 100).toFixed(1) : 0}% 的总流量` },
          { label: account ? "曲线点" : "活跃账号", value: account ? String(series.length) : String(accounts.length), icon: UsersRound, note: account ? `近 ${days} 天 · 已按时间聚合` : `${series.length} 个聚合时间点` },
        ].map(({ label, value, icon: Icon, note }) => <article key={label} className="paper p-4"><div className="flex items-center justify-between"><span className="text-[10px] text-muted">{label}</span><Icon size={14} className="text-[#a59d8f]" /></div><div className="mono mt-2 truncate text-xl font-semibold tracking-[-.04em]">{value}</div><div className="mt-1.5 text-[9px] text-muted">{note}</div></article>)}
      </section>

      <section className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(320px,.85fr)]">
        <Panel
          title={account ? `${ownerOf.get(account) ?? account} · 近 ${days} 天流量趋势` : `近 ${days} 天流量趋势`}
          description={account ? `只看 ${account} 这一个账号，悬停查看每段时间的明细` : "曲线为每段时间的上下行合计，悬停查看明细与平均速率"}
          action={<Badge tone="success" dot>实时采集</Badge>}
        >
          <div className="p-4">{series.length ? <TrafficChart data={series} height={280} bucketSec={data?.bucketSec ?? 3600} /> : <EmptyState icon={<Activity size={22} />} title="这段时间还没有流量" description="采集器只在有真实增量时上报。不是连接失败，也不需要用假数据填满图表。" />}</div>
        </Panel>
        <Panel title="设备流量簿" description={`按近 ${days} 天总用量排序 · 点一行即可只看这个用户`}>
          <div className="divide-y divide-[#f0f0f0]">
            {byDevice.map((device, index) => <div
              key={device.key}
              className={`px-4 py-3.5 transition ${account && ownerOf.get(account) === device.label ? "bg-[#fff8f3]" : ""} ${device.key !== "__unbound__" ? "cursor-pointer hover:bg-[#fafafa]" : ""}`}
              onClick={() => {
                if (device.key === "__unbound__") return;
                const target = byDevice[index].accounts[0]?.split("·")[0] ?? "";
                setAccount((current) => (current === target ? "" : target));
              }}
            >
              <div className="flex items-center gap-2"><span className="mono w-4 text-[9px] text-[#aaa499]">{index + 1}</span><span className="min-w-0 flex-1 truncate text-[11px] font-medium">{device.label}</span>{device.key === "__unbound__" ? <Badge tone="warning">未绑定</Badge> : <Badge tone="success">已绑定</Badge>}<span className="mono text-[10px] font-medium">{formatBytes(device.up + device.down)}</span></div>
              <div className="ml-6 mt-2"><Progress value={((device.up + device.down) / max) * 100} tone={index === 0 ? "coral" : "mint"} /><div className="mono mt-1.5 flex justify-between text-[9px] text-muted"><span>↓ {formatBytes(device.down)}</span><span>↑ {formatBytes(device.up)}</span></div>
              <div className="mt-1.5 truncate text-[9px] text-[#a8a49a]">账号：{device.accounts.join("、")}</div></div>
            </div>)}
            {!byDevice.length ? <div className="px-4 py-10 text-center text-[11px] text-muted">暂无流量记录</div> : null}
          </div>
        </Panel>
      </section>
      <div className="flex items-start gap-2 rounded-xl border border-[#f0ded3] bg-[#fff8f3] px-3.5 py-3 text-[10px] leading-5 text-[#8d7d68]"><Info size={14} className="mt-0.5 shrink-0" /><p>这里统计的是自建节点的实际上报用量，与「订阅源」页上游套餐配额是两个口径。hy2 重启或 x-ui 重置计数器后，该小段流量可能无法补记。</p></div>
    </div>
  );
}
