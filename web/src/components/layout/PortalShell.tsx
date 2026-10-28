import type { ReactNode } from "react";
import {
  Activity,
  Cable,
  ChevronRight,
  CircleGauge,
  Link2,
  LogOut,
  Menu,
  Network,
  RefreshCw,
  Smartphone,
  X,
} from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/utils";
import { IconButton } from "../ui/Button";
import { Badge } from "../ui/Primitives";

export type PortalPage = "overview" | "sub" | "nodes" | "traffic" | "devices";

export const PORTAL_META: Record<PortalPage, { label: string; eyebrow: string; description: string }> = {
  overview: { label: "我的订阅", eyebrow: "总览", description: "你的订阅、节点和流量，都在这里。" },
  sub: { label: "订阅与导入", eyebrow: "随身入口", description: "复制链接、扫码导入，必要时换一把新钥匙。" },
  nodes: { label: "可用节点", eyebrow: "线路档案", description: "只看节点结构，地址与凭据不会展示。" },
  traffic: { label: "流量使用", eyebrow: "数据足迹", description: "看看最近一段时间，你的字节都去了哪里。" },
  devices: { label: "设备记录", eyebrow: "使用记录", description: "哪些客户端用过这个订阅，什么时候用过。" },
};

const NAV: Array<{ key: PortalPage; icon: typeof CircleGauge; caption: string }> = [
  { key: "overview", icon: CircleGauge, caption: "订阅与用量" },
  { key: "sub", icon: Link2, caption: "链接与二维码" },
  { key: "nodes", icon: Network, caption: "分组与协议" },
  { key: "traffic", icon: Activity, caption: "曲线与明细" },
  { key: "devices", icon: Smartphone, caption: "客户端与活跃" },
];

/** 客户面板与管理端共用同一套布局语言：桌面侧边栏、移动端抽屉、顶部工作区。 */
export function PortalShell({
  page,
  onNavigate,
  onRefresh,
  refreshing,
  clientName,
  children,
}: {
  page: PortalPage;
  onNavigate: (page: PortalPage) => void;
  onRefresh: () => void;
  refreshing: boolean;
  clientName: string;
  children: ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const meta = PORTAL_META[page];
  const go = (key: PortalPage) => {
    onNavigate(key);
    setMobileOpen(false);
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
              <span className="block text-[9px] tracking-[.15em] text-muted">订阅中心</span>
            </span>
          </button>
          <IconButton label="关闭导航" icon={X} className="lg:hidden" onClick={() => setMobileOpen(false)} />
        </div>

        <div className="mx-2 mb-3 mt-8 text-[9px] font-medium tracking-[.15em] text-[#aaa69b]">MY SUBSCRIPTION</div>
        <nav className="flex flex-col gap-1" aria-label="客户面板导航">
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
                <span className="block text-xs font-medium">{PORTAL_META[key].eyebrow}</span>
                <span className="mt-0.5 block text-[9px] text-[#a09b90]">{caption}</span>
              </span>
              {page === key ? <ChevronRight size={12} className="text-[#b5aa9b]" /> : null}
            </button>
          ))}
        </nav>

        <div className="mt-auto px-2">
          <div className="mb-4 rounded-xl border border-[#f0ded3] bg-[#fff8f3] p-3">
            <div className="flex items-center gap-2 text-[10px] font-medium text-[#657c6b]">
              <span className="live-dot size-1.5 rounded-full bg-[#63a181]" />订阅正常
            </div>
            <p className="mt-1.5 text-[9px] leading-4 text-[#989184]">流量数据每 5 分钟采集<br />配置变更后客户端请刷新</p>
          </div>
          <a className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-[11px] text-[#969186] hover:bg-[#f5f5f5] hover:text-[#4c4941]" href="/">
            <LogOut size={14} />返回登录入口
          </a>
          <div className="mt-3 text-[9px] text-[#b6b1a6]">SUBHUB · MY SUBSCRIPTION</div>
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
            <Badge tone="success" dot className="max-w-[110px] truncate">{clientName}</Badge>
            <button
              className="flex items-center gap-2 rounded-lg border border-[#e5e5e5] bg-[#ffffff] px-3 py-2 text-[11px] text-[#77746a] transition hover:border-[#cccccc] hover:text-ink"
              onClick={onRefresh}
            >
              <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} />
              <span className="hidden sm:inline">刷新数据</span>
            </button>
          </div>
        </header>
        <main className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6 lg:px-8 lg:py-6">
          <div className="mb-5 hidden items-end justify-between gap-4 md:flex">
            <p className="text-[11px] text-muted">{meta.description}</p>
            <span className="text-[9px] tracking-[.12em] text-[#b2ada2]">YOUR SUBSCRIPTION, AT A GLANCE.</span>
          </div>
          <div key={page} className="page-enter">{children}</div>
        </main>
      </div>
    </div>
  );
}
