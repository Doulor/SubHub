/**
 * 订阅渲染。
 *
 * 支持「分组嵌套」：一个组的成员可以是节点，也可以是另一个组（ref_kind=group）。
 * Clash / mihomo 原生支持组引用组；sing-box 用 outbound 引用 outbound tag 表达。
 *
 * rules 只指向一个最终组（由调用方决定），客户端里看到的菜单数量 = 启用组数量。
 */
import YAML from "yaml";
import type { ProxyNode } from "./parse";

export interface GroupSpec {
  name: string;
  /** select | url-test | fallback | load-balance */
  type: string;
  params?: Record<string, unknown>;
  /** 成员名：节点名或子组名 */
  members: string[];
}

/** Clash / mihomo 配置（groups 顺序即菜单顺序，final 为 rules 指向的组）。 */
export function renderClash(nodes: ProxyNode[], groups: GroupSpec[], finalGroup: string): string {
  const doc: Record<string, unknown> = {
    "mixed-port": 7890,
    "allow-lan": false,
    mode: "rule",
    "log-level": "info",
    ipv6: false,
    proxies: nodes.map((n) => n.params),
    "proxy-groups": groups.map((g) => ({
      name: g.name,
      type: g.type,
      ...(g.params ?? {}),
      proxies: g.members,
    })),
    rules: [`MATCH,${finalGroup}`],
  };
  return YAML.stringify(doc);
}

function b64(s: string): string {
  return btoa(unescape(encodeURIComponent(s)));
}

function nodeUri(n: ProxyNode): string | null {
  const p = n.params as Record<string, unknown>;
  const s = (k: string): string => (p[k] == null ? "" : String(p[k]));
  const ws = (p["ws-opts"] ?? {}) as { path?: string; headers?: Record<string, string> };
  const name = encodeURIComponent(n.name);

  switch (n.type) {
    case "vless": {
      const q = new URLSearchParams();
      q.set("encryption", "none");
      q.set("type", s("network") || "tcp");
      q.set("security", p.tls ? (p["reality-opts"] ? "reality" : "tls") : "none");
      if (s("servername")) q.set("sni", s("servername"));
      if (ws.path) q.set("path", ws.path);
      if (ws.headers?.Host) q.set("host", ws.headers.Host);
      if (s("client-fingerprint")) q.set("fp", s("client-fingerprint"));
      if (s("flow")) q.set("flow", s("flow"));
      const ro = (p["reality-opts"] ?? {}) as Record<string, string>;
      if (ro["public-key"]) q.set("pbk", ro["public-key"]);
      if (ro["short-id"]) q.set("sid", ro["short-id"]);
      return `vless://${s("uuid")}@${n.server}:${n.port}?${q.toString()}#${name}`;
    }
    case "vmess": {
      const json = {
        v: "2", ps: n.name, add: n.server, port: String(n.port), id: s("uuid"),
        aid: String(p.alterId ?? 0), scy: s("cipher") || "auto",
        net: s("network") || "tcp", type: "none",
        host: ws.headers?.Host ?? "", path: ws.path ?? "",
        tls: p.tls ? "tls" : "", sni: s("servername"),
      };
      return `vmess://${b64(JSON.stringify(json))}`;
    }
    case "ss":
      return `ss://${b64(`${s("cipher")}:${s("password")}`)}@${n.server}:${n.port}#${name}`;
    case "trojan": {
      const q = new URLSearchParams();
      if (s("servername")) q.set("sni", s("servername"));
      return `trojan://${s("password")}@${n.server}:${n.port}?${q.toString()}#${name}`;
    }
    case "hysteria2": {
      const q = new URLSearchParams();
      if (s("servername")) q.set("sni", s("servername"));
      if (s("up")) q.set("up", s("up"));
      if (s("down")) q.set("down", s("down"));
      return `hysteria2://${s("password")}@${n.server}:${n.port}?${q.toString()}#${name}`;
    }
    case "tuic": {
      const q = new URLSearchParams();
      if (s("servername")) q.set("sni", s("servername"));
      return `tuic://${s("uuid")}:${s("password")}@${n.server}:${n.port}?${q.toString()}#${name}`;
    }
    default:
      return null;
  }
}

/** base64 URI 列表（v2rayN / 小火箭）。注意：这个格式没有策略组概念。 */
export function renderBase64(nodes: ProxyNode[]): string {
  const lines: string[] = [];
  for (const n of nodes) {
    const uri = nodeUri(n);
    if (uri) lines.push(uri);
  }
  return b64(lines.join("\n"));
}

/** 统计哪些节点类型导不出 URI（给面板提示用）。 */
export function unsupportedForBase64(nodes: ProxyNode[]): string[] {
  return [...new Set(nodes.filter((n) => nodeUri(n) === null).map((n) => n.type))];
}

