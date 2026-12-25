/**
 * SubHub 后端（单 Worker：静态前端 + API + 订阅输出 + Cron）
 * 路由清单与字段说明见 docs/subhub-api.md。
 */
import { decryptText, encryptText, hmacSign, hmacVerify, randomToken, sha256Hex } from "./crypto";
import { describeBody, fingerprintOf, parseAny, type ProxyNode } from "./parse";
import { renderBase64, renderBlank, renderClash, renderSingbox, unsupportedForBase64, type GroupSpec } from "./render";
import {
  clearOverride, deleteClientPermanently, deleteGroup, deleteManualNode, deleteSource, getClient, getClientByTokenHash,
  getGroup, getKrAccount, getManualNode, getSetting, setSetting, getSource, insertClient, insertGroup, insertManualNode,
  setClientTokenEnc,
  listKrAccounts, listKrTemplates, setClientKrEmail, upsertKrAccounts, type KrAccountRow,
  countOtherActiveClientsWithKrEmail, getKrAccountRow, queueKrTask, setKrAccountEnabled,
  insertSource, insertTraffic, listAllSourceNodes, listClients, listFetches, listGroupMembers,
  listGroups, listManualNodes, listOverrides, listSourceNodes, listSources, logFetch,
  markSourceFetched, now, patchGroup, patchSource, pruneFetchLogs, renameClient, restoreClient,
  bumpSubVersion, pruneAllMissingNodes, pruneMissingNodes, sumTrafficForAccount,
  revokeClient, rotateClientToken, setGroupMembers, sumTraffic, trafficBucketSec, trafficSeries, updateManualNode,
  upsertOverride, upsertSourceNodes, type Env,
} from "./store";

const COOKIE = "subhub_session";
const SESSION_TTL = 60 * 60 * 24 * 7;
const DEFAULT_UA = "clash-verge/v2.0.3";

const json = (d: unknown, init: ResponseInit = {}): Response =>
  new Response(JSON.stringify(d), {
    ...init,
    headers: { "content-type": "application/json; charset=utf-8", ...(init.headers ?? {}) },
  });

const bad = (status: number, message: string): Response => json({ ok: false, error: message }, { status });



function cookieOf(req: Request, name: string): string | null {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return rest.join("=");
  }
  return null;
}

async function isAuthed(req: Request, env: Env): Promise<boolean> {
  const value = cookieOf(req, COOKIE);
  if (!value) return false;
  const [exp, sig] = value.split(".");
  if (!exp || !sig) return false;
  if (Number(exp) * 1000 < Date.now()) return false;
  return hmacVerify(env.COOKIE_SECRET, exp, sig);
}

const PORTAL_COOKIE = "subhub_portal_session";
const PORTAL_SESSION_TTL = 60 * 60 * 24 * 7;

async function isPortalAuthed(req: Request, env: Env): Promise<boolean> {
  const value = cookieOf(req, PORTAL_COOKIE);
  if (!value) return false;
  const [exp, sig] = value.split(".");
  if (!exp || !sig) return false;
  if (Number(exp) * 1000 < Date.now()) return false;
  const { results } = await env.DB.prepare("SELECT token_hash FROM clients WHERE revoked_at IS NULL").all<{ token_hash: string }>();
  for (const row of results) {
    if (await hmacVerify(env.COOKIE_SECRET, `portal:${exp}:${row.token_hash}`, sig)) return true;
  }
  return false;
}


/** 服务器地址只留 host：用户常把 https:// 前缀、路径或端口一起粘进来 */
function cleanServer(value: unknown): string {
  let text = String(value ?? "").trim();
  text = text.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  text = text.split("/")[0]?.split("?")[0] ?? "";
  const hostPort = text.match(/^([^:]+):\d+$/);
  if (hostPort) text = hostPort[1];
  return text.trim();
}

async function body<T>(req: Request): Promise<Partial<T>> {
  try {
    return ((await req.json()) as T) ?? {};
  } catch {
    return {};
  }
}

/* ---------------- 聚合 ---------------- */

interface QuotaInfo { total?: number; used?: number; expire?: number }

function parseUserinfo(header: string | null): QuotaInfo {
  if (!header) return {};
  const out: QuotaInfo = {};
  for (const part of header.split(";")) {
    const [k, v] = part.split("=").map((s) => s.trim());
    const n = Number(v);
    if (!Number.isFinite(n)) continue;
    if (k === "upload" || k === "download") out.used = (out.used ?? 0) + n;
    if (k === "total") out.total = n;
    if (k === "expire") out.expire = n;
  }
  return out;
}

async function refreshSource(env: Env, sourceId: string): Promise<{ status: string; added: number; removed: number; total: number; error?: string }> {
  const src = await getSource(env.DB, sourceId);
  if (!src) return { status: "missing", added: 0, removed: 0, total: 0, error: "源不存在" };

  let url: string;
  try {
    url = await decryptText(src.url_enc, env.CRYPTO_KEY);
  } catch {
    await markSourceFetched(env.DB, sourceId, { status: "crypto_error", error: "URL 解密失败" });
    return { status: "crypto_error", added: 0, removed: 0, total: 0 };
  }

  let text = "";
  let contentType: string | null = null;
  let quota: QuotaInfo = {};
  try {
    const res = await fetch(url, {
      headers: { "user-agent": src.ua || DEFAULT_UA, accept: "*/*" },
      cf: { cacheTtl: 0 as never, cacheEverything: false },
    });
    if (!res.ok) {
      const msg = `上游返回 ${res.status}`;
      await markSourceFetched(env.DB, sourceId, { status: `http_${res.status}`, error: msg });
      return { status: `http_${res.status}`, added: 0, removed: 0, total: 0, error: msg };
    }
    quota = parseUserinfo(res.headers.get("subscription-userinfo"));
    contentType = res.headers.get("content-type");
    text = await res.text();
  } catch (err) {
    const msg = String(err).slice(0, 200);
    await markSourceFetched(env.DB, sourceId, { status: "fetch_error", error: msg });
    return { status: "fetch_error", added: 0, removed: 0, total: 0, error: msg };
  }

  let nodes: ProxyNode[] = [];
  try {
    nodes = parseAny(text, contentType);
  } catch (err) {
    const msg = String(err).slice(0, 200);
    await markSourceFetched(env.DB, sourceId, { status: "parse_error", error: msg });
    return { status: "parse_error", added: 0, removed: 0, total: 0, error: msg };
  }

  if (nodes.length === 0) {
    // 抓到了但一个节点都没解析出来：多半是格式没认出来（或上游给了
    // proxy-providers / Surge 之类不支持的格式）。不能报 ok，更不能拿
    // 空列表去 upsert 把已有节点全标失效。诊断只含结构标记，不含正文。
    const msg = `解析出 0 个节点（${describeBody(text, contentType)}）`;
    await markSourceFetched(env.DB, sourceId, {
      status: "parse_error", error: msg,
      quotaTotal: quota.total ?? null, quotaUsed: quota.used ?? null, expireAt: quota.expire ?? null,
    });
    return { status: "parse_error", added: 0, removed: 0, total: 0, error: msg };
  }

  const before = (await listSourceNodes(env.DB, sourceId)).filter((n) => !n.missing_at).map((n) => n.name_raw);
  const payload: { fingerprint: string; name: string; type: string; paramsJson: string }[] = [];
  const seen = new Set<string>();
  for (const node of nodes) {
    const fp = await fingerprintOf(node);
    if (seen.has(fp)) continue;
    seen.add(fp);
    payload.push({ fingerprint: fp, name: node.name, type: node.type, paramsJson: JSON.stringify(node.params) });
  }
  const stats = await upsertSourceNodes(env.DB, sourceId, payload);
  // 认领数量 > 0 说明有节点换了端口/凭据但复用了旧 id，分组引用因此没断。
  if (stats.reused) console.log(`[source] ${sourceId} reused=${stats.reused} inserted=${stats.inserted} updated=${stats.updated}`);
  // 消失超过 12 小时才判定真失效并物理删除（新节点由上面的 upsert 自动加入）
  // 用时间而不是次数，是为了避免上游偶发抽风时误删；这段时间内节点只是不参与订阅输出。
  try { await pruneMissingNodes(env.DB, sourceId, now() - 12 * 3600); } catch { /* 清理失败不影响刷新结果 */ }
  await markSourceFetched(env.DB, sourceId, {
    status: "ok", error: null,
    quotaTotal: quota.total ?? null, quotaUsed: quota.used ?? null, expireAt: quota.expire ?? null,
  });
  // 源内容变了 → 订阅/节点缓存必须失效（cron 刷新不经过 fetch，得在这里补一次）
  await bumpSubVersion(env.DB).catch(() => undefined);
  const after = new Set(payload.map((p) => p.name));
  const beforeSet = new Set(before);
  return {
    status: "ok",
    added: [...after].filter((n) => !beforeSet.has(n)).length,
    removed: [...beforeSet].filter((n) => !after.has(n)).length,
    total: payload.length,
  };
}
interface BuiltNode {
  kind: "source_node" | "manual";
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
  params: Record<string, unknown>;
  sort: number;
}

