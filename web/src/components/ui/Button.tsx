import { LoaderCircle, type LucideIcon } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "../../lib/utils";

type Variant = "primary" | "secondary" | "ghost" | "danger";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: "sm" | "md";
  icon?: LucideIcon;
  loading?: boolean;
  children: ReactNode;
}

const variants: Record<Variant, string> = {
  primary: "border-[#d55f45] bg-[#df684d] text-white shadow-[0_2px_5px_rgba(190,80,55,.15)] hover:bg-[#ce5c43]",
  secondary: "border-[#e0e0e0] bg-[#ffffff] text-[#42413b] hover:border-[#bbbbbb] hover:bg-white",
  ghost: "border-transparent bg-transparent text-[#77756c] hover:bg-[#f5f5f5] hover:text-[#35342f]",
  danger: "border-[#edcfca] bg-[#fff3f0] text-[#b44d43] hover:bg-[#ffe9e3]",
};

export function Button({
  variant = "secondary",
  size = "md",
  icon: Icon,
  loading = false,
  className,
  children,
  disabled,
  ...props
}: ButtonProps) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border font-medium transition-all duration-150 active:translate-y-px disabled:pointer-events-none disabled:opacity-45",
        size === "sm" ? "min-h-8 px-2.5 text-[11px]" : "min-h-9 px-3.5 text-xs",
        variants[variant],
        className,
      )}
      disabled={disabled || loading}
      {...props}
    >
      {loading ? <LoaderCircle size={14} className="animate-spin" /> : Icon ? <Icon size={14} strokeWidth={1.8} /> : null}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  icon: Icon,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: LucideIcon }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-transparent text-[#88857b] transition hover:border-[#e5e5e5] hover:bg-[#f5f5f5] hover:text-[#393832] disabled:opacity-40",
        className,
      )}
      {...props}
    >
      <Icon size={15} strokeWidth={1.8} />
    </button>
  );
}
