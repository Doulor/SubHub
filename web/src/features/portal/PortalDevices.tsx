import { useEffect, useMemo, useState } from "react";
import { Clock3, Globe2, Smartphone } from "lucide-react";
import { Badge, EmptyState, LoadingBlock, Panel } from "../../components/ui/Primitives";
import { formatFullDate, formatRelativeTime } from "../../lib/format";
import { cn } from "../../lib/utils";
import { PortalError, portalGet } from "../../lib/portal";

interface DeviceLog {
  ts: number;
  format: string | null;
  ua: string | null;
  country: string | null;
}

interface DeviceGroup {
  ua: string;
  format: string | null;
  country: string | null;
  firstSeen: number;
  lastSeen: number;
  count: number;
}

interface DevicesResponse {
  ok: boolean;
  devices: DeviceGroup[];
  recent: DeviceLog[];
}

/** UA → 用户熟悉的客户端名称；原始 UA 仍在表格里展示，避免误判。 */
export function clientName(ua: string | null): string {
  const value = (ua ?? "").toLowerCase();
  if (!value) return "未知客户端";
  if (value.includes("flclash")) return "FlClash";
  if (value.includes("clash-verge") || value.includes("clash verge")) return "Clash Verge";
  if (value.includes("mihomo")) return "mihomo / Clash";
  if (value.includes("clash.meta") || value.includes("clashmeta")) return "Clash.Meta";
  if (value.includes("sing-box") || value.includes("singbox")) return "sing-box";
  if (value.includes("shadowrocket")) return "Shadowrocket";
  if (value.includes("stash")) return "Stash";
  if (value.includes("quantumult")) return "Quantumult";
  if (value.includes("surge")) return "Surge";
  if (value.includes("v2rayn")) return "v2rayN";
  if (value.includes("v2rayng")) return "v2rayNG";
  if (value.includes("nekoray")) return "NekoRay";
  if (value.includes("hiddify")) return "Hiddify";
  if (value.includes("clash")) return "Clash";
  if (value.includes("subhub-collector")) return "流量采集器";
  if (value.includes("curl")) return "curl / 脚本";
  if (value.includes("mozilla") || value.includes("chrome") || value.includes("safari")) return "浏览器";
  return "其他客户端";
}

const TONES: Record<string, "info" | "coral" | "success" | "neutral"> = {
  "Clash Verge": "coral",
  FlClash: "info",
  "sing-box": "success",
  Shadowrocket: "info",
  v2rayN: "success",
  浏览器: "neutral",
};

export default function PortalDevices({ token }: { token: string }) {
  const [data, setData] = useState<DevicesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("all");

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const next = await portalGet<DevicesResponse>("devices", token);
        if (active) setData(next);
      } catch (reason) {
        if (active) setError(reason instanceof PortalError ? reason.message : "加载失败");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [token]);

  const names = useMemo(() => [...new Set((data?.devices ?? []).map((device) => clientName(device.ua)))], [data]);
  const devices = useMemo(() => (data?.devices ?? []).filter((device) => filter === "all" || clientName(device.ua) === filter), [data, filter]);
  const recent = useMemo(() => (data?.recent ?? []).filter((log) => filter === "all" || clientName(log.ua) === filter), [data, filter]);

  if (loading) return <LoadingBlock rows={5} />;
  if (error) return <EmptyState title="看不到设备记录" description={error} />;

  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-[#eee] bg-[#fdfcfa] p-4">
          <div className="text-[10px] text-muted">识别到的客户端</div>
          <div className="mono mt-1 text-2xl font-medium">{names.length}</div>
          <div className="mt-1 text-[10px] text-muted">按订阅拉取时的 UA 统计</div>
        </div>
        <div className="rounded-xl border border-[#eee] bg-[#fdfcfa] p-4">
          <div className="text-[10px] text-muted">记录次数</div>
          <div className="mono mt-1 text-2xl font-medium">{(data?.devices ?? []).reduce((sum, item) => sum + item.count, 0)}</div>
          <div className="mt-1 text-[10px] text-muted">不是设备台数，可能包含刷新</div>
        </div>
        <div className="rounded-xl border border-[#eee] bg-[#fdfcfa] p-4">
          <div className="text-[10px] text-muted">最近使用</div>
          <div className="mt-1 text-lg font-medium">{data?.devices[0] ? formatRelativeTime(data.devices[0].lastSeen) : "未使用"}</div>
          <div className="mt-1 text-[10px] text-muted">{data?.devices[0] ? clientName(data.devices[0].ua) : "还没有客户端拉取"}</div>
        </div>
      </div>

      <Panel
        title="客户端使用记录"
        description="同一个客户端在不同地区使用，会归并为一条"
        action={
          <select className="field h-8 w-auto min-w-0 px-2 text-[10px]" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="按客户端筛选">
            <option value="all">全部客户端</option>
            {names.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        }
      >
        {devices.length ? (
          <div className="divide-y divide-[#f1efec]">
            {devices.map((device) => (
              <div key={device.ua} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#fff3ed] text-[#b9755a]"><Smartphone size={16} /></span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[12px] font-medium">{clientName(device.ua)}</span>
                      <Badge tone={TONES[clientName(device.ua)] ?? "neutral"}>{device.format ?? "自动"}</Badge>
                    </div>
                    <div className="mono mt-1 max-w-[360px] truncate text-[9px] text-muted" title={device.ua}>{device.ua}</div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-4 pl-12 text-[10px] text-muted sm:pl-0">
                  <span className="flex items-center gap-1"><Globe2 size={11} />{device.country ?? "未知"}</span>
                  <span className="mono">{device.count} 次</span>
                  <span className="flex items-center gap-1"><Clock3 size={11} />{formatRelativeTime(device.lastSeen)}</span>
                </div>
              </div>
            ))}
          </div>
        ) : <EmptyState title="还没有设备记录" description="客户端导入并更新一次订阅后，这里就会出现记录。" />}
      </Panel>

      {recent.length ? (
        <Panel title="最近拉取" description="保留最近 30 条记录，便于确认客户端是否还在同步">
          <div className="scrollbar-thin overflow-x-auto">
            <table className="data-table min-w-[650px]">
              <thead><tr><th>时间</th><th>客户端</th><th>格式</th><th>地区</th><th>原始 UA</th></tr></thead>
              <tbody>
                {recent.map((log, index) => (
                  <tr key={`${log.ts}-${index}`}>
                    <td className="mono whitespace-nowrap">{formatFullDate(log.ts)}</td>
                    <td><Badge tone={TONES[clientName(log.ua)] ?? "neutral"}>{clientName(log.ua)}</Badge></td>
                    <td>{log.format ?? "自动"}</td>
                    <td>{log.country ?? "—"}</td>
                    <td><div className={cn("mono max-w-[300px] truncate text-[10px]")} title={log.ua ?? ""}>{log.ua ?? "—"}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : null}

      <p className="px-1 text-[10px] leading-relaxed text-muted">
        这里只能识别客户端自报的 User-Agent，不能判断具体手机型号或真实设备数量。
        如果看到不认识的客户端，可能是链接被转发，建议到「订阅」页重置。
      </p>
    </>
  );
}
