/**
 * 客户面板（/me/<token>）的接口封装。
 *
 * 鉴权方式：token 就是身份，直接放在 query / body 里，不用 cookie。
 * 所以这里不能用 lib/api.ts 的 request（那个会派发 unauthorized 事件跳登录页）。
 */

export interface PortalClient {
  name: string;
  format: string;
  createdAt: number;
  krEmail: string | null;
}

export interface PortalTrafficPair {
  up: number;
  down: number;
}

export interface PortalOverview {
  ok: boolean;
  client: PortalClient;
  traffic: { today: PortalTrafficPair; month: PortalTrafficPair; samples: number };
  lastFetch: { ts: number; ua: string | null; country: string | null } | null;
  nodes: { total: number; groups: number };
  selfHosted: { hasUuid: boolean; hasHy2: boolean } | null;
}

export interface PortalNodeItem {
  kind: "node" | "group";
  name: string;
  type?: string;
}

export interface PortalNodeGroup {
  name: string;
  type: string;
  count: number;
  items: PortalNodeItem[];
}

export interface PortalTrafficPoint {
  ts: number;
  up: number;
  down: number;
}

export class PortalError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "PortalError";
  }
}

async function call<T>(path: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new PortalError(0, "网络连接失败，请稍后重试");
  }
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const data = (await response.json()) as { error?: string };
      if (data?.error) message = data.error;
    } catch { /* 忽略非 JSON 响应 */ }
    throw new PortalError(response.status, message);
  }
  return (await response.json()) as T;
}

export function portalGet<T>(action: string, token?: string, extra: Record<string, string> = {}): Promise<T> {
  const query = new URLSearchParams({ ...extra, ...(token ? { token } : {}) });
  return call<T>(`/api/me/${action}?${query.toString()}`, { method: "GET", credentials: "include" });
}

export function portalPost<T>(action: string, token?: string, payload: Record<string, unknown> = {}): Promise<T> {
  return call<T>(`/api/me/${action}`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...(token ? { token } : {}), ...payload }),
  });
}

const PORTAL_SESSION_KEY = "subhub.portal.token";

/** 首次进入后仅在本标签页保留凭据；地址栏不再携带它。 */
export function rememberPortalToken(token: string): void {
  window.sessionStorage.setItem(PORTAL_SESSION_KEY, token);
}

export function forgetPortalToken(): void {
  window.sessionStorage.removeItem(PORTAL_SESSION_KEY);
}

export function portalToken(): string | null {
  const fromPath = tokenFromPath();
  if (fromPath) return fromPath;
  return window.sessionStorage.getItem(PORTAL_SESSION_KEY);
}

/** 从 /me/<token> 这种路径里把 token 抠出来 */
export function tokenFromPath(pathname = window.location.pathname): string | null {
  const matched = pathname.match(/^\/me\/([^/]+)\/?$/);
  return matched ? decodeURIComponent(matched[1]) : null;
}

/** 用户的订阅地址（给客户端用，和管理面板里的 /sub/<token> 同一个） */
export function subscribeUrl(token: string, format: string): string {
  const base = `${window.location.origin}/sub/${token}`;
  return format === "clash" ? base : `${base}?format=${format}`;
}
