"use client";
// Small design-system primitives used across the app.
import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { Severity } from "@/lib/types";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
export { cx };

type Variant = "primary" | "secondary" | "ghost" | "danger";
export function Button({
  variant = "secondary",
  size = "md",
  loading,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md"; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap",
        size === "sm" ? "h-7 px-2.5 text-xs" : "h-9 px-3.5 text-sm",
        variant === "primary" && "bg-accent-strong text-white hover:bg-accent shadow-[0_0_0_1px_#a78bfa33,0_8px_24px_-8px_#7c3aed]",
        variant === "secondary" && "bg-panel-2 text-ink border border-line hover:border-[#3a3a48] hover:bg-[#1d1d27]",
        variant === "ghost" && "text-muted hover:text-ink hover:bg-white/5",
        variant === "danger" && "text-rose-300 hover:bg-rose-500/10",
        className
      )}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cx("animate-spin size-3.5", className)} viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export const severityColor: Record<Severity, string> = {
  high: "bg-rose-500",
  medium: "bg-amber-400",
  low: "bg-sky-400",
};

export function SeverityDot({ severity }: { severity: Severity }) {
  return <span className={cx("inline-block size-2 rounded-full shrink-0", severityColor[severity])} />;
}

export function Badge({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1 rounded-md border border-line bg-panel-2 px-1.5 py-0.5 text-[11px] text-muted", className)}>
      {children}
    </span>
  );
}

export function Swatch({ color }: { color: string }) {
  return <span className="inline-block size-3 rounded-[3px] border border-white/20 align-[-2px]" style={{ background: color }} />;
}

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
      <rect x="2" y="2" width="28" height="28" rx="8" fill="url(#g)" />
      <rect x="8" y="9" width="11" height="11" rx="2.5" stroke="white" strokeWidth="2" />
      <rect x="13" y="13" width="11" height="11" rx="2.5" fill="white" fillOpacity=".9" />
      <defs>
        <linearGradient id="g" x1="2" y1="2" x2="30" y2="30">
          <stop stopColor="#a78bfa" />
          <stop offset="1" stopColor="#6d28d9" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center px-6 py-10 gap-2">
      {icon && <div className="text-muted mb-1">{icon}</div>}
      <div className="text-sm font-medium">{title}</div>
      {children && <div className="text-xs text-muted max-w-xs leading-relaxed">{children}</div>}
    </div>
  );
}
