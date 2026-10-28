#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 edgetunnel 节点加入自建分组并验证订阅。"""
import json
import subprocess

BASE = "https://sub.doulor.cn"
NODE_ID = "0712e120-6162-4299-bc31-5d100baf00f9"
SELECT_GROUP = "9c0ec96f-8206-4ef4-bcc9-489574a4281e"   # Doulor的小小订阅


def curl(a):
    return subprocess.run(["curl"] + a, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          encoding="utf-8", errors="replace").stdout


def api(path, method="GET", body=None):
    c = ["-s", "-m", "30", "-b", "/tmp/eg2.txt", "-X", method, BASE + path]
    if body is not None:
        c += ["-H", "content-type: application/json", "--data-binary", json.dumps(body)]
    return curl(c)


curl(["-s", "-m", "25", "-o", "/dev/null", "-c", "/tmp/eg2.txt", "-X", "POST",
      BASE + "/api/login", "-H", "content-type: application/json",
      "--data-binary", json.dumps({"password": "Hu182241764."})])

groups = json.loads(api("/api/groups"))["groups"]
target = [g for g in groups if g["id"] == SELECT_GROUP][0]
print("目标分组:", target["name"], "当前成员:")
for m in target["members"]:
    print("   %-6s %s" % (m["kind"], m.get("name") or m["id"]))

# 追加节点（保留原有成员）
members = [{"kind": m["kind"], "id": m["id"]} for m in target["members"]]
if not any(m["id"] == NODE_ID for m in members):
    members.append({"kind": "manual", "id": NODE_ID})

res = api("/api/groups/" + SELECT_GROUP, "PATCH", {"members": members})
print("\n加入分组:", res.strip()[:120])

# 验证订阅输出
after = [g for g in json.loads(api("/api/groups"))["groups"] if g["id"] == SELECT_GROUP][0]
print("加入后成员数:", after["memberCount"])
names = [m.get("name") or m["id"] for m in after["members"]]
print("成员:", " | ".join(names))
