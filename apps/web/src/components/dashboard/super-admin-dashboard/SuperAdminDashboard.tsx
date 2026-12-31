import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Database,
  FileSignature,
  Files,
  HardDrive,
  Info,
  Layers,
  Loader2,
  Lock,
  RefreshCw,
  Server,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Users,
  Workflow,
  X,
  XCircle,
} from "lucide-react";

import {
  SuperAdminDashboardService,
  type FilesystemHealth,
  type OperationalAlertItem,
  type StatusCountItem,
  type SuperAdminControlCenterData,
} from "../../../services/super-admin-dashboard/super-admin-dashboard.service";
import type { DashboardUser } from "../dashboard.types";

interface SuperAdminDashboardProps {
  user: DashboardUser;
  onNavigate?: (menu: string) => void;
  allowedMenus?: readonly string[];
}

const REVEAL_STEPS = {
  KPI_START: 1, // 1..6 untuk 6 Executive KPI cards
  USER_ORG: 7,
  DOCUMENT_ECOSYSTEM: 8,
  APPROVAL_SIGNATURE: 9,
  SYSTEM_HEALTH: 10,
  SECURITY_AUDIT: 11,
  OPERATIONAL_ALERTS: 12,
  QUICK_ACTIONS: 13,
} as const;

const TOTAL_REVEAL_STEPS = REVEAL_STEPS.QUICK_ACTIONS;

const KPI_LOADING_META: ReadonlyArray<{
  key: string;
  label: string;
  detail: string;
  icon: typeof Users;
}> = [
  {
    key: "totalUsers",
    label: "Total Users",
    detail: "Ringkasan akun aktif & nonaktif",
    icon: Users,
  },
  {
    key: "totalDocuments",
    label: "Total Documents",
    detail: "Total dokumen & versi tersimpan",
    icon: Files,
  },
  {
    key: "pendingRegistrations",
    label: "Pending Registrations",
    detail: "Menunggu persetujuan admin",
    icon: ClipboardCheck,
  },
  {
    key: "activeWorkflows",
    label: "Active Workflows",
    detail: "Master workflow aktif",
    icon: Workflow,
  },
  {
    key: "auditEventsToday",
    label: "Audit Events Today",
    detail: "Aktivitas audit tercatat hari ini",
    icon: ClipboardList,
  },
  {
    key: "operationalAlerts",
    label: "Operational Alerts",
    detail: "Peringatan sistem aktif",
    icon: AlertTriangle,
  },
];

const DONUT_FALLBACK_COLORS = [
  "#167D8D",
  "#071B2B",
  "#0F9E8F",
  "#56B0BE",
  "#D97706",
  "#64748B",
  "#B9E4E8",
  "#DC2626",
  "#94A3B8",
] as const;

const DOCUMENT_STATUS_COLORS: Record<string, string> = {
  PUBLISHED: "#167D8D",
  APPROVED: "#0F9E8F",
  IN_REVIEW: "#D97706",
  PENDING_APPROVAL: "#EAB308",
  DRAFT: "#64748B",
  REJECTED: "#DC2626",
  ARCHIVED: "#94A3B8",
  OBSOLETE: "#071B2B",
};

const WORKING_COPY_STATUS_COLORS: Record<string, string> = {
  ACTIVE: "#167D8D",
  IN_PROGRESS: "#167D8D",
  EDITING: "#56B0BE",
  SAVED: "#0F4C5C",
  LOCKED: "#0F4C5C",
  READY: "#0F9E8F",
  FINALIZED: "#0F9E8F",
  COMMITTED: "#0F9E8F",
  COMPLETED: "#0F9E8F",
  PUBLISHED: "#0F9E8F",
  SUBMITTED: "#B9E4E8",
  RELEASED: "#B9E4E8",
  DRAFT: "#64748B",
  PENDING_REVIEW: "#D97706",
  IN_REVIEW: "#D97706",
  PENDING_APPROVAL: "#EAB308",
  EXPIRED: "#D97706",
  SUPERSEDED: "#94A3B8",
  DISCARDED: "#94A3B8",
  CANCELLED: "#94A3B8",
  ARCHIVED: "#94A3B8",
  FAILED: "#DC2626",
  REJECTED: "#071B2B",
};

const APPROVAL_STATUS_COLORS: Record<string, string> = {
  IN_PROGRESS: "#167D8D",
  APPROVED: "#0F9E8F",
  RETURNED: "#D97706",
  REJECTED: "#071B2B",
  CANCELLED: "#94A3B8",
};

const SIGNATURE_ARTIFACT_STATUS_COLORS: Record<string, string> = {
  ACTIVE: "#167D8D",
  READY: "#0F9E8F",
  VALID: "#0F9E8F",
  COMPLETED: "#0F9E8F",
  FINALIZED: "#0F9E8F",
  PROCESSING: "#56B0BE",
  STAGING: "#B9E4E8",
  PENDING: "#D97706",
  REVOKED: "#DC2626",
  FAILED: "#DC2626",
  EXPIRED: "#64748B",
  SUPERSEDED: "#94A3B8",
  CANCELLED: "#94A3B8",
  INVALID: "#071B2B",
};

const OUTBOX_STATUS_COLORS: Record<string, string> = {
  PROCESSED: "#0F9E8F",
  COMPLETED: "#0F9E8F",
  SENT: "#167D8D",
  PUBLISHED: "#167D8D",
  PROCESSING: "#56B0BE",
  PENDING: "#D97706",
  RETRY: "#EAB308",
  RETRYING: "#EAB308",
  FAILED: "#DC2626",
  DEAD_LETTER: "#071B2B",
  CANCELLED: "#94A3B8",
};

const STORAGE_CATEGORY_COLORS: Record<string, string> = {
  "Document Versions": "#071B2B",
  "Working Copies": "#167D8D",
  "Temporary Working Copies": "#D97706",
  "Signature Artifacts": "#0F9E8F",
};

const DASHBOARD_KEYFRAMES = `
@keyframes edw-sa-progress-sweep {
  0% { transform: translateX(-110%); }
  100% { transform: translateX(350%); }
}
@keyframes edw-sa-rise-in {
  from { opacity: 0; transform: translateY(14px) scale(0.985); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes edw-sa-donut-sweep {
  from { stroke-dashoffset: 1; }
  to { stroke-dashoffset: 0; }
}
@keyframes edw-sa-grow-x {
  from { transform: scaleX(0); }
  to { transform: scaleX(1); }
}
@keyframes edw-sa-panel-pulse {
  0% { box-shadow: 0 0 0 0 rgba(22, 125, 141, 0.42), 0 12px 28px -14px rgba(7, 27, 43, 0.16); }
  55% { box-shadow: 0 0 0 7px rgba(22, 125, 141, 0), 0 12px 28px -14px rgba(7, 27, 43, 0.16); }
  100% { box-shadow: 0 0 0 0 rgba(22, 125, 141, 0), 0 1px 2px 0 rgba(15, 23, 42, 0.05); }
}
@keyframes edw-sa-row-in {
  from { opacity: 0; transform: translateX(-8px); }
  to { opacity: 1; transform: translateX(0); }
}
.edw-sa-progress-sweep {
  animation: edw-sa-progress-sweep 1.35s cubic-bezier(0.4, 0, 0.2, 1) infinite;
}
.edw-sa-rise {
  opacity: 0;
  animation: edw-sa-rise-in 0.45s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}
.edw-sa-donut-sweep {
  stroke-dasharray: 1 1;
  stroke-dashoffset: 1;
  animation: edw-sa-donut-sweep 0.78s cubic-bezier(0.22, 1, 0.36, 1) 0.06s forwards;
}
.edw-sa-grow-x {
  transform-origin: left center;
  animation: edw-sa-grow-x 0.62s cubic-bezier(0.22, 1, 0.36, 1) both;
}
.edw-sa-panel-highlight {
  animation: edw-sa-panel-pulse 1.25s cubic-bezier(0.22, 1, 0.36, 1);
  border-color: rgba(22, 125, 141, 0.55) !important;
}
.edw-sa-row-in {
  opacity: 0;
  animation: edw-sa-row-in 0.32s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}
@media (prefers-reduced-motion: reduce) {
  .edw-sa-progress-sweep,
  .edw-sa-rise,
  .edw-sa-donut-sweep,
  .edw-sa-grow-x,
  .edw-sa-panel-highlight,
  .edw-sa-row-in {
    animation: none !important;
    opacity: 1 !important;
    transform: none !important;
    stroke-dashoffset: 0 !important;
  }
}
`;

function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat("id-ID").format(value);
}

function formatPercent(part: number, total: number): number {
  if (!total || total <= 0) return 0;
  return Math.min(100, Math.round((part / total) * 100));
}

