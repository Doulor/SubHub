export function formatBytes(value: number | null | undefined, empty = "—"): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return empty;
  if (value === 0) return "0 B";
  const sign = value < 0 ? "-" : "";
  let size = Math.abs(value);
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  const digits = size >= 100 || index === 0 ? 0 : size >= 10 ? 1 : 2;
  return `${sign}${size.toFixed(digits)} ${units[index]}`;
}

export function formatRelativeTime(timestamp: number | null | undefined, now = Date.now()): string {
  if (!timestamp) return "从未";
  const seconds = Math.max(0, Math.floor(now / 1000) - timestamp);
  if (seconds < 60) return "刚刚";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`;
  if (seconds < 30 * 86400) return `${Math.floor(seconds / 86400)} 天前`;
  return formatDate(timestamp);
}

export function formatDate(timestamp: number | null | undefined): string {
  if (!timestamp) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(timestamp * 1000));
}

export function formatFullDate(timestamp: number | null | undefined): string {
  if (!timestamp) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(timestamp * 1000));
}

export function percent(used: number | null | undefined, total: number | null | undefined): number {
  if (!used || !total || total <= 0) return 0;
  return Math.min(100, Math.max(0, (used / total) * 100));
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat("zh-CN").format(value);
}

export function statusLabel(status: string | null): string {
  if (status === "ok") return "健康";
  if (!status) return "待拉取";
  if (status.startsWith("http_")) return `上游 ${status.slice(5)}`;
  const labels: Record<string, string> = {
    fetch_error: "网络失败",
    parse_error: "解析失败",
    crypto_error: "解密失败",
    missing: "源不存在",
  };
  return labels[status] ?? status;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "操作失败，请重试";
}