/** 汇总节点：加前缀 → 套覆盖 → 跨源去重 → 名字去重。 */
async function buildNodes(env: Env, opts: { includeMissing?: boolean; krAccount?: KrAccountRow | null } = {}): Promise<BuiltNode[]> {
  const [sourceNodes, manual, overrides, sources] = await Promise.all([
    listAllSourceNodes(env.DB), listManualNodes(env.DB), listOverrides(env.DB), listSources(env.DB),
  ]);
  const srcById = new Map(sources.map((s) => [s.id, s]));
  const ov = new Map(overrides.map((o) => [`${o.ref_kind}:${o.ref_id}`, o]));
  const out: BuiltNode[] = [];

  // 模板序号：按来源内「原始名」排序编号，保证多次刷新后序号不漂移。
  const indexByNodeId = new Map<string, number>();
  const bySource = new Map<string, typeof sourceNodes>();
  for (const n of sourceNodes) {
    const bucket = bySource.get(n.source_id) ?? [];
    bucket.push(n);
    bySource.set(n.source_id, bucket);
  }
  for (const bucket of bySource.values()) {
    bucket
      .slice()
      .sort((a, b) => a.name_raw.localeCompare(b.name_raw, "zh-CN", { numeric: true }))
      .forEach((n, i) => indexByNodeId.set(n.id, i + 1));
  }

  /** 渲染源级命名模板；未配置返回空串。 */
  const renderTemplate = (template: string, rawName: string, prefix: string, index: number, type: string): string =>
    template
      .replace(/\{prefix\}/g, prefix)
      .replace(/\{name\}/g, rawName)
      .replace(/\{index0\}/g, String(index).padStart(2, "0"))
      .replace(/\{index\}/g, String(index))
      .replace(/\{type\}/g, type)
      .trim();

  for (const n of sourceNodes) {
    if (n.missing_at && !opts.includeMissing) continue;
    const src = srcById.get(n.source_id);
    const o = ov.get(`source_node:${n.id}`);
    if (o?.enabled === 0 && !opts.includeMissing) continue;
    const params = JSON.parse(n.params_json) as Record<string, unknown>;
    const rawName = String(params.name ?? n.name_raw);
    const prefix = src?.name_prefix ?? "";
    const template = (src?.rename_template ?? "").trim();
    const rendered = template
      ? renderTemplate(template, rawName, prefix, indexByNodeId.get(n.id) ?? 1, n.type)
      : "";
    // 单节点手动改名优先于模板，模板优先于默认的"前缀+原名"。
    const name = o?.name_override || rendered || (prefix && !rawName.startsWith(prefix) ? `${prefix}${rawName}` : rawName);
    if (o?.params_patch) Object.assign(params, JSON.parse(o.params_patch) as Record<string, unknown>);
    out.push({
      kind: "source_node", id: n.id, name, rawName, type: n.type,
      server: String(params.server ?? ""), port: Number(params.port ?? 0),
      sourceId: n.source_id, sourceName: src?.name ?? null,
      missing: Boolean(n.missing_at), overridden: Boolean(o),
      enabled: o?.enabled !== 0, paramsPatch: o?.params_patch ?? null,
      params, sort: o?.sort_weight ?? 0,
    });
  }

  for (const m of manual) {
    // 路线 A：绑定了 kr 账号的设备，跳过公共占位行，后面用模板 + 自己的凭据重建
    if (m.kr_template_id && opts.krAccount) continue;
    const o = ov.get(`manual:${m.id}`);
    // 管理列表必须能看到禁用节点，订阅构建（includeMissing=false）才过滤。
    if ((!m.enabled || o?.enabled === 0) && !opts.includeMissing) continue;
    const params = JSON.parse(m.params_json) as Record<string, unknown>;
    if (o?.params_patch) Object.assign(params, JSON.parse(o.params_patch) as Record<string, unknown>);
    out.push({
      kind: "manual", id: m.id,
      name: o?.name_override || String(params.name ?? m.name), rawName: String(params.name ?? m.name),
      type: m.type, server: String(params.server ?? ""), port: Number(params.port ?? 0),
      sourceId: null, sourceName: null, missing: false, overridden: Boolean(o),
      enabled: Boolean(m.enabled) && o?.enabled !== 0, paramsPatch: o?.params_patch ?? null,
      params, sort: o?.sort_weight ?? m.sort,
    });
  }

  // 路线 A：按设备账号渲染 kr 自建节点。
  // 关键点：节点 id 复用原来那条公共占位行的 id，这样分组里已有的引用不会失效。
  if (opts.krAccount) {
    const account = opts.krAccount;
    const templates = await listKrTemplates(env.DB);
    const placeholder = new Map(
      manual.filter((m) => m.kr_template_id).map((m) => [m.kr_template_id as string, m.id]),
    );
    for (const t of templates) {
      const params = JSON.parse(t.params_json) as Record<string, unknown>;
      if (t.type === "hysteria2") {
        // hy2 是 userpass 认证，password 必须是「用户名:口令」
        params.password = `${account.email}:${account.hy2_password ?? ""}`;
      } else {
        params.uuid = account.uuid ?? "";
      }
      // 节点名沿用「公共占位行」上的自定义名（含管理页的改名覆盖），
      // 不能在模板里另起名字，否则用户自定义的名字会被顶掉。
      const placeholderRow = manual.find((row) => row.kr_template_id === t.id);
      const placeholderOv = placeholderRow ? ov.get(`manual:${placeholderRow.id}`) : null;
      // 节点名必须和手动节点库一致：参数里的 name 可能被旧编辑写过，
      // 优先读 params.name，再回退到 manual_nodes.name，最后才是模板默认名。
      // 否则只改手动节点名称时，分组/预览/订阅仍会看到旧名字。
      const placeholderName = placeholderRow
        ? String((JSON.parse(placeholderRow.params_json) as Record<string, unknown>).name ?? placeholderRow.name)
        : t.name;
      const displayName = placeholderOv?.name_override || placeholderName;
      params.name = displayName;
      params.type = t.type;
      params.port = t.port;
      out.push({
        kind: "manual",
        id: placeholder.get(t.id) ?? `kr:${t.id}`,
        name: displayName,
        rawName: displayName,
        type: t.type,
        server: String(params.server ?? ""),
        port: t.port,
        sourceId: null,
        sourceName: "韩国自建",
        missing: false,
        overridden: false,
        enabled: true,
        paramsPatch: null,
        params,
        sort: t.sort,
      });
    }
  }

  // 自建节点优先（sort 小 + manual 靠前），跨源同 protocol|server|port 只留第一个
  out.sort((a, b) => a.sort - b.sort || (a.kind === "manual" ? -1 : 1) - (b.kind === "manual" ? -1 : 1));
  const seenHost = new Set<string>();
  const deduped: BuiltNode[] = [];
  for (const n of out) {
    const key = `${n.type}|${n.server}|${n.port}`;
    if (seenHost.has(key)) continue;
    seenHost.add(key);
    deduped.push(n);
  }

  const used = new Map<string, number>();
  for (const n of deduped) {
    const base = n.name;
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    if (count > 0) n.name = `${base} (${count + 1})`;
    n.params.name = n.name;
  }
  return deduped;
}

interface BuiltGroups {
  groups: GroupSpec[];
  final: string;
}

