import type {
  Client,
  Diff,
  FetchLog,
  Format,
  Group,
  MemberRef,
  NodeItem,
  NodeKind,
  Overview,
  Preview,
  Source,
  Traffic,
} from "./types";

/** 全局设置：订阅标题 + 客户端显示的流量数字（字节，空字符串表示不覆盖） */
export interface SettingsPayload {
  ok?: boolean;
  profileTitle: string;
  trafficTotal: string;
  trafficUsed: string;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 45_000);
  try {
    const response = await fetch(path, {
      credentials: "include",
      ...init,
      signal: controller.signal,
      headers: init.body
        ? { "content-type": "application/json", ...init.headers }
        : init.headers,
    });
    // 登录接口的 401 是「口令不对」，不能当成会话失效，也不能把用户踢回登录页
    if (response.status === 401 && !path.startsWith("/api/login")) {
      window.dispatchEvent(new Event("subhub:unauthorized"));
      throw new ApiError(401, "登录状态已失效");
    }
    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      try {
        const data = (await response.json()) as { error?: string };
        if (data.error) message = data.error;
      } catch {
        // 保留 HTTP 状态作为错误信息
      }
      throw new ApiError(response.status, message);
    }
    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ApiError(408, "请求超时，请重试");
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

const json = (method: string, value?: unknown): RequestInit => ({
  method,
  body: value === undefined ? undefined : JSON.stringify(value),
});

export interface SourceInput {
  name: string;
  url?: string;
  ua: string;
  refreshMin: number;
  namePrefix?: string;
  renameTemplate?: string;
  enabled?: number;
}

export interface ManualNodeInput {
  name: string;
  type: string;
  params: Record<string, unknown>;
  enabled?: number;
  sort?: number;
}

