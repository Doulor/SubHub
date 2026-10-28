import { ArrowRight, Cable, KeyRound, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/format";
import { Button } from "../components/ui/Button";
import ClickSpark from "../components/react-bits/ClickSpark";

export function Login({ onSuccess }: { onSuccess: () => void }) {
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!password || loading) return;
    setLoading(true);
    setError(null);
    try {
      await api.login(password);
      onSuccess();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setLoading(false);
    }
  };

  return (
    <ClickSpark sparkColor="#df8a6f" sparkCount={7} sparkRadius={18} duration={350}>
      <main className="relative flex min-h-screen items-center justify-center overflow-hidden px-5 py-10">
        <div className="pointer-events-none absolute -left-20 top-20 size-72 rounded-full border border-[#f0ded3]" />
        <div className="pointer-events-none absolute -left-5 top-36 size-44 rounded-full border border-[#f0ded3]" />
        <div className="pointer-events-none absolute bottom-[-100px] right-[-40px] size-80 rounded-full bg-[#ffeee4]/50" />
        <div className="relative grid w-full max-w-[820px] overflow-hidden rounded-[22px] border border-[#e5e5e5] bg-[#ffffff] shadow-[0_25px_80px_rgba(73,62,43,.08)] md:grid-cols-[1fr_1.05fr]">
          <section className="hidden flex-col justify-between bg-[#fff4ed] p-8 md:flex">
            <div className="flex items-center gap-2.5">
              <span className="flex size-9 items-center justify-center rounded-xl bg-[#df684d] text-white"><Cable size={19} /></span>
              <span className="text-lg font-bold tracking-[-.04em]">subhub</span>
            </div>
            <div>
              <div className="mb-5 flex -space-x-2">
                {["KR", "JP", "SG", "US"].map((item, index) => (
                  <span key={item} className="flex size-10 items-center justify-center rounded-full border-2 border-[#fff4ed] bg-[#ffffff] font-mono text-[10px] text-[#9a7968]" style={{ transform: `translateY(${index % 2 ? 7 : 0}px)` }}>{item}</span>
                ))}
              </div>
              <h1 className="max-w-[240px] text-[28px] font-semibold leading-[1.3] tracking-[-.045em]">让分散的节点，<br />有个共同的家。</h1>
              <p className="mt-4 max-w-[250px] text-xs leading-6 text-[#9a7968]">订阅、线路、设备与流量。<br />少一点折腾，多一点一目了然。</p>
            </div>
            <div className="flex items-center gap-2 text-[10px] text-[#9a8e7d]"><ShieldCheck size={14} />由 Cloudflare 全球网络守护</div>
          </section>

          <section className="p-7 sm:p-9">
            <div className="mb-8 flex size-10 items-center justify-center rounded-xl bg-[#fff0e8] text-[#c56349] md:hidden"><Cable size={20} /></div>
            <div className="text-[10px] font-medium tracking-[.16em] text-[#b0a99d]">WELCOME BACK</div>
            <h2 className="mt-2 text-2xl font-semibold tracking-[-.04em]">回来啦。</h2>
            <p className="mt-2 text-xs text-muted">输入面板口令，继续照看你的节点。</p>

            <form className="mt-8" onSubmit={submit}>
              <label className="text-[11px] font-medium text-[#625f56]" htmlFor="password">面板口令</label>
              <div className="relative mt-2">
                <KeyRound size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9a9a]" />
                <input
                  id="password"
                  autoFocus
                  type="password"
                  autoComplete="current-password"
                  className="field h-11 pl-10 pr-3"
                  placeholder="••••••••••••••••"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
              {error ? <div role="alert" className="mt-3 rounded-lg bg-[#fff0ee] px-3 py-2 text-[11px] text-[#b84d4d]">{error}</div> : null}
              <Button type="submit" variant="primary" loading={loading} disabled={!password} className="mt-5 h-11 w-full">
                {loading ? "正在开门…" : "进入小站"}<ArrowRight size={15} />
              </Button>
            </form>
            <div className="mt-8 border-t border-[#eeeae2] pt-4 text-[10px] leading-5 text-[#aaa59a]">会话有效期 7 天。不要在公共设备上保存口令。</div>
          </section>
        </div>
      </main>
    </ClickSpark>
  );
}
