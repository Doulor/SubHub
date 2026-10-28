import { useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import { Check, Copy, Eye, EyeOff, QrCode, RefreshCw, TriangleAlert } from "lucide-react";
import { Badge, Panel } from "../../components/ui/Primitives";
import { Button, IconButton } from "../../components/ui/Button";
import { cn } from "../../lib/utils";
import { portalPost, rememberPortalToken, type PortalClient } from "../../lib/portal";

const FORMATS = [
  { key: "clash", label: "Clash", hint: "Clash Verge / mihomo / Stash" },
  { key: "singbox", label: "sing-box", hint: "sing-box / SFI / SFA" },
  { key: "base64", label: "通用", hint: "v2rayN / 小火箭 等" },
] as const;

function qrSvg(text: string): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

export function PortalSub({
  token,
  client,
  onRotated,
}: {
  token: string;
  client: PortalClient;
  onRotated: () => void;
}) {
  const [format, setFormat] = useState<string>(
    FORMATS.some((f) => f.key === client.format) ? client.format : "clash",
  );
  const [copied, setCopied] = useState(false);
  const [showFullUrl, setShowFullUrl] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [rotateError, setRotateError] = useState<string | null>(null);

  const url = useMemo(() => {
    const base = `${window.location.origin}/sub/${token}`;
    return format === "clash" ? base : `${base}?format=${format}`;
  }, [token, format]);

  // 默认把 token 部分遮起来；点眼睛才显示完整地址，避免投屏/截图时泄露。
  const maskedUrl = useMemo(() => url.replace(token, "••••••••••••••••"), [url, token]);

  const svg = useMemo(() => (showQr ? qrSvg(url) : ""), [showQr, url]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { /* 剪贴板不可用就静默 */ }
  };

  const rotate = async () => {
    setRotating(true);
    setRotateError(null);
    try {
      const result = await portalPost<{ ok: boolean; token: string }>("rotate", token);
      // 新 token 只更新本标签页会话；地址栏保持 /me，不暴露新凭据。
      rememberPortalToken(result.token);
      window.location.replace("/me");
    } catch (reason) {
      setRotateError(reason instanceof Error ? reason.message : "重置失败");
      setRotating(false);
    }
  };

  return (
    <>
      <Panel
        title="订阅地址"
        description="粘贴到客户端的「添加订阅」里即可，链接本身就是凭据"
        action={<Badge tone="info">{FORMATS.find((f) => f.key === format)?.label}</Badge>}
      >
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap gap-1.5">
            {FORMATS.map((item) => (
              <button
                key={item.key}
                onClick={() => setFormat(item.key)}
                title={item.hint}
                className={cn(
                  "rounded-lg border px-2.5 py-1 text-[11px] transition",
                  format === item.key
                    ? "border-[#df876d] bg-[#fff0e8] font-medium text-[#9c5a42]"
                    : "border-[#eee] text-muted hover:border-[#ddd] hover:bg-[#faf8f5]",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="flex items-stretch gap-2">
            <div className="relative min-w-0 flex-1">
              <input
                className="field mono w-full pr-10 text-[11px]"
                readOnly
                type={showFullUrl ? "text" : "password"}
                value={showFullUrl ? url : maskedUrl}
                aria-label="订阅地址"
                onFocus={(e) => e.currentTarget.select()}
              />
              <IconButton
                label={showFullUrl ? "隐藏完整订阅地址" : "显示完整订阅地址"}
                icon={showFullUrl ? EyeOff : Eye}
                className="absolute right-1 top-1/2 -translate-y-1/2"
                onClick={() => setShowFullUrl((v) => !v)}
              />
            </div>
            <Button variant="primary" icon={copied ? Check : Copy} onClick={() => void copy()}>
              {copied ? "已复制" : "复制"}
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button icon={QrCode} onClick={() => setShowQr((v) => !v)}>
              {showQr ? "收起二维码" : "显示二维码"}
            </Button>
            <span className="text-[10px] text-muted">{FORMATS.find((f) => f.key === format)?.hint}</span>
          </div>

          {showQr ? (
            <div className="flex justify-center rounded-xl border border-[#eee] bg-white p-4">
              <div className="size-44 [&>svg]:size-full" dangerouslySetInnerHTML={{ __html: svg }} />
            </div>
          ) : null}
        </div>
      </Panel>

      <Panel title="怎么导入">
        <div className="space-y-3 p-4 text-[11px] leading-relaxed text-[#5c574e]">
          <div>
            <div className="mb-1 font-medium text-[#2c2823]">Clash Verge / mihomo</div>
            配置 → 新建 → 类型选 Remote → 粘贴上面的地址 → 保存后点一下刷新。
          </div>
          <div>
            <div className="mb-1 font-medium text-[#2c2823]">Shadowrocket（小火箭）</div>
            首页右上角 + → 类型选 Subscribe → 粘贴地址 → 保存。
          </div>
          <div>
            <div className="mb-1 font-medium text-[#2c2823]">v2rayN</div>
            订阅分组 → 订阅分组设置 → 添加 → 粘贴地址 → 更新订阅。
          </div>
        </div>
      </Panel>

      <Panel
        title="重置订阅链接"
        description="换一个新地址，旧地址连同面板一起立刻失效"
        className="border-[#f2ddd6]"
      >
        <div className="space-y-3 p-4">
          <div className="flex items-start gap-2 rounded-lg bg-[#fff8f5] p-3 text-[10px] leading-relaxed text-[#8a6a52]">
            <TriangleAlert size={13} className="mt-0.5 shrink-0" />
            <span>
              只有在链接被转发出去、或者你怀疑被别人用了的时候才需要重置。
              重置后你所有设备上的订阅都要重新填一遍新地址——包括这个面板地址。
            </span>
          </div>

          {confirming ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-[#b84d4d]">确定要重置吗？</span>
              <Button variant="primary" loading={rotating} onClick={() => void rotate()}>确定重置</Button>
              <Button onClick={() => { setConfirming(false); setRotateError(null); }}>取消</Button>
            </div>
          ) : (
            <Button icon={RefreshCw} onClick={() => { setConfirming(true); onRotated(); }}>我要重置</Button>
          )}

          {rotateError ? <div className="text-[11px] text-[#b84d4d]">{rotateError}</div> : null}
        </div>
      </Panel>
    </>
  );
}
