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
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Eye,
  FileCheck2,
  FileClock,
  FileSignature,
  FileText,
  Files,
  Inbox,
  Loader2,
  Network,
  PenLine,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";

import {
  ManagementDashboardService,
  type ManagementReportApprovalMonthlyItem,
  type ManagementReportClassificationBucket,
  type ManagementReportDepartmentBucket,
  type ManagementReportResponse,
  type ManagementReportSignatureMonthlyItem,
  type ManagementReportStatusBucket,
  type ManagementReportTrendItem,
  type ManagementReportWorkspaceBucket,
  type OrganizationalInsightsSummary,
} from "../../../services/management-dashboard/management-dashboard.service";

interface ManagementDashboardProps {
  onNavigate?: (menu: string) => void;
  allowedMenus?: readonly string[];
}

const MONTH_SHORT_ID = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
];

const REVEAL_STEPS = {
  KPI_START: 1, // 1..6 untuk 6 Executive KPI cards
  PENDING_TASKS: 7,
  UPLOAD_TREND: 8,
  STATUS_DIST: 9,
  CLASSIFICATION: 10,
  WORKSPACE: 11,
  DEPARTMENT: 12,
  APPROVAL_ANALYTICS: 13,
  SIGNATURE_ANALYTICS: 14,
  ORG_INSIGHTS: 15,
  RECENT_DOCS: 16,
} as const;

const TOTAL_REVEAL_STEPS = REVEAL_STEPS.RECENT_DOCS;

type OverviewMetricKey =
  | "totalDocuments"
  | "activeDocuments"
  | "obsoleteDocuments"
  | "pendingApprovals"
  | "pendingManagementReview"
  | "mySignatureTasks";

interface KpiDefinition {
  key: OverviewMetricKey;
  label: string;
  subtitle: string;
  icon: typeof Files;
  accent: string;
  targetMenu?: string;
  scrollTargetId: string;
}

const KPI_DEFINITIONS: ReadonlyArray<KpiDefinition> = [
  {
    key: "totalDocuments",
    label: "Total Documents",
    subtitle: "Seluruh dokumen perusahaan",
    icon: Files,
    accent: "bg-[#071B2B] text-white",
    targetMenu: "documents",
    scrollTargetId: "mgmt-recent-documents-section",
  },
  {
    key: "activeDocuments",
    label: "Active Documents",
    subtitle: "Bukan archived/obsolete",
    icon: FileCheck2,
    accent: "bg-[#167D8D] text-white",
    targetMenu: "documents",
    scrollTargetId: "mgmt-status-distribution-section",
  },
  {
    key: "pendingApprovals",
    label: "Pending Approvals",
    subtitle: "Menunggu langkah Management",
    icon: ClipboardCheck,
    accent: "bg-[#B9E4E8]/60 text-[#071B2B]",
    targetMenu: "approval-inbox",
    scrollTargetId: "mgmt-approval-analytics-section",
  },
  {
    key: "pendingManagementReview",
    label: "Pending Management Review",
    subtitle: "Menunggu tinjauan signature",
    icon: Eye,
    accent: "bg-amber-100 text-amber-800",
    targetMenu: "signature-management",
    scrollTargetId: "mgmt-signature-analytics-section",
  },
  {
    key: "mySignatureTasks",
    label: "My Signature Tasks",
    subtitle: "Menunggu tanda tangan Anda",
    icon: PenLine,
    accent: "bg-[#B9E4E8]/60 text-[#071B2B]",
    targetMenu: "signature-management",
    scrollTargetId: "mgmt-signature-analytics-section",
  },
];

const PENDING_TASK_ITEMS: ReadonlyArray<{
  key: "approvalInbox" | "managementReview" | "signatureTasks";
  label: string;
  description: string;
  icon: typeof Inbox;
  targetMenu: string;
  accentClass: string;
}> = [
  {
    key: "approvalInbox",
    label: "Approval Inbox",
    description: "Langkah approval aktif yang ditugaskan kepada Anda",
    icon: Inbox,
    targetMenu: "approval-inbox",
    accentClass: "bg-[#167D8D]/12 text-[#167D8D]",
  },
  {
    key: "managementReview",
    label: "Management Review",
    description: "Permintaan signature menunggu tinjauan Anda",
    icon: Eye,
    targetMenu: "signature-management",
    accentClass: "bg-amber-100 text-amber-800",
  },
  {
    key: "signatureTasks",
    label: "My Signature Tasks",
    description: "Dokumen dalam proses tanda tangan yang menunggu Anda",
    icon: FileSignature,
    targetMenu: "signature-management",
    accentClass: "bg-[#B9E4E8]/55 text-[#071B2B]",
  },
];

const MANAGEMENT_REVIEW_ORDER = [
  "PENDING",
  "APPROVED",
  "REJECTED",
  "REQUEST_CORRECTION",
] as const;

const MANAGEMENT_REVIEW_META: Record<
  string,
  { label: string; color: string; badgeClass: string; description: string }
> = {
  PENDING: {
    label: "Pending",
    color: "#167D8D",
    badgeClass: "bg-[#B9E4E8]/45 text-[#071B2B]",
    description: "Menunggu peninjauan management",
  },
  APPROVED: {
    label: "Approved",
    color: "#0F9E8F",
    badgeClass: "bg-emerald-50 text-emerald-700",
    description: "Disetujui oleh management",
  },
  REJECTED: {
    label: "Rejected",
    color: "#071B2B",
    badgeClass: "bg-rose-50 text-rose-700",
    description: "Ditolak pada tahap review",
  },
  REQUEST_CORRECTION: {
    label: "Request Correction",
    color: "#D97706",
    badgeClass: "bg-amber-50 text-amber-700",
    description: "Diminta perbaikan oleh management",
  },
};

const STATUS_BADGE_CLASSES: Record<string, string> = {
  DRAFT: "bg-slate-100 text-slate-700",
  IN_REVIEW: "bg-amber-50 text-amber-700",
  PENDING_APPROVAL: "bg-amber-50 text-amber-700",
  APPROVED: "bg-emerald-50 text-emerald-700",
  PUBLISHED: "bg-[#B9E4E8]/45 text-[#071B2B]",
  REJECTED: "bg-rose-50 text-rose-700",
  ARCHIVED: "bg-slate-200/70 text-slate-600",
  OBSOLETE: "bg-rose-50 text-rose-700",
};

const STATUS_BAR_COLORS: Record<string, string> = {
  PUBLISHED: "#167D8D",
  APPROVED: "#0F9E8F",
  IN_REVIEW: "#D97706",
  PENDING_APPROVAL: "#EAB308",
  DRAFT: "#64748B",
  REJECTED: "#DC2626",
  ARCHIVED: "#94A3B8",
  OBSOLETE: "#071B2B",
};

const CLASSIFICATION_BAR_COLORS: Record<string, string> = {
  PUBLIC: "#B9E4E8",
  INTERNAL: "#167D8D",
  CONFIDENTIAL: "#0F4C5C",
  HIGHLY_CONFIDENTIAL: "#071B2B",
  RESTRICTED: "#071B2B",
};

const WORKSPACE_BAR_COLORS: Record<string, string> = {
  ENTERPRISE: "#071B2B",
  COMPANY: "#071B2B",
  DEPARTMENT: "#167D8D",
  PERSONAL: "#B9E4E8",
};

const APPROVAL_STATUS_COLORS: Record<string, string> = {
  IN_PROGRESS: "#167D8D",
  APPROVED: "#0F9E8F",
  RETURNED: "#D97706",
  REJECTED: "#071B2B",
  CANCELLED: "#94A3B8",
};

const SIGNATURE_STATUS_COLORS: Record<string, string> = {
  SUBMITTED: "#B9E4E8",
  UNDER_REVIEW: "#56B0BE",
  PENDING_MANAGEMENT_REVIEW: "#D97706",
  IN_SIGNATURE: "#167D8D",
  COMPLETED: "#0F9E8F",
  NEEDS_CORRECTION: "#EAB308",
  REJECTED: "#071B2B",
  CANCELLED: "#94A3B8",
};

const DASHBOARD_KEYFRAMES = `
@keyframes edw-mgmt-progress-sweep {
  0% { transform: translateX(-110%); }
  100% { transform: translateX(350%); }
}
@keyframes edw-mgmt-rise-in {
  from { opacity: 0; transform: translateY(14px) scale(0.985); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes edw-mgmt-draw-line {
  from { stroke-dashoffset: 1; }
  to { stroke-dashoffset: 0; }
}
@keyframes edw-mgmt-donut-sweep {
  from { stroke-dashoffset: 1; }
  to { stroke-dashoffset: 0; }
}
@keyframes edw-mgmt-fade-in {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes edw-mgmt-grow-x {
  from { transform: scaleX(0); }
  to { transform: scaleX(1); }
}
@keyframes edw-mgmt-grow-y {
  from { transform: scaleY(0); }
  to { transform: scaleY(1); }
}
@keyframes edw-mgmt-panel-pulse {
  0% { box-shadow: 0 0 0 0 rgba(22, 125, 141, 0.42), 0 12px 28px -14px rgba(7, 27, 43, 0.16); }
  55% { box-shadow: 0 0 0 7px rgba(22, 125, 141, 0), 0 12px 28px -14px rgba(7, 27, 43, 0.16); }
  100% { box-shadow: 0 0 0 0 rgba(22, 125, 141, 0), 0 1px 2px 0 rgba(15, 23, 42, 0.05); }
}
@keyframes edw-mgmt-row-in {
  from { opacity: 0; transform: translateX(-8px); }
  to { opacity: 1; transform: translateX(0); }
}
@keyframes edw-mgmt-dot-ripple {
  0% { transform: scale(0.9); opacity: 0.65; }
  100% { transform: scale(2.8); opacity: 0; }
}
.edw-mgmt-progress-sweep {
  animation: edw-mgmt-progress-sweep 1.35s cubic-bezier(0.4, 0, 0.2, 1) infinite;
}
.edw-mgmt-rise {
  opacity: 0;
  animation: edw-mgmt-rise-in 0.45s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}
.edw-mgmt-draw-line {
  stroke-dasharray: 1;
  stroke-dashoffset: 1;
  animation: edw-mgmt-draw-line 0.85s cubic-bezier(0.22, 1, 0.36, 1) 0.08s forwards;
}
.edw-mgmt-donut-sweep {
  stroke-dasharray: 1 1;
  stroke-dashoffset: 1;
  animation: edw-mgmt-donut-sweep 0.78s cubic-bezier(0.22, 1, 0.36, 1) 0.06s forwards;
}
.edw-mgmt-area-fade {
  opacity: 0;
  animation: edw-mgmt-fade-in 0.65s ease-out 0.25s forwards;
}
.edw-mgmt-grow-x {
  transform-origin: left center;
  animation: edw-mgmt-grow-x 0.62s cubic-bezier(0.22, 1, 0.36, 1) both;
}
.edw-mgmt-grow-y {
  transform-origin: bottom center;
  animation: edw-mgmt-grow-y 0.5s cubic-bezier(0.22, 1, 0.36, 1) both;
}
.edw-mgmt-panel-highlight {
  animation: edw-mgmt-panel-pulse 1.25s cubic-bezier(0.22, 1, 0.36, 1);
  border-color: rgba(22, 125, 141, 0.55) !important;
}
.edw-mgmt-row-in {
  opacity: 0;
  animation: edw-mgmt-row-in 0.32s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}
.edw-mgmt-dot-ripple {
  transform-box: fill-box;
  transform-origin: center;
  animation: edw-mgmt-dot-ripple 2.1s cubic-bezier(0.22, 1, 0.36, 1) infinite;
}
@media (prefers-reduced-motion: reduce) {
  .edw-mgmt-progress-sweep,
  .edw-mgmt-rise,
  .edw-mgmt-draw-line,
  .edw-mgmt-donut-sweep,
  .edw-mgmt-area-fade,
  .edw-mgmt-grow-x,
  .edw-mgmt-grow-y,
  .edw-mgmt-panel-highlight,
  .edw-mgmt-row-in,
  .edw-mgmt-dot-ripple {
    animation: none !important;
    opacity: 1 !important;
    transform: none !important;
    stroke-dashoffset: 0 !important;
  }
}
`;

