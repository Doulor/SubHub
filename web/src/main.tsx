import React, { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import App from "./app/App";
import { portalToken, rememberPortalToken, tokenFromPath } from "./lib/portal";

const PortalApp = lazy(() => import("./features/portal/PortalApp").then((m) => ({ default: m.PortalApp })));

// 首次 /me/<token> 只用于换取本标签页会话，随后立即把地址栏改成 /me。
// 这样截图、浏览器历史和分享地址都不会再露出订阅 token。
const fromPath = tokenFromPath();
if (fromPath) {
  rememberPortalToken(fromPath);
  window.history.replaceState(null, "", "/me");
}
const token = fromPath ?? portalToken();

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {token || window.location.pathname === "/me" ? (
      <Suspense fallback={<div className="flex min-h-screen items-center justify-center text-xs text-muted">正在打开订阅面板…</div>}>
        <PortalApp token={token ?? ""} />
      </Suspense>
    ) : (
      <App />
    )}
  </React.StrictMode>,
);