/** 组装所有启用分组的成员（支持组引用组），并决定 rules 指向的最终组。 */
async function buildGroups(env: Env, nodes: BuiltNode[], groupId: string | null): Promise<BuiltGroups> {
  const all = (await listGroups(env.DB)).filter((g) => g.enabled);
  const byId = new Map(all.map((g) => [g.id, g]));
  const target = (groupId ? byId.get(groupId) : undefined) ?? all[0] ?? null;

  const specs: GroupSpec[] = [];
  for (const g of all) {
    const rows = await listGroupMembers(env.DB, g.id);
    const members: string[] = [];
    const seen = new Set<string>();
    const push = (name: string) => {
      if (seen.has(name)) return;
      seen.add(name);
      members.push(name);
    };
    for (const r of rows) {
      if (r.ref_kind === "group") {
        const child = byId.get(r.ref_id);
        if (child && child.id !== g.id) push(child.name);
        continue;
      }
      // 附属来源：该源全部在场节点动态并入。上游整批换机时新节点自动进组，
      // 不再依赖逐个勾选的静态引用（buildNodes 已排除 missing / 禁用节点）。
      if (r.ref_kind === "source") {
        for (const n of nodes) {
          if (n.kind === "source_node" && n.sourceId === r.ref_id && !n.missing && n.enabled) push(n.name);
        }
        continue;
      }
      const found = nodes.find((n) => n.kind === r.ref_kind && n.id === r.ref_id);
      if (found) push(found.name);
    }
    specs.push({
      name: g.name,
      type: g.type,
      params: g.params_json ? (JSON.parse(g.params_json) as Record<string, unknown>) : {},
      // 空组就输出空成员：以前会兜底塞进全部节点，看起来像是"这个组有 100 多个节点"，
      // 实际是假象，也让人分不清组到底是空的还是真有配置。
      // Clash 不接受 proxies: []，所以空组用一个 DIRECT 占位，一眼能看出这个组没配内容。
      members: members.length ? members : ["DIRECT"],
    });
  }

  if (!specs.length) {
    // 一个分组都没有时才生成默认组（否则空组会重复整份节点列表）
    specs.push({ name: "Doulor帮你选好啦", type: "select", params: {}, members: nodes.map((n) => n.name) });
  }
  return { groups: specs, final: target ? target.name : specs[0].name };
}


function toProxyNodes(built: BuiltNode[]): ProxyNode[] {
  return built.map((n) => ({ type: n.type, name: n.name, server: n.server, port: n.port, params: n.params }));
}

async function renderAny(env: Env, format: string, groupId: string | null, krAccount: KrAccountRow | null = null) {
  const built = await buildNodes(env, { krAccount });
  const { groups, final } = await buildGroups(env, built, groupId);
  const proxies = toProxyNodes(built);
  if (format === "base64") {
    return { body: renderBase64(proxies), contentType: "text/plain; charset=utf-8", groupName: final, count: proxies.length, unsupported: unsupportedForBase64(proxies) };
  }
  if (format === "singbox") {
    return { body: renderSingbox(proxies, groups, final), contentType: "application/json; charset=utf-8", groupName: final, count: proxies.length, unsupported: [] as string[] };
  }
  return { body: renderClash(proxies, groups, final), contentType: "text/yaml; charset=utf-8", groupName: final, count: proxies.length, unsupported: [] as string[] };
}

/**
 * 封禁/删除设备时停用它绑定的 kr 账号（x-ui client 置 enable=false、hy2 移除用户）。
 * 共用账号（还有别的未封禁设备在用）不动，免得误伤；没绑账号则无事可做。
 * 真正执行在 kr agent（每分钟拉任务），这里只排队并先把库里状态置为停用。
 */
async function queueKrDisable(env: Env, client: { id: string; kr_email: string | null }): Promise<"none" | "shared" | "queued"> {
  if (!client.kr_email) return "none";
  if ((await countOtherActiveClientsWithKrEmail(env.DB, client.kr_email, client.id)) > 0) return "shared";
  await setKrAccountEnabled(env.DB, client.kr_email, false);
  await queueKrTask(env.DB, "disable", client.kr_email);
  return "queued";
}

/** 恢复设备时重新启用 kr 账号；带上原 uuid，agent 能原样重建、旧配置不用改。 */
async function queueKrEnable(env: Env, client: { id: string; kr_email: string | null }): Promise<"none" | "queued"> {
  if (!client.kr_email) return "none";
  const account = await getKrAccountRow(env.DB, client.kr_email);
  await setKrAccountEnabled(env.DB, client.kr_email, true);
  await queueKrTask(env.DB, "enable", client.kr_email, account?.uuid ? { uuid: account.uuid } : null);
  return "queued";
}