function parseBytesToBigInt(value: string | null | undefined): bigint | null {
  if (!value) return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

function formatBytes(value: string | null | undefined): string {
  const bytes = parseBytesToBigInt(value);
  if (bytes === null) return "—";
  if (bytes === 0n) return "0 B";

  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let num = Number(bytes);
  let unitIndex = 0;

  while (num >= 1024 && unitIndex < units.length - 1) {
    num /= 1024;
    unitIndex += 1;
  }

  return `${num.toLocaleString("id-ID", {
    maximumFractionDigits: unitIndex === 0 ? 0 : 2,
  })} ${units[unitIndex]}`;
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
}

function formatStatusLabel(status: string): string {
  return status
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function sumStatusCounts(items: StatusCountItem[] | null | undefined): number {
  if (!items || items.length === 0) return 0;
  return items.reduce((acc, item) => acc + (item.count ?? 0), 0);
}

function getStatusBarColor(status: string): string {
  const upper = status.toUpperCase();
  if (
    upper.includes("APPROVED") ||
    upper.includes("COMPLETED") ||
    upper.includes("PUBLISHED") ||
    upper.includes("READY") ||
    upper.includes("PROCESSED") ||
    upper.includes("ACTIVE")
  ) {
    return "bg-[#167D8D]";
  }
  if (
    upper.includes("FAIL") ||
    upper.includes("REJECT") ||
    upper.includes("REVOKED") ||
    upper.includes("ERROR")
  ) {
    return "bg-rose-600";
  }
  if (
    upper.includes("PENDING") ||
    upper.includes("REVIEW") ||
    upper.includes("PROGRESS") ||
    upper.includes("WAITING") ||
    upper.includes("RETURN") ||
    upper.includes("CORRECTION")
  ) {
    return "bg-amber-500";
  }
  if (
    upper.includes("OBSOLETE") ||
    upper.includes("CANCEL") ||
    upper.includes("ARCHIVE")
  ) {
    return "bg-slate-400";
  }
  return "bg-[#071B2B]";
}

function getSeverityStyles(severity: OperationalAlertItem["severity"]) {
  switch (severity) {
    case "critical":
      return {
        container: "border-rose-200 bg-rose-50/80 hover:border-rose-300",
        badge: "bg-rose-600 text-white",
        icon: <XCircle size={18} className="shrink-0 text-rose-600" />,
        label: "Critical",
      };
    case "warning":
      return {
        container: "border-amber-200 bg-amber-50/80 hover:border-amber-300",
        badge: "bg-amber-500 text-white",
        icon: <AlertTriangle size={18} className="shrink-0 text-amber-600" />,
        label: "Warning",
      };
    default:
      return {
        container: "border-[#B9E4E8] bg-[#B9E4E8]/20 hover:border-[#167D8D]/45",
        badge: "bg-[#167D8D] text-white",
        icon: <Info size={18} className="shrink-0 text-[#167D8D]" />,
        label: "Info",
      };
  }
}

interface DonutChartItem {
  key: string;
  label: string;
  subLabel?: string;
  total: number;
  color: string;
  displayValue?: string;
}

function buildDonutColorItems(
  items: StatusCountItem[],
  colorMap: Record<string, string>,
): DonutChartItem[] {
  const usedActiveColors = new Set<string>();
  const assigned = new Array<string>(items.length);

  // Pass 1: prioritaskan warna semantik yang terdefinisi untuk status aktif
  items.forEach((item, idx) => {
    const mapped = colorMap[item.status.toUpperCase()];
    if (mapped && item.count > 0 && !usedActiveColors.has(mapped)) {
      assigned[idx] = mapped;
      usedActiveColors.add(mapped);
    }
  });

  // Pass 2: isi status tanpa mapping atau yang bertabrakan agar segmen tetap beda warna
  items.forEach((item, idx) => {
    if (assigned[idx]) return;
    const mapped = colorMap[item.status.toUpperCase()];
    if (item.count <= 0) {
      assigned[idx] =
        mapped ?? DONUT_FALLBACK_COLORS[idx % DONUT_FALLBACK_COLORS.length];
      return;
    }
    const nextUnused = DONUT_FALLBACK_COLORS.find(
      (candidate) => !usedActiveColors.has(candidate),
    );
    const chosen =
      nextUnused ??
      mapped ??
      DONUT_FALLBACK_COLORS[idx % DONUT_FALLBACK_COLORS.length];
    assigned[idx] = chosen;
    usedActiveColors.add(chosen);
  });

  return items.map((item, idx) => ({
    key: item.status,
    label: formatStatusLabel(item.status),
    total: item.count,
    color: assigned[idx],
  }));
}

function AnimatedNumber({
  value,
  duration = 560,
  suffix = "",
}: {
  value: number | null | undefined;
  duration?: number;
  suffix?: string;
}) {
  const numericValue =
    value === null || value === undefined || Number.isNaN(value) ? null : value;
  const [displayValue, setDisplayValue] = useState(0);
  const prevValueRef = useRef(0);

  useEffect(() => {
    if (numericValue === null) return;

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    let rafId = 0;

    if (prefersReducedMotion) {
      rafId = requestAnimationFrame(() => {
        prevValueRef.current = numericValue;
        setDisplayValue(numericValue);
      });
      return () => cancelAnimationFrame(rafId);
    }

    const from = prevValueRef.current;
    const delta = numericValue - from;
    if (delta === 0) {
      rafId = requestAnimationFrame(() => setDisplayValue(numericValue));
      return () => cancelAnimationFrame(rafId);
    }

    const startTime = performance.now();

    const step = (now: number) => {
      const progress = Math.min((now - startTime) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayValue(Math.round(from + delta * eased));

      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        prevValueRef.current = numericValue;
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [numericValue, duration]);

  if (numericValue === null) return <>—</>;
  return (
    <>
      {formatNumber(displayValue)}
      {suffix}
    </>
  );
}

function KpiLoadingCard({
  label,
  detail,
  icon: Icon,
  state,
}: {
  label: string;
  detail: string;
  icon: typeof Users;
  state: "loading" | "queued";
}) {
  const isActive = state === "loading";

  return (
    <div
      aria-busy={isActive}
      className={`relative flex h-full flex-col justify-between overflow-hidden rounded-2xl border bg-white p-4 transition-colors duration-300 ${
        isActive
          ? "border-[#167D8D]/40 shadow-sm"
          : "border-slate-200/70 opacity-75"
      }`}
    >
      <div className="absolute inset-x-0 top-0 h-[2px] overflow-hidden bg-slate-100">
        {isActive && (
          <div className="edw-sa-progress-sweep h-full w-2/5 rounded-full bg-gradient-to-r from-[#167D8D] via-[#B9E4E8] to-[#0F9E8F]" />
        )}
      </div>

      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          {label}
        </p>
        <div
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors ${
            isActive
              ? "bg-[#B9E4E8]/35 text-[#167D8D]"
              : "bg-slate-100 text-slate-300"
          }`}
        >
          {isActive ? (
            <Loader2 size={15} className="animate-spin" />
          ) : (
            <Icon size={16} />
          )}
        </div>
      </div>

      <div className="mt-3">
        <div className="flex items-center gap-2">
          <span
            className={`h-6 w-12 rounded-md ${
              isActive ? "bg-slate-200/90" : "bg-slate-100"
            }`}
          />
          <span className="text-[10px] font-medium text-slate-400">
            {isActive ? "Memuat…" : "Menunggu"}
          </span>
        </div>
        <p className="mt-1.5 truncate text-[11px] text-slate-300">{detail}</p>
      </div>
    </div>
  );
}

function PanelLoadingCard({
  id,
  title,
  subtitle,
  className = "",
  minHeightClass = "min-h-[260px]",
  state,
}: {
  id?: string;
  title: string;
  subtitle: string;
  className?: string;
  minHeightClass?: string;
  state: "loading" | "queued";
}) {
  const isActive = state === "loading";

  return (
    <div
      id={id}
      aria-busy={isActive}
      className={`relative flex h-full min-w-0 flex-col overflow-hidden rounded-2xl border bg-white p-5 transition-all duration-300 sm:p-6 ${minHeightClass} ${
        isActive
          ? "border-[#167D8D]/40 shadow-sm"
          : "border-slate-200/70 opacity-75"
      } ${className}`}
    >
      <div className="absolute inset-x-0 top-0 h-[2px] overflow-hidden bg-slate-100">
        {isActive && (
          <div className="edw-sa-progress-sweep h-full w-2/5 rounded-full bg-gradient-to-r from-[#071B2B] via-[#167D8D] to-[#B9E4E8]" />
        )}
      </div>

      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#071B2B]/70">{title}</h2>
          <p className="mt-0.5 text-xs text-slate-400">{subtitle}</p>
        </div>

        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${
            isActive
              ? "bg-[#B9E4E8]/35 text-[#167D8D]"
              : "bg-slate-100 text-slate-400"
          }`}
        >
          {isActive ? (
            <>
              <Loader2 size={12} className="animate-spin" />
              Memuat
            </>
          ) : (
            "Menunggu"
          )}
        </span>
      </div>

      <div className="mt-5 flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200/90 bg-slate-50/50 px-4 py-7">
        <div className="h-1.5 w-40 max-w-full overflow-hidden rounded-full bg-slate-200/80">
          {isActive && (
            <div className="edw-sa-progress-sweep h-full w-1/2 rounded-full bg-[#167D8D]" />
          )}
        </div>
        <p className="mt-3 text-xs text-slate-400">
          {isActive ? "Menyiapkan tampilan panel…" : "Dalam antrean muat…"}
        </p>
      </div>
    </div>
  );
}

function InteractivePanel({
  id,
  children,
  className = "",
  spotlightRgba = "rgba(22, 125, 141, 0.08)",
  borderGlowRgba = "rgba(22, 125, 141, 0.52)",
  highlighted = false,
}: {
  id?: string;
  children: ReactNode;
  className?: string;
  spotlightRgba?: string;
  borderGlowRgba?: string;
  highlighted?: boolean;
}) {
  const [cursor, setCursor] = useState({ x: 0, y: 0 });
  const [hovered, setHovered] = useState(false);

  const handleMouseMove = (event: ReactMouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setCursor({
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    });
  };

  return (
    <div id={id} className={`edw-sa-rise h-full min-w-0 ${className}`}>
      <div
        onMouseEnter={() => setHovered(true)}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHovered(false)}
        className={`group/panel relative h-full min-w-0 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm transition-all duration-300 ease-out hover:-translate-y-0.5 hover:border-[#167D8D]/30 hover:shadow-[0_16px_36px_-18px_rgba(7,27,43,0.18)] sm:p-6 ${
          highlighted ? "edw-sa-panel-highlight" : ""
        }`}
      >
        {/* Inner effect layer terpisah agar tooltip bar tidak terpotong */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl"
        >
          <div
            className="absolute inset-0 transition-opacity duration-300"
            style={{
              opacity: hovered ? 1 : 0,
              background: `radial-gradient(360px circle at ${cursor.x}px ${cursor.y}px, ${spotlightRgba}, transparent 68%)`,
            }}
          />

          <div className="absolute inset-x-0 top-0 h-[2px] origin-center scale-x-0 bg-gradient-to-r from-transparent via-[#167D8D] to-transparent transition-transform duration-500 ease-out group-hover/panel:scale-x-100" />
        </div>

        {/* Glowing 1px border mengikuti posisi kursor */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-px rounded-2xl transition-opacity duration-300"
          style={{
            opacity: hovered ? 1 : 0,
            padding: "1px",
            background: `radial-gradient(260px circle at ${cursor.x}px ${cursor.y}px, ${borderGlowRgba}, transparent 65%)`,
            WebkitMask:
              "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
            WebkitMaskComposite: "xor",
            maskComposite: "exclude",
          }}
        />

        <div className="relative z-10 space-y-4">{children}</div>
      </div>
    </div>
  );
}

type KpiTone = "default" | "highlight" | "danger";

function ReactiveKpiCard({
  label,
  rawValue,
  detail,
  icon,
  tone = "default",
  onAction,
}: {
  label: string;
  rawValue: number | null | undefined;
  detail: string;
  icon: ReactNode;
  tone?: KpiTone;
  onAction: () => void;
}) {
  const [cursor, setCursor] = useState({ x: 0, y: 0 });
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });
  const [hovered, setHovered] = useState(false);
  const [pressed, setPressed] = useState(false);

  const handleMouseMove = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    setCursor({ x, y });

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const normX = x / rect.width - 0.5;
    const normY = y / rect.height - 0.5;
    setTilt({
      rx: -normY * 6,
      ry: normX * 6,
    });
  };

  const transformStyle = hovered
    ? `perspective(900px) rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg) translateY(${pressed ? "0px" : "-3px"}) scale(${pressed ? "0.985" : "1"})`
    : "perspective(900px) rotateX(0deg) rotateY(0deg) translateY(0px) scale(1)";

  const toneStyles =
    tone === "danger"
      ? {
          card: "border-rose-200 bg-rose-50/40 hover:border-rose-400/70 hover:shadow-[0_14px_30px_-14px_rgba(225,29,72,0.24)] focus-visible:ring-rose-400/40",
          icon: "bg-rose-100 text-rose-600",
          arrow: "group-hover:text-rose-600",
          spotlight: "rgba(225, 29, 72, 0.11)",
          borderGlow: "rgba(225, 29, 72, 0.58)",
        }
      : tone === "highlight"
        ? {
            card: "border-amber-200 bg-amber-50/30 hover:border-amber-400/70 hover:shadow-[0_14px_30px_-14px_rgba(217,119,6,0.22)] focus-visible:ring-amber-400/40",
            icon: "bg-amber-100 text-amber-600",
            arrow: "group-hover:text-amber-600",
            spotlight: "rgba(217, 119, 6, 0.11)",
            borderGlow: "rgba(217, 119, 6, 0.58)",
          }
        : {
            card: "border-slate-200/80 bg-white hover:border-[#167D8D]/40 hover:shadow-[0_14px_30px_-14px_rgba(7,27,43,0.2)] focus-visible:ring-[#167D8D]/40",
            icon: "bg-[#B9E4E8]/40 text-[#167D8D]",
            arrow: "group-hover:text-[#167D8D]",
            spotlight: "rgba(22, 125, 141, 0.13)",
            borderGlow: "rgba(22, 125, 141, 0.65)",
          };

  return (
    <div className="edw-sa-rise h-full">
      <button
        type="button"
        onClick={onAction}
        onMouseEnter={() => setHovered(true)}
        onMouseMove={handleMouseMove}
        onMouseDown={() => setPressed(true)}
        onMouseUp={() => setPressed(false)}
        onMouseLeave={() => {
          setHovered(false);
          setPressed(false);
          setTilt({ rx: 0, ry: 0 });
        }}
        style={{
          transform: transformStyle,
          transition: hovered
            ? "transform 110ms ease-out, box-shadow 250ms ease, border-color 250ms ease"
            : "transform 380ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 250ms ease, border-color 250ms ease",
        }}
        className={`group relative flex h-full w-full flex-col justify-between overflow-hidden rounded-2xl border p-4 text-left shadow-sm focus-visible:outline-none focus-visible:ring-2 ${toneStyles.card}`}
      >
        {/* Radial spotlight */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-opacity duration-300"
          style={{
            opacity: hovered ? 1 : 0,
            background: `radial-gradient(200px circle at ${cursor.x}px ${cursor.y}px, ${toneStyles.spotlight}, transparent 70%)`,
          }}
        />

        {/* Diagonal sheen sweep */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/55 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-[320%]"
        />

        {/* Glowing 1px border */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-px rounded-2xl transition-opacity duration-300"
          style={{
            opacity: hovered ? 1 : 0,
            padding: "1px",
            background: `radial-gradient(180px circle at ${cursor.x}px ${cursor.y}px, ${toneStyles.borderGlow}, transparent 68%)`,
            WebkitMask:
              "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
            WebkitMaskComposite: "xor",
            maskComposite: "exclude",
          }}
        />

        <div className="relative z-10 flex items-start justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            {label}
          </span>
          <span
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-transform duration-300 group-hover:-rotate-3 group-hover:scale-110 ${toneStyles.icon}`}
          >
            {icon}
          </span>
        </div>

        <div className="relative z-10 mt-3 flex items-end justify-between gap-2">
          <div className="min-w-0">
            <p className="text-2xl font-bold tabular-nums text-[#071B2B]">
              <AnimatedNumber value={rawValue} />
            </p>
            <p className="mt-1 truncate text-xs text-slate-500">{detail}</p>
          </div>
          <ArrowRight
            size={14}
            className={`mb-1 shrink-0 text-slate-300 transition-transform duration-200 group-hover:translate-x-0.5 ${toneStyles.arrow}`}
          />
        </div>
      </button>
    </div>
  );
}

interface SectionHeaderProps {
  icon: ReactNode;
  title: string;
  subtitle: string;
  action?: ReactNode;
}

function SectionHeader({ icon, title, subtitle, action }: SectionHeaderProps) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#B9E4E8]/40 text-[#167D8D]">
          {icon}
        </div>
        <div className="min-w-0">
          <h2 className="text-base font-bold tracking-tight text-[#071B2B] sm:text-lg">
            {title}
          </h2>
          <p className="text-xs text-slate-500 sm:text-sm">{subtitle}</p>
        </div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

function DonutChart({
  items,
  totalLabel,
  emptyLabel,
  ariaLabel,
  animKey,
  size = 156,
  layout = "side-by-side",
  compact = true,
  centerTotalText,
  compactCenter = false,
}: {
  items: DonutChartItem[];
  totalLabel: string;
  emptyLabel: string;
  ariaLabel: string;
  animKey: number;
  size?: number;
  layout?: "stacked" | "side-by-side";
  compact?: boolean;
  centerTotalText?: string;
  compactCenter?: boolean;
}) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const rawMaskId = useId();
  const maskId = `edw-sa-donut-mask-${rawMaskId.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const total = useMemo(
    () => items.reduce((sum, item) => sum + item.total, 0),
    [items],
  );

  const cx = size / 2;
  const cy = size / 2;
  const baseStroke = Math.max(18, Math.round(size * 0.135));
  const hoverStroke = baseStroke + 6;
  const radius = size / 2 - hoverStroke / 2 - 4;
  const circumference = 2 * Math.PI * radius;

  const segments = useMemo(() => {
    if (total <= 0) return [];
    const nonZeroCount = items.filter((item) => item.total > 0).length;
    const gap = nonZeroCount > 1 ? 2.5 : 0;
    let currentOffset = 0;

    return items.map((item) => {
      const fraction = item.total / total;
      const rawLength = fraction * circumference;
      const visibleLength =
        item.total <= 0
          ? 0
          : nonZeroCount === 1
            ? circumference
            : Math.max(rawLength - gap, rawLength * 0.65);
      const dashOffset = -currentOffset;
      currentOffset += rawLength;

      return {
        ...item,
        percent: Math.min(100, Math.round(fraction * 100)),
        visibleLength,
        dashOffset,
      };
    });
  }, [items, total, circumference]);

  if (items.length === 0 || total === 0) {
    return (
      <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-[#EEEEEE] bg-slate-50/70 px-3 py-8 text-center text-xs text-slate-500">
        {emptyLabel}
      </div>
    );
  }

  const focusedItem = hoveredKey
    ? (items.find((item) => item.key === hoveredKey) ?? null)
    : null;
  const focusedPercent =
    focusedItem && total > 0
      ? Math.min(100, Math.round((focusedItem.total / total) * 100))
      : 0;

  const holeSize = Math.max(76, Math.round((radius - hoverStroke / 2) * 1.8));
  const centerValueClass = compactCenter
    ? "text-base font-bold leading-tight tabular-nums text-[#071B2B]"
    : "text-2xl font-bold leading-none tabular-nums text-[#071B2B]";

  const ringNode = (
    <div
      className="relative mx-auto shrink-0 select-none"
      style={{ width: size, height: size }}
      onMouseLeave={() => setHoveredKey(null)}
    >
      <svg
        key={animKey}
        viewBox={`0 0 ${size} ${size}`}
        width={size}
        height={size}
        className="block"
        role="img"
        aria-label={ariaLabel}
      >
        <defs>
          <mask
            id={maskId}
            maskUnits="userSpaceOnUse"
            x="0"
            y="0"
            width={size}
            height={size}
          >
            <circle
              cx={cx}
              cy={cy}
              r={radius}
              fill="none"
              stroke="#FFFFFF"
              strokeWidth={hoverStroke + 8}
              pathLength={1}
              className="edw-sa-donut-sweep"
            />
          </mask>
        </defs>

        <circle
          cx={cx}
          cy={cy}
          r={radius}
          fill="none"
          stroke="#EEEEEE"
          strokeWidth={baseStroke}
        />

        <g transform={`rotate(-90 ${cx} ${cy})`} mask={`url(#${maskId})`}>
          {segments.map((segment) => {
            if (segment.total <= 0) return null;
            const isHighlighted = hoveredKey === segment.key;
            const dimmed = hoveredKey !== null && !isHighlighted;

            return (
              <circle
                key={segment.key}
                cx={cx}
                cy={cy}
                r={radius}
                fill="none"
                stroke={segment.color}
                strokeWidth={isHighlighted ? hoverStroke : baseStroke}
                strokeDasharray={`${segment.visibleLength} ${circumference}`}
                strokeDashoffset={segment.dashOffset}
                strokeLinecap="butt"
                style={{
                  opacity: dimmed ? 0.3 : 1,
                  transition: "stroke-width 180ms ease, opacity 180ms ease",
                }}
                onMouseEnter={() => setHoveredKey(segment.key)}
              />
            );
          })}
        </g>
      </svg>

      {/* Center Readout */}
      <div
        className="pointer-events-none absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center px-1 text-center"
        style={{ width: holeSize }}
      >
        {focusedItem ? (
          <>
            <p className={centerValueClass}>
              {focusedItem.displayValue ?? formatNumber(focusedItem.total)}
            </p>
            <p className="mt-1 w-full truncate text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              {focusedItem.label}
            </p>
            <p className="text-[10px] font-bold tabular-nums text-[#167D8D]">
              {focusedPercent}%
            </p>
          </>
        ) : (
          <>
            <p className={centerValueClass}>
              {centerTotalText !== undefined ? (
                centerTotalText
              ) : (
                <AnimatedNumber value={total} duration={550} />
              )}
            </p>
            <p className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
              {totalLabel}
            </p>
          </>
        )}
      </div>
    </div>
  );

  return (
    <div
      className={
        layout === "side-by-side"
          ? `flex flex-col items-center sm:flex-row sm:items-center ${
              compact ? "gap-4" : "gap-5"
            }`
          : "flex flex-col items-center gap-3.5"
      }
      onMouseLeave={() => setHoveredKey(null)}
    >
      {ringNode}

      <div
        className={`w-full min-w-0 flex-1 ${
          compact ? "space-y-0.5" : "space-y-1.5"
        }`}
      >
        {items.map((item) => {
          const percent = formatPercent(item.total, total);
          const isHighlighted = hoveredKey === item.key;
          const dimmed = hoveredKey !== null && !isHighlighted;

          return (
            <div
              key={item.key}
              tabIndex={0}
              onMouseEnter={() => setHoveredKey(item.key)}
              onFocus={() => setHoveredKey(item.key)}
              onBlur={() => setHoveredKey(null)}
              style={{ opacity: dimmed ? 0.45 : 1 }}
              className={`group/legend flex w-full items-center justify-between gap-2 rounded-xl transition-all duration-150 hover:translate-x-0.5 hover:bg-[#EEEEEE]/60 focus:outline-none focus:ring-2 focus:ring-[#167D8D]/30 ${
                compact ? "px-2 py-1" : "px-2.5 py-1.5"
              }`}
            >
              <span className="inline-flex min-w-0 items-center gap-2 text-xs">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-inset ring-black/10 transition-transform duration-200 group-hover/legend:scale-125"
                  style={{ backgroundColor: item.color }}
                />
                <span
                  className={`truncate font-medium transition-colors ${
                    isHighlighted ? "text-[#071B2B]" : "text-slate-700"
                  }`}
                >
                  {item.label}
                </span>
                {item.subLabel && (
                  <span className="shrink-0 text-[10px] font-semibold uppercase text-slate-400">
                    {item.subLabel}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-xs tabular-nums text-slate-500">
                <strong className="text-[#071B2B]">
                  {item.displayValue ?? formatNumber(item.total)}
                </strong>{" "}
                ({percent}%)
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface StatusDistributionDonutProps {
  title: string;
  items: StatusCountItem[];
  colorMap: Record<string, string>;
  totalLabel: string;
  emptyMessage: string;
  ariaLabel: string;
  animKey: number;
}

function StatusDistributionDonut({
  title,
  items,
  colorMap,
  totalLabel,
  emptyMessage,
  ariaLabel,
  animKey,
}: StatusDistributionDonutProps) {
  const total = sumStatusCounts(items);
  const donutItems = useMemo(() => {
    const sorted = [...items].sort(
      (a, b) => b.count - a.count || a.status.localeCompare(b.status),
    );
    return buildDonutColorItems(sorted, colorMap);
  }, [items, colorMap]);

  return (
    <div className="flex h-full flex-col rounded-xl border border-[#EEEEEE] bg-white p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[#071B2B]">
          {title}
        </h3>
        <span className="rounded-full bg-[#EEEEEE] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#071B2B]">
          Total: <AnimatedNumber value={total} duration={500} />
        </span>
      </div>

      <div className="flex flex-1 flex-col justify-center">
        <DonutChart
          items={donutItems}
          totalLabel={totalLabel}
          emptyLabel={emptyMessage}
          ariaLabel={ariaLabel}
          animKey={animKey}
          size={156}
          layout="side-by-side"
          compact
        />
      </div>
    </div>
  );
}

interface StatusDistributionListProps {
  title: string;
  items: StatusCountItem[];
  emptyMessage: string;
  animKey: number;
}

function StatusDistributionList({
  title,
  items,
  emptyMessage,
  animKey,
}: StatusDistributionListProps) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const total = sumStatusCounts(items);
  const sorted = useMemo(
    () =>
      [...items].sort(
        (a, b) => b.count - a.count || a.status.localeCompare(b.status),
      ),
    [items],
  );

  return (
    <div className="flex h-full flex-col rounded-xl border border-[#EEEEEE] bg-white p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[#071B2B]">
          {title}
        </h3>
        <span className="rounded-full bg-[#EEEEEE] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#071B2B]">
          Total: <AnimatedNumber value={total} duration={500} />
        </span>
      </div>

      {sorted.length === 0 ? (
        <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-[#EEEEEE] bg-slate-50/70 px-3 py-6 text-center text-xs text-slate-500">
          {emptyMessage}
        </div>
      ) : (
        <div
          key={animKey}
          className="space-y-1.5"
          onMouseLeave={() => setHoverIndex(null)}
        >
          {sorted.map((item, idx) => {
            const percent = formatPercent(item.count, total);
            const isHovered = hoverIndex === idx;
            const dimmed = hoverIndex !== null && !isHovered;

            return (
              <div
                key={item.status}
                tabIndex={0}
                onMouseEnter={() => setHoverIndex(idx)}
                onFocus={() => setHoverIndex(idx)}
                onBlur={() => setHoverIndex(null)}
                className="group/bar relative space-y-1 rounded-xl px-2 py-1.5 transition-all duration-200 hover:translate-x-0.5 hover:bg-[#EEEEEE]/50 focus:outline-none focus:ring-2 focus:ring-[#167D8D]/30"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span
                    className={`truncate font-medium transition-colors ${
                      isHovered ? "text-[#071B2B]" : "text-slate-700"
                    }`}
                  >
                    {formatStatusLabel(item.status)}
                  </span>
                  <span className="shrink-0 tabular-nums text-slate-600">
                    <strong className="text-[#071B2B]">
                      {formatNumber(item.count)}
                    </strong>{" "}
                    ({percent}%)
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#EEEEEE]">
                  <div
                    className={`edw-sa-grow-x h-full rounded-full transition-opacity duration-200 ${getStatusBarColor(item.status)}`}
                    style={{
                      width: `${item.count > 0 ? Math.max(percent, 2) : 0}%`,
                      opacity: dimmed ? 0.35 : 1,
                      animationDelay: `${idx * 40}ms`,
                    }}
                  />
                </div>

                {isHovered && (
                  <div
                    className={`pointer-events-none absolute right-2 z-20 whitespace-nowrap rounded-lg border border-white/10 bg-[#071B2B] px-2.5 py-1 text-[11px] text-white shadow-md ${
                      idx === 0 ? "top-full mt-1" : "-top-9"
                    }`}
                  >
                    <span className="font-semibold">
                      {formatStatusLabel(item.status)}
                    </span>
                    <span className="ml-2 tabular-nums text-[#B9E4E8]">
                      {formatNumber(item.count)} ({percent}%)
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface FilesystemCardProps {
  title: string;
  filesystem: FilesystemHealth;
  animKey: number;
}

function FilesystemCard({ title, filesystem, animKey }: FilesystemCardProps) {
  const usagePercent =
    filesystem.usagePercent !== null && !Number.isNaN(filesystem.usagePercent)
      ? Math.min(100, Math.max(0, filesystem.usagePercent))
      : null;

  const barColor =
    usagePercent === null
      ? "bg-slate-300"
      : usagePercent >= 95
        ? "bg-rose-600"
        : usagePercent >= 90
          ? "bg-amber-500"
          : "bg-[#167D8D]";

  return (
    <div className="rounded-xl border border-[#EEEEEE] bg-white p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#167D8D]/35 hover:shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#B9E4E8]/35 text-[#167D8D]">
            <HardDrive size={18} />
          </div>
          <div>
            <h4 className="text-sm font-bold text-[#071B2B]">{title}</h4>
            <p className="text-xs text-slate-500">
              {filesystem.available
                ? "Filesystem dapat diakses"
                : "Filesystem tidak tersedia"}
            </p>
          </div>
        </div>
        <span
          className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
            filesystem.available
              ? "bg-[#B9E4E8]/45 text-[#071B2B]"
              : "bg-rose-100 text-rose-700"
          }`}
        >
          {filesystem.available ? "Online" : "Unavailable"}
        </span>
      </div>

      {!filesystem.available ? (
        <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {filesystem.error || "Probe filesystem gagal tanpa rincian error."}
        </p>
      ) : (
        <div key={animKey} className="mt-4 space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-600">
                Kapasitas Terpakai
              </span>
              <span className="font-bold tabular-nums text-[#071B2B]">
                {usagePercent !== null ? `${usagePercent.toFixed(2)}%` : "—"}
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#EEEEEE]">
              <div
                className={`edw-sa-grow-x h-full rounded-full ${barColor}`}
                style={{ width: `${usagePercent ?? 0}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 text-xs">
            <div className="rounded-lg bg-slate-50 p-2.5">
              <p className="text-[11px] text-slate-500">Total</p>
              <p className="mt-0.5 font-semibold tabular-nums text-[#071B2B]">
                {formatBytes(filesystem.totalBytes)}
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 p-2.5">
              <p className="text-[11px] text-slate-500">Terpakai</p>
              <p className="mt-0.5 font-semibold tabular-nums text-[#071B2B]">
                {formatBytes(filesystem.usedBytes)}
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 p-2.5">
              <p className="text-[11px] text-slate-500">Tersedia</p>
              <p className="mt-0.5 font-semibold tabular-nums text-[#071B2B]">
                {formatBytes(filesystem.availableBytes)}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function SuperAdminDashboard({
  user,
  onNavigate,
  allowedMenus,
}: SuperAdminDashboardProps) {
  const [data, setData] = useState<SuperAdminControlCenterData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [animKey, setAnimKey] = useState(0);
  const [revealStep, setRevealStep] = useState(0);
  const [showProgress, setShowProgress] = useState(true);
  const [highlightedPanel, setHighlightedPanel] = useState<string | null>(null);

  const requestIdRef = useRef(0);
  const hasDataRef = useRef(false);
  const highlightTimerRef = useRef<number | null>(null);

  const loadControlCenter = useCallback(async () => {
    const reqId = ++requestIdRef.current;
    const isRefresh = hasDataRef.current;

    setError(null);
    setShowProgress(true);
    setRevealStep(0);
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      const result = await SuperAdminDashboardService.getControlCenter();
      if (reqId !== requestIdRef.current) return;

      hasDataRef.current = true;
      setData(result);
      setAnimKey((prev) => prev + 1);
    } catch (err) {
      if (reqId !== requestIdRef.current) return;

      setError(
        err instanceof Error
          ? err.message
          : "Gagal memuat data Super Admin Control Center.",
      );

      // Jika refresh gagal dan data lama masih ada, tampilkan kembali panel lama
      if (isRefresh) {
        setRevealStep(TOTAL_REVEAL_STEPS);
        setShowProgress(false);
      }
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    const reqId = ++requestIdRef.current;

    SuperAdminDashboardService.getControlCenter()
      .then((result) => {
        if (reqId !== requestIdRef.current) return;

        hasDataRef.current = true;
        setError(null);
        setData(result);
        setAnimKey((prev) => prev + 1);
      })
      .catch((err) => {
        if (reqId !== requestIdRef.current) return;

        setError(
          err instanceof Error
            ? err.message
            : "Gagal memuat data Super Admin Control Center.",
        );
      })
      .finally(() => {
        if (reqId === requestIdRef.current) {
          setLoading(false);
        }
      });
  }, []);

  // Progressive panel-by-panel reveal setelah data diterima
  useEffect(() => {
    if (!data || loading || refreshing) return;

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    if (prefersReducedMotion) {
      if (revealStep < TOTAL_REVEAL_STEPS) {
        const instantTimer = window.setTimeout(() => {
          setRevealStep(TOTAL_REVEAL_STEPS);
        }, 0);
        return () => window.clearTimeout(instantTimer);
      }

      const hideTimer = window.setTimeout(() => {
        setShowProgress(false);
      }, 450);
      return () => window.clearTimeout(hideTimer);
    }

    if (revealStep < TOTAL_REVEAL_STEPS) {
      // 6 KPI cards cepat beruntun (60ms), lalu tiap panel besar (120ms)
      const stepDelay = revealStep < KPI_LOADING_META.length ? 60 : 120;
      const timer = window.setTimeout(() => {
        setRevealStep((prev) => Math.min(prev + 1, TOTAL_REVEAL_STEPS));
      }, stepDelay);

      return () => window.clearTimeout(timer);
    }

    const hideTimer = window.setTimeout(() => {
      setShowProgress(false);
    }, 950);

    return () => window.clearTimeout(hideTimer);
  }, [data, loading, refreshing, revealStep]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const canNavigateTo = useCallback(
    (menuKey: string) => {
      if (!onNavigate) return false;
      if (!allowedMenus) return true;
      return allowedMenus.includes(menuKey);
    },
    [allowedMenus, onNavigate],
  );

  const handleNavigate = useCallback(
    (menuKey: string) => {
      if (canNavigateTo(menuKey) && onNavigate) {
        onNavigate(menuKey);
      }
    },
    [canNavigateTo, onNavigate],
  );

  const scrollToSection = useCallback((id?: string) => {
    if (!id) return;
    document.getElementById(id)?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });

    setHighlightedPanel(null);
    window.requestAnimationFrame(() => {
      setHighlightedPanel(id);
    });
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedPanel((current) => (current === id ? null : current));
    }, 1350);
  }, []);

  const storageDonutData = useMemo(() => {
    if (!data) return { items: [] as DonutChartItem[], totalBytes: 0n };
    const rows = [
      {
        label: "Document Versions",
        bytes: parseBytesToBigInt(
          data.systemOperations.storage.documentVersionsBytes,
        ),
        color: STORAGE_CATEGORY_COLORS["Document Versions"],
      },
      {
        label: "Working Copies",
        bytes: parseBytesToBigInt(
          data.systemOperations.storage.workingCopiesBytes,
        ),
        color: STORAGE_CATEGORY_COLORS["Working Copies"],
      },
      {
        label: "Temporary Working Copies",
        bytes: parseBytesToBigInt(
          data.systemOperations.storage.temporaryWorkingCopiesBytes,
        ),
        color: STORAGE_CATEGORY_COLORS["Temporary Working Copies"],
      },
      {
        label: "Signature Artifacts",
        bytes: parseBytesToBigInt(
          data.systemOperations.storage.signatureArtifactsBytes,
        ),
        color: STORAGE_CATEGORY_COLORS["Signature Artifacts"],
      },
    ];

    const totalBytes = rows.reduce((sum, row) => sum + (row.bytes ?? 0n), 0n);

    const items: DonutChartItem[] = rows.map((row) => {
      const value = row.bytes ?? 0n;
      return {
        key: row.label,
        label: row.label,
        total: Number(value),
        color: row.color,
        displayValue: formatBytes(
          row.bytes !== null ? row.bytes.toString() : null,
        ),
      };
    });

    return { items, totalBytes };
  }, [data]);

  // Error penuh hanya saat load awal gagal & belum ada data sama sekali
  if (!loading && !refreshing && error && !data) {
    return (
      <>
        <style>{DASHBOARD_KEYFRAMES}</style>
        <div className="edw-sa-rise mx-auto max-w-2xl rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
            <AlertCircle size={24} />
          </div>
          <h1 className="mt-4 text-lg font-bold text-[#071B2B]">
            Gagal Memuat Super Admin Control Center
          </h1>
          <p className="mt-2 text-sm text-slate-500">{error}</p>
          <button
            type="button"
            onClick={() => void loadControlCenter()}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#167D8D] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#071B2B] focus:outline-none focus:ring-2 focus:ring-[#167D8D]/40"
          >
            <RefreshCw size={16} />
            Coba Lagi
          </button>
        </div>
      </>
    );
  }

  if (!loading && !refreshing && !data) {
    return (
      <>
        <style>{DASHBOARD_KEYFRAMES}</style>
        <div className="edw-sa-rise mx-auto max-w-2xl rounded-2xl border border-slate-200/80 bg-white p-8 text-center shadow-sm">
          <p className="text-sm font-medium text-slate-600">
            Data Super Admin Control Center tidak tersedia.
          </p>
          <button
            type="button"
            onClick={() => void loadControlCenter()}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#167D8D] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#071B2B]"
          >
            <RefreshCw size={16} />
            Muat Ulang
          </button>
        </div>
      </>
    );
  }

  const isFetching = loading || refreshing || !data;
  const isPanelReady = (step: number) =>
    Boolean(data) && !loading && !refreshing && revealStep >= step;
  const getLoadingState = (step: number): "loading" | "queued" => {
    if (isFetching) {
      return step === REVEAL_STEPS.KPI_START ? "loading" : "queued";
    }
    return step === revealStep + 1 ? "loading" : "queued";
  };

  const progressPercent = isFetching
    ? 8
    : Math.round((revealStep / TOTAL_REVEAL_STEPS) * 100);
  const isComplete = !isFetching && revealStep >= TOTAL_REVEAL_STEPS;

  const firstName = user.fullName.trim().split(/\s+/)[0] || "Admin";

  const alerts = data?.systemOperations.operationalAlerts;
  const coreServicesHealthy = data
    ? data.systemOperations.database.available &&
      data.systemOperations.redis.available &&
      data.systemOperations.signatureFinalizationQueue.available &&
      data.systemOperations.storage.filesystem.documentStorage.available &&
      (data.systemOperations.storage.filesystem.sameStorageRoot ||
        data.systemOperations.storage.filesystem.signatureStorage.available)
    : false;

  const overallStatus = data
    ? alerts!.critical > 0 ||
      !data.systemOperations.database.available ||
      !data.systemOperations.redis.available
      ? {
          label: "Critical Attention Needed",
          badgeClass: "border-rose-200 bg-rose-50 text-rose-700",
          dotClass: "bg-rose-500 animate-pulse",
        }
      : alerts!.warning > 0 || !coreServicesHealthy
        ? {
            label: "Degraded / Warning",
            badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
            dotClass: "bg-amber-500",
          }
        : {
            label: "All Monitored Systems Operational",
            badgeClass: "border-[#B9E4E8] bg-[#B9E4E8]/35 text-[#071B2B]",
            dotClass: "bg-emerald-500",
          }
    : null;

  const executiveKpis = data
    ? [
        {
          key: "totalUsers",
          label: "Total Users",
          rawValue: data.organization.users.total,
          detail: `${formatNumber(data.organization.users.active)} aktif · ${formatNumber(data.organization.users.inactive)} nonaktif`,
          icon: <Users size={16} />,
          targetMenu: "users",
          scrollTargetId: "sa-user-org-section",
          tone: "default" as KpiTone,
        },
        {
          key: "totalDocuments",
          label: "Total Documents",
          rawValue: data.documents.total,
          detail: `${formatNumber(data.documents.totalVersions)} versi tersimpan`,
          icon: <Files size={16} />,
          targetMenu: "documents",
          scrollTargetId: "sa-document-ecosystem-section",
          tone: "default" as KpiTone,
        },
        {
          key: "pendingRegistrations",
          label: "Pending Registrations",
          rawValue: data.organization.registrations.pending,
          detail: "Menunggu persetujuan admin",
          icon: <ClipboardCheck size={16} />,
          targetMenu: "registrations",
          scrollTargetId: "sa-user-org-section",
          tone: (data.organization.registrations.pending > 0
            ? "highlight"
            : "default") as KpiTone,
        },
        {
          key: "activeWorkflows",
          label: "Active Workflows",
          rawValue: data.approvals.activeWorkflows,
          detail: "Master workflow aktif",
          icon: <Workflow size={16} />,
          targetMenu: "master-workflow",
          scrollTargetId: "sa-approval-signature-section",
          tone: "default" as KpiTone,
        },
        {
          key: "auditEventsToday",
          label: "Audit Events Today",
          rawValue: data.audit.eventsToday,
          detail: `${formatNumber(data.audit.totalEvents)} total event tercatat`,
          icon: <ClipboardList size={16} />,
          targetMenu: "audit",
          scrollTargetId: "sa-security-audit-section",
          tone: "default" as KpiTone,
        },
        {
          key: "operationalAlerts",
          label: "Operational Alerts",
          rawValue: data.systemOperations.operationalAlerts.total,
          detail: `${formatNumber(data.systemOperations.operationalAlerts.critical)} critical · ${formatNumber(data.systemOperations.operationalAlerts.warning)} warning`,
          icon: <AlertTriangle size={16} />,
          targetMenu: undefined,
          scrollTargetId: "sa-operational-alerts-section",
          tone: (data.systemOperations.operationalAlerts.critical > 0
            ? "danger"
            : data.systemOperations.operationalAlerts.warning > 0
              ? "highlight"
              : "default") as KpiTone,
        },
      ]
    : [];

  const totalDbStorageFormatted = formatBytes(
    storageDonutData.totalBytes.toString(),
  );

  const quickActions = data
    ? [
        {
          key: "registrations",
          label: "Registration Management",
          description: `${formatNumber(data.organization.registrations.pending)} pengajuan pending`,
          icon: <ClipboardCheck size={18} />,
        },
        {
          key: "users",
          label: "User Management",
          description: `${formatNumber(data.organization.users.total)} akun terdaftar`,
          icon: <Users size={18} />,
        },
        {
          key: "roles",
          label: "Role Management",
          description: "Kelola RBAC & permission",
          icon: <ShieldCheck size={18} />,
        },
        {
          key: "departments",
          label: "Departments",
          description: `${formatNumber(data.organization.departments.active)} departemen aktif`,
          icon: <Building2 size={18} />,
        },
        {
          key: "master-workflow",
          label: "Master Workflow",
          description: `${formatNumber(data.approvals.activeWorkflows)} workflow aktif`,
          icon: <Workflow size={18} />,
        },
        {
          key: "audit",
          label: "Audit Log",
          description: `${formatNumber(data.audit.eventsToday)} event hari ini`,
          icon: <ClipboardList size={18} />,
        },
        {
          key: "settings",
          label: "System Settings",
          description: "Konfigurasi platform EDW",
          icon: <Settings size={18} />,
        },
        {
          key: "signature-management",
          label: "Signature Management",
          description: `${formatNumber(data.systemOperations.signatureArtifacts.revoked)} artifact revoked`,
          icon: <FileSignature size={18} />,
        },
      ].filter((action) => canNavigateTo(action.key))
    : [];

  const queue = data?.systemOperations.signatureFinalizationQueue;

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-6">
      <style>{DASHBOARD_KEYFRAMES}</style>

      {/* Header (Simple & Flat + Progressive Load Bar) */}
      <header className="relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white px-5 py-5 shadow-sm sm:px-7">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#071B2B] text-[#B9E4E8]">
              <ShieldCheck size={23} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center rounded-md bg-[#B9E4E8]/45 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[#071B2B]">
                  Enterprise Control Center
                </span>
                {overallStatus && (
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${overallStatus.badgeClass}`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${overallStatus.dotClass}`}
                    />
                    {overallStatus.label}
                  </span>
                )}
                {data && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
                    <Clock size={12} />
                    Update: {formatDateTime(data.generatedAt)}
                  </span>
                )}
                {showProgress && (
                  <span
                    aria-live="polite"
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                      isComplete
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-[#B9E4E8]/35 text-[#167D8D]"
                    }`}
                  >
                    {isComplete ? (
                      <>
                        <CheckCircle2 size={12} />
                        Semua panel siap
                      </>
                    ) : isFetching ? (
                      <>
                        <Loader2 size={12} className="animate-spin" />
                        Mengambil data…
                      </>
                    ) : (
                      <>
                        <Loader2 size={12} className="animate-spin" />
                        Memuat panel {revealStep}/{TOTAL_REVEAL_STEPS}
                      </>
                    )}
                  </span>
                )}
              </div>

              <h1 className="mt-1.5 text-xl font-bold tracking-tight text-[#071B2B] sm:text-2xl">
                Super Admin Control Center
              </h1>
              <p className="mt-0.5 text-xs text-slate-500 sm:text-sm">
                {data
                  ? `Selamat datang, ${firstName}. Pantau kesehatan infrastruktur, keamanan, ekosistem dokumen, workflow, dan aktivitas operasional EDW secara real-time.`
                  : `Menyiapkan pemantauan kesehatan infrastruktur, keamanan, ekosistem dokumen, dan aktivitas operasional EDW untuk ${firstName}.`}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isFetching}
            onClick={() => void loadControlCenter()}
            className="group inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-[#071B2B] transition hover:border-[#167D8D]/40 hover:bg-slate-50 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw
              size={16}
              className={
                isFetching
                  ? "animate-spin text-[#167D8D]"
                  : "text-[#167D8D] transition-transform duration-300 group-hover:rotate-180"
              }
            />
            {isFetching ? "Memperbarui..." : "Refresh Data"}
          </button>
        </div>

        {/* Bottom Progress Track (otomatis hilang setelah 100%) */}
        <div
          role="progressbar"
          aria-label="Progres pemuatan panel control center"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progressPercent}
          className={`absolute inset-x-0 bottom-0 h-[3px] overflow-hidden bg-slate-100 transition-opacity duration-500 ${
            showProgress ? "opacity-100" : "opacity-0"
          }`}
        >
          {isFetching ? (
            <div className="edw-sa-progress-sweep h-full w-1/3 rounded-full bg-gradient-to-r from-[#071B2B] via-[#167D8D] to-[#B9E4E8]" />
          ) : (
            <div
              className={`h-full transition-all duration-300 ease-out ${
                isComplete ? "bg-emerald-500" : "bg-[#167D8D]"
              }`}
              style={{ width: `${progressPercent}%` }}
            />
          )}
        </div>
      </header>

      {/* Inline error banner when refresh fails & old data still displayed */}
      {error && data ? (
        <div
          role="alert"
          className="edw-sa-rise flex flex-col gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-center gap-2">
            <AlertCircle size={16} className="shrink-0" />
            <span>Pembaruan data gagal: {error}</span>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void loadControlCenter()}
              className="text-xs font-semibold hover:underline"
            >
              Coba lagi
            </button>
            <button
              type="button"
              aria-label="Tutup pesan error"
              onClick={() => setError(null)}
              className="text-rose-500 hover:text-rose-700"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      ) : null}

      {/* 1. Executive KPIs (Step 1..6) */}
      <section aria-label="Executive Overview" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold uppercase tracking-wider text-[#071B2B]">
            System Overview
          </h2>
          <span className="text-xs text-slate-400">
            Klik kartu untuk membuka modul atau bagian terkait
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {KPI_LOADING_META.map((meta, idx) => {
            const step = REVEAL_STEPS.KPI_START + idx;
            if (!isPanelReady(step) || !data) {
              return (
                <KpiLoadingCard
                  key={meta.key}
                  label={meta.label}
                  detail={meta.detail}
                  icon={meta.icon}
                  state={getLoadingState(step)}
                />
              );
            }

            const kpi = executiveKpis[idx];
            const navigable = Boolean(
              kpi.targetMenu && canNavigateTo(kpi.targetMenu),
            );

            return (
              <ReactiveKpiCard
                key={`${kpi.key}-${animKey}`}
                label={kpi.label}
                rawValue={kpi.rawValue}
                detail={kpi.detail}
                icon={kpi.icon}
                tone={kpi.tone}
                onAction={() => {
                  if (navigable && kpi.targetMenu) {
                    handleNavigate(kpi.targetMenu);
                  } else {
                    scrollToSection(kpi.scrollTargetId);
                  }
                }}
              />
            );
          })}
        </div>
      </section>

      {/* 2. User & Organization Monitoring (Step 7) */}
      <section aria-label="User & Organization Monitoring">
        {isPanelReady(REVEAL_STEPS.USER_ORG) && data ? (
          <InteractivePanel
            id="sa-user-org-section"
            highlighted={highlightedPanel === "sa-user-org-section"}
          >
            <SectionHeader
              icon={<Users size={20} />}
              title="User & Organization Monitoring"
              subtitle="Kondisi akun pengguna, departemen organisasi, dan antrean registrasi."
              action={
                canNavigateTo("users") ? (
                  <button
                    type="button"
                    onClick={() => handleNavigate("users")}
                    className="group/link inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#167D8D] transition hover:bg-[#B9E4E8]/25 hover:text-[#071B2B]"
                  >
                    Kelola Pengguna
                    <ArrowRight
                      size={14}
                      className="transition-transform duration-200 group-hover/link:translate-x-0.5"
                    />
                  </button>
                ) : null
              }
            />

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="rounded-xl border border-[#EEEEEE] bg-slate-50/50 p-4 lg:col-span-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#071B2B]">
                  Distribusi Status Pengguna
                </h3>
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {[
                    {
                      label: "Total Users",
                      value: data.organization.users.total,
                      accent: "text-[#071B2B]",
                    },
                    {
                      label: "Active Users",
                      value: data.organization.users.active,
                      accent: "text-[#167D8D]",
                    },
                    {
                      label: "Inactive Users",
                      value: data.organization.users.inactive,
                      accent: "text-slate-600",
                    },
                    {
                      label: "Email Verified",
                      value: data.organization.users.emailVerified,
                      accent: "text-[#167D8D]",
                    },
                    {
                      label: "Currently Locked",
                      value: data.organization.users.currentlyLocked,
                      accent:
                        data.organization.users.currentlyLocked > 0
                          ? "text-rose-600"
                          : "text-[#071B2B]",
                    },
                    {
                      label: "Without Department",
                      value: data.organization.users.withoutDepartment,
                      accent:
                        data.organization.users.withoutDepartment > 0
                          ? "text-amber-600"
                          : "text-[#071B2B]",
                    },
                  ].map((stat, idx) => (
                    <div
                      key={stat.label}
                      style={{ animationDelay: `${idx * 35}ms` }}
                      className="edw-sa-rise rounded-xl border border-[#EEEEEE] bg-white p-3.5 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#167D8D]/35 hover:shadow-sm"
                    >
                      <p className="text-[11px] font-medium text-slate-500">
                        {stat.label}
                      </p>
                      <p
                        className={`mt-1 text-xl font-bold tabular-nums ${stat.accent}`}
                      >
                        <AnimatedNumber value={stat.value} duration={500} />
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {formatPercent(
                          stat.value,
                          data.organization.users.total,
                        )}
                        % dari total
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-col justify-between gap-3 rounded-xl border border-[#EEEEEE] bg-slate-50/50 p-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#071B2B]">
                      Departments
                    </h3>
                    <Building2 size={16} className="text-[#167D8D]" />
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg border border-[#EEEEEE] bg-white p-2.5 transition hover:border-[#167D8D]/35">
                      <p className="text-[11px] text-slate-500">Total</p>
                      <p className="mt-0.5 text-lg font-bold tabular-nums text-[#071B2B]">
                        <AnimatedNumber
                          value={data.organization.departments.total}
                          duration={500}
                        />
                      </p>
                    </div>
                    <div className="rounded-lg border border-[#EEEEEE] bg-white p-2.5 transition hover:border-[#167D8D]/35">
                      <p className="text-[11px] text-slate-500">Active</p>
                      <p className="mt-0.5 text-lg font-bold tabular-nums text-[#167D8D]">
                        <AnimatedNumber
                          value={data.organization.departments.active}
                          duration={500}
                        />
                      </p>
                    </div>
                    <div className="rounded-lg border border-[#EEEEEE] bg-white p-2.5 transition hover:border-[#167D8D]/35">
                      <p className="text-[11px] text-slate-500">Inactive</p>
                      <p className="mt-0.5 text-lg font-bold tabular-nums text-slate-600">
                        <AnimatedNumber
                          value={data.organization.departments.inactive}
                          duration={500}
                        />
                      </p>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-[#B9E4E8] bg-[#B9E4E8]/25 p-3.5 transition-all duration-200 hover:border-[#167D8D]/45">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-[#071B2B]">
                        Pending Registrations
                      </p>
                      <p className="mt-0.5 text-2xl font-bold tabular-nums text-[#071B2B]">
                        <AnimatedNumber
                          value={data.organization.registrations.pending}
                          duration={500}
                        />
                      </p>
                    </div>
                    {canNavigateTo("registrations") ? (
                      <button
                        type="button"
                        onClick={() => handleNavigate("registrations")}
                        className="group/btn inline-flex items-center gap-1 rounded-lg bg-[#071B2B] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#167D8D] active:scale-95"
                      >
                        Tinjau
                        <ArrowRight
                          size={13}
                          className="transition-transform duration-200 group-hover/btn:translate-x-0.5"
                        />
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          </InteractivePanel>
        ) : (
          <PanelLoadingCard
            id="sa-user-org-section"
            minHeightClass="min-h-[260px]"
            title="User & Organization Monitoring"
            subtitle="Kondisi akun pengguna, departemen organisasi, dan antrean registrasi."
            state={getLoadingState(REVEAL_STEPS.USER_ORG)}
          />
        )}
      </section>

      {/* 3. Document Ecosystem (Step 8) */}
      <section aria-label="Document Ecosystem">
        {isPanelReady(REVEAL_STEPS.DOCUMENT_ECOSYSTEM) && data ? (
          <InteractivePanel
            id="sa-document-ecosystem-section"
            highlighted={highlightedPanel === "sa-document-ecosystem-section"}
          >
            <SectionHeader
              icon={<Files size={20} />}
              title="Document Ecosystem"
              subtitle="Distribusi dokumen aktif, versi, working copies, dan status penguncian edit."
              action={
                canNavigateTo("documents") ? (
                  <button
                    type="button"
                    onClick={() => handleNavigate("documents")}
                    className="group/link inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#167D8D] transition hover:bg-[#B9E4E8]/25 hover:text-[#071B2B]"
                  >
                    Buka Repository
                    <ArrowRight
                      size={14}
                      className="transition-transform duration-200 group-hover/link:translate-x-0.5"
                    />
                  </button>
                ) : null
              }
            />

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {[
                {
                  label: "Total Documents",
                  value: data.documents.total,
                  highlight: false,
                },
                {
                  label: "Total Versions",
                  value: data.documents.totalVersions,
                  highlight: false,
                },
                {
                  label: "Active Edit Locks",
                  value: data.systemOperations.editLocks.active,
                  highlight: false,
                },
                {
                  label: "Expired Edit Locks",
                  value: data.systemOperations.editLocks.expired,
                  highlight: data.systemOperations.editLocks.expired > 0,
                },
                {
                  label: "Active Temp Copies",
                  value: data.systemOperations.temporaryWorkingCopies.active,
                  highlight: false,
                },
                {
                  label: "Expired Temp Copies",
                  value: data.systemOperations.temporaryWorkingCopies.expired,
                  highlight:
                    data.systemOperations.temporaryWorkingCopies.expired > 0,
                },
              ].map((metric, idx) => (
                <div
                  key={metric.label}
                  style={{ animationDelay: `${idx * 35}ms` }}
                  className={`edw-sa-rise rounded-xl border p-3.5 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-sm ${
                    metric.highlight
                      ? "border-amber-200 bg-amber-50/40 hover:border-amber-300"
                      : "border-[#EEEEEE] bg-slate-50/60 hover:border-[#167D8D]/35 hover:bg-white"
                  }`}
                >
                  <p className="text-[11px] font-medium text-slate-500">
                    {metric.label}
                  </p>
                  <p className="mt-1 text-xl font-bold tabular-nums text-[#071B2B]">
                    <AnimatedNumber value={metric.value} duration={500} />
                  </p>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <StatusDistributionDonut
                title="Documents by Status"
                items={data.documents.byStatus}
                colorMap={DOCUMENT_STATUS_COLORS}
                totalLabel="dokumen"
                emptyMessage="Belum ada dokumen aktif yang tercatat."
                ariaLabel="Donut chart distribusi dokumen berdasarkan status"
                animKey={animKey}
              />
              <StatusDistributionDonut
                title="Working Copies by Status"
                items={data.documents.workingCopies}
                colorMap={WORKING_COPY_STATUS_COLORS}
                totalLabel="working copy"
                emptyMessage="Belum ada data working copy."
                ariaLabel="Donut chart distribusi working copy berdasarkan status"
                animKey={animKey}
              />
            </div>
          </InteractivePanel>
        ) : (
          <PanelLoadingCard
            id="sa-document-ecosystem-section"
            minHeightClass="min-h-[320px]"
            title="Document Ecosystem"
            subtitle="Distribusi dokumen aktif, versi, working copies, dan status penguncian edit."
            state={getLoadingState(REVEAL_STEPS.DOCUMENT_ECOSYSTEM)}
          />
        )}
      </section>

      {/* 4. Approval & Signature Monitoring (Step 9) */}
      <section aria-label="Approval & Signature Monitoring">
        {isPanelReady(REVEAL_STEPS.APPROVAL_SIGNATURE) && data ? (
          <InteractivePanel
            id="sa-approval-signature-section"
            highlighted={highlightedPanel === "sa-approval-signature-section"}
          >
            <SectionHeader
              icon={<FileSignature size={20} />}
              title="Approval & Signature Monitoring"
              subtitle="Monitoring workflow persetujuan, permintaan tanda tangan, artifact, dan transactional outbox."
              action={
                canNavigateTo("signature-management") ? (
                  <button
                    type="button"
                    onClick={() => handleNavigate("signature-management")}
                    className="group/link inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#167D8D] transition hover:bg-[#B9E4E8]/25 hover:text-[#071B2B]"
                  >
                    Signature Management
                    <ArrowRight
                      size={14}
                      className="transition-transform duration-200 group-hover/link:translate-x-0.5"
                    />
                  </button>
                ) : null
              }
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-[#EEEEEE] bg-slate-50/60 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#167D8D]/35 hover:bg-white hover:shadow-sm">
                <p className="text-xs font-medium text-slate-500">
                  Active Approval Workflows
                </p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-[#071B2B]">
                  <AnimatedNumber
                    value={data.approvals.activeWorkflows}
                    duration={500}
                  />
                </p>
              </div>
              <div className="rounded-xl border border-[#EEEEEE] bg-slate-50/60 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#167D8D]/35 hover:bg-white hover:shadow-sm">
                <p className="text-xs font-medium text-slate-500">
                  Total Signature Artifacts
                </p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-[#071B2B]">
                  <AnimatedNumber
                    value={sumStatusCounts(
                      data.systemOperations.signatureArtifacts.byStatus,
                    )}
                    duration={500}
                  />
                </p>
              </div>
              <div
                className={`rounded-xl border p-4 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-sm ${
                  data.systemOperations.signatureArtifacts.revoked > 0
                    ? "border-rose-200 bg-rose-50/50 hover:border-rose-300"
                    : "border-[#EEEEEE] bg-slate-50/60 hover:border-[#167D8D]/35 hover:bg-white"
                }`}
              >
                <p className="text-xs font-medium text-slate-500">
                  Revoked Artifacts
                </p>
                <p
                  className={`mt-1 text-2xl font-bold tabular-nums ${
                    data.systemOperations.signatureArtifacts.revoked > 0
                      ? "text-rose-600"
                      : "text-[#071B2B]"
                  }`}
                >
                  <AnimatedNumber
                    value={data.systemOperations.signatureArtifacts.revoked}
                    duration={500}
                  />
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <StatusDistributionDonut
                title="Approval Requests"
                items={data.approvals.requests}
                colorMap={APPROVAL_STATUS_COLORS}
                totalLabel="pengajuan"
                emptyMessage="Belum ada pengajuan approval tercatat."
                ariaLabel="Donut chart distribusi status pengajuan approval"
                animKey={animKey}
              />
              <StatusDistributionList
                title="Signature Requests"
                items={data.signatures.requests}
                emptyMessage="Belum ada permintaan tanda tangan tercatat."
                animKey={animKey}
              />
              <StatusDistributionDonut
                title="Signature Artifacts"
                items={data.systemOperations.signatureArtifacts.byStatus}
                colorMap={SIGNATURE_ARTIFACT_STATUS_COLORS}
                totalLabel="artifact"
                emptyMessage="Belum ada artifact tanda tangan tercatat."
                ariaLabel="Donut chart distribusi status signature artifact"
                animKey={animKey}
              />
              <StatusDistributionDonut
                title="Transactional Outbox"
                items={data.systemOperations.transactionalOutbox}
                colorMap={OUTBOX_STATUS_COLORS}
                totalLabel="event"
                emptyMessage="Belum ada event transactional outbox tercatat."
                ariaLabel="Donut chart distribusi status transactional outbox"
                animKey={animKey}
              />
            </div>
          </InteractivePanel>
        ) : (
          <PanelLoadingCard
            id="sa-approval-signature-section"
            minHeightClass="min-h-[380px]"
            title="Approval & Signature Monitoring"
            subtitle="Monitoring workflow persetujuan, permintaan tanda tangan, artifact, dan transactional outbox."
            state={getLoadingState(REVEAL_STEPS.APPROVAL_SIGNATURE)}
          />
        )}
      </section>

      {/* 5. System Health & Storage (Step 10) */}
      <section aria-label="System Health & Storage">
        {isPanelReady(REVEAL_STEPS.SYSTEM_HEALTH) && data && queue ? (
          <InteractivePanel id="sa-system-health-section">
            <SectionHeader
              icon={<Server size={20} />}
              title="System Health & Storage"
              subtitle="Hasil pemeriksaan nyata PostgreSQL, Redis, antrean BullMQ, dan kapasitas penyimpanan."
            />

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {/* PostgreSQL Probe */}
              <div className="rounded-xl border border-[#EEEEEE] bg-slate-50/50 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#167D8D]/35 hover:bg-white hover:shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#B9E4E8]/40 text-[#167D8D]">
                      <Database size={18} />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-[#071B2B]">
                        PostgreSQL
                      </h3>
                      <p className="text-xs text-slate-500">
                        Status: {data.systemOperations.database.status}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      data.systemOperations.database.available
                        ? "bg-[#B9E4E8]/45 text-[#071B2B]"
                        : "bg-rose-100 text-rose-700"
                    }`}
                  >
                    {data.systemOperations.database.available ? (
                      <CheckCircle2 size={12} className="text-[#167D8D]" />
                    ) : (
                      <XCircle size={12} className="text-rose-600" />
                    )}
                    {data.systemOperations.database.available
                      ? "Connected"
                      : "Unavailable"}
                  </span>
                </div>
                <p className="mt-4 text-xs text-slate-500">Probe Latency</p>
                <p className="mt-0.5 text-2xl font-bold tabular-nums text-[#071B2B]">
                  <AnimatedNumber
                    value={data.systemOperations.database.latencyMs}
                    duration={480}
                    suffix=" ms"
                  />
                </p>
              </div>

              {/* Redis Probe */}
              <div className="rounded-xl border border-[#EEEEEE] bg-slate-50/50 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#167D8D]/35 hover:bg-white hover:shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#B9E4E8]/40 text-[#167D8D]">
                      <Activity size={18} />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-[#071B2B]">
                        Redis
                      </h3>
                      <p className="text-xs text-slate-500">
                        Client status:{" "}
                        {data.systemOperations.redis.status || "—"}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      data.systemOperations.redis.available
                        ? "bg-[#B9E4E8]/45 text-[#071B2B]"
                        : "bg-rose-100 text-rose-700"
                    }`}
                  >
                    {data.systemOperations.redis.available ? (
                      <CheckCircle2 size={12} className="text-[#167D8D]" />
                    ) : (
                      <XCircle size={12} className="text-rose-600" />
                    )}
                    {data.systemOperations.redis.available
                      ? "Available"
                      : "Unavailable"}
                  </span>
                </div>
                <p className="mt-4 text-xs text-slate-500">PING Latency</p>
                <p className="mt-0.5 text-2xl font-bold tabular-nums text-[#071B2B]">
                  <AnimatedNumber
                    value={data.systemOperations.redis.latencyMs}
                    duration={480}
                    suffix=" ms"
                  />
                </p>
              </div>

              {/* Finalization Queue */}
              <div className="rounded-xl border border-[#EEEEEE] bg-slate-50/50 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#167D8D]/35 hover:bg-white hover:shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#B9E4E8]/40 text-[#167D8D]">
                      <Layers size={18} />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-[#071B2B]">
                        Finalization Queue
                      </h3>
                      <p className="text-xs text-slate-500">
                        BullMQ Signature Worker
                      </p>
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      queue.available
                        ? "bg-[#B9E4E8]/45 text-[#071B2B]"
                        : "bg-amber-100 text-amber-800"
                    }`}
                  >
                    {queue.available ? "Available" : "Unavailable"}
                  </span>
                </div>

                {queue.available && queue.counts ? (
                  <div className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
                    {[
                      {
                        label: "Waiting",
                        value: queue.counts.waiting,
                        danger: false,
                      },
                      {
                        label: "Active",
                        value: queue.counts.active,
                        danger: false,
                      },
                      {
                        label: "Completed",
                        value: queue.counts.completed,
                        danger: false,
                      },
                      {
                        label: "Failed",
                        value: queue.counts.failed,
                        danger: queue.counts.failed > 0,
                      },
                      {
                        label: "Delayed",
                        value: queue.counts.delayed,
                        danger: false,
                      },
                      {
                        label: "Prioritized",
                        value: queue.counts.prioritized,
                        danger: false,
                      },
                    ].map((item) => (
                      <div
                        key={item.label}
                        className={`rounded-lg border p-2 transition hover:border-[#167D8D]/35 ${
                          item.danger
                            ? "border-rose-200 bg-rose-50"
                            : "border-[#EEEEEE] bg-white"
                        }`}
                      >
                        <p className="text-[10px] text-slate-500">
                          {item.label}
                        </p>
                        <p
                          className={`text-sm font-bold tabular-nums ${
                            item.danger ? "text-rose-600" : "text-[#071B2B]"
                          }`}
                        >
                          <AnimatedNumber value={item.value} duration={460} />
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    Status antrean BullMQ tidak dapat dibaca saat ini.
                  </p>
                )}
              </div>
            </div>

            {/* Storage Section */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="space-y-4">
                <FilesystemCard
                  title={
                    data.systemOperations.storage.filesystem.sameStorageRoot
                      ? "Document & Signature Storage (Shared Root)"
                      : "Document Storage"
                  }
                  filesystem={
                    data.systemOperations.storage.filesystem.documentStorage
                  }
                  animKey={animKey}
                />
                {!data.systemOperations.storage.filesystem.sameStorageRoot ? (
                  <FilesystemCard
                    title="Signature Private Storage"
                    filesystem={
                      data.systemOperations.storage.filesystem.signatureStorage
                    }
                    animKey={animKey}
                  />
                ) : null}
              </div>

              <div className="flex h-full flex-col rounded-xl border border-[#EEEEEE] bg-white p-4">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-[#071B2B]">
                      Database Storage Aggregation
                    </h4>
                    <p className="text-xs text-slate-500">
                      Total ukuran file yang tercatat pada metadata database.
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-[#071B2B] px-3 py-1 text-xs font-semibold tabular-nums text-white">
                    {totalDbStorageFormatted}
                  </span>
                </div>

                <div className="flex flex-1 flex-col justify-center">
                  <DonutChart
                    items={storageDonutData.items}
                    totalLabel="total DB"
                    emptyLabel="Belum ada ukuran file yang tercatat pada metadata database."
                    ariaLabel="Donut chart agregasi ukuran file metadata database"
                    animKey={animKey}
                    size={164}
                    layout="side-by-side"
                    compact
                    centerTotalText={totalDbStorageFormatted}
                    compactCenter
                  />
                </div>
              </div>
            </div>
          </InteractivePanel>
        ) : (
          <PanelLoadingCard
            id="sa-system-health-section"
            minHeightClass="min-h-[340px]"
            title="System Health & Storage"
            subtitle="Hasil pemeriksaan nyata PostgreSQL, Redis, antrean BullMQ, dan kapasitas penyimpanan."
            state={getLoadingState(REVEAL_STEPS.SYSTEM_HEALTH)}
          />
        )}
      </section>

      {/* 6. Security & Audit Monitoring (Step 11) */}
      <section aria-label="Security & Audit Monitoring">
        {isPanelReady(REVEAL_STEPS.SECURITY_AUDIT) && data ? (
          <InteractivePanel
            id="sa-security-audit-section"
            highlighted={highlightedPanel === "sa-security-audit-section"}
          >
            <SectionHeader
              icon={<ShieldAlert size={20} />}
              title="Security & Audit Monitoring"
              subtitle="Pantauan percobaan login gagal, akun terkunci, dan jejak aktivitas audit terbaru."
              action={
                canNavigateTo("audit") ? (
                  <button
                    type="button"
                    onClick={() => handleNavigate("audit")}
                    className="group/link inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#167D8D] transition hover:bg-[#B9E4E8]/25 hover:text-[#071B2B]"
                  >
                    Lihat Semua Audit Log
                    <ArrowRight
                      size={14}
                      className="transition-transform duration-200 group-hover/link:translate-x-0.5"
                    />
                  </button>
                ) : null
              }
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {[
                {
                  label: "Accounts w/ Failed Logins",
                  value: data.security.accountsWithFailedLoginAttempts,
                  icon: <ShieldAlert size={16} />,
                  warn: data.security.accountsWithFailedLoginAttempts > 0,
                  danger: false,
                },
                {
                  label: "Recorded Failed Attempts",
                  value: data.security.totalRecordedFailedLoginAttempts,
                  icon: <AlertTriangle size={16} />,
                  warn: data.security.totalRecordedFailedLoginAttempts > 0,
                  danger: false,
                },
                {
                  label: "Currently Locked Accounts",
                  value: data.security.currentlyLockedAccounts,
                  icon: <Lock size={16} />,
                  warn: false,
                  danger: data.security.currentlyLockedAccounts > 0,
                },
                {
                  label: "Audit Events Today",
                  value: data.audit.eventsToday,
                  icon: <Clock size={16} />,
                  warn: false,
                  danger: false,
                },
                {
                  label: "Total Audit Events",
                  value: data.audit.totalEvents,
                  icon: <ClipboardList size={16} />,
                  warn: false,
                  danger: false,
                },
              ].map((stat, idx) => (
                <div
                  key={stat.label}
                  style={{ animationDelay: `${idx * 35}ms` }}
                  className={`edw-sa-rise rounded-xl border p-3.5 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-sm ${
                    stat.danger
                      ? "border-rose-200 bg-rose-50/50 hover:border-rose-300"
                      : stat.warn
                        ? "border-amber-200 bg-amber-50/40 hover:border-amber-300"
                        : "border-[#EEEEEE] bg-slate-50/60 hover:border-[#167D8D]/35 hover:bg-white"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-slate-500">
                    <span className="text-[11px] font-medium">
                      {stat.label}
                    </span>
                    <span
                      className={
                        stat.danger
                          ? "text-rose-600"
                          : stat.warn
                            ? "text-amber-600"
                            : "text-[#167D8D]"
                      }
                    >
                      {stat.icon}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xl font-bold tabular-nums text-[#071B2B]">
                    <AnimatedNumber value={stat.value} duration={500} />
                  </p>
                </div>
              ))}
            </div>

            <div className="overflow-hidden rounded-xl border border-[#EEEEEE] bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EEEEEE] px-4 py-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#071B2B]">
                  Recent Administrative & Security Activities
                </h3>
                <span className="text-[11px] text-slate-500">
                  Menampilkan {formatNumber(data.audit.recentActivities.length)}{" "}
                  aktivitas terbaru
                </span>
              </div>

              {data.audit.recentActivities.length === 0 ? (
                <div className="px-4 py-10 text-center text-sm text-slate-500">
                  Belum ada aktivitas audit yang tercatat.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[680px] text-left text-xs">
                    <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold">Action</th>
                        <th className="px-4 py-2.5 font-semibold">Entity</th>
                        <th className="px-4 py-2.5 font-semibold">Actor</th>
                        <th className="px-4 py-2.5 font-semibold">
                          IP Address
                        </th>
                        <th className="px-4 py-2.5 text-right font-semibold">
                          Waktu
                        </th>
                      </tr>
                    </thead>
                    <tbody key={animKey} className="divide-y divide-[#EEEEEE]">
                      {data.audit.recentActivities.map((activity, idx) => (
                        <tr
                          key={activity.id}
                          style={{
                            animationDelay: `${Math.min(idx, 12) * 26}ms`,
                          }}
                          className="edw-sa-row-in group/row transition-all duration-150 hover:bg-[#B9E4E8]/15 hover:shadow-[inset_3px_0_0_0_#167D8D]"
                        >
                          <td className="px-4 py-3">
                            <span className="inline-flex rounded-md bg-[#B9E4E8]/35 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#071B2B] transition-transform duration-150 group-hover/row:scale-[1.03]">
                              {activity.action}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-700">
                            <div className="font-medium transition-colors group-hover/row:text-[#071B2B]">
                              {activity.entityType || "—"}
                            </div>
                            {activity.entityId ? (
                              <div className="max-w-[180px] truncate font-mono text-[10px] text-slate-400">
                                {activity.entityId}
                              </div>
                            ) : null}
                          </td>
                          <td className="px-4 py-3">
                            {activity.actor ? (
                              <div>
                                <div className="font-semibold text-[#071B2B] transition-all duration-150 group-hover/row:translate-x-0.5 group-hover/row:text-[#167D8D]">
                                  {activity.actor.fullName}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {activity.actor.email}
                                </div>
                              </div>
                            ) : (
                              <span className="italic text-slate-400">
                                System
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-slate-600">
                            {activity.ipAddress || "—"}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums text-slate-600">
                            {formatDateTime(activity.createdAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </InteractivePanel>
        ) : (
          <PanelLoadingCard
            id="sa-security-audit-section"
            minHeightClass="min-h-[340px]"
            title="Security & Audit Monitoring"
            subtitle="Pantauan percobaan login gagal, akun terkunci, dan jejak aktivitas audit terbaru."
            state={getLoadingState(REVEAL_STEPS.SECURITY_AUDIT)}
          />
        )}
      </section>

      {/* 7. Operational Alerts & Quick Actions (Step 12..13) */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        {isPanelReady(REVEAL_STEPS.OPERATIONAL_ALERTS) && data && alerts ? (
          <InteractivePanel
            id="sa-operational-alerts-section"
            className="lg:col-span-3"
            highlighted={highlightedPanel === "sa-operational-alerts-section"}
          >
            <SectionHeader
              icon={<AlertTriangle size={20} />}
              title="Operational Alerts"
              subtitle="Peringatan nyata hasil evaluasi probe sistem, antrean, keamanan, dan storage."
              action={
                <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
                  <span className="rounded-full bg-rose-100 px-2.5 py-0.5 tabular-nums text-rose-700">
                    Critical:{" "}
                    <AnimatedNumber value={alerts.critical} duration={460} />
                  </span>
                  <span className="rounded-full bg-amber-100 px-2.5 py-0.5 tabular-nums text-amber-800">
                    Warning:{" "}
                    <AnimatedNumber value={alerts.warning} duration={460} />
                  </span>
                  <span className="rounded-full bg-[#B9E4E8]/45 px-2.5 py-0.5 tabular-nums text-[#071B2B]">
                    Info: <AnimatedNumber value={alerts.info} duration={460} />
                  </span>
                </div>
              }
            />

            {alerts.items.length === 0 ? (
              <div className="flex items-center gap-3 rounded-xl border border-[#B9E4E8] bg-[#B9E4E8]/20 p-4 text-sm text-[#071B2B]">
                <CheckCircle2 size={20} className="shrink-0 text-[#167D8D]" />
                <div>
                  <p className="font-semibold">
                    Tidak ada peringatan operasional aktif.
                  </p>
                  <p className="text-xs text-slate-600">
                    Seluruh pemeriksaan yang dijalankan pada{" "}
                    {formatDateTime(data.generatedAt)} tidak menemukan kondisi
                    alert.
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {alerts.items.map((alert, index) => {
                  const style = getSeverityStyles(alert.severity);
                  return (
                    <div
                      key={`${alert.code}-${index}`}
                      style={{
                        animationDelay: `${Math.min(index, 10) * 35}ms`,
                      }}
                      className={`edw-sa-rise flex items-start gap-3 rounded-xl border p-3.5 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-sm ${style.container}`}
                    >
                      {style.icon}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${style.badge}`}
                          >
                            {style.label}
                          </span>
                          <h4 className="text-sm font-bold text-[#071B2B]">
                            {alert.title}
                          </h4>
                          {alert.count !== undefined ? (
                            <span className="rounded-md bg-white/80 px-2 py-0.5 text-xs font-bold tabular-nums text-[#071B2B]">
                              {formatNumber(alert.count)}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-1 text-xs text-slate-700">
                          {alert.message}
                        </p>
                        <p className="mt-1 font-mono text-[10px] text-slate-500">
                          {alert.code}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </InteractivePanel>
        ) : (
          <PanelLoadingCard
            id="sa-operational-alerts-section"
            className="lg:col-span-3"
            minHeightClass="min-h-[280px]"
            title="Operational Alerts"
            subtitle="Peringatan nyata hasil evaluasi probe sistem, antrean, keamanan, dan storage."
            state={getLoadingState(REVEAL_STEPS.OPERATIONAL_ALERTS)}
          />
        )}

        {isPanelReady(REVEAL_STEPS.QUICK_ACTIONS) && data ? (
          <InteractivePanel
            id="sa-quick-actions-section"
            className="lg:col-span-2"
          >
            <SectionHeader
              icon={<ShieldCheck size={20} />}
              title="Quick Actions"
              subtitle="Pintasan langsung ke modul administrasi & kontrol EDW."
            />

            {quickActions.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#EEEEEE] bg-slate-50 p-6 text-center text-xs text-slate-500">
                Tidak ada pintasan modul yang tersedia untuk akun ini.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-1">
                {quickActions.map((action, idx) => (
                  <div
                    key={action.key}
                    style={{ animationDelay: `${idx * 32}ms` }}
                    className="edw-sa-rise"
                  >
                    <button
                      type="button"
                      onClick={() => handleNavigate(action.key)}
                      className="group relative flex w-full items-center gap-3 overflow-hidden rounded-xl border border-[#EEEEEE] bg-slate-50/40 p-3 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-[#167D8D]/50 hover:bg-[#B9E4E8]/15 hover:shadow-sm focus:outline-none focus:ring-2 focus:ring-[#167D8D]/30 active:scale-[0.985]"
                    >
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/55 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-[320%]"
                      />

                      <div className="relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#B9E4E8]/40 text-[#167D8D] transition-all duration-200 group-hover:scale-105 group-hover:bg-[#167D8D] group-hover:text-white">
                        {action.icon}
                      </div>
                      <div className="relative z-10 min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-[#071B2B]">
                          {action.label}
                        </p>
                        <p className="truncate text-xs text-slate-500">
                          {action.description}
                        </p>
                      </div>
                      <ArrowRight
                        size={15}
                        className="relative z-10 shrink-0 text-slate-300 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-[#167D8D]"
                      />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </InteractivePanel>
        ) : (
          <PanelLoadingCard
            id="sa-quick-actions-section"
            className="lg:col-span-2"
            minHeightClass="min-h-[280px]"
            title="Quick Actions"
            subtitle="Pintasan langsung ke modul administrasi & kontrol EDW."
            state={getLoadingState(REVEAL_STEPS.QUICK_ACTIONS)}
          />
        )}
      </section>
    </div>
  );
}