#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""kr 节点 agent：执行 SubHub 面板发起的账号任务。

流程：
  1. 拉取待处理任务（共享密钥）
  2. create → 调 3x-ui API 加 client（不重启 x-ui）
              → 向 hy2 的 config.yaml 追加 userpass 用户并重启容器（约 1-2 秒）
  3. 回写结果（uuid + hy2 密码），SubHub 直接入库，面板即可绑定

配置：/opt/kr-agent.conf
  XUI_PASSWORD=xxx
"""
import json
import os
import re
import subprocess
import sys
import time

sys.path.insert(0, "/opt/proxy-sub")

ENDPOINT = "https://sub.doulor.cn"
KEY_FILE = "/opt/traffic-collect/ingest.secret"
CONF = "/opt/kr-agent.conf"
XUI_BASE = "http://127.0.0.1:2053/1ka5p7h32n"
INBOUND_ID = 1
HY2_CONFIG = "/opt/hy2/config.yaml"
COOKIE = "/tmp/kr-agent.cookie"
LOG = "/var/log/traffic-collect.log"


def log(msg):
    line = "%s [kr-agent] %s" % (time.strftime("%F %T"), msg)
    print(line)
    try:
        with open(LOG, "a") as fh:
            fh.write(line + "\n")
    except Exception:
        pass


def conf(key):
    try:
        for line in open(CONF):
            if line.startswith(key + "="):
                return line.split("=", 1)[1].strip()
    except Exception:
        pass
    return ""


def key():
    return open(KEY_FILE).read().strip()


def http(args):
    return subprocess.run(["curl"] + args, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          encoding="utf-8", errors="replace").stdout


def xui_login():
    out = http(["-s", "-m", "15", "-c", COOKIE, "-X", "POST", XUI_BASE + "/login",
                "-H", "content-type: application/json",
                "-d", json.dumps({"username": "Doulor", "password": conf("XUI_PASSWORD")})])
    try:
        return json.loads(out).get("success") is True
    except Exception:
        log("login parse failed: %s" % out[:120])
        return False


def xui_add_client(email):
    import uuid as uuidlib
    new_uuid = str(uuidlib.uuid4())
    client = {
        "id": new_uuid, "flow": "", "email": email, "limitIp": 0,
        "totalGB": 0, "expiryTime": 0, "enable": True, "tgId": "", "subId": "",
        "reset": 0,
    }
    payload = {"id": INBOUND_ID, "settings": json.dumps({"clients": [client]})}
    out = http(["-s", "-m", "20", "-b", COOKIE, "-X", "POST",
                XUI_BASE + "/panel/api/inbounds/addClient",
                "-H", "content-type: application/json",
                "-d", json.dumps(payload)])
    try:
        res = json.loads(out)
    except Exception:
        return None, "addClient 返回无法解析: %s" % out[:150]
    if not res.get("success"):
        return None, "addClient 失败: %s" % res.get("msg")
    return new_uuid, None


def hy2_add_user(email, password):
    """把用户写进 config.yaml 的 auth.userpass，然后重启容器（hysteria 不支持热重载）。"""
    try:
        src = open(HY2_CONFIG).read()
    except Exception as exc:
        return "读取 hy2 配置失败: %s" % exc
    if re.search(r'^\s*"%s":' % re.escape(email), src, re.M):
        return None  # 已存在
    entry = '        "%s": "%s"\n' % (email, password)
    m = re.search(r"(userpass:\s*\n)((?:[ \t]+\S.*\n)+)", src)
    if not m:
        return "hy2 配置里没有 userpass 段"
    block_end = m.end(2)
    src = src[:block_end] + entry + src[block_end:]
    with open(HY2_CONFIG, "w") as fh:
        fh.write(src)
    out = http(["-s", "-o", "/dev/null", "-w", "%{http_code}", "-X", "POST",
                "--unix-socket", "/var/run/docker.sock",
                "http://localhost/containers/hy2/restart"])
    if out.strip() not in ("204", "304", "200"):
        # 退回 docker CLI
        subprocess.run(["docker", "restart", "hy2"], stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, timeout=60)
    return None


def hy2_password(email):
    try:
        import gen
        import hashlib
        return "h" + hashlib.sha256(("hy2:" + email + ":" + gen.secret()).encode()).hexdigest()[:14]
    except Exception as exc:
        log("hy2 password calc failed: %s" % exc)
        return None


def handle(task):
    email = task["email"]
    if task["action"] == "create":
        if not xui_login():
            return {"ok": False, "error": "x-ui 登录失败"}
        new_uuid, err = xui_add_client(email)
        if err:
            return {"ok": False, "error": err}
        pw = hy2_password(email)
        if not pw:
            return {"ok": False, "error": "hy2 密码计算失败", "uuid": new_uuid}
        hy2_err = hy2_add_user(email, pw)
        if hy2_err:
            return {"ok": False, "error": hy2_err, "uuid": new_uuid}
        log("created %s uuid=%s" % (email, new_uuid))
        return {"ok": True, "uuid": new_uuid, "hy2Password": pw}
    return {"ok": False, "error": "不支持的动作: %s" % task["action"]}


def main():
    k = key()
    out = http(["-s", "-m", "20", "-H", "x-kr-key: " + k, ENDPOINT + "/api/kr-tasks"])
    try:
        tasks = json.loads(out).get("tasks") or []
    except Exception:
        log("拉取任务失败: %s" % out[:120])
        return 1
    if not tasks:
        return 0
    log("收到 %d 个任务" % len(tasks))
    for task in tasks:
        result = handle(task)
        body = json.dumps(result)
        resp = http(["-s", "-m", "20", "-X", "POST",
                     "%s/api/kr-tasks/%s/result" % (ENDPOINT, task["id"]),
                     "-H", "content-type: application/json",
                     "-H", "x-kr-key: " + k,
                     "--data-binary", body])
        log("task %s (%s) -> %s | %s" % (task["id"][:8], task["email"], body[:80], resp[:60]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