async function handleSubscribe(req: Request, env: Env, ctx: ExecutionContext, token: string): Promise<Response> {
  const client = await getClientByTokenHash(env.DB, await sha256Hex(token), true);
  if (!client) return new Response("Not Found", { status: 404 });

  const url = new URL(req.url);
  const format = (url.searchParams.get("format") ?? client.format ?? "clash").toLowerCase();

  // 已封禁：下发合法的空白配置，让客户端下次更新时把旧节点整份替换掉。
  // 返回 404 只会让客户端保留旧配置继续用。不走边缘缓存，封禁立刻生效。
  if (client.revoked_at) {
    const blank = renderBlank(format);
    try {
      await logFetch(env.DB, {
        clientId: client.id, format,
        ua: req.headers.get("user-agent"),
        country: (req as Request & { cf?: { country?: string } }).cf?.country ?? null,
      });
    } catch { /* 日志失败不影响订阅 */ }
    return new Response(blank.body, {
      headers: {
        "content-type": blank.contentType,
        "cache-control": "no-store",
        "profile-title": "已停用",
        "profile-update-interval": "1",
        "x-subhub-revoked": "1",
      },
    });
  }

  const groupId = url.searchParams.get("group") ?? client.group_id;

  // ---- 边缘缓存 ----
  // 渲染一次要读 300 行左右、算 34–46ms CPU，但内容几分钟内不会变。
  // 用 Cache API（不消耗 KV 额度）缓存成品，key 里带配置版本号，
  // 面板一改配置版本号就变，下次请求自动换 key，不用手动清缓存。
  const cache = (caches as unknown as { default: Cache }).default;
  const subVer = (await getSetting(env.DB, "sub_ver")) ?? "0";
  const cacheUrl = new URL(req.url);
  cacheUrl.searchParams.set("__v", subVer);
  cacheUrl.searchParams.set("__f", format);
  cacheUrl.searchParams.set("__g", groupId ?? "-");
  const cacheKey = new Request(cacheUrl.toString(), { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) {
    // 命中：只花一次 D1 单行查询 + 内存读，CPU 约 1–3ms
    try {
      await logFetch(env.DB, {
        clientId: client.id, format,
        ua: req.headers.get("user-agent"),
        country: (req as Request & { cf?: { country?: string } }).cf?.country ?? null,
      });
    } catch { /* 日志失败不影响订阅 */ }
    const hit = new Response(cached.body, {
      headers: { ...Object.fromEntries(cached.headers), "cache-control": "no-store", "x-subhub-cache": "hit" },
    });
    return hit;
  }
  // 路线 A：设备绑定了 kr 账号，就用该账号的 uuid / hy2 密码渲染自建节点
  const krAccount = client.kr_email ? await getKrAccount(env.DB, client.kr_email) : null;
  const rendered = await renderAny(env, format, groupId, krAccount);

  const etag = `"${(await sha256Hex(rendered.body)).slice(0, 32)}"`;
  if (req.headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers: { etag, "cache-control": "no-store" } });
  }

  const sources = await listSources(env.DB);
  let total = sources.reduce((s, x) => s + (x.quota_total ?? 0), 0);
  let used = sources.reduce((s, x) => s + (x.quota_used ?? 0), 0);
  // 面板里可以手填流量数字（客户端只看展示，不影响真实用量）；留空则按订阅源汇总。
  const customTotal = (await getSetting(env.DB, "traffic_total"))?.trim() ?? "";
  const customUsed = (await getSetting(env.DB, "traffic_used"))?.trim() ?? "";
  if (customTotal && Number.isFinite(Number(customTotal))) total = Number(customTotal);
  if (customUsed && Number.isFinite(Number(customUsed))) used = Number(customUsed);

  try {
    await logFetch(env.DB, {
      clientId: client.id, format,
      ua: req.headers.get("user-agent"),
      country: (req as Request & { cf?: { country?: string } }).cf?.country ?? null,
    });
  } catch { /* 日志失败不影响订阅 */ }

  // 订阅标题：面板里配置的全局标题优先，未配置才回退到设备名。
  // 客户端导入订阅后看到的那一条名字就是它（HTTP 头 profile-title）。
  const globalTitle = (await getSetting(env.DB, "profile_title"))?.trim();
  const title = globalTitle || client.name;
  // 客户端命名优先取 Content-Disposition 的 filename；只给 profile-title 时
  // 不少客户端（Clash Verge 等）会退回用 URL 尾段，于是显示成 token 字母串。
  // ASCII 回退给不支持 filename* 的老客户端，别输出一排下划线。
  const asciiName = title.replace(/[^\x20-\x7E]+/g, "").replace(/["\\]/g, "").trim() || "subhub";
  const utf8Name = encodeURIComponent(title).replace(/'/g, "%27");

  const outHeaders: Record<string, string> = {
    "content-type": rendered.contentType,
    "cache-control": "no-store",
    etag,
      "content-disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${utf8Name}`,
      // HTTP 头只能是 ASCII，中文/emoji 必须 base64 前缀（mihomo 约定）。
      // 直接发中文原文：运行时把它编成 UTF-8 字节，与 Caddy/3x-ui 的 header 效果一致。
      // （base64: 前缀是 mihomo 分支约定，Clash Verge 不认，会退回用 URL 尾段命名）
      "profile-title": title,
      "profile-update-interval": "6",
      ...(total > 0 ? { "subscription-userinfo": `upload=0; download=${used}; total=${total}; expire=0` } : {}),
  };
  const payload = rendered.body as string;
  // 缓存副本用可缓存策略（Cache API 会拒绝 no-store 的响应），
  // 返回给客户端的仍是 no-store，避免客户端/浏览器自己再存一份。
  ctx.waitUntil(
    cache.put(
      cacheKey,
      new Response(payload, {
        headers: { ...outHeaders, "cache-control": "public, max-age=300", "x-subhub-cache": "miss" },
      }),
    ),
  );
  return new Response(payload, { headers: { ...outHeaders, "x-subhub-cache": "miss" } });
}
/* ---------------- 主入口 ---------------- */

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const res = await handleRequest(req, env, ctx);
    // 订阅内容相关的写操作 → 版本号自增，让边缘缓存立刻失效
    // 排除：登录、流量上报、kr 任务轮询（这几个高频但都不影响订阅内容）
    if (
      res.ok &&
      req.method !== "GET" &&
      new URL(req.url).pathname.startsWith("/api/") &&
      !/^\/api\/(login|logout|ingest|kr-tasks)/.test(new URL(req.url).pathname)
    ) {
      ctx.waitUntil(bumpSubVersion(env.DB).catch(() => undefined));
    }
    return res;
  },

  /** Cron：拉到期源 + 清理 30 天前日志。 */
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil((async () => {
      const sources = await listSources(env.DB);
      const ts = now();
      for (const s of sources) {
        if (!s.enabled) continue;
        if (s.last_fetch_at && ts - s.last_fetch_at < s.refresh_min * 60) continue;
        try {
          await refreshSource(env, s.id);
        } catch { /* 单源失败不影响其它 */ }
      }
      try {
        await pruneFetchLogs(env.DB, ts - 30 * 86400);
      } catch { /* 清理失败无所谓 */ }
    })());
  },
};

