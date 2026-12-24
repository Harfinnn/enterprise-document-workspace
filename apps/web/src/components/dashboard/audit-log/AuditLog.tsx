import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Users,
  ShieldAlert,
  CalendarCheck,
  Search,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Eye,
  X,
  FileText,
  UserRound,
  Globe,
  Monitor,
  Clock,
  Filter,
  AlertCircle,
  ClipboardList,
} from "lucide-react";

import { apiFetch } from "../../../services/api";
import { CustomSelect, type SelectOption } from "../../ui/CustomSelect";
import DatePicker from "../../ui/DatePicker";
import PageHeader from "../PageHeader";

const limitOptions: SelectOption[] = [
  { value: "10", label: "10 / page" },
  { value: "25", label: "25 / page" },
  { value: "50", label: "50 / page" },
  { value: "100", label: "100 / page" },
];

// ==========================================
// TYPES
// ==========================================

interface AuditActor {
  id: string;
  fullName: string;
  email: string;
  employeeNo?: string | null;
  department?: {
    id: string;
    name: string;
    code: string;
  } | null;
  userRoles?: {
    role: {
      code: string;
      name: string;
    };
  }[];
}

interface AuditLogRecord {
  id: string;
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  actor: AuditActor | null;
}

interface AuditStatistics {
  totalActivities: number;
  todayActivities: number;
  uniqueUsers: number;
  securityEvents: number;
}

interface AuditPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

interface AuditListResponse {
  data: AuditLogRecord[];
  pagination: AuditPagination;
}

interface AuditQuery {
  page: number;
  limit: number;
  search: string;
  action: string;
  entityType: string;
  startDate: string;
  endDate: string;
}

// ==========================================
// API CONFIG
// ==========================================

const API_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

const INITIAL_PAGINATION: AuditPagination = {
  page: 1,
  limit: 10,
  total: 0,
  totalPages: 0,
  hasNextPage: false,
  hasPreviousPage: false,
};

const INITIAL_QUERY: AuditQuery = {
  page: 1,
  limit: 10,
  search: "",
  action: "",
  entityType: "",
  startDate: "",
  endDate: "",
};

// ==========================================
// HELPERS
// ==========================================

function formatDate(date: string) {
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(date));
}

function getActionColor(action: string) {
  const value = action.toUpperCase();

  if (
    value.includes("DELETE") ||
    value.includes("FAILED") ||
    value.includes("REVOKE")
  ) {
    return "bg-red-50 text-red-600 border-red-100";
  }

  if (value.includes("CREATE") || value.includes("UPLOAD")) {
    return "bg-emerald-50 text-emerald-600 border-emerald-100";
  }

  if (value.includes("UPDATE") || value.includes("EDIT")) {
    return "bg-amber-50 text-amber-600 border-amber-100";
  }

  if (value.includes("LOGIN") || value.includes("AUTH")) {
    return "bg-blue-50 text-blue-600 border-blue-100";
  }

  return "bg-slate-100 text-slate-600 border-slate-200";
}

