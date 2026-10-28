#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""验证：改订阅源链接后会自动重拉，并返回 diff。用临时源测试，测完删除。"""
import json
import subprocess

BASE = "https://sub.doulor.cn"
TOK_A = "aQYjiUHaKR7705jMuiUuh1uoN8Cn5Kt5XoLEAbYgkF8"   # Doulor
TOK_B = "4fqUSQ2yDAMWoNnzS-2LwI-eaOE2A_JMNbzi9UA9pws"   # 李昕悦


def curl(a):
    return subprocess.run(["curl"] + a, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          encoding="utf-8", errors="replace").stdout


def api(path, method="GET", body=None):
    c = ["-s", "-m", "40", "-b", "/tmp/src.txt", "-X", method, BASE + path]
    if body is not None:
        c += ["-H", "content-type: application/json", "--data-binary", json.dumps(body)]
    return curl(c)


curl(["-s", "-m", "25", "-o", "/dev/null", "-c", "/tmp/src.txt", "-X", "POST",
      BASE + "/api/login", "-H", "content-type: application/json",
      "--data-binary", json.dumps({"password": "Hu182241764."})])

name = "验收改链接"
print("1) 创建一个临时源（指向 Doulor 的订阅）")
r = api("/api/sources", "POST", {
    "name": name, "url": f"{BASE}/sub/{TOK_A}", "ua": "clash-verge/v2.0.3",
    "refreshMin": 1440, "namePrefix": "[验收]",
})
try:
    created = json.loads(r)
    sid = created["id"]
    d = created.get("diff", {})
    print("   → id=%s 状态=%s 节点=%s 新增=%s" % (sid, d.get("status"), d.get("total"), d.get("added")))
except Exception:
    print("   ❌ 创建失败:", r[:200])
    raise SystemExit

print("\n2) 改订阅链接（换成李昕悦的），看是否自动重拉")
r2 = api("/api/sources/" + sid, "PATCH", {"url": f"{BASE}/sub/{TOK_B}"})
try:
    upd = json.loads(r2)
    d2 = upd.get("diff")
    if d2:
        print("   ✅ 返回了 diff：状态=%s 节点=%s 新增=%s 消失=%s" % (
            d2.get("status"), d2.get("total"), d2.get("added"), d2.get("removed")))
    else:
        print("   ⚠️ 没有 diff（说明没触发重拉）:", r2[:160])
except Exception:
    print("   ❌ 解析失败:", r2[:200])

print("\n3) 只改名字（不动链接），应不触发重拉")
r3 = api("/api/sources/" + sid, "PATCH", {"name": name + "2"})
try:
    upd3 = json.loads(r3)
    print("   %s" % ("✅ 无 diff，符合预期" if not upd3.get("diff") else "⚠️ 意外返回 diff"))
except Exception:
    print("   解析失败:", r3[:120])

print("\n4) 清理临时源")
print("   删除:", api("/api/sources/" + sid, "DELETE")[:60])
