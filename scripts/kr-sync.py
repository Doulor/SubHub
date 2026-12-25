#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 kr 上的 x-ui 账号（email -> uuid）与 hy2 密码同步到 SubHub。

用途：SubHub 给每个设备渲染自建节点时，需要用该设备自己的凭据，
      这样 x-ui / hy2 才能按账号统计流量（路线 A）。

密码算法与 /opt/proxy-sub/gen.py 完全一致：
    hy2pass(s, email) = "h" + sha256("hy2:" + email + ":" + s).hexdigest()[:14]
其中 s 是 gen.py 的 SECRET_FILE 内容。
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

sys.path.insert(0, "/opt/proxy-sub")
XUI_DB = "/opt/x-ui/x-ui.db"
ENDPOINT = "https://sub.doulor.cn/api/kr-sync"
INGEST_SECRET_FILE = "/opt/traffic-collect/ingest.secret"
STATE = "/opt/traffic-collect/kr-sync.state"
LOG = "/var/log/traffic-collect.log"


def log(msg):
    line = "%s [kr-sync] %s" % (time.strftime("%F %T"), msg)
    print(line)
    try:
        with open(LOG, "a") as fh:
            fh.write(line + "\n")
    except Exception:
        pass


def hy2pass(secret, email):
    return "h" + hashlib.sha256(("hy2:" + email + ":" + secret).encode()).hexdigest()[:14]


def gen_secret():
    """复用 gen.py 的 SECRET_FILE 逻辑，避免两套密钥。"""
    try:
        import gen  # /opt/proxy-sub/gen.py
        return gen.secret()
    except Exception as exc:
        log("import gen failed: %s" % exc)
        return ""


def xui_accounts():
    con = sqlite3.connect("file:%s?mode=ro" % XUI_DB, uri=True, timeout=8)
    settings = json.loads(list(con.execute("SELECT settings FROM inbounds ORDER BY id LIMIT 1"))[0][0])
    con.close()
    out = []
    for c in settings.get("clients", []):
        email = c.get("email")
        uuid = c.get("id")
        if email and uuid:
            # enable=false 是封禁停用的账号，同步时要把状态带过去，别在 SubHub 里标回启用
            out.append({"email": str(email), "uuid": str(uuid),
                        "enabled": bool(c.get("enable", True))})
    return out


def post(payload):
    secret = open(INGEST_SECRET_FILE).read().strip()
    body = json.dumps(payload).encode("utf-8")
    sig = base64.urlsafe_b64encode(
        hmac.new(secret.encode("utf-8"), body, hashlib.sha256).digest()
    ).decode("ascii").rstrip("=")
    with open("/tmp/kr-sync.json", "wb") as fh:
        fh.write(body)
    cmd = [
        "curl", "-s", "-m", "20", "-o", "/tmp/kr-sync.out", "-w", "%{http_code}",
        "-X", "POST", ENDPOINT,
        "-H", "content-type: application/json",
        "-H", "x-signature: " + sig,
        "-H", "user-agent: subhub-kr-sync/1.0",
        "--data-binary", "@/tmp/kr-sync.json",
    ]
    out = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                         universal_newlines=True, timeout=30)
    code = out.stdout.strip()
    try:
        resp = open("/tmp/kr-sync.out").read(200)
    except Exception:
        resp = ""
    log("sync http %s %s" % (code, resp))
    return code == "200"


def main():
    secret = gen_secret()
    if not secret:
        log("no secret, abort")
        return 1
    accounts = xui_accounts()
    if not accounts:
        log("no accounts in x-ui, abort")
        return 1
    for a in accounts:
        a["hy2Password"] = hy2pass(secret, a["email"])
    log("push %d accounts: %s" % (len(accounts), ", ".join(a["email"] for a in accounts)))
    if not post({"accounts": accounts}):
        return 1
    with open(STATE, "w") as fh:
        fh.write(str(int(time.time())))
    return 0


if __name__ == "__main__":
    sys.exit(main())
