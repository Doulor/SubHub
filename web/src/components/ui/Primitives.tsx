import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

export function Badge({
  children,
  tone = "neutral",
  dot = false,
  className,
}: {
  children: ReactNode;
  tone?: "success" | "warning" | "danger" | "info" | "coral" | "neutral";
  dot?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[10px] font-medium leading-none",
        tone === "success" && "bg-[#e9f4ee] text-[#397c68]",
        tone === "warning" && "bg-[#fff0e8] text-[#ad6548]",
        tone === "danger" && "bg-[#fff0ee] text-[#b84d4d]",
        tone === "info" && "bg-[#edf3f7] text-[#4e718d]",
        tone === "coral" && "bg-[#fff0e8] text-[#bf5c43]",
        tone === "neutral" && "bg-[#f5f5f5] text-[#77756c]",
        className,
      )}
    >
      {dot ? <span className="size-1.5 rounded-full bg-current" /> : null}
      {children}
    </span>
  );
}

export function Panel({
  children,
  className,
  title,
  description,
  action,
}: {
  children: ReactNode;
  className?: string;
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className={cn("paper min-w-0", className)}>
      {title || action ? (
        <header className="flex min-h-14 items-center justify-between gap-3 border-b border-[#eeeeee] px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-[13px] font-semibold">{title}</h2>
            {description ? <div className="mt-0.5 text-[10px] leading-4 text-muted">{description}</div> : null}
          </div>
          {action}
        </header>
      ) : null}
      {children}
    </section>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-5 py-12 text-center">
      {icon ? <div className="mb-3 flex size-11 items-center justify-center rounded-2xl bg-[#f5f5f5] text-[#979286]">{icon}</div> : null}
      <div className="text-sm font-medium">{title}</div>
      <p className="mt-1.5 max-w-sm text-xs leading-5 text-muted">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function LoadingBlock({ rows = 4 }: { rows?: number }) {
  return (
    <div className="flex animate-pulse flex-col gap-2 p-4" aria-label="正在加载">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="h-10 rounded-lg bg-[#f0f0f0]" style={{ opacity: 1 - index * 0.1 }} />
      ))}
    </div>
  );
}

export function Progress({ value, tone = "coral" }: { value: number; tone?: "coral" | "mint" }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-[#ece9e1]" aria-label={`${value.toFixed(1)}%`}>
      <div
        className={cn("h-full rounded-full transition-[width] duration-500", tone === "coral" ? "bg-[#df876d]" : "bg-[#62a18b]")}
        style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
      />
    </div>
  );
}
