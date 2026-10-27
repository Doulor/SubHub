import { AlertCircle, Check, Info, X } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../lib/utils";

export type ToastTone = "success" | "error" | "info";
export interface ToastMessage {
  id: number;
  tone: ToastTone;
  title: string;
  detail?: string;
}

export function ToastViewport({
  toasts,
  dismiss,
}: {
  toasts: ToastMessage[];
  dismiss: (id: number) => void;
}) {
  return createPortal(
    <div className="pointer-events-none fixed inset-x-4 bottom-5 z-[100] flex flex-col items-end gap-2 sm:left-auto sm:w-[380px]">
      {toasts.map((toast) => (
        <Toast key={toast.id} toast={toast} dismiss={dismiss} />
      ))}
    </div>,
    document.body,
  );
}

function Toast({ toast, dismiss }: { toast: ToastMessage; dismiss: (id: number) => void }) {
  useEffect(() => {
    const timer = window.setTimeout(() => dismiss(toast.id), toast.tone === "error" ? 7000 : 4000);
    return () => window.clearTimeout(timer);
  }, [dismiss, toast.id, toast.tone]);

  const Icon = toast.tone === "success" ? Check : toast.tone === "error" ? AlertCircle : Info;
  return (
    <div
      role="status"
      className={cn(
        "paper pointer-events-auto flex w-full items-start gap-3 p-3.5 shadow-xl page-enter",
        toast.tone === "error" && "border-[#eccbc4]",
      )}
    >
      <span
        className={cn(
          "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full",
          toast.tone === "success" && "bg-[#e5f2e9] text-[#397c68]",
          toast.tone === "error" && "bg-[#fff0ee] text-[#b84d4d]",
          toast.tone === "info" && "bg-[#edf3f7] text-[#4e718d]",
        )}
      >
        <Icon size={13} strokeWidth={2} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium">{toast.title}</div>
        {toast.detail ? <div className="mt-1 break-words text-[11px] leading-5 text-muted">{toast.detail}</div> : null}
      </div>
      <button aria-label="关闭通知" className="text-muted hover:text-ink" onClick={() => dismiss(toast.id)}>
        <X size={14} />
      </button>
    </div>
  );
}

export function InlineError({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-[#edcfca] bg-[#fff3f0] px-3 py-2.5 text-xs text-[#a94c43]">
      <AlertCircle size={15} className="shrink-0" />
      <span className="flex-1">{message}</span>
      {retry ? (
        <button className="font-medium underline underline-offset-2" onClick={retry}>
          重试
        </button>
      ) : null}
    </div>
  );
}