function formatMonthLabel(monthKey: string): string {
  const [year, monthStr] = monthKey.split("-");
  const monthIdx = Number(monthStr) - 1;
  if (!year || Number.isNaN(monthIdx) || monthIdx < 0 || monthIdx > 11) {
    return monthKey;
  }
  return `${MONTH_SHORT_ID[monthIdx]} '${year.slice(2)}`;
}

function formatDate(iso: string): string {
  const value = new Date(iso);
  if (Number.isNaN(value.getTime())) return "-";
  return value.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatTimeWib(date: Date): string {
  return (
    new Intl.DateTimeFormat("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      timeZone: "Asia/Jakarta",
    }).format(date) + " WIB"
  );
}

function formatEnumLabel(value: string): string {
  return value
    .toLowerCase()
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function AnimatedNumber({
  value,
  duration = 580,
}: {
  value: number;
  duration?: number;
}) {
  const [displayValue, setDisplayValue] = useState(0);
  const prevValueRef = useRef(0);

  useEffect(() => {
    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    let rafId = 0;

    if (prefersReducedMotion) {
      rafId = requestAnimationFrame(() => {
        prevValueRef.current = value;
        setDisplayValue(value);
      });
      return () => cancelAnimationFrame(rafId);
    }

    const from = prevValueRef.current;
    const delta = value - from;
    if (delta === 0) {
      rafId = requestAnimationFrame(() => setDisplayValue(value));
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
        prevValueRef.current = value;
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [value, duration]);

  return <>{displayValue.toLocaleString("id-ID")}</>;
}

function KpiLoadingCard({
  label,
  subtitle,
  icon: Icon,
  state,
}: {
  label: string;
  subtitle: string;
  icon: typeof Files;
  state: "loading" | "queued";
}) {
  const isActive = state === "loading";

  return (
    <div
      aria-busy={isActive}
      className={`relative flex flex-col justify-between overflow-hidden rounded-2xl border bg-white p-5 transition-colors duration-300 ${
        isActive
          ? "border-[#167D8D]/40 shadow-sm"
          : "border-slate-200/70 opacity-75"
      }`}
    >
      <div className="absolute inset-x-0 top-0 h-[2px] overflow-hidden bg-slate-100">
        {isActive && (
          <div className="edw-mgmt-progress-sweep h-full w-2/5 rounded-full bg-gradient-to-r from-[#167D8D] via-[#B9E4E8] to-[#0F9E8F]" />
        )}
      </div>

      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
          {label}
        </p>
        <div
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors ${
            isActive
              ? "bg-[#B9E4E8]/35 text-[#167D8D]"
              : "bg-slate-100 text-slate-300"
          }`}
        >
          {isActive ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <Icon size={17} />
          )}
        </div>
      </div>

      <div className="mt-4">
        <div className="flex items-center gap-2">
          <span
            className={`h-6 w-14 rounded-md ${
              isActive ? "bg-slate-200/90" : "bg-slate-100"
            }`}
          />
          <span className="text-[11px] font-medium text-slate-400">
            {isActive ? "Memuat…" : "Menunggu"}
          </span>
        </div>
        <p className="mt-1.5 truncate text-[11px] text-slate-300">{subtitle}</p>
      </div>
    </div>
  );
}

function PanelLoadingCard({
  id,
  title,
  subtitle,
  className = "",
  minHeightClass = "min-h-[300px]",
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
          <div className="edw-mgmt-progress-sweep h-full w-2/5 rounded-full bg-gradient-to-r from-[#071B2B] via-[#167D8D] to-[#B9E4E8]" />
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
            <div className="edw-mgmt-progress-sweep h-full w-1/2 rounded-full bg-[#167D8D]" />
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
    <div id={id} className={`edw-mgmt-rise h-full min-w-0 ${className}`}>
      <div
        onMouseEnter={() => setHovered(true)}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHovered(false)}
        className={`group/panel relative h-full min-w-0 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm transition-all duration-300 ease-out hover:-translate-y-0.5 hover:border-[#167D8D]/30 hover:shadow-[0_16px_36px_-18px_rgba(7,27,43,0.18)] sm:p-6 ${
          highlighted ? "edw-mgmt-panel-highlight" : ""
        }`}
      >
        {/* Inner effect layer terpisah agar tooltip grafik tidak terpotong */}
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

        <div className="relative z-10 flex h-full min-w-0 flex-col">
          {children}
        </div>
      </div>
    </div>
  );
}

function ReactiveKpiCard({
  kpi,
  value,
  onAction,
}: {
  kpi: KpiDefinition;
  value: number;
  onAction: () => void;
}) {
  const Icon = kpi.icon;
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

  return (
    <div className="edw-mgmt-rise h-full">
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
        className="group relative flex h-full w-full flex-col justify-between overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-5 text-left shadow-sm hover:border-[#167D8D]/40 hover:shadow-[0_14px_30px_-14px_rgba(7,27,43,0.2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#167D8D]/40"
      >
        {/* Radial spotlight */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-opacity duration-300"
          style={{
            opacity: hovered ? 1 : 0,
            background: `radial-gradient(200px circle at ${cursor.x}px ${cursor.y}px, rgba(22, 125, 141, 0.13), transparent 70%)`,
          }}
        />

        {/* Diagonal sheen sweep */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/50 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-[320%]"
        />

        {/* Glowing 1px border */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-px rounded-2xl transition-opacity duration-300"
          style={{
            opacity: hovered ? 1 : 0,
            padding: "1px",
            background: `radial-gradient(180px circle at ${cursor.x}px ${cursor.y}px, rgba(22, 125, 141, 0.65), transparent 68%)`,
            WebkitMask:
              "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
            WebkitMaskComposite: "xor",
            maskComposite: "exclude",
          }}
        />

        <div className="relative z-10 flex items-start justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            {kpi.label}
          </p>
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-transform duration-300 group-hover:-rotate-3 group-hover:scale-110 ${kpi.accent}`}
          >
            <Icon size={18} />
          </div>
        </div>

        <div className="relative z-10 mt-3 flex items-end justify-between gap-2">
          <div>
            <p className="text-3xl font-bold tabular-nums text-[#071B2B]">
              <AnimatedNumber value={value} />
            </p>
            <p className="mt-1 text-[11px] text-slate-400">{kpi.subtitle}</p>
          </div>
          <ArrowRight
            size={15}
            className="mb-1 shrink-0 text-slate-300 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-[#167D8D]"
          />
        </div>
      </button>
    </div>
  );
}

interface DonutChartItem {
  key: string;
  label: string;
  subLabel?: string;
  total: number;
  color: string;
}

function DonutChart({
  items,
  totalLabel,
  emptyLabel,
  ariaLabel,
  animKey,
  size = 160,
  layout = "stacked",
  compact = false,
  activeKey = null,
  onSelectKey,
  controlledHoveredKey,
  onHoverChange,
  hideLegend = false,
  showEmptyRing = false,
}: {
  items: DonutChartItem[];
  totalLabel: string;
  emptyLabel: string;
  ariaLabel: string;
  animKey: number;
  size?: number;
  layout?: "stacked" | "side-by-side";
  compact?: boolean;
  activeKey?: string | null;
  onSelectKey?: (key: string | null) => void;
  controlledHoveredKey?: string | null;
  onHoverChange?: (key: string | null) => void;
  hideLegend?: boolean;
  showEmptyRing?: boolean;
}) {
  const [internalHoveredKey, setInternalHoveredKey] = useState<string | null>(
    null,
  );
  const rawMaskId = useId();
  const maskId = `edw-mgmt-donut-mask-${rawMaskId.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const hoveredKey =
    controlledHoveredKey !== undefined
      ? controlledHoveredKey
      : internalHoveredKey;

  const setHoveredKey = (key: string | null) => {
    if (onHoverChange) {
      onHoverChange(key);
    } else {
      setInternalHoveredKey(key);
    }
  };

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
        percent: Math.round(fraction * 100),
        visibleLength,
        dashOffset,
      };
    });
  }, [items, total, circumference]);

  if ((items.length === 0 || total === 0) && !showEmptyRing) {
    return (
      <div className="flex h-44 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-[#EEEEEE]/35 text-center">
        <Files size={22} className="text-slate-300" />
        <p className="mt-2 text-sm font-medium text-slate-600">{emptyLabel}</p>
      </div>
    );
  }

  const focusedKey = hoveredKey ?? activeKey ?? null;
  const focusedItem = focusedKey
    ? (items.find((item) => item.key === focusedKey) ?? null)
    : null;
  const focusedPercent =
    focusedItem && total > 0
      ? Math.round((focusedItem.total / total) * 100)
      : 0;

  const holeSize = Math.max(76, Math.round((radius - hoverStroke / 2) * 1.8));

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
              className="edw-mgmt-donut-sweep"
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
          strokeDasharray={total === 0 ? "5 5" : undefined}
        />

        {total > 0 && (
          <g transform={`rotate(-90 ${cx} ${cy})`} mask={`url(#${maskId})`}>
            {segments.map((segment) => {
              if (segment.total <= 0) return null;
              const isHighlighted = focusedKey === segment.key;
              const dimmed = focusedKey !== null && !isHighlighted;
              const isSelected = activeKey === segment.key;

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
                  className={onSelectKey ? "cursor-pointer" : undefined}
                  style={{
                    opacity: dimmed ? 0.3 : 1,
                    transition: "stroke-width 180ms ease, opacity 180ms ease",
                  }}
                  onMouseEnter={() => setHoveredKey(segment.key)}
                  onClick={() => {
                    if (onSelectKey) {
                      onSelectKey(isSelected ? null : segment.key);
                    }
                  }}
                />
              );
            })}
          </g>
        )}
      </svg>

      {/* Center Readout */}
      <div
        className="pointer-events-none absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center px-1 text-center"
        style={{ width: holeSize }}
      >
        {focusedItem ? (
          <>
            <p className="text-2xl font-bold leading-none tabular-nums text-[#071B2B]">
              {focusedItem.total.toLocaleString("id-ID")}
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
            <p className="text-2xl font-bold leading-none tabular-nums text-[#071B2B]">
              <AnimatedNumber value={total} duration={550} />
            </p>
            <p className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
              {totalLabel}
            </p>
          </>
        )}
      </div>
    </div>
  );

  if (hideLegend) {
    return ringNode;
  }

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
          const percent =
            total > 0 ? Math.round((item.total / total) * 100) : 0;
          const isHighlighted = focusedKey === item.key;
          const isSelected = activeKey === item.key;
          const dimmed = focusedKey !== null && !isHighlighted;

          const rowContent = (
            <>
              <span className="inline-flex min-w-0 items-center gap-2 text-xs">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-inset ring-black/10 transition-transform duration-200 group-hover/legend:scale-125"
                  style={{ backgroundColor: item.color }}
                />
                <span
                  className={`truncate font-medium transition-colors ${
                    isHighlighted || isSelected
                      ? "text-[#071B2B]"
                      : "text-slate-700"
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
                  {item.total.toLocaleString("id-ID")}
                </strong>{" "}
                ({percent}%)
              </span>
            </>
          );

          if (onSelectKey) {
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onSelectKey(isSelected ? null : item.key)}
                onMouseEnter={() => setHoveredKey(item.key)}
                onFocus={() => setHoveredKey(item.key)}
                onBlur={() => setHoveredKey(null)}
                style={{ opacity: dimmed ? 0.45 : 1 }}
                className={`group/legend flex w-full items-center justify-between gap-2 rounded-xl text-left transition-all duration-150 ${
                  compact ? "px-2 py-1" : "px-2.5 py-1.5"
                } ${
                  isSelected
                    ? "bg-[#B9E4E8]/35 ring-1 ring-[#167D8D]/40"
                    : "hover:translate-x-0.5 hover:bg-[#EEEEEE]/60"
                }`}
              >
                {rowContent}
              </button>
            );
          }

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
              {rowContent}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TrendLineChart({
  data,
  animKey,
  unitLabel,
  ariaLabel,
  gradientId,
  emptyTitle,
  emptyDescription,
  lineColor = "#167D8D",
}: {
  data: ManagementReportTrendItem[];
  animKey: number;
  unitLabel: string;
  ariaLabel: string;
  gradientId: string;
  emptyTitle: string;
  emptyDescription: string;
  lineColor?: string;
}) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const stats = useMemo(() => {
    const total = data.reduce((sum, item) => sum + item.total, 0);
    const avg = data.length > 0 ? total / data.length : 0;
    const peak = data.reduce(
      (best, item) => (item.total > best.total ? item : best),
      data[0] ?? { month: "-", total: 0 },
    );
    return { total, avg, peak };
  }, [data]);

  const maxVal = useMemo(
    () => Math.max(1, ...data.map((item) => item.total)),
    [data],
  );
  const hasAnyData = data.some((item) => item.total > 0);

  if (!hasAnyData) {
    return (
      <div className="flex h-56 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-[#EEEEEE]/35 text-center">
        <FileText size={24} className="text-slate-300" />
        <p className="mt-2 text-sm font-medium text-slate-600">{emptyTitle}</p>
        <p className="mt-0.5 text-xs text-slate-400">{emptyDescription}</p>
      </div>
    );
  }

  const width = 640;
  const height = 220;
  const padLeft = 40;
  const padRight = 18;
  const padTop = 24;
  const padBottom = 34;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;
  const stepX = data.length > 1 ? chartW / (data.length - 1) : chartW;

  const points = data.map((item, idx) => {
    const x = padLeft + idx * stepX;
    const y = padTop + chartH - (item.total / maxVal) * chartH;
    return { x, y, ...item };
  });

  const linePath = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ");
  const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(padTop + chartH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padTop + chartH).toFixed(1)} Z`;
  const ticks = Array.from(new Set([0, Math.ceil(maxVal / 2), maxVal]));

  const activePoint = hoverIndex !== null ? points[hoverIndex] : null;
  const prevTotal =
    hoverIndex !== null && hoverIndex > 0 ? points[hoverIndex - 1].total : null;
  const delta =
    activePoint && prevTotal !== null ? activePoint.total - prevTotal : null;

  const handleMouseMove = (event: ReactMouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || points.length === 0) return;

    const svgX = ((event.clientX - rect.left) / rect.width) * width;
    let nearestIndex = 0;
    let minDistance = Math.abs(points[0].x - svgX);

    for (let i = 1; i < points.length; i += 1) {
      const distance = Math.abs(points[i].x - svgX);
      if (distance < minDistance) {
        minDistance = distance;
        nearestIndex = i;
      }
    }

    setHoverIndex((prev) => (prev === nearestIndex ? prev : nearestIndex));
  };

  const percentX = activePoint ? (activePoint.x / width) * 100 : 50;
  const percentY = activePoint ? (activePoint.y / height) * 100 : 50;
  const tooltipAlignClass =
    percentX < 18
      ? "left-0 translate-x-0"
      : percentX > 82
        ? "right-0 translate-x-0"
        : "-translate-x-1/2";

  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-lg bg-[#EEEEEE] px-2.5 py-1 text-slate-600 transition-colors hover:bg-slate-200/80">
          Total:{" "}
          <strong className="tabular-nums text-[#071B2B]">
            <AnimatedNumber value={stats.total} duration={550} />
          </strong>
        </span>
        <span className="rounded-lg bg-[#EEEEEE] px-2.5 py-1 text-slate-600 transition-colors hover:bg-slate-200/80">
          Rata-rata:{" "}
          <strong className="tabular-nums text-[#071B2B]">
            {stats.avg.toFixed(1)}
          </strong>
          /bln
        </span>
        <span className="rounded-lg bg-[#B9E4E8]/40 px-2.5 py-1 text-[#071B2B] transition-colors hover:bg-[#B9E4E8]/60">
          Puncak:{" "}
          <strong className="tabular-nums">
            {formatMonthLabel(stats.peak.month)} ({stats.peak.total})
          </strong>
        </span>
      </div>

      <div className="flex flex-1 items-center">
        <div
          className="relative w-full select-none"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIndex(null)}
        >
          <svg
            key={animKey}
            viewBox={`0 0 ${width} ${height}`}
            className="h-56 w-full"
            role="img"
            aria-label={ariaLabel}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={lineColor} stopOpacity="0.28" />
                <stop offset="100%" stopColor="#B9E4E8" stopOpacity="0.03" />
              </linearGradient>
            </defs>

            {ticks.map((tick) => {
              const y = padTop + chartH - (tick / maxVal) * chartH;
              return (
                <g key={tick}>
                  <line
                    x1={padLeft}
                    y1={y}
                    x2={width - padRight}
                    y2={y}
                    stroke="#EEEEEE"
                    strokeWidth="1"
                  />
                  <text
                    x={padLeft - 8}
                    y={y + 4}
                    textAnchor="end"
                    className="fill-slate-400 text-[10px]"
                  >
                    {tick}
                  </text>
                </g>
              );
            })}

            <path
              d={areaPath}
              fill={`url(#${gradientId})`}
              className="edw-mgmt-area-fade"
            />

            {activePoint && (
              <line
                x1={activePoint.x}
                y1={padTop}
                x2={activePoint.x}
                y2={padTop + chartH}
                stroke={lineColor}
                strokeWidth="1"
                strokeDasharray="3 3"
                opacity="0.7"
              />
            )}

            <path
              d={linePath}
              pathLength={1}
              fill="none"
              stroke={lineColor}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="edw-mgmt-draw-line"
            />

            {points.map((point, idx) => {
              const isHovered = hoverIndex === idx;
              const isLatest = idx === points.length - 1;
              return (
                <g key={point.month}>
                  {isLatest && (
                    <circle
                      cx={point.x}
                      cy={point.y}
                      r={5}
                      fill={lineColor}
                      className="edw-mgmt-dot-ripple"
                    />
                  )}
                  {isHovered && (
                    <circle
                      cx={point.x}
                      cy={point.y}
                      r={10}
                      fill={lineColor}
                      opacity="0.16"
                    />
                  )}
                  <circle
                    cx={point.x}
                    cy={point.y}
                    r={isHovered ? 5.5 : 3.5}
                    fill={isHovered ? "#071B2B" : "#FFFFFF"}
                    stroke={lineColor}
                    strokeWidth="2.5"
                    style={{ transition: "r 150ms ease, fill 150ms ease" }}
                  />
                  {point.total > 0 && (
                    <text
                      x={point.x}
                      y={point.y - 10}
                      textAnchor="middle"
                      className={`text-[10px] font-semibold transition-colors ${
                        isHovered ? "fill-[#071B2B]" : "fill-slate-500"
                      }`}
                    >
                      {point.total}
                    </text>
                  )}
                  {(idx % 2 === 0 || isLatest) && (
                    <text
                      x={point.x}
                      y={height - 10}
                      textAnchor="middle"
                      className={`text-[10px] transition-colors ${
                        isHovered
                          ? "fill-[#071B2B] font-semibold"
                          : "fill-slate-400"
                      }`}
                    >
                      {formatMonthLabel(point.month)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          {activePoint && (
            <div
              className={`pointer-events-none absolute z-20 whitespace-nowrap rounded-xl border border-white/10 bg-[#071B2B] px-3 py-2 text-xs text-white shadow-lg transition-[left,top] duration-75 ${tooltipAlignClass}`}
              style={{
                left:
                  percentX >= 18 && percentX <= 82 ? `${percentX}%` : undefined,
                top:
                  percentY < 35
                    ? "calc(35% + 12px)"
                    : `calc(${percentY}% - 58px)`,
              }}
            >
              <div className="flex items-center gap-2">
                <span className="font-semibold">
                  {formatMonthLabel(activePoint.month)}
                </span>
                <span className="tabular-nums text-[#B9E4E8]">
                  {activePoint.total.toLocaleString("id-ID")} {unitLabel}
                </span>
              </div>
              {delta !== null && (
                <p
                  className={`mt-0.5 text-[10px] ${
                    delta > 0
                      ? "text-emerald-300"
                      : delta < 0
                        ? "text-rose-300"
                        : "text-slate-300"
                  }`}
                >
                  {delta > 0
                    ? `+${delta} dari bulan lalu`
                    : delta < 0
                      ? `${delta} dari bulan lalu`
                      : "Sama dengan bulan lalu"}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function MonthlyGroupedBarChart({
  labels,
  series,
  animKey,
  ariaLabel,
  emptyLabel = "Belum ada aktivitas 12 bulan terakhir",
}: {
  labels: string[];
  series: Array<{ name: string; color: string; values: number[] }>;
  animKey: number;
  ariaLabel: string;
  emptyLabel?: string;
}) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [hiddenSeries, setHiddenSeries] = useState<string[]>([]);

  const visibleSeries = series.filter(
    (item) => !hiddenSeries.includes(item.name),
  );
  const maxVal = Math.max(1, ...visibleSeries.flatMap((s) => s.values));
  const hasAnyData = series.some((s) => s.values.some((v) => v > 0));

  const toggleSeries = (name: string) => {
    setHiddenSeries((prev) => {
      if (prev.includes(name)) return prev.filter((item) => item !== name);
      if (prev.length >= series.length - 1) return prev;
      return [...prev, name];
    });
  };

  if (!hasAnyData) {
    return (
      <div className="flex h-52 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-[#EEEEEE]/35 text-center">
        <FileClock size={22} className="text-slate-300" />
        <p className="mt-2 text-sm font-medium text-slate-600">{emptyLabel}</p>
      </div>
    );
  }

  const handleMouseMove = (event: ReactMouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || labels.length === 0) return;

    const ratio = (event.clientX - rect.left) / rect.width;
    const rawIdx = Math.floor(ratio * labels.length);
    const index = Math.min(Math.max(rawIdx, 0), labels.length - 1);
    setHoverIndex((prev) => (prev === index ? prev : index));
  };

  const percentX =
    hoverIndex !== null && labels.length > 0
      ? ((hoverIndex + 0.5) / labels.length) * 100
      : 50;
  const tooltipAlignClass =
    percentX < 22
      ? "left-0 translate-x-0"
      : percentX > 78
        ? "right-0 translate-x-0"
        : "-translate-x-1/2";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {series.map((item) => {
          const isHidden = hiddenSeries.includes(item.name);
          return (
            <button
              key={item.name}
              type="button"
              onClick={() => toggleSeries(item.name)}
              aria-pressed={!isHidden}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 transition-all duration-200 active:scale-95 ${
                isHidden
                  ? "border-slate-200 bg-slate-50 text-slate-400 line-through opacity-75"
                  : "border-slate-200 bg-white text-slate-700 hover:border-[#167D8D]/50 hover:shadow-sm"
              }`}
            >
              <span
                className="h-2.5 w-2.5 rounded-sm transition-colors"
                style={{
                  backgroundColor: isHidden ? "#cbd5e1" : item.color,
                }}
              />
              {item.name}
            </button>
          );
        })}
      </div>

      <div
        className="relative select-none"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIndex(null)}
      >
        <div
          key={animKey}
          className="flex h-44 items-end gap-1.5 border-b border-slate-200 pb-1 pt-4"
          role="img"
          aria-label={ariaLabel}
        >
          {labels.map((label, idx) => {
            const isHovered = hoverIndex === idx;
            return (
              <div
                key={label}
                className={`flex h-full flex-1 flex-col items-center justify-end gap-1 rounded-t-md transition-colors duration-150 ${
                  isHovered ? "bg-[#B9E4E8]/30" : ""
                }`}
              >
                <div className="flex h-full w-full items-end justify-center gap-0.5">
                  {visibleSeries.map((item, sIdx) => {
                    const value = item.values[idx] ?? 0;
                    const heightPct = (value / maxVal) * 100;
                    return (
                      <div
                        key={item.name}
                        className="edw-mgmt-grow-y w-full max-w-[12px] rounded-t transition-[height,opacity] duration-300 ease-out"
                        style={{
                          height: `${value > 0 ? Math.max(heightPct, 6) : 0}%`,
                          backgroundColor: item.color,
                          opacity: hoverIndex === null || isHovered ? 1 : 0.4,
                          animationDelay: `${idx * 20 + sIdx * 26}ms`,
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {hoverIndex !== null && (
          <div
            className={`pointer-events-none absolute -top-3 z-20 whitespace-nowrap rounded-xl border border-white/10 bg-[#071B2B] px-3 py-2 text-[11px] text-white shadow-lg transition-[left] duration-75 ${tooltipAlignClass}`}
            style={{
              left:
                percentX >= 22 && percentX <= 78 ? `${percentX}%` : undefined,
            }}
          >
            <p className="font-semibold text-white">
              {formatMonthLabel(labels[hoverIndex])}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[#B9E4E8]">
              {visibleSeries.map((item) => (
                <span
                  key={item.name}
                  className="inline-flex items-center gap-1"
                >
                  <span
                    className="h-2 w-2 rounded-sm"
                    style={{ backgroundColor: item.color }}
                  />
                  {item.name}:{" "}
                  <strong className="tabular-nums text-white">
                    {item.values[hoverIndex]}
                  </strong>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-12 gap-1 text-center text-[10px] text-slate-400">
        {labels.map((label, idx) => (
          <span
            key={label}
            className={`truncate transition-colors ${
              hoverIndex === idx ? "font-semibold text-[#071B2B]" : ""
            }`}
          >
            {idx % 2 === 0 || idx === labels.length - 1
              ? formatMonthLabel(label).split(" ")[0]
              : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

function HorizontalBarDistribution({
  items,
  unitLabel,
  emptyLabel,
  animKey,
  activeKey,
  onSelectKey,
}: {
  items: Array<{
    key: string;
    label: string;
    subLabel?: string;
    total: number;
    color: string;
  }>;
  unitLabel: string;
  emptyLabel: string;
  animKey: number;
  activeKey?: string | null;
  onSelectKey?: (key: string | null) => void;
}) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const total = items.reduce((sum, item) => sum + item.total, 0);

  if (items.length === 0 || total === 0) {
    return (
      <div className="flex h-40 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-[#EEEEEE]/35 text-center">
        <Files size={22} className="text-slate-300" />
        <p className="mt-2 text-sm font-medium text-slate-600">{emptyLabel}</p>
      </div>
    );
  }

  return (
    <div
      key={animKey}
      className="space-y-2.5"
      onMouseLeave={() => setHoverIndex(null)}
    >
      {items.map((item, idx) => {
        const percent = total > 0 ? Math.round((item.total / total) * 100) : 0;
        const isHovered = hoverIndex === idx;
        const isSelected = activeKey === item.key;
        const dimmed =
          (activeKey !== null && activeKey !== undefined && !isSelected) ||
          ((activeKey === null || activeKey === undefined) &&
            hoverIndex !== null &&
            !isHovered);

        const content = (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span
                className={`inline-flex min-w-0 items-center gap-1.5 font-medium transition-colors ${
                  isHovered || isSelected ? "text-[#071B2B]" : "text-slate-700"
                }`}
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full transition-transform duration-200 group-hover/bar:scale-125"
                  style={{ backgroundColor: item.color }}
                />
                <span className="truncate">{item.label}</span>
                {item.subLabel && (
                  <span className="shrink-0 text-[10px] font-semibold uppercase text-slate-400">
                    {item.subLabel}
                  </span>
                )}
              </span>
              <span className="shrink-0 tabular-nums text-slate-500">
                <strong className="text-[#071B2B]">
                  {item.total.toLocaleString("id-ID")}
                </strong>{" "}
                ({percent}%)
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#EEEEEE]">
              <div
                className="edw-mgmt-grow-x h-full rounded-full transition-opacity duration-200"
                style={{
                  width: `${item.total > 0 ? Math.max(percent, 2) : 0}%`,
                  backgroundColor: item.color,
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
                <span className="font-semibold">{item.label}</span>
                <span className="ml-2 tabular-nums text-[#B9E4E8]">
                  {item.total.toLocaleString("id-ID")} {unitLabel} ({percent}%)
                </span>
              </div>
            )}
          </>
        );

        if (onSelectKey) {
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelectKey(isSelected ? null : item.key)}
              onMouseEnter={() => setHoverIndex(idx)}
              onFocus={() => setHoverIndex(idx)}
              onBlur={() => setHoverIndex(null)}
              aria-pressed={isSelected}
              className={`group/bar relative w-full space-y-1.5 rounded-xl px-2.5 py-1.5 text-left transition-all duration-200 ${
                isSelected
                  ? "bg-[#B9E4E8]/35 ring-1 ring-[#167D8D]/40"
                  : "hover:translate-x-0.5 hover:bg-[#EEEEEE]/50"
              }`}
            >
              {content}
            </button>
          );
        }

        return (
          <div
            key={item.key}
            tabIndex={0}
            onMouseEnter={() => setHoverIndex(idx)}
            onFocus={() => setHoverIndex(idx)}
            onBlur={() => setHoverIndex(null)}
            className="group/bar relative space-y-1.5 rounded-xl px-2.5 py-1.5 transition-all duration-200 hover:translate-x-0.5 hover:bg-[#EEEEEE]/50 focus:outline-none focus:ring-2 focus:ring-[#167D8D]/30"
          >
            {content}
          </div>
        );
      })}
    </div>
  );
}

function StatusDistributionChart({
  data,
  animKey,
  activeStatus,
  onSelectStatus,
}: {
  data: ManagementReportStatusBucket[];
  animKey: number;
  activeStatus: string | null;
  onSelectStatus: (status: string | null) => void;
}) {
  const items = data.map((item) => ({
    key: item.status,
    label: formatEnumLabel(item.status),
    total: item.total,
    color: STATUS_BAR_COLORS[item.status] ?? "#167D8D",
  }));

  return (
    <div className="flex flex-1 flex-col justify-center gap-2.5">
      <DonutChart
        items={items}
        totalLabel="dokumen"
        emptyLabel="Belum ada data status dokumen"
        ariaLabel="Donut chart distribusi status dokumen"
        animKey={animKey}
        size={156}
        layout="side-by-side"
        compact
        activeKey={activeStatus}
        onSelectKey={onSelectStatus}
      />
      <p className="text-[11px] text-slate-400">
        Klik segmen atau status untuk memfilter tabel Recent Documents.
      </p>
    </div>
  );
}

function ClassificationDistributionChart({
  data,
  animKey,
}: {
  data: ManagementReportClassificationBucket[];
  animKey: number;
}) {
  const items = data.map((item) => ({
    key: item.classification,
    label: formatEnumLabel(item.classification),
    total: item.total,
    color: CLASSIFICATION_BAR_COLORS[item.classification] ?? "#167D8D",
  }));

  return (
    <div className="flex flex-1 flex-col justify-center">
      <DonutChart
        items={items}
        totalLabel="dokumen"
        emptyLabel="Belum ada data klasifikasi dokumen"
        ariaLabel="Donut chart distribusi klasifikasi keamanan dokumen"
        animKey={animKey}
        size={156}
        layout="stacked"
        compact
      />
    </div>
  );
}

function WorkspaceDistributionChart({
  data,
  animKey,
}: {
  data: ManagementReportWorkspaceBucket[];
  animKey: number;
}) {
  const items = data.map((item) => ({
    key: item.workspaceType,
    label: formatEnumLabel(item.workspaceType),
    total: item.total,
    color: WORKSPACE_BAR_COLORS[item.workspaceType] ?? "#167D8D",
  }));

  return (
    <div className="flex flex-1 flex-col justify-center">
      <DonutChart
        items={items}
        totalLabel="dokumen"
        emptyLabel="Belum ada data workspace dokumen"
        ariaLabel="Donut chart distribusi workspace dokumen"
        animKey={animKey}
        size={156}
        layout="stacked"
        compact
      />
    </div>
  );
}

function ManagementReviewOverview({
  breakdown,
  total,
  animKey,
}: {
  breakdown: Array<{ status: string; total: number }>;
  total: number;
  animKey: number;
}) {
  const [hoveredStatus, setHoveredStatus] = useState<string | null>(null);

  const donutItems = useMemo(
    () =>
      breakdown.map((item) => {
        const meta = MANAGEMENT_REVIEW_META[item.status] ?? {
          label: formatEnumLabel(item.status),
          color: "#167D8D",
        };
        return {
          key: item.status,
          label: meta.label,
          total: item.total,
          color: meta.color,
        };
      }),
    [breakdown],
  );

  return (
    <div
      className="grid gap-6 lg:grid-cols-[200px_1fr] lg:items-center"
      onMouseLeave={() => setHoveredStatus(null)}
    >
      <div className="flex justify-center">
        <DonutChart
          items={donutItems}
          totalLabel="record"
          emptyLabel="Belum ada record review"
          ariaLabel="Donut chart ringkasan status management review"
          animKey={animKey}
          size={184}
          hideLegend
          showEmptyRing
          controlledHoveredKey={hoveredStatus}
          onHoverChange={setHoveredStatus}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {breakdown.map((item, idx) => {
          const meta = MANAGEMENT_REVIEW_META[item.status] ?? {
            label: formatEnumLabel(item.status),
            color: "#167D8D",
            badgeClass: "bg-slate-100 text-slate-700",
            description: "",
          };
          const pct = total > 0 ? Math.round((item.total / total) * 100) : 0;
          const isHovered = hoveredStatus === item.status;
          const dimmed = hoveredStatus !== null && !isHovered;

          return (
            <div
              key={item.status}
              tabIndex={0}
              onMouseEnter={() => setHoveredStatus(item.status)}
              onFocus={() => setHoveredStatus(item.status)}
              onBlur={() => setHoveredStatus(null)}
              style={{
                animationDelay: `${idx * 45}ms`,
                opacity: dimmed ? 0.55 : 1,
                borderColor: isHovered ? meta.color : undefined,
              }}
              className="edw-mgmt-rise rounded-xl border border-slate-200/80 bg-[#EEEEEE]/20 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:bg-white hover:shadow-sm focus:outline-none focus:ring-2 focus:ring-[#167D8D]/30"
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                >
                  {meta.label}
                </span>
                <span className="text-xs font-semibold tabular-nums text-slate-500">
                  {pct}%
                </span>
              </div>
              <p className="mt-3 text-2xl font-bold tabular-nums text-[#071B2B]">
                <AnimatedNumber value={item.total} duration={500} />
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                {meta.description}
              </p>
              <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[#EEEEEE]">
                <div
                  className="edw-mgmt-grow-x h-full rounded-full"
                  style={{
                    width: `${item.total > 0 ? Math.max(pct, 3) : 0}%`,
                    backgroundColor: meta.color,
                    animationDelay: `${120 + idx * 55}ms`,
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DepartmentDistributionChart({
  data,
  animKey,
}: {
  data: ManagementReportDepartmentBucket[];
  animKey: number;
}) {
  const sorted = useMemo(
    () => [...data].sort((a, b) => b.total - a.total),
    [data],
  );
  const items = sorted.map((dept, idx) => ({
    key: dept.departmentId,
    label: dept.name,
    subLabel: dept.code,
    total: dept.total,
    color: idx % 3 === 0 ? "#167D8D" : idx % 3 === 1 ? "#071B2B" : "#56B0BE",
  }));

  return (
    <div className="max-h-72 overflow-y-auto pr-1">
      <HorizontalBarDistribution
        items={items}
        unitLabel="dokumen"
        emptyLabel="Belum ada dokumen yang terhubung ke departemen"
        animKey={animKey}
      />
    </div>
  );
}

function ApprovalActivityChart({
  data,
  animKey,
}: {
  data: ManagementReportApprovalMonthlyItem[];
  animKey: number;
}) {
  return (
    <MonthlyGroupedBarChart
      animKey={animKey}
      labels={data.map((item) => item.month)}
      ariaLabel="Grafik aktivitas approval bulanan 12 bulan terakhir"
      series={[
        {
          name: "Submitted",
          color: "#B9E4E8",
          values: data.map((item) => item.submitted),
        },
        {
          name: "Approved",
          color: "#167D8D",
          values: data.map((item) => item.approved),
        },
        {
          name: "Returned",
          color: "#56B0BE",
          values: data.map((item) => item.returned),
        },
        {
          name: "Rejected/Cancelled",
          color: "#071B2B",
          values: data.map((item) => item.rejected + item.cancelled),
        },
      ]}
    />
  );
}

function SignatureActivityChart({
  data,
  animKey,
}: {
  data: ManagementReportSignatureMonthlyItem[];
  animKey: number;
}) {
  return (
    <MonthlyGroupedBarChart
      animKey={animKey}
      labels={data.map((item) => item.month)}
      ariaLabel="Grafik aktivitas signature bulanan 12 bulan terakhir"
      series={[
        {
          name: "Submitted",
          color: "#B9E4E8",
          values: data.map((item) => item.submitted),
        },
        {
          name: "Completed",
          color: "#167D8D",
          values: data.map((item) => item.completed),
        },
        {
          name: "Cancelled",
          color: "#071B2B",
          values: data.map((item) => item.cancelled),
        },
      ]}
    />
  );
}

export default function ManagementDashboard({
  onNavigate,
  allowedMenus,
}: ManagementDashboardProps) {
  const [report, setReport] = useState<ManagementReportResponse | null>(null);
  const [insights, setInsights] =
    useState<OrganizationalInsightsSummary | null>(null);
  const [insightsError, setInsightsError] = useState("");
  const [insightsLoading, setInsightsLoading] = useState(true);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [animKey, setAnimKey] = useState(0);
  const [revealStep, setRevealStep] = useState(0);
  const [showProgress, setShowProgress] = useState(true);
  const [selectedStatusFilter, setSelectedStatusFilter] = useState<
    string | null
  >(null);
  const [docSearch, setDocSearch] = useState("");
  const [highlightedPanel, setHighlightedPanel] = useState<string | null>(null);

  const requestIdRef = useRef(0);
  const insightsRequestIdRef = useRef(0);
  const hasReportRef = useRef(false);
  const highlightTimerRef = useRef<number | null>(null);

  const canNavigateTo = useCallback(
    (menu?: string): boolean => {
      if (!menu || !onNavigate) return false;
      if (!allowedMenus) return false;
      return allowedMenus.includes(menu);
    },
    [allowedMenus, onNavigate],
  );

  const loadInsightsOnly = useCallback(async () => {
    const reqId = ++insightsRequestIdRef.current;
    setInsightsLoading(true);
    setInsightsError("");
    try {
      const data =
        await ManagementDashboardService.getOrganizationalInsightsSummary();
      if (reqId !== insightsRequestIdRef.current) return;
      setInsights(data);
    } catch (err) {
      if (reqId !== insightsRequestIdRef.current) return;
      setInsightsError(
        err instanceof Error
          ? err.message
          : "Gagal memuat ringkasan Organizational Insights.",
      );
    } finally {
      if (reqId === insightsRequestIdRef.current) {
        setInsightsLoading(false);
      }
    }
  }, []);

  const refreshAll = useCallback(async () => {
    const reqId = ++requestIdRef.current;
    const insReqId = ++insightsRequestIdRef.current;
    const isRefresh = hasReportRef.current;

    setError("");
    setShowProgress(true);
    setRevealStep(0);
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setInsightsError("");
    setInsightsLoading(true);

    const [reportResult, insightsResult] = await Promise.allSettled([
      ManagementDashboardService.getReport(),
      ManagementDashboardService.getOrganizationalInsightsSummary(),
    ]);

    if (reqId === requestIdRef.current) {
      if (reportResult.status === "fulfilled") {
        hasReportRef.current = true;
        setReport(reportResult.value);
        setLastUpdated(new Date());
        setAnimKey((prev) => prev + 1);
      } else {
        setError(
          reportResult.reason instanceof Error
            ? reportResult.reason.message
            : "Gagal memuat data management dashboard.",
        );

        // Jika refresh gagal dan data lama masih ada, tampilkan kembali panel lama
        if (isRefresh) {
          setRevealStep(TOTAL_REVEAL_STEPS);
          setShowProgress(false);
        }
      }

      setLoading(false);
      setRefreshing(false);
    }

    if (insReqId === insightsRequestIdRef.current) {
      if (insightsResult.status === "fulfilled") {
        setInsights(insightsResult.value);
      } else {
        setInsightsError(
          insightsResult.reason instanceof Error
            ? insightsResult.reason.message
            : "Gagal memuat ringkasan Organizational Insights.",
        );
      }

      setInsightsLoading(false);
    }
  }, []);

  useEffect(() => {
    const reqId = ++requestIdRef.current;
    const insReqId = ++insightsRequestIdRef.current;

    Promise.allSettled([
      ManagementDashboardService.getReport(),
      ManagementDashboardService.getOrganizationalInsightsSummary(),
    ]).then(([reportResult, insightsResult]) => {
      if (reqId === requestIdRef.current) {
        if (reportResult.status === "fulfilled") {
          hasReportRef.current = true;
          setError("");
          setReport(reportResult.value);
          setLastUpdated(new Date());
          setAnimKey((prev) => prev + 1);
        } else {
          setError(
            reportResult.reason instanceof Error
              ? reportResult.reason.message
              : "Gagal memuat data management dashboard.",
          );
        }

        setLoading(false);
      }

      if (insReqId === insightsRequestIdRef.current) {
        if (insightsResult.status === "fulfilled") {
          setInsightsError("");
          setInsights(insightsResult.value);
        } else {
          setInsightsError(
            insightsResult.reason instanceof Error
              ? insightsResult.reason.message
              : "Gagal memuat ringkasan Organizational Insights.",
          );
        }

        setInsightsLoading(false);
      }
    });
  }, []);

  // Progressive panel-by-panel reveal setelah data utama diterima
  useEffect(() => {
    if (!report || loading || refreshing) return;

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
      // KPI cards cepat beruntun (60ms), lalu tiap panel besar (120ms)
      const stepDelay = revealStep < KPI_DEFINITIONS.length ? 60 : 120;
      const timer = window.setTimeout(() => {
        setRevealStep((prev) => Math.min(prev + 1, TOTAL_REVEAL_STEPS));
      }, stepDelay);

      return () => window.clearTimeout(timer);
    }

    const hideTimer = window.setTimeout(() => {
      setShowProgress(false);
    }, 950);

    return () => window.clearTimeout(hideTimer);
  }, [report, loading, refreshing, revealStep]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const scrollToSection = (id?: string) => {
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
  };

  const recentDocumentsLimited = useMemo(
    () => (report ? report.documents.recentDocuments.slice(0, 10) : []),
    [report],
  );

  const filteredDocuments = useMemo(() => {
    const query = docSearch.trim().toLowerCase();
    return recentDocumentsLimited.filter((doc) => {
      if (selectedStatusFilter && doc.status !== selectedStatusFilter) {
        return false;
      }
      if (!query) return true;
      return (
        doc.title.toLowerCase().includes(query) ||
        doc.documentNumber.toLowerCase().includes(query) ||
        (doc.department?.name ?? "").toLowerCase().includes(query) ||
        (doc.documentType?.name ?? "").toLowerCase().includes(query) ||
        (doc.owner?.fullName ?? "").toLowerCase().includes(query) ||
        doc.classification.toLowerCase().includes(query)
      );
    });
  }, [recentDocumentsLimited, docSearch, selectedStatusFilter]);

  const approvalSummary = useMemo(() => {
    if (!report) return { approved: 0, inProgress: 0 };
    const map = new Map(
      report.approvals.byStatus.map((item) => [item.status, item.total]),
    );
    return {
      approved: map.get("APPROVED") ?? 0,
      inProgress: map.get("IN_PROGRESS") ?? 0,
    };
  }, [report]);

  const signatureSummary = useMemo(() => {
    if (!report) return { submitted: 0, completed: 0 };
    return report.signatures.monthly.reduce(
      (acc, item) => ({
        submitted: acc.submitted + item.submitted,
        completed: acc.completed + item.completed,
      }),
      { submitted: 0, completed: 0 },
    );
  }, [report]);

  const managementReviewBreakdown = useMemo(() => {
    if (!report) return [];
    const map = new Map(
      report.signatures.managementReview.map((item) => [
        item.status,
        item.total,
      ]),
    );
    return MANAGEMENT_REVIEW_ORDER.map((status) => ({
      status,
      total: map.get(status) ?? 0,
    }));
  }, [report]);

  const totalManagementReview = useMemo(
    () => managementReviewBreakdown.reduce((sum, item) => sum + item.total, 0),
    [managementReviewBreakdown],
  );

  const handleStatusSelect = (status: string | null) => {
    setSelectedStatusFilter(status);
    if (status) {
      scrollToSection("mgmt-recent-documents-section");
    }
  };

  // Error penuh hanya saat load awal gagal & belum ada data sama sekali
  if (!loading && !refreshing && !report && error) {
    return (
      <>
        <style>{DASHBOARD_KEYFRAMES}</style>
        <div className="edw-mgmt-rise mx-auto max-w-2xl rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
            <AlertCircle size={24} />
          </div>
          <h2 className="mt-4 text-lg font-bold text-[#071B2B]">
            Management Dashboard Tidak Dapat Dimuat
          </h2>
          <p className="mt-2 text-sm text-slate-500">{error}</p>
          <button
            type="button"
            onClick={() => void refreshAll()}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#167D8D] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0f6471]"
          >
            <RefreshCw size={16} />
            Coba Lagi
          </button>
        </div>
      </>
    );
  }

  const isFetching = loading || refreshing || !report;
  const isPanelReady = (step: number) =>
    Boolean(report) && !loading && !refreshing && revealStep >= step;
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

  return (
    <div className="mx-auto max-w-7xl space-y-6">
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
                  Executive Workspace
                </span>
                {lastUpdated && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    <Clock size={12} />
                    Update: {formatTimeWib(lastUpdated)}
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
                Management Dashboard
              </h1>
              <p className="mt-0.5 text-xs text-slate-500 sm:text-sm">
                {report
                  ? "Visibilitas eksekutif dokumen, approval, signature, dan ringkasan organisasi (12 bulan terakhir, WIB / Asia/Jakarta)"
                  : "Menyiapkan visibilitas eksekutif dokumen, approval, signature, dan ringkasan organisasi (WIB / Asia/Jakarta)"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void refreshAll()}
            disabled={isFetching}
            className="group inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-[#071B2B] transition hover:border-[#167D8D]/40 hover:bg-slate-50 active:scale-[0.98] disabled:opacity-60"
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
          aria-label="Progres pemuatan panel dashboard"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progressPercent}
          className={`absolute inset-x-0 bottom-0 h-[3px] overflow-hidden bg-slate-100 transition-opacity duration-500 ${
            showProgress ? "opacity-100" : "opacity-0"
          }`}
        >
          {isFetching ? (
            <div className="edw-mgmt-progress-sweep h-full w-1/3 rounded-full bg-gradient-to-r from-[#071B2B] via-[#167D8D] to-[#B9E4E8]" />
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

      {/* Inline error when refresh fails */}
      {error && report && (
        <div
          role="alert"
          className="edw-mgmt-rise flex flex-col gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-center gap-2">
            <AlertCircle size={16} className="shrink-0" />
            <span>Gagal memperbarui data: {error}</span>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void refreshAll()}
              className="text-xs font-semibold hover:underline"
            >
              Coba lagi
            </button>
            <button
              type="button"
              aria-label="Tutup pesan error"
              onClick={() => setError("")}
              className="text-rose-500 hover:text-rose-700"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      )}

      {/* 1. Executive Overview (Step 1..6) */}
      <section aria-label="Executive Overview" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold uppercase tracking-wider text-[#071B2B]">
            Executive Overview
          </h2>
          <span className="text-xs text-slate-400">
            Klik kartu untuk membuka modul atau bagian terkait
          </span>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {KPI_DEFINITIONS.map((kpi, idx) => {
            const step = REVEAL_STEPS.KPI_START + idx;
            if (!isPanelReady(step) || !report) {
              return (
                <KpiLoadingCard
                  key={kpi.key}
                  label={kpi.label}
                  subtitle={kpi.subtitle}
                  icon={kpi.icon}
                  state={getLoadingState(step)}
                />
              );
            }

            const navigable = canNavigateTo(kpi.targetMenu);

            return (
              <ReactiveKpiCard
                key={`${kpi.key}-${animKey}`}
                kpi={kpi}
                value={report.overview[kpi.key]}
                onAction={() => {
                  if (navigable && kpi.targetMenu && onNavigate) {
                    onNavigate(kpi.targetMenu);
                  } else {
                    scrollToSection(kpi.scrollTargetId);
                  }
                }}
              />
            );
          })}
        </div>
      </section>

      {/* 2. Pending Tasks (Personal) (Step 7) */}
      <section aria-label="Pending Tasks">
        {isPanelReady(REVEAL_STEPS.PENDING_TASKS) && report ? (
          <InteractivePanel id="mgmt-pending-tasks-section">
            <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-bold text-[#071B2B]">
                  Pending Tasks
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Daftar tugas personal Anda yang memerlukan tindak lanjut
                </p>
              </div>
              <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[#071B2B] px-3 py-1 text-xs font-semibold text-white">
                Total Personal Tasks:
                <span className="tabular-nums text-[#B9E4E8]">
                  <AnimatedNumber
                    value={report.pendingTasks.total}
                    duration={500}
                  />
                </span>
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              {PENDING_TASK_ITEMS.map((item, idx) => {
                const Icon = item.icon;
                const count = report.pendingTasks[item.key];
                const navigable = canNavigateTo(item.targetMenu);

                return (
                  <div
                    key={item.key}
                    style={{ animationDelay: `${idx * 45}ms` }}
                    className="edw-mgmt-rise h-full"
                  >
                    <button
                      type="button"
                      disabled={!navigable}
                      onClick={() => {
                        if (navigable && onNavigate) {
                          onNavigate(item.targetMenu);
                        }
                      }}
                      className={`group relative flex h-full w-full flex-col justify-between overflow-hidden rounded-xl border border-slate-200/80 bg-[#EEEEEE]/25 p-4 text-left transition-all duration-200 ${
                        navigable
                          ? "hover:-translate-y-0.5 hover:border-[#167D8D]/50 hover:bg-white hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#167D8D]/40 active:scale-[0.985]"
                          : "cursor-default opacity-80"
                      }`}
                    >
                      {navigable && (
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/55 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-[320%]"
                        />
                      )}

                      <div className="relative z-10 flex items-start justify-between gap-2">
                        <div
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-transform duration-200 ${
                            navigable
                              ? "group-hover:-rotate-3 group-hover:scale-110"
                              : ""
                          } ${item.accentClass}`}
                        >
                          <Icon size={18} />
                        </div>
                        <span className="text-2xl font-bold tabular-nums text-[#071B2B]">
                          <AnimatedNumber value={count} duration={500} />
                        </span>
                      </div>

                      <div className="relative z-10 mt-3">
                        <p className="text-sm font-bold text-[#071B2B]">
                          {item.label}
                        </p>
                        <p className="mt-0.5 text-[11px] leading-4 text-slate-500">
                          {item.description}
                        </p>
                      </div>

                      <div className="relative z-10 mt-3 flex items-center justify-between text-[11px] font-semibold">
                        {navigable ? (
                          <>
                            <span className="text-[#167D8D]">Buka menu</span>
                            <ArrowRight
                              size={13}
                              className="text-[#167D8D] transition-transform duration-200 group-hover:translate-x-0.5"
                            />
                          </>
                        ) : (
                          <span className="text-slate-400">
                            Menu tidak tersedia
                          </span>
                        )}
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          </InteractivePanel>
        ) : (
          <PanelLoadingCard
            id="mgmt-pending-tasks-section"
            minHeightClass="min-h-[210px]"
            title="Pending Tasks"
            subtitle="Daftar tugas personal Anda yang memerlukan tindak lanjut"
            state={getLoadingState(REVEAL_STEPS.PENDING_TASKS)}
          />
        )}
      </section>

      {/* 3. Document Analytics (Step 8..12) */}
      <section aria-label="Document Analytics" className="space-y-6">
        <div className="grid gap-6 lg:grid-cols-12">
          {isPanelReady(REVEAL_STEPS.UPLOAD_TREND) && report ? (
            <InteractivePanel
              id="mgmt-upload-trend-section"
              className="lg:col-span-7"
            >
              <div className="mb-4">
                <h2 className="text-base font-bold text-[#071B2B]">
                  Document Upload Trend (12 Months)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Jumlah dokumen baru per bulan seluruh perusahaan
                  (Asia/Jakarta)
                </p>
              </div>
              <TrendLineChart
                data={report.documents.uploadTrend}
                animKey={animKey}
                unitLabel="dokumen"
                ariaLabel="Grafik tren upload dokumen 12 bulan terakhir"
                gradientId="edwMgmtUploadArea"
                emptyTitle="Belum ada aktivitas upload 12 bulan terakhir"
                emptyDescription="Data akan muncul otomatis saat dokumen baru diunggah."
              />
            </InteractivePanel>
          ) : (
            <PanelLoadingCard
              id="mgmt-upload-trend-section"
              className="lg:col-span-7"
              minHeightClass="min-h-[360px]"
              title="Document Upload Trend (12 Months)"
              subtitle="Jumlah dokumen baru per bulan seluruh perusahaan (Asia/Jakarta)"
              state={getLoadingState(REVEAL_STEPS.UPLOAD_TREND)}
            />
          )}

          {isPanelReady(REVEAL_STEPS.STATUS_DIST) && report ? (
            <InteractivePanel
              id="mgmt-status-distribution-section"
              className="lg:col-span-5"
              highlighted={
                highlightedPanel === "mgmt-status-distribution-section"
              }
            >
              <div className="mb-4 flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-[#071B2B]">
                    Document Status
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Komposisi{" "}
                    {report.overview.totalDocuments.toLocaleString("id-ID")}{" "}
                    dokumen
                  </p>
                </div>
                {selectedStatusFilter && (
                  <button
                    type="button"
                    onClick={() => setSelectedStatusFilter(null)}
                    className="text-xs font-semibold text-[#167D8D] transition hover:underline"
                  >
                    Reset
                  </button>
                )}
              </div>
              <StatusDistributionChart
                data={report.documents.byStatus}
                animKey={animKey}
                activeStatus={selectedStatusFilter}
                onSelectStatus={handleStatusSelect}
              />
            </InteractivePanel>
          ) : (
            <PanelLoadingCard
              id="mgmt-status-distribution-section"
              className="lg:col-span-5"
              minHeightClass="min-h-[360px]"
              title="Document Status"
              subtitle="Komposisi status dokumen perusahaan"
              state={getLoadingState(REVEAL_STEPS.STATUS_DIST)}
            />
          )}
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          {isPanelReady(REVEAL_STEPS.CLASSIFICATION) && report ? (
            <InteractivePanel id="mgmt-classification-section">
              <div className="mb-4">
                <h2 className="text-base font-bold text-[#071B2B]">
                  Classification
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Sebaran klasifikasi keamanan dokumen
                </p>
              </div>
              <ClassificationDistributionChart
                data={report.documents.byClassification}
                animKey={animKey}
              />
            </InteractivePanel>
          ) : (
            <PanelLoadingCard
              id="mgmt-classification-section"
              minHeightClass="min-h-[260px]"
              title="Classification"
              subtitle="Sebaran klasifikasi keamanan dokumen"
              state={getLoadingState(REVEAL_STEPS.CLASSIFICATION)}
            />
          )}

          {isPanelReady(REVEAL_STEPS.WORKSPACE) && report ? (
            <InteractivePanel id="mgmt-workspace-section">
              <div className="mb-4">
                <h2 className="text-base font-bold text-[#071B2B]">
                  Workspace Distribution
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Sebaran dokumen berdasarkan ruang kerja
                </p>
              </div>
              <WorkspaceDistributionChart
                data={report.documents.byWorkspace}
                animKey={animKey}
              />
            </InteractivePanel>
          ) : (
            <PanelLoadingCard
              id="mgmt-workspace-section"
              minHeightClass="min-h-[260px]"
              title="Workspace Distribution"
              subtitle="Sebaran dokumen berdasarkan ruang kerja"
              state={getLoadingState(REVEAL_STEPS.WORKSPACE)}
            />
          )}

          {isPanelReady(REVEAL_STEPS.DEPARTMENT) && report ? (
            <InteractivePanel id="mgmt-department-section">
              <div className="mb-4 flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-[#071B2B]">
                    Department Distribution
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Distribusi dokumen per departemen aktif
                  </p>
                </div>
                <Building2 size={18} className="shrink-0 text-[#167D8D]" />
              </div>
              <DepartmentDistributionChart
                data={report.documents.byDepartment}
                animKey={animKey}
              />
            </InteractivePanel>
          ) : (
            <PanelLoadingCard
              id="mgmt-department-section"
              minHeightClass="min-h-[260px]"
              title="Department Distribution"
              subtitle="Distribusi dokumen per departemen aktif"
              state={getLoadingState(REVEAL_STEPS.DEPARTMENT)}
            />
          )}
        </div>
      </section>

      {/* 4. Approval Analytics (Step 13) */}
      <section aria-label="Approval Analytics">
        {isPanelReady(REVEAL_STEPS.APPROVAL_ANALYTICS) && report ? (
          <InteractivePanel
            id="mgmt-approval-analytics-section"
            highlighted={highlightedPanel === "mgmt-approval-analytics-section"}
          >
            <div className="mb-5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-bold text-[#071B2B]">
                  Approval Analytics
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Total {report.approvals.total.toLocaleString("id-ID")}{" "}
                  pengajuan ({approvalSummary.approved.toLocaleString("id-ID")}{" "}
                  approved, {approvalSummary.inProgress.toLocaleString("id-ID")}{" "}
                  in progress)
                </p>
              </div>
              <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[#B9E4E8]/45 px-3 py-1 text-xs font-semibold text-[#071B2B]">
                Pending Management Approval:
                <strong className="tabular-nums text-[#167D8D]">
                  <AnimatedNumber
                    value={report.approvals.pendingManagement}
                    duration={500}
                  />
                </strong>
              </span>
            </div>

            <div className="grid gap-6 lg:grid-cols-3 lg:items-start">
              <div className="lg:col-span-2">
                <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Monthly Approval Activity (12 Months)
                </p>
                <ApprovalActivityChart
                  data={report.approvals.monthly}
                  animKey={animKey}
                />
              </div>

              <div>
                <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Approval Status Distribution
                </p>
                <DonutChart
                  items={report.approvals.byStatus.map((bucket) => ({
                    key: bucket.status,
                    label: formatEnumLabel(bucket.status),
                    total: bucket.total,
                    color: APPROVAL_STATUS_COLORS[bucket.status] ?? "#167D8D",
                  }))}
                  totalLabel="pengajuan"
                  emptyLabel="Belum ada pengajuan approval"
                  ariaLabel="Donut chart distribusi status approval"
                  animKey={animKey}
                  size={152}
                  layout="stacked"
                  compact
                />
              </div>
            </div>
          </InteractivePanel>
        ) : (
          <PanelLoadingCard
            id="mgmt-approval-analytics-section"
            minHeightClass="min-h-[340px]"
            title="Approval Analytics"
            subtitle="Aktivitas approval bulanan dan distribusi status pengajuan"
            state={getLoadingState(REVEAL_STEPS.APPROVAL_ANALYTICS)}
          />
        )}
      </section>

      {/* 5. Signature Analytics (Step 14) */}
      <section aria-label="Signature Analytics">
        {isPanelReady(REVEAL_STEPS.SIGNATURE_ANALYTICS) && report ? (
          <InteractivePanel
            id="mgmt-signature-analytics-section"
            highlighted={
              highlightedPanel === "mgmt-signature-analytics-section"
            }
          >
            <div className="mb-5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-bold text-[#071B2B]">
                  Signature Analytics
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Total {report.signatures.total.toLocaleString("id-ID")}{" "}
                  permintaan (
                  {signatureSummary.submitted.toLocaleString("id-ID")}{" "}
                  submitted,{" "}
                  {signatureSummary.completed.toLocaleString("id-ID")} completed
                  dalam 12 bulan)
                </p>
              </div>
              <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
                Pending Management Review:
                <strong className="tabular-nums">
                  <AnimatedNumber
                    value={report.signatures.pendingManagementReview}
                    duration={500}
                  />
                </strong>
              </span>
            </div>

            <div className="grid gap-6 lg:grid-cols-3">
              <div className="lg:col-span-2">
                <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Monthly Signature Activity (12 Months)
                </p>
                <SignatureActivityChart
                  data={report.signatures.monthly}
                  animKey={animKey}
                />
              </div>

              <div>
                <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Signature Status Distribution
                </p>
                <div className="max-h-64 overflow-y-auto pr-1">
                  <HorizontalBarDistribution
                    items={report.signatures.byStatus.map((bucket) => ({
                      key: bucket.status,
                      label: formatEnumLabel(bucket.status),
                      total: bucket.total,
                      color:
                        SIGNATURE_STATUS_COLORS[bucket.status] ?? "#167D8D",
                    }))}
                    unitLabel="permintaan"
                    emptyLabel="Belum ada permintaan signature"
                    animKey={animKey}
                  />
                </div>
              </div>
            </div>

            {/* Management Review Status Breakdown (Donut + 4 Status Cards) */}
            <div className="mt-6 border-t border-slate-100 pt-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Management Review Status
                </p>
                <span className="text-xs tabular-nums text-slate-400">
                  Total:{" "}
                  <AnimatedNumber
                    value={totalManagementReview}
                    duration={500}
                  />{" "}
                  record
                </span>
              </div>

              <ManagementReviewOverview
                breakdown={managementReviewBreakdown}
                total={totalManagementReview}
                animKey={animKey}
              />
            </div>
          </InteractivePanel>
        ) : (
          <PanelLoadingCard
            id="mgmt-signature-analytics-section"
            minHeightClass="min-h-[420px]"
            title="Signature Analytics"
            subtitle="Aktivitas signature bulanan, distribusi status, dan management review"
            state={getLoadingState(REVEAL_STEPS.SIGNATURE_ANALYTICS)}
          />
        )}
      </section>

      {/* 6. Organizational Insights Summary (Step 15) */}
      <section aria-label="Organizational Insights Summary">
        {isPanelReady(REVEAL_STEPS.ORG_INSIGHTS) && report ? (
          <InteractivePanel id="mgmt-org-insights-section">
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#B9E4E8]/45 text-[#167D8D]">
                  <Network size={20} />
                </div>
                <div>
                  <h2 className="text-base font-bold text-[#071B2B]">
                    Organizational Insights
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Ringkasan struktur pengguna, role, dan departemen organisasi
                  </p>
                </div>
              </div>
              {canNavigateTo("organizational-insights") && onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate("organizational-insights")}
                  className="group/link inline-flex w-fit items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#167D8D] transition hover:bg-[#B9E4E8]/25 hover:text-[#071B2B]"
                >
                  Lihat Detail Lengkap
                  <ArrowRight
                    size={14}
                    className="transition-transform duration-200 group-hover/link:translate-x-0.5"
                  />
                </button>
              )}
            </div>

            {insightsLoading && !insights ? (
              <div className="grid gap-4 sm:grid-cols-3">
                {Array.from({ length: 3 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-24 animate-pulse rounded-xl bg-[#EEEEEE]/70"
                  />
                ))}
              </div>
            ) : !insights && insightsError ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-rose-200 bg-rose-50/70 p-6 text-center">
                <AlertCircle size={20} className="text-rose-500" />
                <p className="mt-2 text-xs text-rose-700">{insightsError}</p>
                <button
                  type="button"
                  disabled={insightsLoading}
                  onClick={() => void loadInsightsOnly()}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#071B2B] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#167D8D] disabled:opacity-60"
                >
                  <RefreshCw
                    size={13}
                    className={insightsLoading ? "animate-spin" : ""}
                  />
                  {insightsLoading ? "Memuat ulang..." : "Muat Ulang Ringkasan"}
                </button>
              </div>
            ) : insights ? (
              <div className="space-y-5">
                {insightsError && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                    <span>{insightsError}</span>
                    <button
                      type="button"
                      disabled={insightsLoading}
                      onClick={() => void loadInsightsOnly()}
                      className="font-semibold hover:underline disabled:opacity-60"
                    >
                      Coba lagi
                    </button>
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-3">
                  <div
                    style={{ animationDelay: "0ms" }}
                    className="edw-mgmt-rise rounded-xl border border-slate-200/80 bg-[#EEEEEE]/25 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#167D8D]/35 hover:bg-white hover:shadow-sm"
                  >
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-slate-500">
                        Total Users
                      </p>
                      <Users size={16} className="text-[#167D8D]" />
                    </div>
                    <p className="mt-2 text-2xl font-bold tabular-nums text-[#071B2B]">
                      <AnimatedNumber
                        value={insights.overview.totalUsers}
                        duration={500}
                      />
                    </p>
                  </div>

                  <div
                    style={{ animationDelay: "45ms" }}
                    className="edw-mgmt-rise rounded-xl border border-slate-200/80 bg-[#EEEEEE]/25 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#167D8D]/35 hover:bg-white hover:shadow-sm"
                  >
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-slate-500">
                        Active Users
                      </p>
                      <CheckCircle2 size={16} className="text-[#167D8D]" />
                    </div>
                    <p className="mt-2 text-2xl font-bold tabular-nums text-[#071B2B]">
                      <AnimatedNumber
                        value={insights.overview.activeUsers}
                        duration={500}
                      />
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {insights.overview.inactiveUsers.toLocaleString("id-ID")}{" "}
                      inactive
                    </p>
                  </div>

                  <div
                    style={{ animationDelay: "90ms" }}
                    className="edw-mgmt-rise rounded-xl border border-slate-200/80 bg-[#EEEEEE]/25 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#167D8D]/35 hover:bg-white hover:shadow-sm"
                  >
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-slate-500">
                        Total Departments
                      </p>
                      <Building2 size={16} className="text-[#167D8D]" />
                    </div>
                    <p className="mt-2 text-2xl font-bold tabular-nums text-[#071B2B]">
                      <AnimatedNumber
                        value={insights.overview.totalDepartments}
                        duration={500}
                      />
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {insights.overview.activeDepartments.toLocaleString(
                        "id-ID",
                      )}{" "}
                      active
                    </p>
                  </div>
                </div>

                <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-2">
                  <div>
                    <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Role Distribution
                    </p>
                    <div className="max-h-60 overflow-y-auto pr-1">
                      <HorizontalBarDistribution
                        items={insights.roleDistribution.map((role, idx) => ({
                          key: role.roleId,
                          label: role.roleName,
                          subLabel: role.roleCode,
                          total: role.userCount,
                          color:
                            idx % 3 === 0
                              ? "#071B2B"
                              : idx % 3 === 1
                                ? "#167D8D"
                                : "#56B0BE",
                        }))}
                        unitLabel="user"
                        emptyLabel="Belum ada data distribusi role"
                        animKey={animKey}
                      />
                    </div>
                  </div>

                  <div className="min-w-0">
                    <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Department Analysis
                    </p>
                    {insights.departmentAnalysis.length === 0 ? (
                      <div className="flex h-40 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-[#EEEEEE]/35 text-center">
                        <Building2 size={22} className="text-slate-300" />
                        <p className="mt-2 text-sm font-medium text-slate-600">
                          Belum ada data analisis departemen
                        </p>
                      </div>
                    ) : (
                      <div className="max-h-60 min-w-0 max-w-full overflow-x-auto overflow-y-auto rounded-xl border border-slate-200/80">
                        <table className="w-full min-w-[420px] text-left text-xs">
                          <thead className="sticky top-0 z-10 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-400">
                            <tr>
                              <th className="px-3 py-2.5 font-semibold">
                                Departemen
                              </th>
                              <th className="px-3 py-2.5 text-right font-semibold">
                                Total
                              </th>
                              <th className="px-3 py-2.5 text-right font-semibold">
                                Active
                              </th>
                              <th className="px-3 py-2.5 text-right font-semibold">
                                No Role
                              </th>
                            </tr>
                          </thead>
                          <tbody
                            key={animKey}
                            className="divide-y divide-slate-100 bg-white"
                          >
                            {insights.departmentAnalysis.map((dept, idx) => (
                              <tr
                                key={dept.departmentId}
                                style={{
                                  animationDelay: `${Math.min(idx, 12) * 24}ms`,
                                }}
                                className="edw-mgmt-row-in group/row transition-all duration-150 hover:bg-[#B9E4E8]/15 hover:shadow-[inset_3px_0_0_0_#167D8D]"
                              >
                                <td className="px-3 py-2.5">
                                  <p className="font-semibold text-[#071B2B] transition-all duration-150 group-hover/row:translate-x-0.5 group-hover/row:text-[#167D8D]">
                                    {dept.departmentName}
                                  </p>
                                  <p className="text-[10px] text-slate-400">
                                    {dept.departmentCode}
                                  </p>
                                </td>
                                <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-[#071B2B]">
                                  {dept.totalUsers.toLocaleString("id-ID")}
                                </td>
                                <td className="px-3 py-2.5 text-right tabular-nums text-emerald-700">
                                  {dept.activeUsers.toLocaleString("id-ID")}
                                </td>
                                <td className="px-3 py-2.5 text-right tabular-nums text-slate-500">
                                  {dept.usersWithoutRole.toLocaleString(
                                    "id-ID",
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : null}
          </InteractivePanel>
        ) : (
          <PanelLoadingCard
            id="mgmt-org-insights-section"
            minHeightClass="min-h-[320px]"
            title="Organizational Insights"
            subtitle="Ringkasan struktur pengguna, role, dan departemen organisasi"
            state={getLoadingState(REVEAL_STEPS.ORG_INSIGHTS)}
          />
        )}
      </section>

      {/* Recent Documents (Step 16) */}
      <section aria-label="Recent Documents">
        {isPanelReady(REVEAL_STEPS.RECENT_DOCS) && report ? (
          <InteractivePanel
            id="mgmt-recent-documents-section"
            highlighted={highlightedPanel === "mgmt-recent-documents-section"}
          >
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-bold text-[#071B2B]">
                  Recent Documents
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Menampilkan {filteredDocuments.length} dari{" "}
                  {recentDocumentsLimited.length} dokumen terbaru yang dapat
                  Anda akses (maksimal 10)
                </p>
              </div>
              {canNavigateTo("documents") && onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate("documents")}
                  className="group/link inline-flex w-fit items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#167D8D] transition hover:bg-[#B9E4E8]/25 hover:text-[#071B2B]"
                >
                  Lihat Semua
                  <ArrowRight
                    size={14}
                    className="transition-transform duration-200 group-hover/link:translate-x-0.5"
                  />
                </button>
              )}
            </div>

            <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative w-full sm:max-w-sm">
                <Search
                  size={15}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  type="text"
                  value={docSearch}
                  onChange={(event) => setDocSearch(event.target.value)}
                  placeholder="Cari judul, nomor, departemen, atau owner..."
                  className="w-full rounded-xl border border-slate-200 bg-[#EEEEEE]/35 py-2 pl-9 pr-8 text-xs text-[#071B2B] outline-none transition placeholder:text-slate-400 focus:border-[#167D8D] focus:bg-white focus:ring-2 focus:ring-[#167D8D]/15"
                />
                {docSearch && (
                  <button
                    type="button"
                    aria-label="Hapus pencarian"
                    onClick={() => setDocSearch("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 transition hover:text-slate-600"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              <select
                value={selectedStatusFilter ?? ""}
                onChange={(event) =>
                  setSelectedStatusFilter(event.target.value || null)
                }
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-[#071B2B] outline-none transition focus:border-[#167D8D] focus:ring-2 focus:ring-[#167D8D]/15 sm:w-48"
                aria-label="Filter status dokumen"
              >
                <option value="">Semua Status</option>
                {report.documents.byStatus.map((item) => (
                  <option key={item.status} value={item.status}>
                    {formatEnumLabel(item.status)}
                  </option>
                ))}
              </select>

              {selectedStatusFilter && (
                <button
                  type="button"
                  onClick={() => setSelectedStatusFilter(null)}
                  className="inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full bg-[#B9E4E8]/45 px-3 py-1.5 text-xs font-semibold text-[#071B2B] transition hover:bg-[#B9E4E8]/70 active:scale-95"
                >
                  <CheckCircle2 size={12} className="text-[#167D8D]" />
                  Status: {formatEnumLabel(selectedStatusFilter)}
                  <X size={13} />
                </button>
              )}
            </div>

            {filteredDocuments.length === 0 ? (
              <div className="flex h-44 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-[#EEEEEE]/35 text-center">
                <FileText size={24} className="text-slate-300" />
                <p className="mt-2 text-sm font-medium text-slate-600">
                  {recentDocumentsLimited.length === 0
                    ? "Belum ada dokumen terbaru"
                    : "Tidak ada dokumen yang cocok dengan filter"}
                </p>
                {(selectedStatusFilter || docSearch) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedStatusFilter(null);
                      setDocSearch("");
                    }}
                    className="mt-2 text-xs font-semibold text-[#167D8D] hover:underline"
                  >
                    Reset filter
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[740px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-400">
                      <th className="pb-3 pl-2 pr-4 font-semibold">Dokumen</th>
                      <th className="pb-3 pr-4 font-semibold">Departemen</th>
                      <th className="pb-3 pr-4 font-semibold">Tipe</th>
                      <th className="pb-3 pr-4 font-semibold">Klasifikasi</th>
                      <th className="pb-3 pr-4 font-semibold">Owner</th>
                      <th className="pb-3 pr-4 font-semibold">Status</th>
                      <th className="pb-3 pr-2 text-right font-semibold">
                        Updated
                      </th>
                    </tr>
                  </thead>
                  <tbody
                    key={`${animKey}-${selectedStatusFilter ?? "all"}`}
                    className="divide-y divide-slate-100"
                  >
                    {filteredDocuments.map((doc, idx) => (
                      <tr
                        key={doc.id}
                        style={{ animationDelay: `${idx * 32}ms` }}
                        className="edw-mgmt-row-in group/row transition-all duration-150 hover:bg-[#B9E4E8]/15 hover:shadow-[inset_3px_0_0_0_#167D8D]"
                      >
                        <td className="py-3.5 pl-2 pr-4">
                          <p className="font-semibold text-[#071B2B] transition-all duration-150 group-hover/row:translate-x-0.5 group-hover/row:text-[#167D8D]">
                            {doc.title}
                          </p>
                          <p className="text-xs text-slate-400">
                            {doc.documentNumber}
                          </p>
                        </td>
                        <td className="py-3.5 pr-4 text-xs text-slate-600">
                          {doc.department?.name ?? "-"}
                        </td>
                        <td className="py-3.5 pr-4 text-xs text-slate-600">
                          {doc.documentType?.name ?? "-"}
                        </td>
                        <td className="py-3.5 pr-4 text-xs text-slate-600">
                          {formatEnumLabel(doc.classification)}
                        </td>
                        <td className="py-3.5 pr-4 text-xs text-slate-600">
                          {doc.owner?.fullName ?? "-"}
                        </td>
                        <td className="py-3.5 pr-4">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold transition-transform duration-150 group-hover/row:scale-105 ${
                              STATUS_BADGE_CLASSES[doc.status] ??
                              "bg-slate-100 text-slate-700"
                            }`}
                          >
                            {formatEnumLabel(doc.status)}
                          </span>
                        </td>
                        <td className="py-3.5 pr-2 text-right text-xs tabular-nums text-slate-500">
                          {formatDate(doc.updatedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </InteractivePanel>
        ) : (
          <PanelLoadingCard
            id="mgmt-recent-documents-section"
            minHeightClass="min-h-[290px]"
            title="Recent Documents"
            subtitle="Daftar maksimal 10 dokumen terbaru yang dapat Anda akses"
            state={getLoadingState(REVEAL_STEPS.RECENT_DOCS)}
          />
        )}
      </section>
    </div>
  );
}
