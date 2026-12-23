export type Format = "clash" | "base64" | "singbox";
export type NodeKind = "source_node" | "manual";
export type MemberKind = NodeKind | "group" | "source";

export interface Source {
  id: string;
  name: string;
  ua?: string;
  enabled: boolean;
  refreshMin: number;
  namePrefix: string | null;
  renameTemplate: string | null;
  lastStatus: string | null;
  lastError: string | null;
  lastFetchAt: number | null;
  quotaTotal: number | null;
  quotaUsed: number | null;
  expireAt: number | null;
  nodeCount: number;
  missingCount: number;
}

export interface NodeItem {
  kind: NodeKind;
  id: string;
  name: string;
  rawName: string;
  type: string;
  server: string;
  port: number;
  sourceId: string | null;
  sourceName: string | null;
  missing: boolean;
  overridden: boolean;
  enabled: boolean;
  paramsPatch: string | null;
  sortWeight: number;
}

export interface GroupMember {
  kind: MemberKind;
  id: string;
  name: string;
}

export interface Group {
  id: string;
  name: string;
  type: "select" | "url-test" | "fallback" | "load-balance";
  params: Record<string, unknown>;
  enabled: boolean;
  sort: number;
  memberCount: number;
  members: GroupMember[];
}

export interface Client {
  id: string;
  name: string;
  format: Format;
  groupId: string | null;
  groupName: string | null;
  krEmail: string | null;
  createdAt: number;
  revokedAt: number | null;
  fetchCount: number;
  lastFetchAt: number | null;
}

export interface FetchLog {
  id?: number;
  ts: number;
  client_id?: string | null;
  clientId?: string | null;
  clientName?: string | null;
  format: string | null;
  ua: string | null;
  country: string | null;
}

export interface Overview {
  ok: boolean;
  totals: {
    sources: number;
    nodes: number;
    missing: number;
    manualNodes: number;
    clients: number;
    groups: number;
  };
  byType: Record<string, number>;
  sources: Source[];
  recentFetches: FetchLog[];
}

export interface TrafficAccount {
  account: string;
  proto: string;
  up: number;
  down: number;
}

export interface TrafficPoint {
  ts: number;
  up: number;
  down: number;
}

export interface Traffic {
  ok: boolean;
  days: number;
  /** 曲线聚合粒度（秒）：7 天视图为 3600，每小时一点 */
  bucketSec: number;
  accounts: TrafficAccount[];
  series: TrafficPoint[];
}

export interface Diff {
  status: string;
  added: number;
  removed: number;
  total: number;
  error?: string;
}

export interface Preview {
  ok: boolean;
  format: Format;
  groupName: string;
  count: number;
  unsupported: string[];
  content: string;
}

export interface MemberRef {
  kind: MemberKind;
  id: string;
}
