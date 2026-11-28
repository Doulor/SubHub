#!/usr/bin/env python3
"""Redact sensitive text from SubHub screenshots.

Reads docs/images/raw/*.jpg, draws solid black bars over the rectangles
listed below, writes the cleaned copies to docs/images/<name>.jpg.
Raw originals are left untouched.

Coordinates are pixels in the 1919x998 screenshots. All rectangles were
measured with the visual-grounding tool against the raw screenshots
(2026-11-28), so each bar sits exactly on its text with ~5px padding.
Run once, then visually verify each output before using it in the README.
"""
import os
from PIL import Image, ImageDraw

SRC = "/home/hatch/workspace/dnshe-refactor/subhub/docs/images/raw"
DST = "/home/hatch/workspace/dnshe-refactor/subhub/docs/images"
BLACK = (0, 0, 0)

# name -> list of (x1, y1, x2, y2) rectangles to black out
REDACT = {
    # ---- 概览 ----
    # 订阅源值班表：源名（大嫂子的诱惑 / 小苏打 / 苏打月抛），Cloudflare 行保留
    # 刚刚谁来过：整块名单区（人名 + 客户端 + 国家 + 时间）
    "overview.jpg": [
        (310, 738, 470, 780),    # 大嫂子的诱惑（名 + 副文）
        (310, 805, 470, 845),    # 小苏打
        (310, 938, 470, 978),    # 苏打月抛
        (1160, 715, 1825, 985),  # 刚刚谁来过：名单整块
    ],
    # ---- 订阅源 ----
    # 来源列的源名（大嫂子的诱惑 / 小苏打 / 苏打月抛），Cloudflare 行保留
    "sources.jpg": [
        (355, 232, 560, 298),    # 大嫂子的诱惑（名 + 副文，整行）
        (355, 297, 560, 358),    # 小苏打
        (355, 422, 560, 472),    # 苏打月抛
    ],
    # ---- 节点库 ----
    # 邮箱 / 网页两行；时过境迁各行名；服务器列整列；归属列上游行
    "nodes.jpg": [
        (365, 312, 475, 334),    # 邮箱：A@doulor.cn
        (365, 365, 475, 387),    # 网页：sub.doulor.cn
        (335, 575, 535, 998),    # 时过境迁各行的节点名（名 + 原名，整块）
        (899, 312, 1100, 998),   # 服务器列整列（主机名 / IP / 端口）
        (1330, 575, 1429, 998),  # 归属列的上游行（大嫂子的诱惑）
    ],
    # ---- 分组编排 ----
    # 左侧分组名（除 Cloudflare）、中间面板标题 + 出站顺序（除 Cloudflare）、gen-26 的 IP
    "groups.jpg": [
        (342, 262, 473, 289),    # 左侧：听凭己意，自有定夺
        (342, 348, 475, 374),    # 左侧：Doulor帮你选好啦
        (340, 434, 456, 460),    # 左侧：Doulor的小小订阅
        (340, 521, 415, 546),    # 左侧：时过境迁
        (340, 605, 425, 632),    # 左侧：来杯苏打水？
        (340, 692, 398, 717),    # 左侧：苏打月抛
        (607, 191, 738, 219),    # 中间面板标题：听凭己意，自有定夺
        (678, 313, 805, 337),    # 出站顺序 01 Doulor帮你选好啦
        (678, 369, 790, 394),    # 出站顺序 02 Doulor的小小订阅
        (678, 426, 750, 450),    # 出站顺序 03 时过境迁
        (680, 482, 760, 507),    # 出站顺序 04 来杯苏打水？
        (680, 538, 736, 563),    # 出站顺序 05 苏打月抛
        (1290, 782, 1370, 806),  # gen-26 的 IP (130.94.19.246)
    ],
    # ---- 设备订阅 ----
    # 订阅标题输入框的值（喜忧半半开）；每张设备卡的卡名 + 节点账号 + 默认出口
    "clients.jpg": [
        (1490, 210, 1630, 240),  # 订阅标题：喜忧半半开（含 emoji）
        # 第一行卡片
        (356, 382, 408, 408), (304, 526, 350, 553), (304, 569, 430, 596),   # 杨天行
        (874, 383, 955, 407), (820, 527, 892, 552), (820, 569, 950, 596),   # bloodmoon
        (1388, 382, 1427, 408), (1336, 527, 1371, 553), (1338, 569, 1468, 596),  # 小溯
        # 第二行卡片
        (356, 697, 412, 722), (304, 882, 585, 909),                          # newapi（节点账号是“未绑定”，不抹）
        (872, 697, 913, 721), (820, 842, 857, 866), (820, 882, 1100, 909),   # 1412
        (1388, 697, 1448, 722), (1336, 843, 1394, 867), (1336, 882, 1620, 909),  # tasuyan
    ],
    # ---- 流量 ----
    # 设备流量榜：每行的人名 + 账号行（账号名里带用户名）
    "traffic.jpg": [
        (1335, 388, 1460, 410), (1335, 433, 1560, 454),  # 1 Doulor
        (1335, 488, 1460, 510), (1335, 533, 1560, 554),  # 2 panda
        (1335, 588, 1460, 610), (1335, 633, 1560, 654),  # 3 刘卓鑫
        (1335, 688, 1460, 710), (1335, 733, 1560, 754),  # 4 杨慧知
        (1335, 788, 1460, 810), (1335, 833, 1560, 854),  # 5 九轩
        (1335, 888, 1460, 910), (1335, 933, 1560, 954),  # 6 tangwz
        (1335, 985, 1460, 998),                          # 7 Paji（底部只露一半）
    ],
}

os.makedirs(DST, exist_ok=True)
for name, rects in REDACT.items():
    src = os.path.join(SRC, name)
    im = Image.open(src).convert("RGB")
    draw = ImageDraw.Draw(im)
    for (x1, y1, x2, y2) in rects:
        draw.rectangle([x1, y1, x2, y2], fill=BLACK)
    out = os.path.join(DST, name)
    im.save(out, "JPEG", quality=88)
    print(f"{name}: {len(rects)} bars -> {out}")
print("done")
