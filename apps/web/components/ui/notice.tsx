import type { ReactNode } from "react";

export type NoticeTone = "danger" | "warn" | "success" | "info" | "neutral";

const tones: Record<NoticeTone, string> = {
  danger: "border-red-200 bg-red-50 text-red-700",
  warn: "border-amber-200 bg-amber-50 text-amber-900",
  success: "border-emerald-200 bg-emerald-50 text-emerald-800",
  info: "border-blue-200 bg-blue-50 text-blue-900",
  neutral: "border-line-soft bg-sunken text-muted",
};

/**
 * Inline message box. Failures and warnings are announced (role="alert");
 * confirmations and hints are polite (role="status") unless `quiet`.
 */
export function Notice({
  tone = "neutral",
  children,
  className = "",
  quiet = false,
}: {
  tone?: NoticeTone;
  children: ReactNode;
  className?: string;
  /** Plain explanatory text that should not be announced on appearance. */
  quiet?: boolean;
}) {
  const role = quiet ? undefined : tone === "danger" || tone === "warn" ? "alert" : "status";
  return (
    <div role={role} className={`rounded-xl border px-4 py-3 text-sm leading-6 ${tones[tone]} ${className}`}>
      {children}
    </div>
  );
}
