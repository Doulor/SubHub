#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""实测各订阅转换后端：服务器端无 JS 能否直接拿到转换结果。"""
import subprocess
import urllib.parse

# 用一个已知可用的订阅作为转换源（SubHub 自己的 clash 订阅）
SOURCE = "https://sub.doulor.cn/sub/aQYjiUHaKR7705jMuiUuh1uoN8Cn5Kt5XoLEAbYgkF8"
ENC = urllib.parse.quote(SOURCE, safe="")

BACKENDS = [
    ("CM 负载均衡", "https://subapi.cmliussss.net"),
    ("CM 应急备用", "https://subapi.fxxk.dedyn.io"),
    ("肥羊增强", "https://api.v1.mk"),
    ("肥羊备用", "https://url.v1.mk"),
    ("周润发", "https://subapi.zrfme.com"),
]


def probe(url, timeout=25):
    """返回 (状态码, 字节数, 首行摘要, 是否 CF 挑战)"""
    out = subprocess.run(
        ["curl", "-s", "-m", str(timeout), "-o", "/tmp/probe.out", "-w", "%{http_code}", url],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding="utf-8", errors="replace",
    )
    code = out.stdout.strip() or "000"
    try:
        body = open("/tmp/probe.out", encoding="utf-8", errors="replace").read()
    except Exception:
        body = ""
    challenge = "Just a moment" in body or "challenge-platform" in body
    first = body.strip().split("\n")[0][:50] if body.strip() else "(空)"
    return code, len(body.encode()), first, challenge


print("=" * 74)
for name, base in BACKENDS:
    # 1) /version 探测
    v_code, v_len, v_first, v_chal = probe(base.rstrip("/") + "/version", timeout=15)
    # 2) 真实转换请求
    sub_url = "%s/sub?target=clash&url=%s" % (base.rstrip("/"), ENC)
    s_code, s_len, s_first, s_chal = probe(sub_url)
    ok = s_code == "200" and s_len > 500 and not s_chal
    mark = "✅ 可用" if ok else "❌"
    print("%-12s %-32s %s" % (name, base, mark))
    print("   /version : %s  %s字节  %s%s" % (v_code, v_len, "【CF挑战】" if v_chal else "", v_first))
    print("   /sub     : %s  %s字节  %s%s" % (s_code, s_len, "【CF挑战】" if s_chal else "", s_first))
    print()
