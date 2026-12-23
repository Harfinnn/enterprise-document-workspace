import type { ReactNode } from "react";

export type InlineFeedbackType = "SUCCESS" | "ERROR" | "WARNING" | "INFO";

const styles: Record<InlineFeedbackType, string> = {
  SUCCESS: "border-emerald-200 bg-emerald-50 text-emerald-800",
  ERROR: "border-rose-200 bg-rose-50 text-rose-800",
  WARNING: "border-amber-200 bg-amber-50 text-amber-900",
  INFO: "border-[#B9E4E8] bg-[#F2FAFB] text-[#071B2B]",
};

export function InlineFeedback({
  type,
  children,
  className = "",
}: {
  type: InlineFeedbackType;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      role={type === "ERROR" ? "alert" : "status"}
      aria-live={type === "ERROR" ? "assertive" : "polite"}
      className={`rounded-lg border px-3 py-2 text-sm ${styles[type]} ${className}`}
    >
      {children}
    </div>
  );
}