async function handleRequest(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;

    // 强制 HTTPS。登录 cookie 带 Secure 标记，浏览器在 http 页面下会直接丢弃它，
    // 表现就是「输完密码立刻被弹回登录页」。本地调试（localhost）放行。
    if (url.protocol === "http:" && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(url.host)) {
      url.protocol = "https:";
      return Response.redirect(url.toString(), 308);
    }

    /* 认证 */
    if (path === "/api/login" && method === "POST") {
      const b = await body<{ password: string }>(req);
      const given = String(b.password ?? "").trim();
      const expect = String(env.ADMIN_PASSWORD ?? "").trim();
      if (!given || !expect || given !== expect) return bad(401, "口令不对");
      const exp = String(now() + SESSION_TTL);
      const sig = await hmacSign(env.COOKIE_SECRET, exp);
      return json({ ok: true }, {
        headers: { "set-cookie": `${COOKIE}=${exp}.${sig}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL}` },
      });
    }

    if (path === "/api/logout") {
      return json({ ok: true }, {
        headers: { "set-cookie": `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` },
      });
    }

    /* 订阅输出（公开） */
    if (path.startsWith("/sub/")) {
      // 兼容 /sub/<token>/<可读名>：尾段只用于客户端取文件名，鉴权只看第一段。
      const token = path.slice(5).split("/")[0];
      if (token) return handleSubscribe(req, env, ctx, decodeURIComponent(token));
    }

    /* ---------------- 客户面板 ----------------
       首次 token 换取 HttpOnly 会话，之后 /me 和 API 只用 cookie。
       这样浏览器地址栏、历史记录和页面链接都不再带 token。 */
    const meMatch = path.match(/^\/api\/me(?:\/([a-z]+))?$/);
    if (meMatch) {
      const action = meMatch[1] ?? "overview";
      let token = url.searchParams.get("token") ?? "";
      if (method === "POST") {
        try {
          const b = await body<{ token?: string }>(req);
          token = String(b.token ?? token);
        } catch { /* body 解析失败就用 query 里的 */ }
      }
      let client = token ? await getClientByTokenHash(env.DB, await sha256Hex(token)) : null;
      if (!client && await isPortalAuthed(req, env)) {
        // 会话只绑定到这个设备的 token_hash；cookie 本身只放 HMAC 签名，
        // 不把订阅 token 或其散列暴露给浏览器。
        const session = cookieOf(req, PORTAL_COOKIE) as string;
        const [exp, sig] = session.split(".");
        const { results } = await env.DB.prepare("SELECT id, token_hash FROM clients WHERE revoked_at IS NULL").all<{ id: string; token_hash: string }>();
        for (const row of results) {
          if (await hmacVerify(env.COOKIE_SECRET, `portal:${exp}:${row.token_hash}`, sig)) {
            client = await getClientByTokenHash(env.DB, row.token_hash);
            break;
          }
        }
      }
      if (!client) return bad(401, "请先通过订阅地址打开面板");

      // 首次进入：token 只用于换取 HttpOnly cookie，随后地址栏改回 /me。
      const portalExp = now() + PORTAL_SESSION_TTL;
      const sessionHeaders = token
        ? { "set-cookie": `${PORTAL_COOKIE}=${portalExp}.${await hmacSign(env.COOKIE_SECRET, `portal:${portalExp}:${client.token_hash}`)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${PORTAL_SESSION_TTL}` }
        : undefined;
      const respond = (payload: unknown, status = 200) => json(payload, { status, headers: sessionHeaders });

      // ---- 重置订阅链接（用户自助）----
      if (action === "rotate" && method === "POST") {
        const next = randomToken();
        await rotateClientToken(env.DB, client.id, await sha256Hex(next), await encryptText(next, env.CRYPTO_KEY));
        ctx.waitUntil(bumpSubVersion(env.DB).catch(() => undefined));
        return respond({ ok: true, token: next });
      }

      const krEmail = client.kr_email ?? null;
      const ts = now();

      // ---- 总览 ----
      if (action === "overview") {
        const month = await (krEmail ? sumTrafficForAccount(env.DB, krEmail, ts - 30 * 86400) : Promise.resolve({ up: 0, down: 0, samples: 0 }));
        const today = await (krEmail ? sumTrafficForAccount(env.DB, krEmail, ts - 86400) : Promise.resolve({ up: 0, down: 0, samples: 0 }));
        const built = await buildNodes(env);
        const groups = await listGroups(env.DB);
        let lastFetch: { ts: number; ua: string | null; country: string | null } | null = null;
        try {
          const row = await env.DB
            .prepare("SELECT ts, ua, country FROM fetch_logs WHERE client_id = ? ORDER BY ts DESC LIMIT 1")
            .bind(client.id)
            .first<{ ts: number; ua: string | null; country: string | null }>();
          lastFetch = row ?? null;
        } catch { /* 没有记录就算了 */ }
        const kr = krEmail ? await getKrAccount(env.DB, krEmail) : null;
        return respond({
          ok: true,
          client: {
            name: client.name,
            format: client.format,
            createdAt: client.created_at,
            krEmail,
          },
          traffic: {
            today: { up: today.up, down: today.down },
            month: { up: month.up, down: month.down },
            samples: month.samples,
          },
          lastFetch,
          nodes: { total: built.filter((n) => n.enabled && !n.missing).length, groups: groups.length },
          selfHosted: kr ? { hasUuid: Boolean(kr.uuid), hasHy2: Boolean(kr.hy2_password) } : null,
        });
      }

      // ---- 流量曲线 ----
      if (action === "traffic") {
        const days = Math.max(1, Math.min(90, Number(url.searchParams.get("days") ?? 7)));
        const bucketSec = trafficBucketSec(days);
        if (!krEmail) return respond({ ok: true, days, bucketSec, series: [], totals: { up: 0, down: 0 } });
        const since = ts - days * 86400;
        const [series, totals] = await Promise.all([
          trafficSeries(env.DB, since, krEmail, bucketSec),
          sumTrafficForAccount(env.DB, krEmail, since),
        ]);
        return respond({ ok: true, days, bucketSec, series, totals: { up: totals.up, down: totals.down } });
      }

      // ---- 节点结构（脱敏：不给 server/端口/凭据/路径）----
      if (action === "nodes") {
        const built = await buildNodes(env);
        const groups = await listGroups(env.DB);
        const out: { name: string; type: string; count: number; items: { kind: string; name: string; type?: string }[] }[] = [];
        for (const g of groups) {
          if (!g.enabled) continue;
          const rows = await listGroupMembers(env.DB, g.id);
          const items: { kind: string; name: string; type?: string }[] = [];
          const seenNames = new Set<string>();
          const pushItem = (item: { kind: string; name: string; type?: string }) => {
            if (seenNames.has(item.name)) return;
            seenNames.add(item.name);
            items.push(item);
          };
          for (const r of rows) {
            if (r.ref_kind === "source") {
              // 附属来源：展开为该源全部在场节点，与订阅渲染口径一致。
              for (const node of built) {
                if (node.kind === "source_node" && node.sourceId === r.ref_id && !node.missing && node.enabled) {
                  pushItem({ kind: "node", name: node.name, type: node.type });
                }
              }
            } else if (r.ref_kind === "group") {
              const child = groups.find((x) => x.id === r.ref_id);
              if (child) pushItem({ kind: "group", name: child.name });
            } else if (r.ref_kind === "source_node") {
              const node = built.find((n) => n.kind === "source_node" && n.id === r.ref_id);
              if (!node || node.missing) continue;
              // 显示节点「名字」；真正的连接地址/端口/凭据不在此接口返回。
              // 名字里即使带域名（优选节点常见），也只是标签，不是连接信息。
              pushItem({ kind: "node", name: node.name, type: node.type });
            } else {
              const node = built.find((n) => n.kind === "manual" && n.id === r.ref_id);
              if (node) pushItem({ kind: "node", name: node.name, type: node.type });
            }
          }
          out.push({ name: g.name, type: g.type, count: items.filter((i) => i.kind === "node").length, items });
        }
        return respond({ ok: true, groups: out });
      }

      // ---- 设备记录：按客户端聚合这个订阅链接的使用情况 ----
      if (action === "devices") {
        const logs = await listFetches(env.DB, client.id, 500);
        const totals = new Map<string, { ua: string; format: string | null; country: string | null; firstSeen: number; lastSeen: number; count: number }>();
        for (const log of logs) {
          const ua = (log.ua ?? "").trim() || "未知客户端";
          const current = totals.get(ua) ?? { ua, format: log.format, country: log.country, firstSeen: log.ts, lastSeen: log.ts, count: 0 };
          current.count += 1;
          current.firstSeen = Math.min(current.firstSeen, log.ts);
          current.lastSeen = Math.max(current.lastSeen, log.ts);
          // 同一客户端可能跨地区使用，地区显示最近一次记录。
          current.country = log.country;
          current.format = log.format;
          totals.set(ua, current);
        }
        return respond({ ok: true, devices: [...totals.values()].sort((a, b) => b.lastSeen - a.lastSeen), recent: logs.slice(0, 30) });
      }

      return bad(404, "没有这个接口");
    }

    /* 采集上报（HMAC，不校验 cookie） */
    if (path === "/api/ingest" && method === "POST") {
      const raw = await req.text();
      const secret = String(env.INGEST_SECRET ?? env.COOKIE_SECRET);
      if (!(await hmacVerify(secret, raw, req.headers.get("x-signature") ?? ""))) return bad(401, "签名不匹配");
      const b = JSON.parse(raw) as { ts?: number; rows?: { account: string; proto: string; up: number; down: number; ts?: number }[] };
      const ts = Number(b.ts ?? now());
      if (Math.abs(now() - ts) > 600) return bad(400, "时间戳超出窗口");
      // 行级 ts 是采集器补报积压时样本的真实时间，允许回溯 30 天；
      // 未来时间仍只容忍 10 分钟时钟偏差。
      const rows = (b.rows ?? []).filter((r) => {
        if (r.ts === undefined) return true;
        const rowTs = Number(r.ts);
        return Number.isFinite(rowTs) && rowTs >= now() - 30 * 86400 && rowTs <= now() + 600;
      });
      await insertTraffic(env.DB, ts, rows);
      return json({ ok: true, rows: (b.rows ?? []).length });
    }

    /* kr agent：拉取待处理任务（共享密钥） */
    if (path === "/api/kr-tasks" && method === "GET") {
      const key = req.headers.get("x-kr-key") ?? "";
      const expected = String(env.INGEST_SECRET ?? env.COOKIE_SECRET);
      if (!key || key !== expected) return bad(401, "密钥不匹配");
      const { results } = await env.DB
        .prepare("SELECT id, action, email, payload FROM kr_tasks WHERE status = 'pending' ORDER BY created_at LIMIT 20")
        .all();
      return json({ ok: true, tasks: results });
    }

    /* kr agent：回写任务结果 */
    const krTaskMatch = path.match(/^\/api\/kr-tasks\/([^/]+)\/result$/);
    if (krTaskMatch && method === "POST") {
      const key = req.headers.get("x-kr-key") ?? "";
      const expected = String(env.INGEST_SECRET ?? env.COOKIE_SECRET);
      if (!key || key !== expected) return bad(401, "密钥不匹配");
      const taskId = krTaskMatch[1];
      const b = await body<{ ok: boolean; uuid?: string; hy2Password?: string; error?: string }>(req);
      const task = await env.DB.prepare("SELECT * FROM kr_tasks WHERE id = ?").bind(taskId).first<{ email: string; action: string }>();
      if (!task) return bad(404, "任务不存在");
      const ts = Math.floor(Date.now() / 1000);
      await env.DB
        .prepare("UPDATE kr_tasks SET status = ?, result = ?, updated_at = ? WHERE id = ?")
        .bind(b.ok ? "done" : "failed", b.error ?? null, ts, taskId)
        .run();
      if (b.ok && task.action === "disable") {
        await setKrAccountEnabled(env.DB, task.email, false);
      } else if (b.ok && b.uuid) {
        await upsertKrAccounts(env.DB, [{ email: task.email, uuid: b.uuid, hy2Password: b.hy2Password ?? null, enabled: true }]);
      } else if (b.ok && task.action === "enable") {
        await setKrAccountEnabled(env.DB, task.email, true);
      }
      return json({ ok: true });
    }

    /* kr 账号同步（HMAC 签名，不校验 cookie） */
    if (path === "/api/kr-sync" && method === "POST") {
      const raw = await req.text();
      const secret = String(env.INGEST_SECRET ?? env.COOKIE_SECRET);
      if (!(await hmacVerify(secret, raw, req.headers.get("x-signature") ?? ""))) return bad(401, "签名不匹配");
      const b = JSON.parse(raw) as { accounts?: { email: string; uuid?: string; hy2Password?: string; enabled?: boolean }[] };
      const rows = (b.accounts ?? [])
        .filter((a) => a.email)
        .map((a) => ({ email: String(a.email), uuid: a.uuid ?? null, hy2Password: a.hy2Password ?? null, enabled: a.enabled !== false }));
      if (!rows.length) return bad(400, "accounts 为空");
      // 有待执行的停用/启用任务时，以任务的目标状态为准，别让同步把刚封的账号又标回启用。
      const { results: pending } = await env.DB
        .prepare("SELECT email, action FROM kr_tasks WHERE status = 'pending' AND action IN ('disable', 'enable')")
        .all<{ email: string; action: string }>();
      const desired = new Map(pending.map((t) => [t.email, t.action === "enable"]));
      for (const r of rows) if (desired.has(r.email)) r.enabled = desired.get(r.email) as boolean;
      await upsertKrAccounts(env.DB, rows);
      return json({ ok: true, synced: rows.length });
    }

    if (!path.startsWith("/api/")) {
      const response = await env.ASSETS.fetch(req);
      // HTML 永不缓存：旧版 class="dark" 曾被边缘缓存，换主题后仍可能命中。
      // 带 hash 的 JS/CSS 仍走 Assets 默认长缓存，不影响性能。
      if (path === "/" || path.endsWith(".html")) {
        const headers = new Headers(response.headers);
        headers.set("cache-control", "no-store, max-age=0");
        return new Response(response.body, { status: response.status, headers });
      }
      return response;
    }
    if (!(await isAuthed(req, env))) return bad(401, "未登录");

    /* kr 账号：给设备绑定节点账号用 */
    if (path === "/api/kr-accounts" && method === "POST") {
      const b = await body<{ email: string }>(req);
      const email = String(b.email ?? "").trim();
      if (!email) return bad(400, "账号名必填");
      if (!/^[\w\u4e00-\u9fa5.@-]{1,40}$/.test(email)) return bad(400, "账号名只能用字母、数字、下划线或中文");
      const exists = await env.DB.prepare("SELECT email FROM kr_accounts WHERE email = ?").bind(email).first();
      if (exists) return bad(409, "这个账号已经存在");
      const pending = await env.DB.prepare("SELECT id FROM kr_tasks WHERE email = ? AND status = 'pending'").bind(email).first();
      if (pending) return bad(409, "这个账号已有一条待处理任务");
      const taskId = crypto.randomUUID();
      const ts = Math.floor(Date.now() / 1000);
      await env.DB
        .prepare("INSERT INTO kr_tasks (id, action, email, status, created_at, updated_at) VALUES (?, 'create', ?, 'pending', ?, ?)")
        .bind(taskId, email, ts, ts)
        .run();
      return json({ ok: true, taskId, message: "已排队，kr 节点会在 1 分钟内创建" });
    }

    if (path === "/api/kr-accounts" && method === "GET") {
      const [accounts, clients] = await Promise.all([listKrAccounts(env.DB), listClients(env.DB)]);
      const boundBy = new Map<string, string>();
      for (const c of clients) if (c.kr_email) boundBy.set(c.kr_email, c.name);
      return json({
        ok: true,
        accounts: accounts.map((a) => ({
          email: a.email,
          hasUuid: Boolean(a.uuid),
          hasHy2: Boolean(a.hy2_password),
          enabled: Boolean(a.enabled),
          syncedAt: a.synced_at,
          boundTo: boundBy.get(a.email) ?? null,
        })),
      });
    }

    /* 全局设置（订阅标题、流量显示等） */
    if (path === "/api/settings") {
      if (method === "GET") {
        return json({
          ok: true,
          profileTitle: (await getSetting(env.DB, "profile_title")) ?? "",
          // 客户端订阅里显示的流量数字（字节）。空字符串＝不覆盖，用订阅源汇总值。
          trafficTotal: (await getSetting(env.DB, "traffic_total")) ?? "",
          trafficUsed: (await getSetting(env.DB, "traffic_used")) ?? "",
        });
      }
      if (method === "PUT") {
        const b = await body<{ profileTitle?: string; trafficTotal?: string; trafficUsed?: string }>(req);
        if (b.profileTitle !== undefined) {
          const title = String(b.profileTitle ?? "").trim();
          if (title.length > 80) return bad(400, "订阅标题最多 80 个字符");
          await setSetting(env.DB, "profile_title", title);
        }
        // 流量只允许留空或非负整数（字节）；留空表示恢复自动汇总。
        for (const [field, key] of [["trafficTotal", "traffic_total"], ["trafficUsed", "traffic_used"]] as const) {
          const raw = b[field];
          if (raw === undefined) continue;
          const value = String(raw ?? "").trim();
          if (value && (!/^\d+$/.test(value))) return bad(400, "流量必须是字节数（非负整数）");
          await setSetting(env.DB, key, value);
        }
        return json({
          ok: true,
          profileTitle: (await getSetting(env.DB, "profile_title")) ?? "",
          trafficTotal: (await getSetting(env.DB, "traffic_total")) ?? "",
          trafficUsed: (await getSetting(env.DB, "traffic_used")) ?? "",
        });
      }
    }

    /* 概览 */
    if (path === "/api/overview" && method === "GET") {
      const [sources, nodes, clients, manual, groups, fetches] = await Promise.all([
        listSources(env.DB), listAllSourceNodes(env.DB), listClients(env.DB),
        listManualNodes(env.DB), listGroups(env.DB), listFetches(env.DB, null, 10),
      ]);
      const cname = new Map(clients.map((c) => [c.id, c.name]));
      const byType: Record<string, number> = {};
for (const n of nodes) if (!n.missing_at) byType[n.type] = (byType[n.type] ?? 0) + 1;
      for (const m of manual) if (m.enabled) byType[m.type] = (byType[m.type] ?? 0) + 1;
      return json({
        ok: true,
        totals: {
          sources: sources.length,
          nodes: nodes.filter((n) => !n.missing_at).length + manual.filter((m) => m.enabled).length,
          missing: nodes.filter((n) => n.missing_at).length,
          manualNodes: manual.length,
          clients: clients.filter((c) => !c.revoked_at).length,
          groups: groups.length,
        },
        byType,
        sources: sources.map((s) => ({
          id: s.id, name: s.name, enabled: Boolean(s.enabled),
          lastStatus: s.last_status, lastError: s.last_error, lastFetchAt: s.last_fetch_at,
          refreshMin: s.refresh_min, namePrefix: s.name_prefix, renameTemplate: s.rename_template,
          quotaTotal: s.quota_total, quotaUsed: s.quota_used, expireAt: s.expire_at,
          nodeCount: nodes.filter((n) => n.source_id === s.id && !n.missing_at).length,
          missingCount: nodes.filter((n) => n.source_id === s.id && n.missing_at).length,
        })),
        recentFetches: fetches.map((f) => ({
          ts: f.ts, clientId: f.client_id,
          clientName: f.client_id ? cname.get(f.client_id) ?? "(已删除)" : null,
          format: f.format, country: f.country, ua: f.ua,
        })),
      });
    }

    /* 订阅源 */
    if (path === "/api/sources") {
      if (method === "GET") {
        const [sources, nodes] = await Promise.all([listSources(env.DB), listAllSourceNodes(env.DB)]);
        return json({
          ok: true,
          sources: sources.map((s) => ({
            id: s.id, name: s.name, ua: s.ua, enabled: Boolean(s.enabled),
            refreshMin: s.refresh_min, namePrefix: s.name_prefix, renameTemplate: s.rename_template,
            lastStatus: s.last_status, lastError: s.last_error, lastFetchAt: s.last_fetch_at,
            quotaTotal: s.quota_total, quotaUsed: s.quota_used, expireAt: s.expire_at,
            nodeCount: nodes.filter((n) => n.source_id === s.id && !n.missing_at).length,
            missingCount: nodes.filter((n) => n.source_id === s.id && n.missing_at).length,
          })),
        });
      }
      if (method === "POST") {
        const b = await body<{ name: string; url: string; ua: string; refreshMin: number; namePrefix: string; renameTemplate: string }>(req);
        if (!b.name || !b.url) return bad(400, "name 和 url 必填");
        const id = crypto.randomUUID();
        await insertSource(env.DB, {
          id, name: b.name,
          url_enc: await encryptText(b.url, env.CRYPTO_KEY),
          ua: b.ua ?? DEFAULT_UA,
          refresh_min: Number(b.refreshMin ?? 360),
          name_prefix: b.namePrefix ?? null,
          rename_template: b.renameTemplate?.trim() || null,
        });
        return json({ ok: true, id, diff: await refreshSource(env, id) });
      }
    }

    // 手动清理：立刻删除该源当前所有失效节点（不等自动阈值）
    const pruneMatch = path.match(/^\/api\/sources\/([^/]+)\/prune$/);
    if (pruneMatch && method === "POST") {
      const removed = await pruneAllMissingNodes(env.DB, pruneMatch[1]);
      return json({ ok: true, removed });
    }

    const srcMatch = path.match(/^\/api\/sources\/([^/]+)(\/refresh)?$/);
    if (srcMatch) {
      const id = srcMatch[1];
      if (srcMatch[2] && method === "POST") return json({ ok: true, diff: await refreshSource(env, id) });
      if (method === "PATCH") {
        const b = await body<Record<string, unknown>>(req);
        const patch: Record<string, unknown> = {};
        if (typeof b.name === "string") patch.name = b.name;
        if (typeof b.ua === "string") patch.ua = b.ua;
        if (b.enabled !== undefined) patch.enabled = Number(b.enabled);
        if (b.refreshMin !== undefined) patch.refresh_min = Number(b.refreshMin);
        if (b.namePrefix !== undefined) patch.name_prefix = b.namePrefix ?? null;
          if (b.renameTemplate !== undefined) patch.rename_template = String(b.renameTemplate ?? "").trim() || null;
        // 允许直接改订阅链接：加密后写入，并在链接变化时立刻重拉一次，
        // 否则面板里还是旧链接拉来的老节点，看起来像"没生效"。
        const urlChanged = typeof b.url === "string" && Boolean(b.url.trim());
        if (urlChanged) patch.url_enc = await encryptText(String(b.url).trim(), env.CRYPTO_KEY);
        await patchSource(env.DB, id, patch);
        if (urlChanged) return json({ ok: true, diff: await refreshSource(env, id) });
        return json({ ok: true });
      }
      if (method === "DELETE") {
        await deleteSource(env.DB, id);
        return json({ ok: true });
      }
    }
    /* 节点 */
    if (path === "/api/nodes" && method === "GET") {
      // 管理端必须看到实时数据：这里不做任何缓存。
      // （曾经用 Cache API 缓存过，结果 Cloudflare 边缘把旧快照存了 4 小时，
      //   清理完失效节点后页面还显示几百条，非常容易误导。）
      const nodes = await buildNodes(env, { includeMissing: true });
      return json({
        ok: true,
        nodes: nodes.map((n) => ({
          kind: n.kind, id: n.id, name: n.name, rawName: n.rawName, type: n.type,
          server: n.server, port: n.port, sourceId: n.sourceId, sourceName: n.sourceName,
          missing: n.missing, overridden: n.overridden,
          enabled: n.enabled, paramsPatch: n.paramsPatch, sortWeight: n.sort,
        })),
      }, { headers: { "cache-control": "no-store" } });
    }

    if (path === "/api/nodes/manual" && method === "POST") {
      const b = await body<{ name: string; type: string; params: Record<string, unknown> }>(req);
      if (!b.name || !b.type || !b.params) return bad(400, "name/type/params 必填");
      const id = crypto.randomUUID();
      await insertManualNode(env.DB, {
        id, name: b.name, type: b.type,
        paramsJson: JSON.stringify({ ...b.params, server: cleanServer(b.params.server), name: b.name, type: b.type }),
      });
      return json({ ok: true, id });
    }

    const manualMatch = path.match(/^\/api\/nodes\/manual\/([^/]+)$/);
    if (manualMatch) {
      const id = manualMatch[1];
      const cur = await getManualNode(env.DB, id);
      if (!cur) return bad(404, "节点不存在");
      if (method === "PATCH") {
        const b = await body<{ name: string; type: string; params: Record<string, unknown>; enabled: number; sort: number }>(req);
        const merged: Record<string, unknown> = {
          ...(JSON.parse(cur.params_json) as Record<string, unknown>),
          ...(b.params ?? {}),
          ...(b.name ? { name: b.name } : {}),
          ...(b.type ? { type: b.type } : {}),
        };
        merged.server = cleanServer(merged.server);
        await updateManualNode(env.DB, id, {
          name: b.name ?? undefined,
          type: b.type ?? undefined,
          paramsJson: JSON.stringify(merged),
          enabled: b.enabled === undefined ? undefined : Number(b.enabled),
          sort: b.sort === undefined ? undefined : Number(b.sort),
        });
        return json({ ok: true });
      }
      if (method === "DELETE") {
        await deleteManualNode(env.DB, id);
        return json({ ok: true });
      }
    }

    const ovMatch = path.match(/^\/api\/nodes\/(source_node)\/([^/]+)$/);
    if (ovMatch) {
      const kind = ovMatch[1];
      const id = ovMatch[2];
      if (method === "PATCH") {
        const b = await body<{ nameOverride: string | null; enabled: number | null; sortWeight: number | null; paramsPatch: string | null }>(req);
        // 只合并本次提交的字段：改名或批量启停绝不能顺手清掉原有参数覆盖。
        const previous = (await listOverrides(env.DB)).find((item) => item.ref_kind === kind && item.ref_id === id);
        await upsertOverride(env.DB, {
          ref_kind: kind, ref_id: id,
          name_override: b.nameOverride !== undefined ? b.nameOverride : previous?.name_override ?? null,
          enabled: b.enabled !== undefined ? b.enabled : previous?.enabled ?? null,
          sort_weight: b.sortWeight !== undefined ? b.sortWeight : previous?.sort_weight ?? null,
          params_patch: b.paramsPatch !== undefined ? b.paramsPatch : previous?.params_patch ?? null,
        });
        return json({ ok: true });
      }
      if (method === "DELETE") {
        await clearOverride(env.DB, kind, id);
        return json({ ok: true, deleted: "override" });
      }
    }

    /* 分组 */
    if (path === "/api/groups") {
      if (method === "GET") {
        const [groups, nodes, sources] = await Promise.all([listGroups(env.DB), buildNodes(env), listSources(env.DB)]);
        const byRef = new Map(nodes.map((n) => [`${n.kind}:${n.id}`, n.name]));
        for (const gg of groups) byRef.set(`group:${gg.id}`, gg.name);
        for (const s of sources) byRef.set(`source:${s.id}`, s.name);
        const out = [];
        for (const g of groups) {
          const rows = await listGroupMembers(env.DB, g.id);
          // 有效成员数与渲染/面板左侧列表同一口径：按名字去重，
          // 附属来源按其在场节点展开计，与静态勾选重名只算一次。
          const counted = new Set<string>();
          let memberCount = 0;
          const countName = (name: string) => {
            if (counted.has(name)) return;
            counted.add(name);
            memberCount += 1;
          };
          for (const r of rows) {
            if (r.ref_kind === "source") {
              for (const n of nodes) {
                if (n.kind === "source_node" && n.sourceId === r.ref_id && !n.missing && n.enabled) countName(n.name);
              }
            } else {
              countName(byRef.get(`${r.ref_kind}:${r.ref_id}`) ?? `${r.ref_kind}:${r.ref_id}`);
            }
          }
          out.push({
            id: g.id, name: g.name, type: g.type,
            params: g.params_json ? JSON.parse(g.params_json) : {},
            enabled: Boolean(g.enabled), sort: g.sort,
            memberCount,
            members: rows.map((r) => ({ kind: r.ref_kind, id: r.ref_id, name: byRef.get(`${r.ref_kind}:${r.ref_id}`) ?? "(已失效)" })),
          });
        }
        return json({ ok: true, groups: out });
      }
      if (method === "POST") {
        const b = await body<{ name: string; type: string; params: Record<string, unknown> }>(req);
        if (!b.name || !b.type) return bad(400, "name/type 必填");
        const id = crypto.randomUUID();
        await insertGroup(env.DB, { id, name: b.name, type: b.type, paramsJson: b.params ? JSON.stringify(b.params) : null });
        return json({ ok: true, id });
      }
    }

    const groupMatch = path.match(/^\/api\/groups\/([^/]+)$/);
    if (groupMatch) {
      const id = groupMatch[1];
      if (method === "PATCH") {
        const b = await body<Record<string, unknown>>(req);
        if (!(await getGroup(env.DB, id))) return bad(404, "分组不存在");
        await patchGroup(env.DB, id, {
          name: typeof b.name === "string" ? b.name : undefined,
          type: typeof b.type === "string" ? b.type : undefined,
          paramsJson: b.params === undefined ? undefined : JSON.stringify(b.params),
          enabled: b.enabled === undefined ? undefined : Number(b.enabled),
          sort: b.sort === undefined ? undefined : Number(b.sort),
        });
        return json({ ok: true });
      }
      if (method === "DELETE") {
        await deleteGroup(env.DB, id);
        return json({ ok: true });
      }
    }

    const membersMatch = path.match(/^\/api\/groups\/([^/]+)\/members$/);
    if (membersMatch) {
      if (method === "GET") {
        const rows = await listGroupMembers(env.DB, membersMatch[1]);
        return json({ ok: true, members: rows.map((r) => ({ kind: r.ref_kind, id: r.ref_id, sort: r.sort })) });
      }
      if (method === "POST") {
        const b = await body<{ members: { kind: string; id: string }[] }>(req);
        const allowed = new Set(["source_node", "manual", "group", "source"]);
        const seen = new Set<string>();
        const members = (b.members ?? [])
          .filter((m) => allowed.has(m.kind) && m.id && !seen.has(`${m.kind}:${m.id}`) && seen.add(`${m.kind}:${m.id}`))
          .map((m) => ({ refKind: m.kind, refId: m.id }));
        await setGroupMembers(env.DB, membersMatch[1], members);
        return json({ ok: true });
      }
    }

    /* 客户端 */
    if (path === "/api/clients") {
      if (method === "GET") {
        const [clients, groups, fetches] = await Promise.all([
          listClients(env.DB), listGroups(env.DB), listFetches(env.DB, null, 500),
        ]);
        const gname = new Map(groups.map((g) => [g.id, g.name]));
        return json({
          ok: true,
          clients: clients.map((c) => {
            const mine = fetches.filter((f) => f.client_id === c.id);
            return {
              id: c.id, name: c.name, format: c.format, krEmail: c.kr_email,
              groupId: c.group_id, groupName: c.group_id ? gname.get(c.group_id) ?? null : null,
              createdAt: c.created_at, revokedAt: c.revoked_at,
              fetchCount: mine.length, lastFetchAt: mine.length ? mine[0].ts : null,
            };
          }),
        });
      }
      if (method === "POST") {
        const b = await body<{ name: string; groupId: string; format: string }>(req);
        if (!b.name) return bad(400, "name 必填");
        const token = randomToken(32);
        const id = crypto.randomUUID();
        await insertClient(env.DB, {
          id, name: b.name, tokenHash: await sha256Hex(token),
          tokenEnc: await encryptText(token, env.CRYPTO_KEY),
          groupId: b.groupId ?? null, format: b.format ?? env.DEFAULT_FORMAT ?? "clash",
        });
        return json({ ok: true, id, token, url: `${url.origin}/sub/${token}` });
      }
    }

    const clientMatch = path.match(/^\/api\/clients\/([^/]+)(\/fetches|\/link)?$/);
    if (clientMatch) {
      const id = clientMatch[1];
      if (clientMatch[2] === "/fetches" && method === "GET") {
        return json({ ok: true, fetches: await listFetches(env.DB, id, 100) });
      }
      // 老设备补录：客户端持有明文 token 时，校验哈希后加密存一份，之后就能随时复制
      if (clientMatch[2] === "/link" && method === "POST") {
        const b = await body<{ token: string }>(req);
        if (!b.token) return bad(400, "token 必填");
        const cur = await getClient(env.DB, id);
        if (!cur) return bad(404, "客户端不存在");
        if ((await sha256Hex(b.token)) !== cur.token_hash) return bad(400, "token 与该设备不匹配");
        await setClientTokenEnc(env.DB, id, await encryptText(b.token, env.CRYPTO_KEY));
        return json({ ok: true, url: `${url.origin}/sub/${b.token}` });
      }
      if (clientMatch[2] === "/link" && method === "GET") {
        const cur = await getClient(env.DB, id);
        if (!cur) return bad(404, "客户端不存在");
        if (!cur.token_enc) return bad(409, "这台设备创建于旧版本，轮换一次即可启用链接复制");
        const token = await decryptText(cur.token_enc, env.CRYPTO_KEY);
        return json({ ok: true, url: `${url.origin}/sub/${token}` });
      }
      if (method === "PATCH") {
        const b = await body<{ name: string; format: string; groupId: string; action: string; krEmail: string | null }>(req);
        const cur = await getClient(env.DB, id);
        if (!cur) return bad(404, "客户端不存在");
        if (b.action === "rotate") {
          const token = randomToken(32);
          await rotateClientToken(env.DB, id, await sha256Hex(token), await encryptText(token, env.CRYPTO_KEY));
          return json({ ok: true, token, url: `${url.origin}/sub/${token}` });
        }
        if (b.action === "restore") {
          await restoreClient(env.DB, id);
          const kr = await queueKrEnable(env, cur);
          return json({ ok: true, kr });
        }
        if (b.name || b.format) await renameClient(env.DB, id, b.name ?? cur.name, b.format);
        if (b.groupId !== undefined) {
          await env.DB.prepare("UPDATE clients SET group_id = ? WHERE id = ?").bind(b.groupId || null, id).run();
        }
        if (b.krEmail !== undefined) {
          await setClientKrEmail(env.DB, id, b.krEmail || null);
        }
        return json({ ok: true });
      }
      if (method === "DELETE") {
        const cur = await getClient(env.DB, id);
        if (!cur) return bad(404, "客户端不存在");
        // 默认封禁（可恢复）：订阅改为下发空白配置，并停用绑定的 kr 账号。
        // ?purge=1 才是永久删除记录；删掉后 token 不再被认，空白配置也下发不了，
        // 想先清空对方客户端应先封禁、等它更新过再删。kr 账号两种情况都停。
        const kr = await queueKrDisable(env, cur);
        if (url.searchParams.get("purge") === "1") {
          await deleteClientPermanently(env.DB, id);
          return json({ ok: true, purged: true, kr });
        }
        await revokeClient(env.DB, id);
        return json({ ok: true, kr });
      }
    }

    /* 预览 */
    if (path === "/api/preview" && method === "GET") {
      const format = (url.searchParams.get("format") ?? "clash").toLowerCase();
      const krEmail = url.searchParams.get("kr");
      const krAccount = krEmail ? await getKrAccount(env.DB, krEmail) : null;
      const rendered = await renderAny(env, format, url.searchParams.get("group"), krAccount);
      return json({
        ok: true, format,
        groupName: rendered.groupName, count: rendered.count,
        unsupported: rendered.unsupported, content: rendered.body,
      });
    }

    /* 流量（P2） */
    if (path === "/api/traffic" && method === "GET") {
      const days = Math.max(1, Math.min(90, Number(url.searchParams.get("days") ?? 7)));
      const account = (url.searchParams.get("account") ?? "").trim() || null;
      // 管理端实时数据不做边缘缓存：Cache API 的响应会被 Cloudflare 存成
      // 公开缓存（实测 max-age 被拉长到 4 小时），改了数据页面还显示旧的。
      const since = now() - days * 86400;
      const bucketSec = trafficBucketSec(days);
      const [accounts, series] = await Promise.all([
        sumTraffic(env.DB, since),
        trafficSeries(env.DB, since, account, bucketSec),
      ]);
      return json({ ok: true, days, account, bucketSec, accounts, series }, { headers: { "cache-control": "no-store" } });
    }

    return bad(404, "没有这个接口");
  }
