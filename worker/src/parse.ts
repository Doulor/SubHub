/**
 * 订阅解析：把各种格式统一成 ProxyNode。
 *
 * 支持三种输入：
 *   - Clash / mihomo YAML（最省事，字段齐全）—— 上游带 clash UA 时给的就是这个
 *   - base64 节点列表（vless:// vmess:// ss:// trojan:// hysteria2:// tuic://）
 *   - sing-box JSON（只取 outbounds 里带 server 的条目，尽力而为）
 *
 * 另外负责「清洗」：过滤机场塞进来的假节点（127.0.0.1 / 全 0 uuid / 名字含流量到期等）。
 */
import YAML from "yaml";
import { sha256Hex } from "./crypto";

export interface ProxyNode {
  /** vless | vmess | ss | trojan | hysteria2 | tuic | ... */
  type: string;
  name: string;
  server: string;
  port: number;
  /** 原始字段（含 name/type/server/port），渲染时原样回写 YAML */
  params: Record<string, unknown>;
}

const FAKE_NAME = /(剩余|流量|到期|过期|官网|客服|重置|套餐|订阅)/;
const LOCAL_HOSTS = new Set(["127.0.0.1", "0.0.0.0", "localhost", "::1", "example.com"]);

/** 内容是 YAML 还是 base64 列表？ */
export function detectFormat(body: string, contentType: string | null): "clash" | "base64" | "singbox" {
  const head = body.trimStart().slice(0, 200);
  if (head.startsWith("{") && head.includes('"outbounds"')) return "singbox";
  if (head.startsWith("{") && /"proxies"\s*:/.test(body.slice(0, 2000))) return "clash";
  if (/^\s*proxies\s*:/m.test(body.slice(0, 4000))) return "clash";
  if (contentType?.includes("yaml")) return "clash";
  return "base64";
}

/** 假节点？ */
export function isFakeNode(n: { name?: string; server?: string; params?: Record<string, unknown> }): boolean {
  const host = String(n.server ?? "").toLowerCase();
  if (!host) return true;
  if (LOCAL_HOSTS.has(host)) return true;
  const uuid = String((n.params?.uuid as string) ?? "");
  if (uuid && /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(uuid)) return true;
  if (n.name && FAKE_NAME.test(n.name) && LOCAL_HOSTS.has(host)) return true;
  return false;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : v == null ? "" : String(v);
}

/** 解析 Clash / mihomo YAML。 */
export function parseClash(text: string): ProxyNode[] {
  const doc = YAML.parse(text) as { proxies?: unknown } | null;
  const list = Array.isArray(doc?.proxies) ? (doc.proxies as Record<string, unknown>[]) : [];
  const out: ProxyNode[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const type = str(item.type);
    const server = str(item.server);
    const port = Number(item.port);
    if (!type || !server || !Number.isFinite(port)) continue;
    out.push({ type, name: str(item.name) || `${type}-${server}`, server, port, params: { ...item } });
  }
  return out;
}

/** 解析 base64 节点列表。 */
export function parseBase64List(text: string): ProxyNode[] {
  let decoded = "";
  try {
    decoded = atob(text.trim().replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/"));
  } catch {
    // 有些源直接给明文 URI 列表
    decoded = text;
  }
  const out: ProxyNode[] = [];
  for (const line of decoded.split(/\r?\n/)) {
    const uri = line.trim();
    if (!uri.includes("://")) continue;
    const node = parseUri(uri);
    if (node) out.push(node);
  }
  return out;
}

/** 单个 URI → ProxyNode。 */
export function parseUri(uri: string): ProxyNode | null {
  const scheme = uri.slice(0, uri.indexOf("://")).toLowerCase();
  try {
    if (scheme === "vmess") return parseVmess(uri);
    if (scheme === "vless" || scheme === "trojan" || scheme === "tuic" || scheme === "hysteria2" || scheme === "hy2") {
      return parseStandard(uri, scheme === "hy2" ? "hysteria2" : scheme);
    }
    if (scheme === "ss") return parseShadowsocks(uri);
  } catch {
    return null;
  }
  return null;
}

function splitFragment(uri: string): { base: string; name: string } {
  const hashAt = uri.indexOf("#");
  if (hashAt < 0) return { base: uri, name: "" };
  return { base: uri.slice(0, hashAt), name: decodeURIComponent(uri.slice(hashAt + 1)) };
}

function queryMap(search: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(search)) out[k.toLowerCase()] = v;
  return out;
}

function parseVmess(uri: string): ProxyNode | null {
  const body = uri.slice("vmess://".length);
  const json = JSON.parse(atob(body)) as Record<string, unknown>;
  const server = str(json.add);
  const port = Number(json.port);
  if (!server || !Number.isFinite(port)) return null;
  const net = str(json.net) || "tcp";
  const tls = str(json.tls);
  const params: Record<string, unknown> = {
    name: str(json.ps) || `vmess-${server}`,
    type: "vmess",
    server,
    port,
    uuid: str(json.id),
    alterId: Number(json.aid ?? 0),
    cipher: str(json.scy) || "auto",
    udp: true,
    network: net,
  };
  if (tls) {
    params.tls = true;
    if (json.host) params.servername = str(json.host);
  }
  if (net === "ws") {
    params["ws-opts"] = { path: str(json.path) || "/", headers: json.host ? { Host: str(json.host) } : {} };
  }
  return { type: "vmess", name: str(params.name), server, port, params };
}

