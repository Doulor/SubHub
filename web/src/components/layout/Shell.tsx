import {
  Activity,
  Cable,
  ChevronRight,
  CircleGauge,
  Group,
  LogOut,
  Menu,
  Network,
  RadioTower,
  RefreshCw,
  Router,
  X,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import type { PageKey } from "../../app/AppContext";
import { useApp } from "../../app/AppContext";
import { cn } from "../../lib/utils";
import { IconButton } from "../ui/Button";

export const PAGE_META: Record<PageKey, { label: string; eyebrow: string; description: string }> = {
  overview: { label: "今天，节点们都好吗", eyebrow: "概览", description: "订阅、节点和流量的小小气象站。" },
  sources: { label: "订阅源", eyebrow: "内容补给", description: "把不同来源的节点收在一起，保持新鲜。" },
  nodes: { label: "节点库", eyebrow: "线路档案", description: "名字、协议、归属和状态，一眼看明白。" },
  groups: { label: "分组编排", eyebrow: "出行路线", description: "决定客户端先走哪里，以及谁来做备胎。" },
  clients: { label: "设备订阅", eyebrow: "随身入口", description: "每台设备一把钥匙，随时可以收回。" },
  traffic: { label: "流量", eyebrow: "数据足迹", description: "看看最近一段时间，字节都去了哪里。" },
};

const NAV: Array<{ key: PageKey; icon: typeof CircleGauge; caption: string }> = [
  { key: "overview", icon: CircleGauge, caption: "全局脉搏" },
  { key: "sources", icon: RadioTower, caption: "来源与配额" },
  { key: "nodes", icon: Network, caption: "节点与覆盖" },
  { key: "groups", icon: Group, caption: "策略与嵌套" },
  { key: "clients", icon: Router, caption: "钥匙与设备" },
  { key: "traffic", icon: Activity, caption: "用量与趋势" },
];

export function Shell({ page, children }: { page: PageKey; children: ReactNode }) {
  const { navigate, refreshAll } = useApp();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const meta = PAGE_META[page];

  const go = (key: PageKey) => {
    navigate(key);
    setMobileOpen(false);
  };

  const refresh = () => {
    setRefreshing(true);
    refreshAll();
    window.setTimeout(() => setRefreshing(false), 600);
  };

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[218px_minmax(0,1fr)]">
      {mobileOpen ? <button className="fixed inset-0 z-30 bg-[#282824]/25 lg:hidden" aria-label="关闭导航" onClick={() => setMobileOpen(false)} /> : null}
      <aside className={cn(
        "fixed inset-y-0 left-0 z-40 flex w-[248px] flex-col border-r border-[#e9e9e9] bg-[#ffffff] px-4 py-5 transition-transform duration-200 lg:sticky lg:top-0 lg:z-10 lg:h-screen lg:w-auto lg:translate-x-0",
        mobileOpen ? "translate-x-0" : "-translate-x-full",
      )}>
        <div className="flex items-center justify-between px-2">
          <button className="flex items-center gap-2.5 text-left" onClick={() => go("overview")}>
            <span className="relative flex size-9 items-center justify-center rounded-xl bg-[#df684d] text-white shadow-[0_4px_12px_rgba(223,104,77,.2)]">
              <Cable size={19} strokeWidth={1.8} />
              <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-[#ffffff] bg-[#79aa90]" />
            </span>
            <span>
              <span className="block text-[17px] font-bold tracking-[-.04em]">subhub</span>
              <span className="block text-[9px] tracking-[.15em] text-muted">节点的中转小站</span>
            </span>
          </button>
          <IconButton label="关闭导航" icon={X} className="lg:hidden" onClick={() => setMobileOpen(false)} />
        </div>

        <div className="mx-2 mb-3 mt-8 text-[9px] font-medium tracking-[.15em] text-[#aaa69b]">WORKSPACE</div>
        <nav className="flex flex-col gap-1" aria-label="主导航">
          {NAV.map(({ key, icon: Icon, caption }) => (
            <button
              key={key}
              aria-current={page === key ? "page" : undefined}
              onClick={() => go(key)}
              className={cn(
                "group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors",
                page === key ? "bg-[#fff0e8] text-[#34322c]" : "text-[#77746a] hover:bg-[#f5f5f5] hover:text-[#393730]",
              )}
            >
              {page === key ? <span className="absolute -left-4 h-5 w-[3px] rounded-r-full bg-[#df684d]" /> : null}
              <Icon size={17} strokeWidth={page === key ? 2 : 1.6} className={page === key ? "text-[#ce654b]" : "text-[#969287]"} />
              <span className="flex-1">
                <span className="block text-xs font-medium">{PAGE_META[key].eyebrow}</span>
                <span className="mt-0.5 block text-[9px] text-[#a09b90]">{caption}</span>
              </span>
              {page === key ? <ChevronRight size={12} className="text-[#b5aa9b]" /> : null}
            </button>
          ))}
        </nav>

        <div className="mt-auto px-2">
          <div className="mb-4 rounded-xl border border-[#f0ded3] bg-[#fff8f3] p-3">
            <div className="flex items-center gap-2 text-[10px] font-medium text-[#657c6b]">
              <span className="live-dot size-1.5 rounded-full bg-[#63a181]" />服务运行中
            </div>
            <p className="mt-1.5 text-[9px] leading-4 text-[#989184]">Cloudflare Worker<br />每 15 分钟巡检订阅</p>
          </div>
          <button className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-[11px] text-[#969186] hover:bg-[#f5f5f5] hover:text-[#4c4941]"
            onClick={async () => {
              await fetch("/api/logout", { method: "POST", credentials: "include" }).catch(() => {});
              window.dispatchEvent(new Event("subhub:unauthorized"));
            }}>
            <LogOut size={14} />退出这个小站
          </button>
          <div className="mt-3 text-[9px] text-[#b6b1a6]">SUBHUB · V2.0</div>
        </div>
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-20 border-b border-[#e9e9e9]/90 bg-[#ffffff]/95 backdrop-blur-lg">
          <div className="mx-auto flex h-[68px] max-w-[1600px] items-center gap-3 px-4 sm:px-6 lg:px-8">
            <IconButton label="打开导航" icon={Menu} className="lg:hidden" onClick={() => setMobileOpen(true)} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="hidden text-[10px] text-muted sm:inline">sub.doulor.cn</span>
                <span className="hidden text-[10px] text-[#c1bdb2] sm:inline">/</span>
                <span className="text-[10px] font-medium text-[#b45e49]">{meta.eyebrow}</span>
              </div>
              <h1 className="mt-0.5 truncate text-[16px] font-semibold tracking-[-.025em] sm:text-[18px]">{meta.label}</h1>
            </div>
            <button
              className="flex items-center gap-2 rounded-lg border border-[#e5e5e5] bg-[#ffffff] px-3 py-2 text-[11px] text-[#77746a] transition hover:border-[#cccccc] hover:text-ink"
              onClick={refresh}
            >
              <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} />
              <span className="hidden sm:inline">刷新数据</span>
            </button>
          </div>
        </header>
        <main className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6 lg:px-8 lg:py-6">
          <div className="mb-5 hidden items-end justify-between gap-4 md:flex">
            <p className="text-[11px] text-muted">{meta.description}</p>
            <span className="text-[9px] tracking-[.12em] text-[#b2ada2]">ALL YOUR NODES, ONE LITTLE HOME.</span>
          </div>
          <div key={page} className="page-enter">{children}</div>
        </main>
      </div>
    </div>
  );
}
