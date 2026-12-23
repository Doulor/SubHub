import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { EmptyState, LoadingBlock, Panel } from "../../components/ui/Primitives";
import { TrafficChart } from "../../components/charts/TrafficChart";
import { formatBytes, formatDate } from "../../lib/format";
import { cn } from "../../lib/utils";
import { PortalError, portalGet, type PortalTrafficPoint } from "../../lib/portal";

const RANGES = [7, 30, 90] as const;

export default function PortalTraffic({ token }: { token: string }) {
  const [days, setDays] = useState<number>(7);
  const [series, setSeries] = useState<PortalTrafficPoint[]>([]);
  const [totals, setTotals] = useState({ up: 0, down: 0 });
  const [bucketSec, setBucketSec] = useState(3600);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    (async () => {
      try {
        const data = await portalGet<{
          ok: boolean;
          bucketSec?: number;
          series: PortalTrafficPoint[];
          totals: { up: number; down: number };
        }>("traffic", undefined, { days: String(days) });
        if (!active) return;
        setSeries(data.series);
        setBucketSec(data.bucketSec ?? 3600);
        setTotals(data.totals);
        setError(null);
      } catch (reason) {
        if (active) setError(reason instanceof PortalError ? reason.message : "加载失败");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [token, days]);

  // 采样点按天聚合成明细表
  const daily = useMemo(() => {
    const map = new Map<number, { up: number; down: number }>();
    for (const point of series) {
      const day = Math.floor(point.ts / 86400) * 86400;
      const current = map.get(day) ?? { up: 0, down: 0 };
      current.up += point.up;
      current.down += point.down;
      map.set(day, current);
    }
    return [...map.entries()]
      .map(([day, value]) => ({ day, ...value }))
      .sort((a, b) => b.day - a.day);
  }, [series]);

  return (
    <>
      <div className="flex items-center gap-1.5">
        {RANGES.map((range) => (
          <button
            key={range}
            onClick={() => setDays(range)}
            className={cn(
              "rounded-lg px-2.5 py-1 text-[11px] transition",
              days === range ? "bg-[#fff0e8] font-medium text-[#9c5a42]" : "text-muted hover:bg-[#f5f2ee]",
            )}
          >
            近 {range} 天
          </button>
        ))}
      </div>

      <Panel
        title={`近 ${days} 天流量`}
        description="每 5 分钟采集一次，按你绑定的账号统计"
        action={
          <div className="flex items-center gap-3 text-[10px]">
            <span className="flex items-center gap-1 text-muted"><ArrowUp size={11} className="text-[#6b9b87]" />{formatBytes(totals.up)}</span>
            <span className="flex items-center gap-1 text-muted"><ArrowDown size={11} className="text-[#df876d]" />{formatBytes(totals.down)}</span>
          </div>
        }
      >
        <div className="p-4">
          {loading ? <LoadingBlock rows={3} />
            : series.length ? <TrafficChart data={series} height={200} bucketSec={bucketSec} />
            : <EmptyState title="还没有采集到流量" description="账号刚开始使用时，通常要等几分钟才会有第一个采样点。" />}
        </div>
      </Panel>

      {daily.length ? (
        <Panel title="每日明细">
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="border-b border-[#f1efec] text-[10px] text-muted">
                  <th className="px-4 py-2 text-left font-normal">日期</th>
                  <th className="px-4 py-2 text-right font-normal">上行</th>
                  <th className="px-4 py-2 text-right font-normal">下行</th>
                  <th className="px-4 py-2 text-right font-normal">合计</th>
                </tr>
              </thead>
              <tbody>
                {daily.slice(0, 31).map((row) => (
                  <tr key={row.day} className="border-b border-[#f7f5f2] last:border-0">
                    <td className="px-4 py-2">{formatDate(row.day)}</td>
                    <td className="mono px-4 py-2 text-right text-[#4f7a66]">{formatBytes(row.up)}</td>
                    <td className="mono px-4 py-2 text-right text-[#b06a4d]">{formatBytes(row.down)}</td>
                    <td className="mono px-4 py-2 text-right font-medium">{formatBytes(row.up + row.down)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : null}
    </>
  );
}
