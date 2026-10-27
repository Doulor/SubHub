import { useId, useMemo, useState } from "react";
import type { TrafficPoint } from "../../lib/types";
import { formatBytes, formatDate } from "../../lib/format";

export function TrafficChart({ data, height = 190 }: { data: TrafficPoint[]; height?: number }) {
  const id = useId().replace(/:/g, "");
  const [active, setActive] = useState<number | null>(null);
  const width = 760;
  const padding = { left: 8, right: 8, top: 16, bottom: 24 };
  const chart = useMemo(() => {
    const max = Math.max(1, ...data.map((point) => point.up + point.down));
    const rangeX = width - padding.left - padding.right;
    const rangeY = height - padding.top - padding.bottom;
    const points = data.map((point, index) => ({
      ...point,
      x: padding.left + (data.length <= 1 ? rangeX / 2 : (index / (data.length - 1)) * rangeX),
      y: padding.top + rangeY - ((point.up + point.down) / max) * rangeY,
    }));
    const line = points.map((point, index) => `${index ? "L" : "M"}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ");
    const area = points.length ? `${line} L${points.at(-1)!.x.toFixed(1)},${height - padding.bottom} L${points[0].x.toFixed(1)},${height - padding.bottom} Z` : "";
    return { points, line, area, max };
  }, [data, height, padding.bottom, padding.left, padding.right, padding.top]);

  if (!data.length) return null;
  const current = active === null ? null : chart.points[active];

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
          return <line key={index} x1={padding.left} x2={width - padding.right} y1={y} y2={y} stroke="#ece9e1" strokeDasharray="3 4" />;
        })}
        <path d={chart.area} fill={`url(#area-${id})`} />
        <path d={chart.line} fill="none" stroke="#d87559" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        {current ? (
          <g>
            <line x1={current.x} x2={current.x} y1={padding.top} y2={height - padding.bottom} stroke="#dddddd" />
            <circle cx={current.x} cy={current.y} r="4" fill="#ffffff" stroke="#d87559" strokeWidth="2" />
          </g>
        ) : null}
        {chart.points.map((point, index) => (
          (index === 0 || index === chart.points.length - 1 || index === Math.floor(chart.points.length / 2)) ? (
            <text key={point.ts} x={point.x} y={height - 5} textAnchor={index === 0 ? "start" : index === chart.points.length - 1 ? "end" : "middle"} fontSize="9" fill="#a09c91">{formatDate(point.ts).split(" ")[0]}</text>
          ) : null
        ))}
      </svg>
      {current ? (
        <div className="pointer-events-none absolute left-1/2 top-0 z-10 -translate-x-1/2 rounded-lg border border-[#e5e5e5] bg-[#ffffff] px-3 py-2 text-[10px] shadow-lg">
          <div className="text-muted">{formatDate(current.ts)}</div>
          <div className="mono mt-1 font-medium">↓ {formatBytes(current.down)} · ↑ {formatBytes(current.up)}</div>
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
