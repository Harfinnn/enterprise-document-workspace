import { ArrowLeft } from "lucide-react";

type BackButtonProps = {
  onClick: () => void;
  ariaLabel?: string;
  variant?: "light" | "dark";
  className?: string;
  disabled?: boolean;
};

export default function BackButton({
  onClick,
  ariaLabel = "Kembali ke halaman sebelumnya",
  variant = "light",
  className = "",
  disabled = false,
}: BackButtonProps) {
  const variantClass =
    variant === "dark"
      ? "border border-white/10 bg-white/5 text-[#B9E4E8] hover:bg-white/15 hover:text-white"
      : "border border-slate-200 bg-white text-[#071B2B] hover:border-slate-300 hover:bg-slate-50";

  return (
    <button
      type="button"
      onClick={onClick}
      title={ariaLabel}
      aria-label={ariaLabel}
      disabled={disabled}
      className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-edw-teal focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${variantClass} ${className}`}
    >
      <ArrowLeft size={20} strokeWidth={2} />
    </button>
  );
}
