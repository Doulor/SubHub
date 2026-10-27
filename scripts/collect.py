#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""SubHub 流量采集 v3（旁路只读，不与本地看板抢计数器）。

背景与教训：
  kr 上已有 xray-traffic.service（8098 看板）在采集 xray + hysteria2，
  它对 hy2 用 `GET /traffic?clear=1`（读后清零）。SubHub v2 用 clear=0 读累计值做差，
  结果被对方每 60 秒清零一次，差值大量为负 → 上传/下载被严重少记。

v3 方案（单一采集者原则）：
  直接读 /opt/xray-traffic/traffic.db 的 samples 表 —— 它已经按 (ts, source, email)
  存好了**增量**，我们只做「水位线之后的新样本 → 聚合 → 上报」。

一致性：
  1. 上报成功才推进水位线（state.last_ts），失败保留旧水位，下轮自然补上，不丢数据。
  2. samples 是增量，不存在计数器重置/回退问题。
  3. 只读打开数据库；cron 用 nice/ionice 压低优先级。
  4. 若看板数据库不可用，回退为直接读 x-ui（保底，只覆盖 vless；hy2 由看板负责）。
"""
import base64
import hashlib
import hmac
import json
import os
import sqlite3
import subprocess
import sys
import time

TRAFFIC_DB = "/opt/xray-traffic/traffic.db"
XUI_DB = "/opt/x-ui/x-ui.db"
INGEST_SECRET_FILE = "/opt/traffic-collect/ingest.secret"
STATE_FILE = "/opt/traffic-collect/state.json"
ENDPOINT = "https://sub.doulor.cn/api/ingest"
LOG = "/var/log/traffic-collect.log"

# samples.source -> SubHub 的 proto 标签
SOURCE_TO_PROTO = {"xray": "xray", "hy2": "hysteria2"}


def log(msg):
    line = "%s %s" % (time.strftime("%F %T"), msg)
    print(line)
    try:
        with open(LOG, "a") as fh:
            fh.write(line + "\n")
    except Exception:
        pass


def read(path):
    try:
        with open(path) as fh:
            return fh.read().strip()
    except Exception:
        return ""


def load_state():
    try:
        with open(STATE_FILE) as fh:
            return json.load(fh)
    except Exception:
        return {}


def save_state(state):
    tmp = STATE_FILE + ".tmp"
    with open(tmp, "w") as fh:
        json.dump(state, fh)
    os.replace(tmp, STATE_FILE)


def collect_from_samples(since_ts):
    """返回 (聚合行, 最新样本时间, 样本数)。"""
    if not os.path.exists(TRAFFIC_DB):
        return [], None, 0
    try:
        con = sqlite3.connect("file:%s?mode=ro" % TRAFFIC_DB, uri=True, timeout=8)
        rows = list(con.execute(
            "SELECT ts, source, email, up, down FROM samples WHERE ts > ? AND ts <= ?",
            (since_ts, int(time.time())),
        ))
        con.close()
    except Exception as exc:
        log("samples read failed: %s" % exc)
        return [], None, 0

    if not rows:
        return [], None, 0

    agg = {}
    latest = since_ts
    for ts, source, email, up, down in rows:
        proto = SOURCE_TO_PROTO.get(str(source), str(source))
        key = (proto, str(email))
        cur = agg.get(key, [0, 0])
        cur[0] += int(up or 0)
        cur[1] += int(down or 0)
        agg[key] = cur
        if ts > latest:
            latest = ts

    payload = [
        {"account": account, "proto": proto, "up": up, "down": down}
        for (proto, account), (up, down) in agg.items()
    ]
    return payload, latest, len(rows)


def xui_fallback(since_ts):
    """看板不可用时的保底：读 x-ui 累计值做差（只覆盖 xray 账号）。"""
    if not os.path.exists(XUI_DB):
        return [], None
    try:
        con = sqlite3.connect("file:%s?mode=ro" % XUI_DB, uri=True, timeout=8)
        rows = list(con.execute(
            "SELECT c.email, c.up, c.down, IFNULL(i.protocol,'xray') "
            "FROM client_traffics c LEFT JOIN inbounds i ON i.id = c.inbound_id WHERE c.enable = 1"
        ))
        con.close()
    except Exception as exc:
        log("xui fallback read failed: %s" % exc)
        return [], None

    prev_all = load_state().get("xui_snapshot", {})
    payload = []
    snapshot = {}
    for email, up, down, proto in rows:
        snapshot[str(email)] = [int(up or 0), int(down or 0)]
        prev = prev_all.get(str(email))
        if not prev:
            continue
        d_up = max(0, int(up or 0) - int(prev[0]))
        d_down = max(0, int(down or 0) - int(prev[1]))
        if d_up or d_down:
            payload.append({"account": str(email), "proto": str(proto or "xray"), "up": d_up, "down": d_down})
    save_state({**load_state(), "xui_snapshot": snapshot})
    return payload, int(time.time())


def post(rows, ts):
    """通过 curl 上报（urllib 打 Cloudflare 边缘会被 403）。"""
    secret = read(INGEST_SECRET_FILE)
    if not secret:
        log("no ingest secret, skip")
        return False
    body = json.dumps({"ts": ts, "rows": rows}).encode("utf-8")
    sig = base64.urlsafe_b64encode(
        hmac.new(secret.encode("utf-8"), body, hashlib.sha256).digest()
    ).decode("ascii").rstrip("=")
    body_file = "/tmp/subhub-ingest.json"
    with open(body_file, "wb") as fh:
        fh.write(body)
    cmd = [
        "curl", "-s", "-m", "20", "-o", "/tmp/subhub-ingest.out", "-w", "%{http_code}",
        "-X", "POST", ENDPOINT,
        "-H", "content-type: application/json",
        "-H", "x-signature: " + sig,
        "-H", "user-agent: subhub-collector/3.0",
        "--data-binary", "@" + body_file,
    ]
    try:
        out = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
        code = out.stdout.decode("ascii", "replace").strip()
    except Exception as exc:
        log("curl failed: %s" % exc)
        return False
    try:
        resp = open("/tmp/subhub-ingest.out").read(200)
    except Exception:
        resp = ""
    log("ingest http %s %s" % (code, resp))
    return code == "200"


def main():
    state = load_state()
    last_ts = int(state.get("last_ts") or 0)
    now = int(time.time())

    if last_ts == 0:
        # 首跑只记录水位，避免把历史样本一次性灌进面板
        save_state({**state, "last_ts": now})
        log("init watermark ts=%d" % now)
        return 0

    rows, latest, sample_count = collect_from_samples(last_ts)
    if not rows:
        latest_fallback, fb_latest = xui_fallback(last_ts)
        if latest_fallback:
            rows, sample_count = latest_fallback, len(latest_fallback)
            latest = fb_latest or now
        else:
            log("no delta (samples=%d)" % sample_count)
            return 0

    log("report %d rows from %d samples (watermark %d -> %s)" % (len(rows), sample_count, last_ts, latest))
    if not post(rows, now):
        log("upload failed; keep watermark for retry")
        return 1

    save_state({**load_state(), "last_ts": int(latest or now)})
    return 0


if __name__ == "__main__":
    sys.exit(main())
