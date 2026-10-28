/**
 * 分享链接解析：把 vless:// vmess:// trojan:// hysteria2:// 转成手动节点参数。
 *
 * 产出的 params 直接对应 Clash/mihomo 的 proxy 字段，和「手动节点」保存的结构一致。
 */

export interface ParsedNode {
  name: string;
  type: string;
  params: Record<string, unknown>;
}

export interface ParseIssue {
  raw: string;
  error: string;
}

export interface ParseResult {
  nodes: ParsedNode[];
  issues: ParseIssue[];
}

/** URL-safe base64 → 普通字符串（vmess 是整段 base64 的 JSON） */
function decodeBase64(input: string): string {
  let text = input.trim().replace(/-/g, "+").replace(/_/g, "/").replace(/\s/g, "");
  while (text.length % 4) text += "=";
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder("utf-8").decode(bytes);
}

function decodeName(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** 从 URL 的 hash 里取节点名（#后面的部分） */
function pickName(url: URL, fallback: string): string {
  const hash = url.hash.replace(/^#/, "");
  return hash ? decodeName(hash) : fallback;
}

/** ws / grpc / xhttp 等传输层参数 */
function applyTransport(params: Record<string, unknown>, network: string, query: URLSearchParams, host: string, sni: string) {
  const transport = (network || "tcp").toLowerCase();
  if (transport === "ws" || transport === "xhttp") {
    // xhttp 在 clash 里通常按 ws 处理（mihomo 的 xhttp 走 ws-opts）
    params.network = "ws";
    params["ws-opts"] = {
      path: query.get("path") || "/",
      headers: { Host: query.get("host") || sni || host },
    };
    return;
  }
  if (transport === "grpc") {
    params.network = "grpc";
    params["grpc-opts"] = { "grpc-service-name": query.get("serviceName") || "" };
    return;
  }
  if (transport === "http" || transport === "h2") {
    params.network = "h2";
    params["h2-opts"] = {
      path: query.get("path") || "/",
      host: [query.get("host") || sni || host],
    };
    return;
  }
  params.network = transport || "tcp";
}

function parseVless(link: string): ParsedNode {
  const url = new URL(link);
  const uuid = decodeURIComponent(url.username);
  if (!uuid) throw new Error("缺少 UUID");
  const host = url.hostname;
  const port = Number(url.port || 443);
  const q = url.searchParams;
  const security = (q.get("security") || "").toLowerCase();
  const sni = q.get("sni") || q.get("peer") || "";
  const params: Record<string, unknown> = {
    server: host,
    port,
    uuid,
    udp: true,
    tls: security === "tls" || security === "reality" || security === "xtls",
  };
  if (security === "reality") {
    params["reality-opts"] = { "public-key": q.get("pbk") || "", "short-id": q.get("sid") || "" };
  }
  if (sni) params.servername = sni;
  if (q.get("fp")) params["client-fingerprint"] = q.get("fp") as string;
  if (q.get("flow")) params.flow = q.get("flow") as string;
  if (q.get("alpn")) params.alpn = (q.get("alpn") as string).split(",");
  applyTransport(params, q.get("type") || "tcp", q, host, sni);
  return { name: pickName(url, `vless-${host}`), type: "vless", params };
}

function parseVmess(link: string): ParsedNode {
  const payload = link.slice("vmess://".length);
  const json = JSON.parse(decodeBase64(payload)) as Record<string, string | number>;
  const host = String(json.add || "").trim();
  if (!host) throw new Error("缺少服务器地址");
  const port = Number(json.port || 443);
  const uuid = String(json.id || "").trim();
  if (!uuid) throw new Error("缺少 UUID");
  const network = String(json.net || "tcp");
  const sni = String(json.sni || json.host || "");
  const params: Record<string, unknown> = {
    server: host,
    port,
    uuid,
    alterId: Number(json.aid || 0),
    cipher: String(json.scy || "auto"),
    udp: true,
  };
  const tls = String(json.tls || "").toLowerCase();
  if (tls === "tls" || tls === "reality") {
    params.tls = true;
    if (sni) params.servername = sni;
    if (json.fp) params["client-fingerprint"] = String(json.fp);
  }
  const query = new URLSearchParams();
  if (json.path) query.set("path", String(json.path));
  if (json.host) query.set("host", String(json.host));
  if (json.path || json.host) applyTransport(params, network, query, host, sni);
  else params.network = network;
  return { name: String(json.ps || `vmess-${host}`), type: "vmess", params };
}

function parseTrojan(link: string): ParsedNode {
  const url = new URL(link);
  const password = decodeURIComponent(url.password || url.username);
  if (!password) throw new Error("缺少密码");
  const host = url.hostname;
  const port = Number(url.port || 443);
  const q = url.searchParams;
  const sni = q.get("sni") || q.get("peer") || "";
  const params: Record<string, unknown> = {
    server: host,
    port,
    password,
    udp: true,
    skip_cert_verify: q.get("allowInsecure") === "1" || q.get("insecure") === "1",
  };
  if (sni) params.sni = sni;
  if (q.get("fp")) params["client-fingerprint"] = q.get("fp") as string;
  applyTransport(params, q.get("type") || "tcp", q, host, sni);
  return { name: pickName(url, `trojan-${host}`), type: "trojan", params };
}

function parseHysteria2(link: string): ParsedNode {
  const url = new URL(link.replace(/^hy2:\/\//, "hysteria2://"));
  const password = decodeURIComponent(url.password || url.username);
  if (!password) throw new Error("缺少密码");
  const host = url.hostname;
  const port = Number(url.port || 443);
  const q = url.searchParams;
  const params: Record<string, unknown> = { server: host, port, password };
  const sni = q.get("sni") || q.get("peer");
  if (sni) params.sni = sni;
  if (q.get("insecure") === "1" || q.get("allowInsecure") === "1") params["skip-cert-verify"] = true;
  if (q.get("obfs")) params.obfs = q.get("obfs") as string;
  if (q.get("obfs-password")) params["obfs-password"] = q.get("obfs-password") as string;
  return { name: pickName(url, `hy2-${host}`), type: "hysteria2", params };
}

/** 解析一条链接；无法识别时抛出带原因的错误 */
export function parseShareLink(raw: string): ParsedNode {
  const link = raw.trim();
  if (!link) throw new Error("空行");
  const scheme = link.slice(0, link.indexOf("://")).toLowerCase();
  if (!link.includes("://")) throw new Error("不是分享链接（缺少 ://）");
  if (scheme === "vless") return parseVless(link);
  if (scheme === "vmess") return parseVmess(link);
  if (scheme === "trojan") return parseTrojan(link);
  if (scheme === "hysteria2" || scheme === "hy2") return parseHysteria2(link);
  throw new Error(`暂不支持 ${scheme}://（支持 vless / vmess / trojan / hysteria2）`);
}

/** 批量解析：一次粘贴多行，成功的进 nodes，失败的进 issues */
export function parseShareLinks(text: string): ParseResult {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const nodes: ParsedNode[] = [];
  const issues: ParseIssue[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    try {
      const node = parseShareLink(line);
      const key = `${node.type}|${node.params.server}|${node.params.port}|${node.params.uuid ?? node.params.password ?? ""}`;
      if (seen.has(key)) {
        issues.push({ raw: line, error: "与前面的链接重复，已跳过" });
        continue;
      }
      seen.add(key);
      nodes.push(node);
    } catch (reason) {
      issues.push({ raw: line, error: reason instanceof Error ? reason.message : "解析失败" });
    }
  }
  return { nodes, issues };
}