function formatAction(action: string) {
  return action
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function formatEntity(entity: string) {
  return entity
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

// ==========================================
// MAIN COMPONENT
// ==========================================

export default function AuditLog() {
  const [records, setRecords] = useState<AuditLogRecord[]>([]);
  const [statistics, setStatistics] = useState<AuditStatistics>({
    totalActivities: 0,
    todayActivities: 0,
    uniqueUsers: 0,
    securityEvents: 0,
  });

  const [pagination, setPagination] =
    useState<AuditPagination>(INITIAL_PAGINATION);

  const [query, setQuery] = useState<AuditQuery>(INITIAL_QUERY);
  const [searchInput, setSearchInput] = useState("");

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const [selectedRecord, setSelectedRecord] = useState<AuditLogRecord | null>(
    null,
  );

  const [detailLoading, setDetailLoading] = useState(false);

  // ==========================================
  // FETCH AUDIT LOGS
  // ==========================================

  const fetchAuditLogs = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const params = new URLSearchParams({
        page: String(query.page),
        limit: String(query.limit),
      });

      if (query.search.trim()) {
        params.set("search", query.search.trim());
      }

      if (query.action) {
        params.set("action", query.action);
      }

      if (query.entityType) {
        params.set("entityType", query.entityType);
      }

      if (query.startDate) {
        params.set("startDate", query.startDate);
      }

      if (query.endDate) {
        params.set("endDate", query.endDate);
      }

      const response = await apiFetch(
        `${API_URL}/audit-logs?${params.toString()}`,
      );

      if (!response.ok) {
        throw new Error(
          response.status === 403
            ? "You do not have permission to access audit logs."
            : "Failed to retrieve audit logs.",
        );
      }

      const result: AuditListResponse = await response.json();

      setRecords(result.data ?? []);
      setPagination(result.pagination ?? INITIAL_PAGINATION);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "An unexpected error occurred.",
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [query]);

  // ==========================================
  // FETCH STATISTICS
  // ==========================================

  const fetchStatistics = useCallback(async () => {
    try {
      const response = await apiFetch(`${API_URL}/audit-logs/statistics`);

      if (!response.ok) return;

      const result: AuditStatistics = await response.json();

      setStatistics(result);
    } catch {
      // Statistics are independent from the activity list.
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      fetchAuditLogs();
    }, 300);

    return () => window.clearTimeout(timer);
  }, [fetchAuditLogs]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchStatistics();
    }, 0);

    return () => window.clearTimeout(timer);
  }, [fetchStatistics]);

  // ==========================================
  // SEARCH
  // ==========================================

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery((previous) => ({
        ...previous,
        page: 1,
        search: searchInput,
      }));
    }, 400);

    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // ==========================================
  // FILTER HANDLERS
  // ==========================================

  const updateFilter = (
    key: "action" | "entityType" | "startDate" | "endDate",
    value: string,
  ) => {
    setQuery((previous) => ({
      ...previous,
      [key]: value,
      page: 1,
    }));
  };

  const resetFilters = () => {
    setSearchInput("");
    setQuery(INITIAL_QUERY);
  };

  const handleRefresh = async () => {
    setRefreshing(true);

    await Promise.all([fetchAuditLogs(), fetchStatistics()]);
  };

  // ==========================================
  // DETAIL
  // ==========================================

  const handleOpenDetail = async (id: string) => {
    setSelectedRecord(null);
    setDetailLoading(true);

    try {
      const response = await apiFetch(`${API_URL}/audit-logs/${id}`);

      if (!response.ok) {
        throw new Error("Failed to retrieve activity details.");
      }

      const result: AuditLogRecord = await response.json();

      setSelectedRecord(result);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to retrieve activity details.",
      );
    } finally {
      setDetailLoading(false);
    }
  };

  // ==========================================
  // STATISTIC CARDS
  // ==========================================

  const statisticCards = [
    {
      label: "Total Activities",
      value: statistics.totalActivities,
      icon: Activity,
      iconStyle: "bg-blue-50 text-blue-600",
    },
    {
      label: "Unique Users",
      value: statistics.uniqueUsers,
      icon: Users,
      iconStyle: "bg-teal-50 text-edw-teal",
    },
    {
      label: "Security Events",
      value: statistics.securityEvents,
      icon: ShieldAlert,
      iconStyle: "bg-red-50 text-red-500",
    },
    {
      label: "Today's Activities",
      value: statistics.todayActivities,
      icon: CalendarCheck,
      iconStyle: "bg-amber-50 text-amber-600",
    },
  ];

  // ==========================================
  // RENDER
  // ==========================================

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* PAGE HEADER */}
      <PageHeader
        icon={ClipboardList}
        title="Audit Log"
        description="Monitor and track workspace activities."
        actions={
          <button
            type="button"
            onClick={handleRefresh}
            disabled={loading || refreshing}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw size={16} className={refreshing ? "animate-spin" : ""} />
            Refresh
          </button>
        }
      />

      {/* STATISTICS */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {statisticCards.map((card) => {
          const Icon = card.icon;

          return (
            <div
              key={card.label}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
            >
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-slate-500">
                  {card.label}
                </p>

                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-xl ${card.iconStyle}`}
                >
                  <Icon size={19} />
                </div>
              </div>

              <p className="mt-4 text-2xl font-bold text-edw-navy">
                {card.value.toLocaleString("id-ID")}
              </p>

              <p className="mt-1 text-xs text-slate-400">Recorded activities</p>
            </div>
          );
        })}
      </div>

      {/* ACTIVITY TABLE */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {/* TABLE HEADER */}
        <div className="border-b border-slate-100 p-5">
          <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
            <div>
              <h2 className="font-bold text-edw-navy">Activity History</h2>

              <p className="mt-1 text-xs text-slate-400">
                Complete history of activities recorded in EDW.
              </p>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              {/* SEARCH */}
              <div className="relative min-w-0 sm:w-64">
                <Search
                  size={17}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />

                <input
                  type="text"
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder="Search activity, user, IP..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-3 text-sm outline-none transition focus:border-edw-teal focus:bg-white focus:ring-2 focus:ring-edw-teal/10"
                />
              </div>

              {/* LIMIT */}
              <CustomSelect
                ariaLabel="Jumlah log per halaman"
                options={limitOptions}
                value={String(query.limit)}
                onChange={(nextValue) =>
                  setQuery((previous) => ({
                    ...previous,
                    limit: Number(nextValue),
                    page: 1,
                  }))
                }
                className="sm:w-36"
              />
            </div>
          </div>

          {/* FILTERS */}
          <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <div className="flex size-8 items-center justify-center rounded-lg bg-teal-50 text-edw-teal">
                  <Filter size={16} />
                </div>
                <div>
                  <p className="text-sm font-semibold text-edw-navy">
                    Filter Activities
                  </p>
                  <p className="text-xs text-slate-400">
                    Filter berdasarkan aktivitas, entitas, dan periode.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-semibold text-edw-teal transition hover:text-edw-navy"
              >
                Reset filters
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div className="min-w-0">
                <label className="mb-1.5 block text-xs font-medium text-slate-500">
                  Action
                </label>
                <input
                  value={query.action}
                  onChange={(event) =>
                    updateFilter("action", event.target.value)
                  }
                  placeholder="e.g. CREATE, UPDATE"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-edw-teal focus:ring-2 focus:ring-edw-teal/10"
                />
              </div>

              <div className="min-w-0">
                <label className="mb-1.5 block text-xs font-medium text-slate-500">
                  Entity Type
                </label>
                <input
                  value={query.entityType}
                  onChange={(event) =>
                    updateFilter("entityType", event.target.value)
                  }
                  placeholder="e.g. DOCUMENT, USER"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-edw-teal focus:ring-2 focus:ring-edw-teal/10"
                />
              </div>

              <div className="min-w-0">
                <label className="mb-1.5 block text-xs font-medium text-slate-500">
                  Start Date
                </label>
                <DatePicker
                  value={query.startDate}
                  onChange={(value: string) => updateFilter("startDate", value)}
                  clearable
                />
              </div>

              <div className="min-w-0">
                <label className="mb-1.5 block text-xs font-medium text-slate-500">
                  End Date
                </label>
                <DatePicker
                  value={query.endDate}
                  min={query.startDate || undefined}
                  onChange={(value: string) => updateFilter("endDate", value)}
                  clearable
                />
              </div>
            </div>
          </div>
        </div>

        {/* ERROR */}
        {error && (
          <div className="m-5 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4">
            <AlertCircle size={18} className="mt-0.5 shrink-0 text-red-500" />

            <div className="flex-1">
              <p className="text-sm font-semibold text-red-700">
                Unable to load audit logs
              </p>
              <p className="mt-1 text-xs text-red-500">{error}</p>
            </div>

            <button
              type="button"
              onClick={() => setError("")}
              className="text-red-400 hover:text-red-600"
            >
              <X size={17} />
            </button>
          </div>
        )}

        {/* TABLE */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[850px] text-left">
            <thead className="bg-slate-50">
              <tr className="border-b border-slate-100">
                <th className="px-5 py-4 text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Timestamp
                </th>
                <th className="px-5 py-4 text-xs font-semibold uppercase tracking-wide text-slate-400">
                  User
                </th>
                <th className="px-5 py-4 text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Activity
                </th>
                <th className="px-5 py-4 text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Entity
                </th>
                <th className="px-5 py-4 text-xs font-semibold uppercase tracking-wide text-slate-400">
                  IP Address
                </th>
                <th className="px-5 py-4 text-center text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Action
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100">
              {loading ? (
                Array.from({ length: 5 }).map((_, index) => (
                  <tr key={index}>
                    {Array.from({ length: 6 }).map((__, cell) => (
                      <td key={cell} className="px-5 py-5">
                        <div className="h-4 animate-pulse rounded bg-slate-100" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : records.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-16 text-center">
                    <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                      <ClipboardList size={25} />
                    </div>

                    <p className="mt-4 font-semibold text-slate-600">
                      No activities found
                    </p>

                    <p className="mt-1 text-xs text-slate-400">
                      There are no audit records matching your filters.
                    </p>
                  </td>
                </tr>
              ) : (
                records.map((record) => (
                  <tr
                    key={record.id}
                    className="transition-colors hover:bg-slate-50/80"
                  >
                    <td className="whitespace-nowrap px-5 py-4">
                      <div className="flex items-center gap-2">
                        <Clock size={14} className="text-slate-400" />

                        <span className="text-xs font-medium text-slate-600">
                          {formatDate(record.createdAt)}
                        </span>
                      </div>
                    </td>

                    <td className="px-5 py-4">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-50 text-xs font-bold text-edw-teal">
                          {record.actor?.fullName
                            ?.split(" ")
                            .slice(0, 2)
                            .map((name) => name[0])
                            .join("")
                            .toUpperCase() || "SY"}
                        </div>

                        <div className="min-w-0">
                          <p className="max-w-40 truncate text-xs font-semibold text-edw-navy">
                            {record.actor?.fullName || "System / Unknown"}
                          </p>

                          <p className="max-w-40 truncate text-[11px] text-slate-400">
                            {record.actor?.email || "No user information"}
                          </p>
                        </div>
                      </div>
                    </td>

                    <td className="px-5 py-4">
                      <span
                        className={`inline-flex whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${getActionColor(record.action)}`}
                      >
                        {formatAction(record.action)}
                      </span>
                    </td>

                    <td className="px-5 py-4">
                      <p className="text-xs font-medium text-slate-600">
                        {formatEntity(record.entityType)}
                      </p>

                      <p className="mt-1 max-w-32 truncate text-[11px] text-slate-400">
                        {record.entityId || "-"}
                      </p>
                    </td>

                    <td className="whitespace-nowrap px-5 py-4">
                      <span className="text-xs text-slate-500">
                        {record.ipAddress || "-"}
                      </span>
                    </td>

                    <td className="px-5 py-4 text-center">
                      <button
                        type="button"
                        onClick={() => handleOpenDetail(record.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-edw-teal hover:bg-teal-50 hover:text-edw-teal"
                      >
                        <Eye size={14} />
                        Detail
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* PAGINATION */}
        <div className="flex flex-col justify-between gap-3 border-t border-slate-100 px-5 py-4 sm:flex-row sm:items-center">
          <p className="text-xs text-slate-400">
            Showing{" "}
            <span className="font-semibold text-slate-600">
              {records.length > 0
                ? (pagination.page - 1) * pagination.limit + 1
                : 0}
              {" - "}
              {(pagination.page - 1) * pagination.limit + records.length}
            </span>{" "}
            of{" "}
            <span className="font-semibold text-slate-600">
              {pagination.total}
            </span>{" "}
            activities
          </p>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!pagination.hasPreviousPage || loading}
              onClick={() =>
                setQuery((previous) => ({
                  ...previous,
                  page: previous.page - 1,
                }))
              }
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-30"
            >
              <ChevronLeft size={17} />
            </button>

            <span className="min-w-20 text-center text-xs font-semibold text-slate-600">
              Page {pagination.page} / {Math.max(1, pagination.totalPages)}
            </span>

            <button
              type="button"
              disabled={!pagination.hasNextPage || loading}
              onClick={() =>
                setQuery((previous) => ({
                  ...previous,
                  page: previous.page + 1,
                }))
              }
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-30"
            >
              <ChevronRight size={17} />
            </button>
          </div>
        </div>
      </div>

      {/* DETAIL LOADING */}
      {detailLoading && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/30 backdrop-blur-sm">
          <div className="flex items-center gap-3 rounded-2xl bg-white px-6 py-5 shadow-xl">
            <RefreshCw size={19} className="animate-spin text-edw-teal" />
            <span className="text-sm font-medium text-slate-600">
              Loading activity details...
            </span>
          </div>
        </div>
      )}

      {/* DETAIL MODAL */}
      {selectedRecord && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setSelectedRecord(null);
            }
          }}
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-2xl animate-in fade-in zoom-in-95 duration-200">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white px-6 py-5">
              <div>
                <h3 className="font-bold text-edw-navy">Activity Details</h3>

                <p className="mt-1 text-xs text-slate-400">
                  Complete information about this activity.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setSelectedRecord(null)}
                className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              >
                <X size={19} />
              </button>
            </div>

            <div className="space-y-5 p-6">
              {/* ACTION */}
              <div className="rounded-xl bg-slate-50 p-4">
                <p className="mb-2 text-xs font-medium text-slate-400">
                  Activity
                </p>

                <span
                  className={`inline-flex rounded-lg border px-3 py-1.5 text-sm font-semibold ${getActionColor(selectedRecord.action)}`}
                >
                  {formatAction(selectedRecord.action)}
                </span>
              </div>

              {/* ACTOR */}
              <div>
                <h4 className="mb-3 flex items-center gap-2 text-sm font-bold text-edw-navy">
                  <UserRound size={16} className="text-edw-teal" />
                  User Information
                </h4>

                <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-100 p-4 sm:grid-cols-2">
                  <DetailField
                    label="Full Name"
                    value={selectedRecord.actor?.fullName || "System / Unknown"}
                  />

                  <DetailField
                    label="Email"
                    value={selectedRecord.actor?.email || "-"}
                  />

                  <DetailField
                    label="Employee Number"
                    value={selectedRecord.actor?.employeeNo || "-"}
                  />

                  <DetailField
                    label="Department"
                    value={selectedRecord.actor?.department?.name || "-"}
                  />

                  <DetailField
                    label="Role"
                    value={
                      selectedRecord.actor?.userRoles
                        ?.map((item) => item.role.name)
                        .join(", ") || "-"
                    }
                  />
                </div>
              </div>

              {/* ENTITY */}
              <div>
                <h4 className="mb-3 flex items-center gap-2 text-sm font-bold text-edw-navy">
                  <FileText size={16} className="text-edw-teal" />
                  Entity Information
                </h4>

                <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-100 p-4 sm:grid-cols-2">
                  <DetailField
                    label="Entity Type"
                    value={formatEntity(selectedRecord.entityType)}
                  />

                  <DetailField
                    label="Entity ID"
                    value={selectedRecord.entityId || "-"}
                  />
                </div>
              </div>

              {/* ACCESS INFORMATION */}
              <div>
                <h4 className="mb-3 flex items-center gap-2 text-sm font-bold text-edw-navy">
                  <Globe size={16} className="text-edw-teal" />
                  Access Information
                </h4>

                <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-100 p-4 sm:grid-cols-2">
                  <DetailField
                    label="IP Address"
                    value={selectedRecord.ipAddress || "-"}
                  />

                  <DetailField
                    label="Timestamp"
                    value={formatDate(selectedRecord.createdAt)}
                  />

                  <div className="sm:col-span-2">
                    <DetailField
                      label="User Agent"
                      value={selectedRecord.userAgent || "-"}
                    />
                  </div>
                </div>
              </div>

              {/* METADATA */}
              <div>
                <h4 className="mb-3 flex items-center gap-2 text-sm font-bold text-edw-navy">
                  <Monitor size={16} className="text-edw-teal" />
                  Metadata
                </h4>

                <pre className="overflow-x-auto rounded-xl bg-slate-950 p-4 text-xs leading-relaxed text-teal-300">
                  {selectedRecord.metadata != null
                    ? JSON.stringify(selectedRecord.metadata, null, 2)
                    : "No additional metadata"}
                </pre>
              </div>
            </div>

            <div className="border-t border-slate-100 px-6 py-4 text-right">
              <button
                type="button"
                onClick={() => setSelectedRecord(null)}
                className="rounded-xl bg-edw-navy px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-edw-teal"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ==========================================
// DETAIL FIELD
// ==========================================

function DetailField({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
        {label}
      </p>

      <p className="mt-1 break-all text-sm font-medium text-slate-700">
        {value}
      </p>
    </div>
  );
}
