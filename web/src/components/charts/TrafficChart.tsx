import { useId, useMemo, useState } from "react";
import type { TrafficPoint } from "../../lib/types";
import { formatBytes, formatDate } from "../../lib/format";

/**
 * 流量趋势图。
 *
 * 口径：后端已按 bucketSec 聚合（7 天视图为每小时一点），纵轴是
 * 每桶的上下行合计字节数。横轴按真实时间等比，不按点序号——
 * 采集缺口在图上就是缺口（断线），不把几天压成等距点。
 * 悬停显示该桶流量与折合平均速率。
 */
export function TrafficChart({ data, height = 190, bucketSec = 3600 }: { data: TrafficPoint[]; height?: number; bucketSec?: number }) {
  const id = useId().replace(/:/g, "");
  const [active, setActive] = useState<number | null>(null);
  const width = 760;
  const padding = { left: 52, right: 8, top: 16, bottom: 24 };
  const chart = useMemo(() => {
    const max = Math.max(1, ...data.map((point) => point.up + point.down));
    const rangeX = width - padding.left - padding.right;
    const rangeY = height - padding.top - padding.bottom;
    const t0 = data.length ? data[0].ts : 0;
    const t1 = data.length ? data[data.length - 1].ts + bucketSec : 1;
    const span = Math.max(1, t1 - t0);
    const points = data.map((point) => ({
      ...point,
      x: padding.left + ((point.ts + bucketSec / 2 - t0) / span) * rangeX,
      y: padding.top + rangeY - ((point.up + point.down) / max) * rangeY,
    }));
    // 相邻桶间隔超过 1.5 个桶宽 = 采集缺口，断线而不是连过去装作连续
    let line = "";
    let area = "";
    points.forEach((point, index) => {
      const gap = index > 0 && point.ts - points[index - 1].ts > bucketSec * 1.5;
      line += `${index === 0 || gap ? "M" : "L"}${point.x.toFixed(1)},${point.y.toFixed(1)} `;
      if (index === 0 || gap) {
        if (area) area += `L${points[index - 1].x.toFixed(1)},${height - padding.bottom} Z `;
        area += `M${point.x.toFixed(1)},${height - padding.bottom} L${point.x.toFixed(1)},${point.y.toFixed(1)} `;
      } else {
        area += `L${point.x.toFixed(1)},${point.y.toFixed(1)} `;
      }
    });
    if (points.length) area += `L${points.at(-1)!.x.toFixed(1)},${height - padding.bottom} Z`;
    return { points, line, area, max };
  }, [data, height, bucketSec, padding.bottom, padding.left, padding.right, padding.top]);

  if (!data.length) return null;
  const current = active === null ? null : chart.points[active];
  const bucketLabel = bucketSec >= 86400 ? "天" : bucketSec >= 3600 ? `${bucketSec / 3600} 小时` : `${bucketSec / 60} 分钟`;
  const xLabels = [0, Math.floor((chart.points.length - 1) / 2), chart.points.length - 1]
    .filter((index, i, arr) => arr.indexOf(index) === i)
    .map((index) => chart.points[index]);

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="block h-auto w-full overflow-visible"
        role="img"
        aria-label="流量趋势图"
        onMouseLeave={() => setActive(null)}
        onMouseMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const x = ((event.clientX - rect.left) / rect.width) * width;
          let closest = 0;
          let distance = Infinity;
          chart.points.forEach((point, index) => {
            const next = Math.abs(point.x - x);
            if (next < distance) { distance = next; closest = index; }
          });
          setActive(closest);
        }}
      >
        <defs>
          <linearGradient id={`area-${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#df876d" stopOpacity=".22" />
            <stop offset="100%" stopColor="#df876d" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 1, 2, 3].map((index) => {
          const y = padding.top + ((height - padding.top - padding.bottom) / 3) * index;
          const value = chart.max * (1 - index / 3);
          return (
            <g key={index}>
              <line x1={padding.left} x2={width - padding.right} y1={y} y2={y} stroke="#ece9e1" strokeDasharray="3 4" />
              <text x={padding.left - 6} y={y + 3} textAnchor="end" fontSize="9" fill="#a09c91">{index === 3 ? "0" : formatBytes(value)}</text>
            </g>
          );
        })}
        <path d={chart.area} fill={`url(#area-${id})`} />
        <path d={chart.line} fill="none" stroke="#d87559" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        {current ? (
          <g>
            <line x1={current.x} x2={current.x} y1={padding.top} y2={height - padding.bottom} stroke="#dddddd" />
            <circle cx={current.x} cy={current.y} r="4" fill="#ffffff" stroke="#d87559" strokeWidth="2" />
          </g>
        ) : null}
        {xLabels.map((point, index) => (
          <text key={point.ts} x={point.x} y={height - 5} textAnchor={index === 0 ? "start" : index === xLabels.length - 1 ? "end" : "middle"} fontSize="9" fill="#a09c91">{formatDate(point.ts).split(" ")[0]}</text>
        ))}
      </svg>
      {current ? (
        <div className="pointer-events-none absolute left-1/2 top-0 z-10 -translate-x-1/2 rounded-lg border border-[#e5e5e5] bg-[#ffffff] px-3 py-2 text-[10px] shadow-lg">
          <div className="text-muted">{formatDate(current.ts)} 起 · 每{bucketLabel}</div>
          <div className="mono mt-1 font-medium">↓ {formatBytes(current.down)} · ↑ {formatBytes(current.up)}</div>
          <div className="mono mt-0.5 text-muted">平均 {(((current.up + current.down) * 8) / bucketSec / 1e6).toFixed(1)} Mbps</div>
        </div>
      ) : null}
    </div>
  );
}

export function ProtocolDonut({ data }: { data: Record<string, number> }) {
  const entries = Object.entries(data).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((sum, [, value]) => sum + value, 0);
  const colors = ["#df876d", "#6b9b87", "#7c97ab", "#d5ad65", "#a995a5", "#9b9b8e"];
  let cursor = 0;
  const segments = entries.map(([name, value], index) => {
    const start = cursor;
    cursor += total ? value / total : 0;
    return { name, value, start, end: cursor, color: colors[index % colors.length] };
  });

  return (
    <div className="flex items-center gap-5">
      <div className="relative size-[106px] shrink-0">
        <svg viewBox="0 0 42 42" className="size-full -rotate-90">
          <circle cx="21" cy="21" r="15.915" fill="none" stroke="#f0f0f0" strokeWidth="6" />
          {segments.map((segment) => (
            <circle
              key={segment.name}
              cx="21" cy="21" r="15.915" fill="none" stroke={segment.color} strokeWidth="6"
              strokeDasharray={`${Math.max(0, (segment.end - segment.start) * 100 - 1)} ${100 - Math.max(0, (segment.end - segment.start) * 100 - 1)}`}
              strokeDashoffset={-segment.start * 100}
            />
          ))}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="mono text-lg font-semibold">{total}</span>
          <span className="text-[9px] text-muted">个节点</span>
        </div>
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        {segments.map((segment) => (
          <div key={segment.name} className="flex items-center gap-2 text-[11px]">
            <span className="size-2 rounded-sm" style={{ background: segment.color }} />
            <span className="mono flex-1 truncate text-[#67655c]">{segment.name}</span>
            <span className="mono font-medium">{segment.value}</span>
            <span className="mono w-9 text-right text-[10px] text-muted">{total ? Math.round((segment.value / total) * 100) : 0}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}
