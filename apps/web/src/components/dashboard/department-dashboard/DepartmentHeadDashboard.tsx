import {
  useCallback,
  useEffect,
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
  FileCheck2,
  FileClock,
  FileSignature,
  FileText,
  Files,
  Loader2,
  RefreshCw,
  Search,
  X,
} from "lucide-react";

import {
  DepartmentDashboardService,
  type DepartmentReportApprovalMonthlyItem,
  type DepartmentReportResponse,
  type DepartmentReportSignatureMonthlyItem,
  type DepartmentReportStatusBucket,
  type DepartmentReportUploadTrendItem,
} from "../../../services/department-dashboard/department-dashboard.service";

interface DepartmentHeadDashboardProps {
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
  KPI_START: 1, // 1..5 untuk 5 KPI cards
  UPLOAD_TREND: 6,
  STATUS_DIST: 7,
  APPROVAL: 8,
  SIGNATURE: 9,
  RECENT_DOCS: 10,
} as const;

const TOTAL_REVEAL_STEPS = REVEAL_STEPS.RECENT_DOCS;

type OverviewMetricKey =
  | "totalDocuments"
  | "activeDocuments"
  | "pendingReview"
  | "pendingApprovals"
  | "pendingSignatures";

const KPI_META: ReadonlyArray<{
  key: OverviewMetricKey;
  label: string;
  icon: typeof Files;
  accent: string;
  scrollTargetId: string;
}> = [
  {
    key: "totalDocuments",
    label: "Total Documents",
    icon: Files,
    accent: "bg-[#071B2B] text-white",
    scrollTargetId: "recent-documents-section",
  },
  {
    key: "activeDocuments",
    label: "Active Documents",
    icon: FileCheck2,
    accent: "bg-[#167D8D] text-white",
    scrollTargetId: "status-distribution-section",
  },
  {
    key: "pendingReview",
    label: "Pending Review",
    icon: FileClock,
    accent: "bg-[#B9E4E8]/60 text-[#071B2B]",
    scrollTargetId: "approval-activity-section",
  },
  {
    key: "pendingApprovals",
    label: "Pending Approvals",
    icon: ClipboardCheck,
    accent: "bg-[#B9E4E8]/60 text-[#071B2B]",
    scrollTargetId: "approval-activity-section",
  },
  {
    key: "pendingSignatures",
    label: "Pending Signatures",
    icon: FileSignature,
    accent: "bg-[#071B2B]/10 text-[#071B2B]",
    scrollTargetId: "signature-activity-section",
  },
];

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