function parseStandard(uri: string, type: string): ProxyNode | null {
  const { base, name } = splitFragment(uri);
  const noScheme = base.slice(base.indexOf("://") + 3);
  const qAt = noScheme.search(/[?#]/);
  const authority = qAt < 0 ? noScheme : noScheme.slice(0, qAt);
  const query = qAt < 0 ? "" : noScheme.slice(qAt).replace(/^\?/, "");
  const at = authority.lastIndexOf("@");
  if (at < 0) return null;
  const userinfo = decodeURIComponent(authority.slice(0, at));
  const hostPort = authority.slice(at + 1);
  const colon = hostPort.lastIndexOf(":");
  const server = colon < 0 ? hostPort : hostPort.slice(0, colon);
  const port = Number(colon < 0 ? 443 : hostPort.slice(colon + 1));
  if (!server || !Number.isFinite(port)) return null;

  const q = queryMap(query);
  const params: Record<string, unknown> = {
    name: name || `${type}-${server}`,
    type,
    server,
    port,
    udp: true,
  };

  if (type === "vless") params.uuid = userinfo;
  if (type === "trojan") params.password = userinfo;
  if (type === "hysteria2") params.password = userinfo;
  if (type === "tuic") {
    const [uuid, pw] = userinfo.split(":");
    params.uuid = uuid ?? "";
    params.password = pw ?? "";
  }

  const net = q.type || q.net || "tcp";
  params.network = net;
  const sec = q.security || "";
  if (sec === "tls" || sec === "reality" || type === "trojan" || type === "hysteria2" || type === "tuic") {
    params.tls = true;
  }
  const sni = q.sni || q.peer || q.host || "";
  if (sni) params.servername = sni;
  if (q.fp) params["client-fingerprint"] = q.fp;
  if (q.flow) params.flow = q.flow;
  if (q.insecure === "1" || q["allowinsecure"] === "1") params["skip-cert-verify"] = true;
  if (sec === "reality") {
    params["reality-opts"] = { "public-key": q.pbk || "", "short-id": q.sid || "" };
  }
  if (net === "ws") {
    params["ws-opts"] = { path: q.path || "/", headers: sni ? { Host: sni } : {} };
  }
  if (net === "grpc") {
    params["grpc-opts"] = { "grpc-service-name": q.serviceName || q.servicename || "" };
  }
  if (type === "hysteria2" && (q.up || q.down)) {
    if (q.up) params.up = q.up;
    if (q.down) params.down = q.down;
  }
  return { type, name: str(params.name), server, port, params };
}

function parseShadowsocks(uri: string): ProxyNode | null {
  const { base, name } = splitFragment(uri);
  const noScheme = base.slice("ss://".length);
  const at = noScheme.lastIndexOf("@");
  if (at < 0) return null;
  let userinfo = noScheme.slice(0, at);
  try {
    if (!userinfo.includes(":")) userinfo = atob(userinfo);
    else userinfo = decodeURIComponent(userinfo);
  } catch {
    /* 保持原样 */
  }
  const [method, password] = userinfo.split(":");
  const hostPort = noScheme.slice(at + 1).split("?")[0];
  const colon = hostPort.lastIndexOf(":");
  const server = colon < 0 ? hostPort : hostPort.slice(0, colon);
  const port = Number(colon < 0 ? 0 : hostPort.slice(colon + 1));
  if (!server || !Number.isFinite(port) || !port) return null;
  return {
    type: "ss",
    name: name || `ss-${server}`,
    server,
    port,
    params: { name: name || `ss-${server}`, type: "ss", server, port, cipher: method, password, udp: true },
  };
}

/** 解析 sing-box JSON（尽力而为）。 */
export function parseSingbox(text: string): ProxyNode[] {
  const doc = JSON.parse(text) as { outbounds?: unknown };
  const list = Array.isArray(doc.outbounds) ? (doc.outbounds as Record<string, unknown>[]) : [];
  const out: ProxyNode[] = [];
  for (const item of list) {
    const server = str(item.server);
    const port = Number(item.server_port);
    if (!server || !Number.isFinite(port)) continue;
    out.push({
      type: str(item.type),
      name: str(item.tag) || `${str(item.type)}-${server}`,
      server,
      port,
      params: { ...item, name: str(item.tag) || `${str(item.type)}-${server}`, type: str(item.type), server, port },
    });
  }
  return out;
}

/** 去重指纹：类型 + 服务器 + 端口 + 凭据。 */
export async function fingerprintOf(node: ProxyNode): Promise<string> {
  const cred = str(node.params.uuid) || str(node.params.password) || str(node.params.auth) || "";
  return sha256Hex(`${node.type}|${node.server}|${node.port}|${cred}`);
}

/** 一次解析（自动判格式 + 清洗）。 */
export function parseAny(body: string, contentType: string | null): ProxyNode[] {
  const format = detectFormat(body, contentType);
  const nodes =
    format === "clash"
      ? parseClash(body)
      : format === "singbox"
        ? parseSingbox(body)
        : parseBase64List(body);
  return nodes.filter((n) => !isFakeNode(n));
}