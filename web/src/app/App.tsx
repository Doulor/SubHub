import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { AppContext, type PageKey } from "./AppContext";
import { api } from "../lib/api";
import { Login } from "./Login";
import { Shell } from "../components/layout/Shell";
import ClickSpark from "../components/react-bits/ClickSpark";
import { LoadingBlock } from "../components/ui/Primitives";
import { ToastViewport, type ToastMessage, type ToastTone } from "../components/ui/Feedback";

const OverviewPage = lazy(() => import("../features/overview/OverviewPage"));
const SourcesPage = lazy(() => import("../features/sources/SourcesPage"));
const NodesPage = lazy(() => import("../features/nodes/NodesPage"));
const GroupsPage = lazy(() => import("../features/groups/GroupsPage"));
const ClientsPage = lazy(() => import("../features/clients/ClientsPage"));
const TrafficPage = lazy(() => import("../features/traffic/TrafficPage"));

const PAGES: PageKey[] = ["overview", "sources", "nodes", "groups", "clients", "traffic"];

function pageFromHash(): PageKey {
  const key = window.location.hash.replace(/^#\/?/, "") as PageKey;
  return PAGES.includes(key) ? key : "overview";
}

export default function App() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [page, setPage] = useState<PageKey>(pageFromHash);
  const [refreshKey, setRefreshKey] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  useEffect(() => {
    let active = true;
    api.overview().then(() => { if (active) setAuthenticated(true); }).catch(() => { if (active) setAuthenticated(false); });
    const unauthorized = () => setAuthenticated(false);
    const hashChange = () => setPage(pageFromHash());
    window.addEventListener("subhub:unauthorized", unauthorized);
    window.addEventListener("hashchange", hashChange);
    return () => {
      active = false;
      window.removeEventListener("subhub:unauthorized", unauthorized);
      window.removeEventListener("hashchange", hashChange);
    };
  }, []);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback((tone: ToastTone, title: string, detail?: string) => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current.slice(-3), { id, tone, title, detail }]);
  }, []);

  const navigate = useCallback((next: PageKey) => {
    window.location.hash = `/${next}`;
    setPage(next);
  }, []);

  const context = useMemo(() => ({
    navigate,
    notify,
    refreshKey,
    refreshAll: () => setRefreshKey((key) => key + 1),
  }), [navigate, notify, refreshKey]);

  if (authenticated === null) {
    return <div className="flex min-h-screen items-center justify-center"><div className="text-xs text-muted">正在打开节点小站…</div></div>;
  }
  if (!authenticated) return <Login onSuccess={() => { setAuthenticated(true); setRefreshKey((key) => key + 1); }} />;

  return (
    <AppContext.Provider value={context}>
      {/* 与登录页同一套点击火花，覆盖登录后的整个站内 */}
      <ClickSpark sparkColor="#df8a6f" sparkCount={7} sparkRadius={18} duration={350}>
        <Shell page={page}>
        <Suspense fallback={<LoadingBlock rows={6} />}>
          {page === "overview" ? <OverviewPage /> : null}
          {page === "sources" ? <SourcesPage /> : null}
          {page === "nodes" ? <NodesPage /> : null}
          {page === "groups" ? <GroupsPage /> : null}
          {page === "clients" ? <ClientsPage /> : null}
          {page === "traffic" ? <TrafficPage /> : null}
        </Suspense>
        </Shell>
      </ClickSpark>
      <ToastViewport toasts={toasts} dismiss={dismiss} />
    </AppContext.Provider>
  );
}