function formatStatusLabel(status: string): string {
  return status
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

const STATUS_BADGE_CLASSES: Record<string, string> = {
  DRAFT: "bg-slate-100 text-slate-700",
  IN_REVIEW: "bg-amber-50 text-amber-700",
  PENDING_APPROVAL: "bg-amber-50 text-amber-700",
  APPROVED: "bg-emerald-50 text-emerald-700",
  PUBLISHED: "bg-[#B9E4E8]/40 text-[#071B2B]",
  ARCHIVED: "bg-slate-200/70 text-slate-600",
  OBSOLETE: "bg-rose-50 text-rose-700",
};

const STATUS_BAR_COLORS: Record<string, string> = {
  PUBLISHED: "#167D8D",
  APPROVED: "#0F9E8F",
  IN_REVIEW: "#D97706",
  PENDING_APPROVAL: "#EAB308",
  DRAFT: "#64748B",
  ARCHIVED: "#94A3B8",
  OBSOLETE: "#071B2B",
};

const DASHBOARD_KEYFRAMES = `
@keyframes edw-progress-sweep {
  0% { transform: translateX(-110%); }
  100% { transform: translateX(350%); }
}
@keyframes edw-rise-in {
  from { opacity: 0; transform: translateY(14px) scale(0.985); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes edw-draw-line {
  from { stroke-dashoffset: 1; }
  to { stroke-dashoffset: 0; }
}
@keyframes edw-fade-in {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes edw-grow-x {
  from { transform: scaleX(0); }
  to { transform: scaleX(1); }
}
@keyframes edw-grow-y {
  from { transform: scaleY(0); }
  to { transform: scaleY(1); }
}
@keyframes edw-panel-pulse {
  0% { box-shadow: 0 0 0 0 rgba(22, 125, 141, 0.42), 0 12px 28px -14px rgba(7, 27, 43, 0.16); }
  55% { box-shadow: 0 0 0 7px rgba(22, 125, 141, 0), 0 12px 28px -14px rgba(7, 27, 43, 0.16); }
  100% { box-shadow: 0 0 0 0 rgba(22, 125, 141, 0), 0 1px 2px 0 rgba(15, 23, 42, 0.05); }
}
@keyframes edw-row-in {
  from { opacity: 0; transform: translateX(-8px); }
  to { opacity: 1; transform: translateX(0); }
}
@keyframes edw-dot-ripple {
  0% { transform: scale(0.9); opacity: 0.65; }
  100% { transform: scale(2.8); opacity: 0; }
}
.edw-progress-sweep {
  animation: edw-progress-sweep 1.35s cubic-bezier(0.4, 0, 0.2, 1) infinite;
}
.edw-rise {
  opacity: 0;
  animation: edw-rise-in 0.45s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}
.edw-draw-line {
  stroke-dasharray: 1;
  stroke-dashoffset: 1;
  animation: edw-draw-line 0.85s cubic-bezier(0.22, 1, 0.36, 1) 0.08s forwards;
}
.edw-area-fade {
  opacity: 0;
  animation: edw-fade-in 0.65s ease-out 0.25s forwards;
}
.edw-grow-x {
  transform-origin: left center;
  animation: edw-grow-x 0.65s cubic-bezier(0.22, 1, 0.36, 1) both;
}
.edw-grow-y {
  transform-origin: bottom center;
  animation: edw-grow-y 0.52s cubic-bezier(0.22, 1, 0.36, 1) both;
}
.edw-panel-highlight {
  animation: edw-panel-pulse 1.25s cubic-bezier(0.22, 1, 0.36, 1);
  border-color: rgba(22, 125, 141, 0.55) !important;
}
.edw-row-in {
  opacity: 0;
  animation: edw-row-in 0.32s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}
.edw-dot-ripple {
  transform-box: fill-box;
  transform-origin: center;
  animation: edw-dot-ripple 2.1s cubic-bezier(0.22, 1, 0.36, 1) infinite;
}
@media (prefers-reduced-motion: reduce) {
  .edw-progress-sweep,
  .edw-rise,
  .edw-draw-line,
  .edw-area-fade,
  .edw-grow-x,
  .edw-grow-y,
  .edw-panel-highlight,
  .edw-row-in,
  .edw-dot-ripple {
    animation: none !important;
    opacity: 1 !important;
    transform: none !important;
    stroke-dashoffset: 0 !important;
  }
}
`;

function AnimatedNumber({
  value,
  duration = 600,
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
      const current = Math.round(from + delta * eased);
      setDisplayValue(current);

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
  icon: Icon,
  state,
}: {
  label: string;
  icon: typeof Files;
  state: "loading" | "queued";
}) {
  const isActive = state === "loading";

  return (
    <div
      aria-busy={isActive}
      className={`relative overflow-hidden rounded-2xl border bg-white p-5 transition-colors duration-300 ${
        isActive
          ? "border-[#167D8D]/40 shadow-sm"
          : "border-slate-200/70 opacity-75"
      }`}
    >
      {/* Slim progress indicator di sisi atas saat aktif */}
      <div className="absolute inset-x-0 top-0 h-[2px] overflow-hidden bg-slate-100">
        {isActive && (
          <div className="edw-progress-sweep h-full w-2/5 rounded-full bg-gradient-to-r from-[#167D8D] via-[#B9E4E8] to-[#0F9E8F]" />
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

      <div className="mt-4 flex items-center gap-2">
        <span
          className={`h-6 w-14 rounded-md ${
            isActive ? "bg-slate-200/90" : "bg-slate-100"
          }`}
        />
        <span className="text-[11px] font-medium text-slate-400">
          {isActive ? "Memuat…" : "Menunggu"}
        </span>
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
      className={`relative flex h-full flex-col overflow-hidden rounded-2xl border bg-white p-6 transition-all duration-300 ${minHeightClass} ${
        isActive
          ? "border-[#167D8D]/40 shadow-sm"
          : "border-slate-200/70 opacity-75"
      } ${className}`}
    >
      <div className="absolute inset-x-0 top-0 h-[2px] overflow-hidden bg-slate-100">
        {isActive && (
          <div className="edw-progress-sweep h-full w-2/5 rounded-full bg-gradient-to-r from-[#071B2B] via-[#167D8D] to-[#B9E4E8]" />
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

      <div className="mt-6 flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200/90 bg-slate-50/50 px-4 py-8">
        <div className="h-1.5 w-40 max-w-full overflow-hidden rounded-full bg-slate-200/80">
          {isActive && (
            <div className="edw-progress-sweep h-full w-1/2 rounded-full bg-[#167D8D]" />
          )}
        </div>
        <p className="mt-3 text-xs text-slate-400">
          {isActive ? "Menyiapkan tampilan panel…" : "Dalam antrean muat…"}
        </p>
      </div>
    </div>
  );
}

interface InteractivePanelProps {
  id?: string;
  children: ReactNode;
  className?: string;
  spotlightRgba?: string;
  borderGlowRgba?: string;
  highlighted?: boolean;
}

function InteractivePanel({
  id,
  children,
  className = "",
  spotlightRgba = "rgba(22, 125, 141, 0.08)",
  borderGlowRgba = "rgba(22, 125, 141, 0.52)",
  highlighted = false,
}: InteractivePanelProps) {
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
    <div id={id} className={`edw-rise h-full ${className}`}>
      <div
        onMouseEnter={() => setHovered(true)}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHovered(false)}
        className={`group/panel relative h-full rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm transition-all duration-300 ease-out hover:-translate-y-0.5 hover:border-[#167D8D]/30 hover:shadow-[0_16px_36px_-18px_rgba(7,27,43,0.18)] ${
          highlighted ? "edw-panel-highlight" : ""
        }`}
      >
        {/* Inner effect layer (terpisah agar tooltip grafik tidak terpotong) */}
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

        <div className="relative z-10">{children}</div>
      </div>
    </div>
  );
}

function UploadTrendChart({
  data,
  animKey,
}: {
  data: DepartmentReportUploadTrendItem[];
  animKey: number;
}) {
  const [hover, setHover] = useState<{
    index: number;
    percentX: number;
    percentY: number;
  } | null>(null);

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
      <div className="flex h-60 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70 text-center">
        <FileText size={24} className="text-slate-300" />
        <p className="mt-2 text-sm font-medium text-slate-600">
          Belum ada aktivitas upload 12 bulan terakhir
        </p>
        <p className="mt-0.5 text-xs text-slate-400">
          Data akan muncul otomatis saat dokumen diunggah (WIB).
        </p>
      </div>
    );
  }

  const width = 640;
  const height = 220;
  const padLeft = 36;
  const padRight = 16;
  const padTop = 22;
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
  const ticks = [0, Math.ceil(maxVal / 2), maxVal];
  const activePoint = hover !== null ? points[hover.index] : null;
  const prevTotal =
    hover !== null && hover.index > 0 ? points[hover.index - 1].total : null;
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

    const pt = points[nearestIndex];
    setHover({
      index: nearestIndex,
      percentX: (pt.x / width) * 100,
      percentY: (pt.y / height) * 100,
    });
  };

  const tooltipAlignClass =
    hover && hover.percentX < 20
      ? "left-0 translate-x-0"
      : hover && hover.percentX > 80
        ? "right-0 translate-x-0"
        : "-translate-x-1/2";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-slate-600 transition-colors hover:bg-slate-200/70">
          Total:{" "}
          <strong className="tabular-nums text-[#071B2B]">
            <AnimatedNumber value={stats.total} duration={550} />
          </strong>
        </span>
        <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-slate-600 transition-colors hover:bg-slate-200/70">
          Rata-rata:{" "}
          <strong className="tabular-nums text-[#071B2B]">
            {stats.avg.toFixed(1)}
          </strong>
          /bln
        </span>
        <span className="rounded-lg bg-[#B9E4E8]/35 px-2.5 py-1 text-[#071B2B] transition-colors hover:bg-[#B9E4E8]/55">
          Puncak:{" "}
          <strong className="tabular-nums">
            {formatMonthLabel(stats.peak.month)} ({stats.peak.total})
          </strong>
        </span>
      </div>

      <div
        className="relative select-none"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHover(null)}
      >
        <svg
          key={animKey}
          viewBox={`0 0 ${width} ${height}`}
          className="h-60 w-full"
          role="img"
          aria-label="Grafik tren upload dokumen 12 bulan terakhir"
        >
          <defs>
            <linearGradient id="edwUploadArea" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#167D8D" stopOpacity="0.28" />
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
            fill="url(#edwUploadArea)"
            className="edw-area-fade"
          />
          {activePoint && (
            <line
              x1={activePoint.x}
              y1={padTop}
              x2={activePoint.x}
              y2={padTop + chartH}
              stroke="#167D8D"
              strokeWidth="1"
              strokeDasharray="3 3"
              opacity="0.65"
            />
          )}
          <path
            d={linePath}
            pathLength={1}
            fill="none"
            stroke="#167D8D"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="edw-draw-line"
          />

          {points.map((point, idx) => {
            const isHovered = hover?.index === idx;
            const isLatest = idx === points.length - 1;
            return (
              <g key={point.month}>
                {isLatest && (
                  <circle
                    cx={point.x}
                    cy={point.y}
                    r={5}
                    fill="#167D8D"
                    className="edw-dot-ripple"
                  />
                )}
                {isHovered && (
                  <circle
                    cx={point.x}
                    cy={point.y}
                    r={10}
                    fill="#167D8D"
                    opacity="0.14"
                  />
                )}
                <circle
                  cx={point.x}
                  cy={point.y}
                  r={isHovered ? 5.5 : 3.5}
                  fill={isHovered ? "#071B2B" : "#FFFFFF"}
                  stroke="#167D8D"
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

        {activePoint && hover && (
          <div
            className={`pointer-events-none absolute z-20 whitespace-nowrap rounded-xl border border-white/10 bg-[#071B2B] px-3 py-2 text-xs text-white shadow-lg transition-[left,top] duration-75 ${tooltipAlignClass}`}
            style={{
              left:
                hover.percentX >= 20 && hover.percentX <= 80
                  ? `${hover.percentX}%`
                  : undefined,
              top: `calc(${Math.max(hover.percentY, 24)}% - 54px)`,
            }}
          >
            <div className="flex items-center gap-2">
              <span className="font-semibold">
                {formatMonthLabel(activePoint.month)}
              </span>
              <span className="text-[#B9E4E8]">
                {activePoint.total} dokumen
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
  );
}

function StatusDistributionChart({
  data,
  animKey,
  activeStatus,
  onSelectStatus,
}: {
  data: DepartmentReportStatusBucket[];
  animKey: number;
  activeStatus: string | null;
  onSelectStatus: (status: string | null) => void;
}) {
  const [hover, setHover] = useState<{
    index: number;
    x: number;
    y: number;
    containerWidth: number;
  } | null>(null);

  const total = data.reduce((sum, item) => sum + item.total, 0);

  if (total === 0) {
    return (
      <div className="flex h-60 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70 text-center">
        <Files size={24} className="text-slate-300" />
        <p className="mt-2 text-sm font-medium text-slate-600">
          Belum ada dokumen departemen
        </p>
      </div>
    );
  }

  const activeItem = hover !== null ? data[hover.index] : null;
  const activePercent = activeItem
    ? Math.round((activeItem.total / total) * 100)
    : 0;

  return (
    <div
      key={animKey}
      className="relative space-y-2.5 select-none"
      onMouseLeave={() => setHover(null)}
    >
      {data.map((item, idx) => {
        const percent = total > 0 ? Math.round((item.total / total) * 100) : 0;
        const color = STATUS_BAR_COLORS[item.status] ?? "#167D8D";
        const isHovered = hover?.index === idx;
        const isSelected = activeStatus === item.status;
        const dimmed =
          (activeStatus !== null && !isSelected) ||
          (activeStatus === null && hover !== null && !isHovered);

        return (
          <button
            key={item.status}
            type="button"
            onClick={() => onSelectStatus(isSelected ? null : item.status)}
            aria-pressed={isSelected}
            className={`group/bar w-full space-y-1.5 rounded-xl px-2 py-1.5 text-left transition-all duration-200 ${
              isSelected
                ? "bg-[#B9E4E8]/30 ring-1 ring-[#167D8D]/40"
                : "hover:translate-x-0.5 hover:bg-slate-50"
            }`}
            onMouseMove={(event) => {
              const container = event.currentTarget.parentElement;
              if (!container) return;
              const containerRect = container.getBoundingClientRect();
              setHover({
                index: idx,
                x: event.clientX - containerRect.left,
                y: event.clientY - containerRect.top,
                containerWidth: containerRect.width,
              });
            }}
          >
            <div className="flex items-center justify-between text-xs">
              <span
                className={`inline-flex items-center gap-1.5 font-medium transition-colors ${
                  isHovered || isSelected ? "text-[#071B2B]" : "text-slate-700"
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full transition-transform duration-200 group-hover/bar:scale-125"
                  style={{ backgroundColor: color }}
                />
                {formatStatusLabel(item.status)}
              </span>
              <span className="tabular-nums text-slate-500">
                <strong className="text-[#071B2B]">{item.total}</strong> (
                {percent}%)
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#EEEEEE]">
              <div
                className="edw-grow-x h-full rounded-full transition-opacity duration-200"
                style={{
                  width: `${item.total > 0 ? Math.max(percent, 2) : 0}%`,
                  backgroundColor: color,
                  opacity: dimmed ? 0.35 : 1,
                  animationDelay: `${idx * 45}ms`,
                }}
              />
            </div>
          </button>
        );
      })}

      <p className="pt-1 text-[11px] text-slate-400">
        Klik status untuk memfilter tabel Recent Documents.
      </p>

      {activeItem && hover && (
        <div
          className="pointer-events-none absolute z-20 whitespace-nowrap rounded-xl border border-white/10 bg-[#071B2B] px-3 py-1.5 text-xs text-white shadow-lg"
          style={{
            left: `${Math.min(
              Math.max(hover.x, 76),
              Math.max(76, hover.containerWidth - 76),
            )}px`,
            top: `${Math.max(hover.y - 42, -8)}px`,
            transform: "translateX(-50%)",
          }}
        >
          <span className="font-semibold">
            {formatStatusLabel(activeItem.status)}
          </span>
          <span className="ml-2 text-[#B9E4E8]">
            {activeItem.total} dokumen ({activePercent}%)
          </span>
        </div>
      )}
    </div>
  );
}

function MonthlyGroupedBarChart({
  labels,
  series,
  animKey,
  ariaLabel,
}: {
  labels: string[];
  series: Array<{ name: string; color: string; values: number[] }>;
  animKey: number;
  ariaLabel: string;
}) {
  const [hover, setHover] = useState<{
    index: number;
    percentX: number;
  } | null>(null);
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
      <div className="flex h-52 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70 text-center">
        <FileClock size={22} className="text-slate-300" />
        <p className="mt-2 text-sm font-medium text-slate-600">
          Belum ada aktivitas 12 bulan terakhir
        </p>
      </div>
    );
  }

  const handleBarAreaMouseMove = (event: ReactMouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || labels.length === 0) return;

    const ratio = (event.clientX - rect.left) / rect.width;
    const rawIdx = Math.floor(ratio * labels.length);
    const index = Math.min(Math.max(rawIdx, 0), labels.length - 1);
    const percentX = ((index + 0.5) / labels.length) * 100;

    setHover({ index, percentX });
  };

  const tooltipAlignClass =
    hover && hover.percentX < 22
      ? "left-0 translate-x-0"
      : hover && hover.percentX > 78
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
                  ? "border-slate-200 bg-slate-50 text-slate-400 line-through opacity-70"
                  : "border-slate-200/80 bg-white text-slate-700 hover:border-[#167D8D]/40 hover:shadow-sm"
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
        onMouseMove={handleBarAreaMouseMove}
        onMouseLeave={() => setHover(null)}
      >
        <div
          key={animKey}
          className="flex h-44 items-end gap-1.5 border-b border-slate-200 pb-1 pt-4"
          role="img"
          aria-label={ariaLabel}
        >
          {labels.map((label, idx) => {
            const isHovered = hover?.index === idx;
            return (
              <div
                key={label}
                className={`flex h-full flex-1 flex-col items-center justify-end gap-1 rounded-t-md transition-colors duration-150 ${
                  isHovered ? "bg-[#B9E4E8]/25" : ""
                }`}
              >
                <div className="flex h-full w-full items-end justify-center gap-0.5">
                  {visibleSeries.map((item, sIdx) => {
                    const value = item.values[idx] ?? 0;
                    const heightPct = (value / maxVal) * 100;
                    return (
                      <div
                        key={item.name}
                        className="edw-grow-y w-full max-w-[12px] rounded-t transition-[height,opacity] duration-500 ease-out"
                        style={{
                          height: `${value > 0 ? Math.max(heightPct, 6) : 0}%`,
                          backgroundColor: item.color,
                          opacity: hover === null || isHovered ? 1 : 0.4,
                          animationDelay: `${idx * 22 + sIdx * 30}ms`,
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {hover !== null && (
          <div
            className={`pointer-events-none absolute -top-2 z-20 whitespace-nowrap rounded-xl border border-white/10 bg-[#071B2B] px-3 py-2 text-[11px] text-white shadow-lg transition-[left] duration-75 ${tooltipAlignClass}`}
            style={{
              left:
                hover.percentX >= 22 && hover.percentX <= 78
                  ? `${hover.percentX}%`
                  : undefined,
            }}
          >
            <p className="font-semibold text-white">
              {formatMonthLabel(labels[hover.index])}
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
                    {item.values[hover.index]}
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
              hover?.index === idx ? "font-semibold text-[#071B2B]" : ""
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

function ApprovalActivityChart({
  data,
  animKey,
}: {
  data: DepartmentReportApprovalMonthlyItem[];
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
          name: "Returned/Rejected",
          color: "#071B2B",
          values: data.map((item) => item.returned + item.rejected),
        },
      ]}
    />
  );
}

function SignatureActivityChart({
  data,
  animKey,
}: {
  data: DepartmentReportSignatureMonthlyItem[];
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

interface KpiCardItem {
  label: string;
  value: number;
  icon: typeof Files;
  accent: string;
  scrollTargetId?: string;
}

function ReactiveKpiCard({
  card,
  onAction,
}: {
  card: KpiCardItem;
  onAction: () => void;
}) {
  const Icon = card.icon;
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
      rx: -normY * 7,
      ry: normX * 7,
    });
  };

  const transformStyle = hovered
    ? `perspective(900px) rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg) translateY(${pressed ? "0px" : "-3px"}) scale(${pressed ? "0.985" : "1"})`
    : "perspective(900px) rotateX(0deg) rotateY(0deg) translateY(0px) scale(1)";

  return (
    <div className="edw-rise">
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
        className="group relative w-full overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-5 text-left shadow-sm hover:border-[#167D8D]/40 hover:shadow-[0_14px_30px_-14px_rgba(7,27,43,0.2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#167D8D]/40"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-opacity duration-300"
          style={{
            opacity: hovered ? 1 : 0,
            background: `radial-gradient(200px circle at ${cursor.x}px ${cursor.y}px, rgba(22, 125, 141, 0.13), transparent 70%)`,
          }}
        />

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/50 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-[320%]"
        />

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
            {card.label}
          </p>
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-transform duration-300 group-hover:-rotate-3 group-hover:scale-110 ${card.accent}`}
          >
            <Icon size={18} />
          </div>
        </div>
        <p className="relative z-10 mt-3 text-3xl font-bold tabular-nums text-[#071B2B]">
          <AnimatedNumber value={card.value} />
        </p>
      </button>
    </div>
  );
}

export default function DepartmentHeadDashboard({
  onNavigate,
}: DepartmentHeadDashboardProps) {
  const [report, setReport] = useState<DepartmentReportResponse | null>(null);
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
  const highlightTimerRef = useRef<number | null>(null);

  const loadReport = useCallback(async (isRefresh = false) => {
    const reqId = ++requestIdRef.current;

    setError("");
    setShowProgress(true);
    setRevealStep(0);

    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      const data = await DepartmentDashboardService.getReport();
      if (reqId !== requestIdRef.current) return;

      setReport(data);
      setLastUpdated(new Date());
      setAnimKey((prev) => prev + 1);
    } catch (err) {
      if (reqId !== requestIdRef.current) return;

      setError(
        err instanceof Error
          ? err.message
          : "Gagal memuat data dashboard departemen.",
      );

      // Jika refresh gagal dan data lama masih ada, tetap tampilkan panel lama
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
    void loadReport(false);
  }, [loadReport]);

  // Progressive panel-by-panel reveal setelah data diterima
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
      // 5 KPI cards cepat beruntun (85ms), lalu tiap panel besar (165ms)
      const stepDelay = revealStep < 5 ? 85 : 165;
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

  const filteredDocuments = useMemo(() => {
    if (!report) return [];
    const query = docSearch.trim().toLowerCase();

    return report.recentDocuments.filter((doc) => {
      if (selectedStatusFilter && doc.status !== selectedStatusFilter) {
        return false;
      }
      if (!query) return true;

      return (
        doc.title.toLowerCase().includes(query) ||
        doc.documentNumber.toLowerCase().includes(query) ||
        (doc.documentType?.name ?? "").toLowerCase().includes(query) ||
        (doc.owner?.fullName ?? "").toLowerCase().includes(query)
      );
    });
  }, [report, docSearch, selectedStatusFilter]);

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

  const handleStatusSelect = (status: string | null) => {
    setSelectedStatusFilter(status);
    if (status) {
      scrollToSection("recent-documents-section");
    }
  };

  // Error penuh hanya saat load awal gagal & belum ada data sama sekali
  if (!loading && !refreshing && !report && error) {
    return (
      <>
        <style>{DASHBOARD_KEYFRAMES}</style>
        <div className="edw-rise mx-auto max-w-3xl rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
            <AlertCircle size={24} />
          </div>
          <h2 className="mt-4 text-lg font-bold text-[#071B2B]">
            Dashboard Departemen Tidak Dapat Dimuat
          </h2>
          <p className="mt-2 text-sm text-slate-500">{error}</p>
          <button
            type="button"
            onClick={() => void loadReport(false)}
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
    ? 12
    : Math.round((revealStep / TOTAL_REVEAL_STEPS) * 100);
  const isComplete = !isFetching && revealStep >= TOTAL_REVEAL_STEPS;

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <style>{DASHBOARD_KEYFRAMES}</style>

      {/* Header Departemen (Simple & Flat + Progressive Load Bar) */}
      <header className="relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white px-6 py-5 shadow-sm sm:px-7">

        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#B9E4E8]/35 text-[#167D8D]">
              <Building2 size={22} />
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[#071B2B]">
                  {report?.department.code ?? "—"}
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
                Department Overview
              </h1>
              <p className="mt-0.5 text-xs text-slate-500 sm:text-sm">
                {report
                  ? `${report.department.name} • Ringkasan aktivitas 12 bulan terakhir (WIB / Asia/Jakarta)`
                  : "Menyiapkan ringkasan aktivitas 12 bulan terakhir (WIB / Asia/Jakarta)"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadReport(Boolean(report))}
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
            <div className="edw-progress-sweep h-full w-1/3 rounded-full bg-gradient-to-r from-[#071B2B] via-[#167D8D] to-[#B9E4E8]" />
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

      {/* Inline error saat refresh gagal (data lama tetap terlihat) */}
      {error && report && (
        <div
          role="alert"
          className="edw-rise flex flex-col gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-center gap-2">
            <AlertCircle size={16} className="shrink-0" />
            <span>Gagal memperbarui data: {error}</span>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void loadReport(true)}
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

      {/* Reactive KPI Cards (Step 1..5) */}
      <section
        aria-label="Ringkasan KPI Departemen"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5"
      >
        {KPI_META.map((meta, idx) => {
          const step = REVEAL_STEPS.KPI_START + idx;
          if (!isPanelReady(step) || !report) {
            return (
              <KpiLoadingCard
                key={meta.key}
                label={meta.label}
                icon={meta.icon}
                state={getLoadingState(step)}
              />
            );
          }

          return (
            <ReactiveKpiCard
              key={`${meta.key}-${animKey}`}
              card={{
                label: meta.label,
                value: report.overview[meta.key],
                icon: meta.icon,
                accent: meta.accent,
                scrollTargetId: meta.scrollTargetId,
              }}
              onAction={() => scrollToSection(meta.scrollTargetId)}
            />
          );
        })}
      </section>

      {/* Upload Trend (Step 6) & Status Distribution (Step 7) */}
      <section className="grid gap-6 lg:grid-cols-3">
        {isPanelReady(REVEAL_STEPS.UPLOAD_TREND) && report ? (
          <InteractivePanel
            id="upload-trend-section"
            className="lg:col-span-2"
            highlighted={highlightedPanel === "upload-trend-section"}
          >
            <div className="mb-4 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#071B2B]">
                  Tren Upload Dokumen (12 Bulan)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Jumlah dokumen baru per bulan dalam zona waktu Asia/Jakarta
                </p>
              </div>
            </div>
            <UploadTrendChart
              data={report.documents.uploadTrend}
              animKey={animKey}
            />
          </InteractivePanel>
        ) : (
          <PanelLoadingCard
            id="upload-trend-section"
            className="lg:col-span-2"
            minHeightClass="min-h-[340px]"
            title="Tren Upload Dokumen (12 Bulan)"
            subtitle="Jumlah dokumen baru per bulan dalam zona waktu Asia/Jakarta"
            state={getLoadingState(REVEAL_STEPS.UPLOAD_TREND)}
          />
        )}

        {isPanelReady(REVEAL_STEPS.STATUS_DIST) && report ? (
          <InteractivePanel
            id="status-distribution-section"
            highlighted={highlightedPanel === "status-distribution-section"}
          >
            <div className="mb-4 flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#071B2B]">
                  Distribusi Status Dokumen
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Komposisi {report.overview.totalDocuments} dokumen departemen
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
            id="status-distribution-section"
            minHeightClass="min-h-[340px]"
            title="Distribusi Status Dokumen"
            subtitle="Komposisi status dokumen departemen"
            state={getLoadingState(REVEAL_STEPS.STATUS_DIST)}
          />
        )}
      </section>

      {/* Approval Activity (Step 8) & Signature Activity (Step 9) */}
      <section className="grid gap-6 lg:grid-cols-2">
        {isPanelReady(REVEAL_STEPS.APPROVAL) && report ? (
          <InteractivePanel
            id="approval-activity-section"
            highlighted={highlightedPanel === "approval-activity-section"}
          >
            <div className="mb-4 flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#071B2B]">
                  Aktivitas Approval Bulanan
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Total {report.approvals.total} pengajuan (
                  {report.approvals.approved} approved,{" "}
                  {report.approvals.inProgress} berjalan)
                </p>
              </div>
            </div>
            <ApprovalActivityChart
              data={report.approvals.monthly}
              animKey={animKey}
            />
          </InteractivePanel>
        ) : (
          <PanelLoadingCard
            id="approval-activity-section"
            minHeightClass="min-h-[310px]"
            title="Aktivitas Approval Bulanan"
            subtitle="Pergerakan pengajuan approval 12 bulan terakhir"
            state={getLoadingState(REVEAL_STEPS.APPROVAL)}
          />
        )}

        {isPanelReady(REVEAL_STEPS.SIGNATURE) && report ? (
          <InteractivePanel
            id="signature-activity-section"
            highlighted={highlightedPanel === "signature-activity-section"}
          >
            <div className="mb-4">
              <h2 className="text-base font-bold text-[#071B2B]">
                Aktivitas Signature Bulanan
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {signatureSummary.submitted} diajukan,{" "}
                {signatureSummary.completed} selesai dalam 12 bulan terakhir
                (WIB)
              </p>
            </div>
            <SignatureActivityChart
              data={report.signatures.monthly}
              animKey={animKey}
            />
          </InteractivePanel>
        ) : (
          <PanelLoadingCard
            id="signature-activity-section"
            minHeightClass="min-h-[310px]"
            title="Aktivitas Signature Bulanan"
            subtitle="Pergerakan pengajuan tanda tangan 12 bulan terakhir (WIB)"
            state={getLoadingState(REVEAL_STEPS.SIGNATURE)}
          />
        )}
      </section>

      {/* Recent Documents (Step 10) */}
      <section aria-label="Dokumen Terbaru Departemen">
        {isPanelReady(REVEAL_STEPS.RECENT_DOCS) && report ? (
          <InteractivePanel
            id="recent-documents-section"
            highlighted={highlightedPanel === "recent-documents-section"}
          >
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-bold text-[#071B2B]">
                  Recent Documents
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Menampilkan {filteredDocuments.length} dari{" "}
                  {report.recentDocuments.length} dokumen terakhir yang
                  diperbarui
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate?.("documents")}
                className="group/link inline-flex w-fit items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#167D8D] transition hover:bg-[#B9E4E8]/25 hover:text-[#071B2B]"
              >
                Lihat Semua
                <ArrowRight
                  size={14}
                  className="transition-transform duration-200 group-hover/link:translate-x-0.5"
                />
              </button>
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
                  placeholder="Cari judul, nomor, tipe, atau owner..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2 pl-9 pr-8 text-xs text-[#071B2B] outline-none transition placeholder:text-slate-400 focus:border-[#167D8D] focus:bg-white focus:ring-2 focus:ring-[#167D8D]/15"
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

              {selectedStatusFilter && (
                <button
                  type="button"
                  onClick={() => setSelectedStatusFilter(null)}
                  className="inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full bg-[#B9E4E8]/40 px-3 py-1.5 text-xs font-semibold text-[#071B2B] transition hover:bg-[#B9E4E8]/70 active:scale-95"
                >
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#167D8D]" />
                  Status: {formatStatusLabel(selectedStatusFilter)}
                  <X size={13} />
                </button>
              )}
            </div>

            {filteredDocuments.length === 0 ? (
              <div className="flex h-44 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70 text-center">
                <FileText size={24} className="text-slate-300" />
                <p className="mt-2 text-sm font-medium text-slate-600">
                  {report.recentDocuments.length === 0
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
                <table className="w-full min-w-[600px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-400">
                      <th className="pb-3 pl-2 pr-4 font-semibold">Dokumen</th>
                      <th className="pb-3 pr-4 font-semibold">Tipe</th>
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
                        style={{ animationDelay: `${idx * 35}ms` }}
                        className="edw-row-in group/row transition-all duration-150 hover:bg-[#B9E4E8]/15 hover:shadow-[inset_3px_0_0_0_#167D8D]"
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
                          {doc.documentType?.name ?? "-"}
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
                            {formatStatusLabel(doc.status)}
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
            id="recent-documents-section"
            minHeightClass="min-h-[260px]"
            title="Recent Documents"
            subtitle="Daftar dokumen departemen terakhir yang diperbarui"
            state={getLoadingState(REVEAL_STEPS.RECENT_DOCS)}
          />
        )}
      </section>
    </div>
  );
}