/** sing-box 配置；组类型 load-balance 降级成 urltest（sing-box 没这个类型）。 */
export function renderSingbox(nodes: ProxyNode[], groups: GroupSpec[], finalGroup: string): string {
  const used = new Set<string>();
  const outbounds: Record<string, unknown>[] = [];
  const tagOf = new Map<string, string>();

  for (const n of nodes) {
    const p = n.params as Record<string, unknown>;
    const s = (k: string) => (p[k] == null ? "" : String(p[k]));
    const ws = (p["ws-opts"] ?? {}) as { path?: string; headers?: Record<string, string> };
    const tls = Boolean(p.tls) || ["trojan", "hysteria2", "tuic"].includes(n.type);
    const base: Record<string, unknown> = { server: n.server, server_port: n.port };
    if (tls) {
      const t: Record<string, unknown> = { enabled: true };
      if (s("servername")) t.server_name = s("servername");
      if (s("client-fingerprint")) t.utls = { enabled: true, fingerprint: s("client-fingerprint") };
      if (p["skip-cert-verify"]) t.insecure = true;
      base.tls = t;
    }
    if (s("network") === "ws" && ws.path) {
      base.transport = { type: "ws", path: ws.path, headers: ws.headers ?? {} };
    }

    let ob: Record<string, unknown> | null = null;
    switch (n.type) {
      case "vless": ob = { type: "vless", ...base, uuid: s("uuid"), flow: s("flow") || undefined, packet_encoding: "xudp" }; break;
      case "vmess": ob = { type: "vmess", ...base, uuid: s("uuid"), security: s("cipher") || "auto", alter_id: Number(p.alterId ?? 0) }; break;
      case "trojan": ob = { type: "trojan", ...base, password: s("password") }; break;
      case "hysteria2": ob = { type: "hysteria2", ...base, password: s("password") }; break;
      case "tuic": ob = { type: "tuic", ...base, uuid: s("uuid"), password: s("password") }; break;
      case "ss": ob = { type: "shadowsocks", ...base, method: s("cipher"), password: s("password") }; break;
      // HTTP/HTTPS 代理：tls 由 base 里的 p.tls 决定（HTTPS 代理要 tls: true）
      case "http": ob = {
        type: "http",
        ...base,
        ...(s("username") ? { username: s("username") } : {}),
        ...(s("password") ? { password: s("password") } : {}),
      }; break;
      default: ob = null;
    }
    if (!ob) continue;
    let tag = n.name;
    let i = 2;
    while (used.has(tag)) {
      tag = `${n.name} (${i})`;
      i += 1;
    }
    used.add(tag);
    tagOf.set(n.name, tag);
    ob.tag = tag;
    outbounds.push(ob);
  }

  for (const g of groups) {
    const type = g.type === "select" ? "selector" : "urltest";
    const ob: Record<string, unknown> = {
      type,
      tag: g.name,
      outbounds: g.members.map((m) => tagOf.get(m) ?? m),
    };
    if (type === "urltest") {
      ob.url = String((g.params?.url as string) ?? "https://www.gstatic.com/generate_204");
      ob.interval = `${Number(g.params?.interval ?? 300)}s`;
      if (g.params?.tolerance) ob.tolerance = Number(g.params.tolerance);
    }
    outbounds.push(ob);
  }

  const doc = {
    log: { level: "info", timestamp: true },
    outbounds: [...outbounds, { type: "direct", tag: "direct" }],
    route: { rules: [], final: finalGroup, auto_detect_interface: true },
  };
  return JSON.stringify(doc, null, 2);
}

/**
 * 封禁设备的空白配置：合法、能被客户端正常更新替换，但不含任何真实节点。
 * 返回 404 只会让客户端保留旧配置，所以封禁必须下发一份能覆盖旧配置的空配置。
 * base64 格式给一个指向本机的占位节点：空内容会被多数客户端当成更新失败。
 */
export function renderBlank(format: string): { body: string; contentType: string } {
  if (format === "base64") {
    const dummy = `ss://${b64("aes-128-gcm:disabled")}@127.0.0.1:1#${encodeURIComponent("已停用")}`;
    return { body: b64(dummy), contentType: "text/plain; charset=utf-8" };
  }
  if (format === "singbox") {
    const doc = {
      log: { level: "info", timestamp: true },
      outbounds: [{ type: "direct", tag: "direct" }],
      route: { rules: [], final: "direct", auto_detect_interface: true },
    };
    return { body: JSON.stringify(doc, null, 2), contentType: "application/json; charset=utf-8" };
  }
  const doc = {
    "mixed-port": 7890,
    "allow-lan": false,
    mode: "rule",
    "log-level": "info",
    ipv6: false,
    proxies: [{ name: "已停用（直连）", type: "direct" }],
    "proxy-groups": [{ name: "已停用", type: "select", proxies: ["已停用（直连）", "DIRECT"] }],
    rules: ["MATCH,已停用"],
  };
  return { body: YAML.stringify(doc), contentType: "text/yaml; charset=utf-8" };
}