export const api = {
  login: (password: string) => request<{ ok: boolean }>("/api/login", json("POST", { password })),
  logout: () => request<{ ok: boolean }>("/api/logout", json("POST")),
  overview: () => request<Overview>("/api/overview"),

  sources: () => request<{ ok: boolean; sources: Source[] }>("/api/sources"),
  createSource: (value: SourceInput) =>
    request<{ ok: boolean; id: string; diff: Diff }>("/api/sources", json("POST", value)),
  updateSource: (id: string, value: Partial<SourceInput>) =>
    request<{ ok: boolean; diff?: Diff }>(`/api/sources/${id}`, json("PATCH", value)),
  /** 立刻删除该源当前所有失效节点（不等自动清理的 12 小时） */
  pruneSource: (id: string) => request<{ ok: boolean; removed: number }>(`/api/sources/${id}/prune`, json("POST")),
  refreshSource: (id: string) =>
    request<{ ok: boolean; diff: Diff }>(`/api/sources/${id}/refresh`, json("POST")),
  deleteSource: (id: string) => request<{ ok: boolean }>(`/api/sources/${id}`, json("DELETE")),

  nodes: () => request<{ ok: boolean; nodes: NodeItem[] }>("/api/nodes"),
  overrideNode: (
    kind: NodeKind,
    id: string,
    value: {
      nameOverride?: string | null;
      enabled?: number | null;
      sortWeight?: number | null;
      paramsPatch?: string | null;
    },
  ) => request<{ ok: boolean }>(`/api/nodes/${kind}/${id}`, json("PATCH", value)),
  clearOverride: (id: string) =>
    request<{ ok: boolean }>(`/api/nodes/source_node/${id}`, json("DELETE")),
  createManualNode: (value: ManualNodeInput) =>
    request<{ ok: boolean; id: string }>("/api/nodes/manual", json("POST", value)),
  updateManualNode: (id: string, value: Partial<ManualNodeInput>) =>
    request<{ ok: boolean }>(`/api/nodes/manual/${id}`, json("PATCH", value)),
  deleteManualNode: (id: string) =>
    request<{ ok: boolean }>(`/api/nodes/manual/${id}`, json("DELETE")),

  groups: () => request<{ ok: boolean; groups: Group[] }>("/api/groups"),
  createGroup: (value: { name: string; type: string; params?: Record<string, unknown> }) =>
    request<{ ok: boolean; id: string }>("/api/groups", json("POST", value)),
  updateGroup: (
    id: string,
    value: Partial<{ name: string; type: string; params: Record<string, unknown>; enabled: number; sort: number }>,
  ) => request<{ ok: boolean }>(`/api/groups/${id}`, json("PATCH", value)),
  /** 分组成员（引用 kind + id） */
  groupMembers: (id: string) =>
    request<{ ok: boolean; members: { kind: string; id: string; sort: number }[] }>(`/api/groups/${id}/members`),
  setGroupMembers: (id: string, members: { kind: string; id: string }[]) =>
    request<{ ok: boolean }>(`/api/groups/${id}/members`, json("POST", { members })),
  deleteGroup: (id: string) => request<{ ok: boolean }>(`/api/groups/${id}`, json("DELETE")),
  setMembers: (id: string, members: MemberRef[]) =>
    request<{ ok: boolean }>(`/api/groups/${id}/members`, json("POST", { members })),

  clients: () => request<{ ok: boolean; clients: Client[] }>("/api/clients"),
  createClient: (value: { name: string; groupId?: string; format: Format }) =>
    request<{ ok: boolean; id: string; token: string; url: string }>(
      "/api/clients",
      json("POST", value),
    ),
  updateClient: (
    id: string,
    value: { name?: string; format?: Format; groupId?: string; action?: "rotate" | "restore" },
  ) =>
    request<{ ok: boolean; token?: string; url?: string; kr?: "none" | "queued" }>(
      `/api/clients/${id}`,
      json("PATCH", value),
    ),
  /** 封禁设备：订阅改下发空白配置，并停用绑定的 kr 账号（kr 说明停用结果）。 */
  revokeClient: (id: string) =>
    request<{ ok: boolean; kr: "none" | "shared" | "queued" }>(`/api/clients/${id}`, json("DELETE")),
  /** 永久删除设备记录（封禁保留记录下发空白配置，这个是彻底移除，链接随即 404）。 */
  deleteClientPermanently: (id: string) =>
    request<{ ok: boolean; purged: boolean; kr: "none" | "shared" | "queued" }>(
      `/api/clients/${id}?purge=1`,
      json("DELETE"),
    ),
  /** 取回该设备的订阅链接（token 加密存储，随时可复制） */
  clientLink: (id: string) => request<{ ok: boolean; url: string }>(`/api/clients/${id}/link`),
  clientFetches: (id: string) =>
    request<{ ok: boolean; fetches: FetchLog[] }>(`/api/clients/${id}/fetches`),

  /** kr 节点账号：给设备指定用自己的账号（流量才能按设备统计） */
  getKrAccounts: () =>
    request<{
      ok: boolean;
      accounts: { email: string; hasUuid: boolean; hasHy2: boolean; enabled: boolean; syncedAt: number; boundTo: string | null }[];
    }>("/api/kr-accounts"),

  /** 新建 kr 节点账号：面板发起，kr 节点 1 分钟内自动创建（x-ui client + hy2 用户） */
  createKrAccount: (email: string) =>
    request<{ ok: boolean; taskId: string; message: string }>("/api/kr-accounts", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),

  /** 全局设置：订阅标题 + 客户端显示的流量数字（所有设备共用） */
  getSettings: () => request<SettingsPayload>("/api/settings"),
  saveSettings: (value: Partial<SettingsPayload>) =>
    request<SettingsPayload & { ok: boolean }>("/api/settings", json("PUT", value)),

  preview: (format: Format, group?: string) =>
    request<Preview>(`/api/preview?format=${format}${group ? `&group=${encodeURIComponent(group)}` : ""}`),
  traffic: (days: number, account?: string) =>
    request<Traffic>(`/api/traffic?days=${days}${account ? `&account=${encodeURIComponent(account)}` : ""}`),
};
