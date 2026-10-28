import React, { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import App from "./app/App";
import { tokenFromPath } from "./lib/portal";

const PortalApp = lazy(() => import("./features/portal/PortalApp").then((m) => ({ default: m.PortalApp })));

// /me/<token> 走客户面板，其余走管理面板。
// 客户面板单独懒加载，管理面板的用户不会为它多下载代码。
const token = tokenFromPath();

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {token ? (
      <Suspense fallback={<div className="flex min-h-screen items-center justify-center text-xs text-muted">正在打开订阅面板…</div>}>
        <PortalApp token={token} />
      </Suspense>
    ) : (
      <App />
    )}
  </React.StrictMode>,
);
