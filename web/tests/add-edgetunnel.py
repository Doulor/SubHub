#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 edgetunnel 节点建进 SubHub，并加入自建分组。"""
import json
import subprocess

BASE = "https://sub.doulor.cn"
NAME = "edgetunnel"


def curl(a):
    return subprocess.run(["curl"] + a, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          encoding="utf-8", errors="replace").stdout


def api(path, method="GET", body=None):
    c = ["-s", "-m", "30", "-b", "/tmp/eg.txt", "-X", method, BASE + path]
    if body is not None:
        c += ["-H", "content-type: application/json", "--data-binary", json.dumps(body)]
    return curl(c)


curl(["-s", "-m", "25", "-o", "/dev/null", "-c", "/tmp/eg.txt", "-X", "POST",
      BASE + "/api/login", "-H", "content-type: application/json",
      "--data-binary", json.dumps({"password": "Hu182241764."})])

# 1) 检查是否已存在同名节点
nodes = json.loads(api("/api/nodes"))["nodes"]
existing = [n for n in nodes if n["kind"] == "manual" and n["name"] == NAME]
if existing:
    print("已存在同名节点，先删除旧的重建：", existing[0]["id"])
    api("/api/nodes/manual/" + existing[0]["id"], "DELETE")

# 2) 创建节点
payload = {
    "name": NAME,
    "type": "vless",
    "enabled": 1,
    "sort": 10,
    "params": {
        "server": "sub.cr7mm.de5.net",
        "port": 443,
        "uuid": "028f2b53-14d1-4716-8b3f-42c9d8718f7b",
        "network": "ws",
        "tls": True,
        "servername": "sub.cr7mm.de5.net",
        "client-fingerprint": "chrome",
        "udp": True,
        "ws-opts": {"path": "/", "headers": {"Host": "sub.cr7mm.de5.net"}},
    },
}
res = api("/api/nodes/manual", "POST", payload)
print("创建节点:", res.strip()[:160])
try:
    node_id = json.loads(res)["id"]
except Exception:
    raise SystemExit("创建失败")

# 3) 看分组结构
groups = json.loads(api("/api/groups"))["groups"]
print("\n现有分组:")
for g in groups:
    print("  %-28s type=%-8s 成员=%s id=%s" % (g.get("name"), g.get("type"), g.get("memberCount"), g.get("id")))
