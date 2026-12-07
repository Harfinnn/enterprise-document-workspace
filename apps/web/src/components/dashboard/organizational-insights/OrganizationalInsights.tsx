import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Building2,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Users,
} from "lucide-react";
import { apiFetch } from "../../../services/api";

const API_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

interface RoleDistribution {
  roleId: string;
  roleCode: string;
  roleName: string;
  isSystem: boolean;
  userCount: number;
  activeUserCount: number;
  inactiveUserCount: number;
  permissionCount: number;
  userPercentage: number;
}
interface DepartmentRole {
  roleId: string;
  roleCode: string;
  roleName: string;
  userCount: number;
}
interface DepartmentAnalysis {
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  isActive: boolean;
  totalUsers: number;
  activeUsers: number;
  inactiveUsers: number;
  usersWithoutRole: number;
  roleDistribution: DepartmentRole[];
}
interface OrganizationalInsightsData {
  overview: {
    totalRoles: number;
    systemRoles: number;
    customRoles: number;
    totalUsers: number;
    activeUsers: number;
    inactiveUsers: number;
    usersWithRole: number;
    usersWithoutRole: number;
    totalDepartments: number;
    activeDepartments: number;
    totalPermissions: number;
    assignedRoleCount: number;
    unusedRoleCount: number;
  };
  roleDistribution: RoleDistribution[];
  departmentAnalysis: DepartmentAnalysis[];
  permissionInsights: {
    totalPermissions: number;
    assignedPermissions: number;
    unassignedPermissions: number;
    permissionsByModule: {
      module: string;
      permissionCount: number;
      assignedPermissionCount: number;
      unassignedPermissionCount: number;
    }[];
    rolePermissionDistribution: {
      roleId: string;
      roleCode: string;
      roleName: string;
      permissionCount: number;
      permissionPercentage: number;
    }[];
  };
  roleUtilization: {
    mostUsedRoles: RoleDistribution[];
    leastUsedRoles: RoleDistribution[];
    unusedRoles: RoleDistribution[];
  };
  accessCoverage: {
    usersWithoutRole: number;
    usersWithoutDepartment: number;
    departmentsWithoutUsers: number;
    departmentsWithoutActiveUsers: number;
    rolesWithoutUsers: number;
    permissionsWithoutRole: number;
  };
}
interface InsightsResponse {
  success: boolean;
  data: OrganizationalInsightsData;
}

const numberFormat = new Intl.NumberFormat("id-ID");
const formatNumber = (value: number) => numberFormat.format(value);
const formatPercent = (value: number) =>
  `${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 }).format(value)}%`;

function Card({
  label,
  value,
  icon,
}: {
  label: string;
  value: number;
  icon?: "roles" | "users" | "department" | "permission";
}) {
  const Icon =
    icon === "users"
      ? Users
      : icon === "department"
        ? Building2
        : icon === "permission"
          ? KeyRound
          : ShieldCheck;
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-slate-500">{label}</p>
        <Icon size={17} className="shrink-0 text-edw-teal" />
      </div>
      <p className="mt-2 text-2xl font-bold text-edw-navy">
        {formatNumber(value)}
      </p>
    </article>
  );
}

function EmptyRows({ columns, text }: { columns: number; text: string }) {
  return (
    <tr>
      <td
        colSpan={columns}
        className="px-4 py-8 text-center text-sm text-slate-500"
      >
        {text}
      </td>
    </tr>
  );
}

export default function OrganizationalInsights() {
  const [data, setData] = useState<OrganizationalInsightsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (refresh = false) => {
    if (refresh) setRefreshing(true);
    else setLoading(true);

    setError("");

    try {
      const response = await apiFetch(
        `${API_URL}/access-control/organizational-insights`,
      );

      const result = (await response.json().catch(() => null)) as
        | InsightsResponse
        | { message?: string }
        | null;

      if (!response.ok) {
        throw new Error(
          result && "message" in result
            ? result.message || "Gagal memuat Organizational Insights."
            : "Gagal memuat Organizational Insights.",
        );
      }

      if (!result || !("data" in result) || !result.data) {
        throw new Error("Format data Organizational Insights tidak valid.");
      }

      setData(result.data);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Gagal memuat Organizational Insights.",
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    Promise.resolve().then(() => {
      if (cancelled) return;
      void load();
    });

    return () => {
      cancelled = true;
    };
  }, [load]);

  if (loading)
    return (
      <div className="flex min-h-64 items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white text-sm text-slate-500">
        <Loader2 size={20} className="animate-spin text-edw-teal" />
        Memuat data organisasi…
      </div>
    );

  if (!data && error)
    return (
      <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center">
        <AlertCircle size={24} className="mx-auto text-rose-500" />
        <p className="mt-3 text-sm text-rose-700">{error}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="mt-4 rounded-lg bg-edw-navy px-4 py-2 text-sm font-semibold text-white"
        >
          Coba lagi
        </button>
      </div>
    );
  if (!data)
    return (
      <div className="rounded-2xl bg-white p-8 text-center text-sm text-slate-500">
        Belum ada data Organizational Insights.
      </div>
    );

  const overviewCards = [
    ["Total Roles", data.overview.totalRoles, "roles"],
    ["System Roles", data.overview.systemRoles, "roles"],
    ["Custom Roles", data.overview.customRoles, "roles"],
    ["Total Users", data.overview.totalUsers, "users"],
    ["Active Users", data.overview.activeUsers, "users"],
    ["Inactive Users", data.overview.inactiveUsers, "users"],
    ["Users With Role", data.overview.usersWithRole, "users"],
    ["Users Without Role", data.overview.usersWithoutRole, "users"],
    ["Total Departments", data.overview.totalDepartments, "department"],
    ["Active Departments", data.overview.activeDepartments, "department"],
    ["Total Permissions", data.overview.totalPermissions, "permission"],
    ["Unused Roles", data.overview.unusedRoleCount, "roles"],
  ] as const;
  const coverageCards = [
    ["Users Without Role", data.accessCoverage.usersWithoutRole],
    ["Users Without Department", data.accessCoverage.usersWithoutDepartment],
    ["Departments Without Users", data.accessCoverage.departmentsWithoutUsers],
    [
      "Departments Without Active Users",
      data.accessCoverage.departmentsWithoutActiveUsers,
    ],
    ["Roles Without Users", data.accessCoverage.rolesWithoutUsers],
    ["Permissions Without Role", data.accessCoverage.permissionsWithoutRole],
  ] as const;
  const roleList = (rows: RoleDistribution[]) =>
    rows.length ? (
      rows.map((role) => (
        <li
          key={role.roleId}
          className="flex items-center justify-between gap-3 border-b border-slate-100 py-2 last:border-0"
        >
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-edw-navy">
              {role.roleName}
            </span>
            <span className="text-xs text-slate-500">{role.roleCode}</span>
          </span>
          <span className="rounded-full bg-[#B9E4E8]/40 px-2.5 py-1 text-xs font-bold text-edw-teal">
            {formatNumber(role.userCount)} users
          </span>
        </li>
      ))
    ) : (
      <li className="py-5 text-center text-sm text-slate-500">
        Tidak ada role pada kategori ini.
      </li>
    );

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-lg font-bold text-edw-navy">
            Organizational Insights
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Ringkasan aktual distribusi role, user, department, dan permission.
          </p>
        </div>
        <button
          type="button"
          disabled={refreshing}
          onClick={() => void load(true)}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-edw-navy hover:border-edw-teal disabled:opacity-50"
        >
          <RefreshCw size={16} className={refreshing ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>
      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700"
        >
          <AlertCircle size={17} />
          {error}
        </div>
      )}

      <section>
        <h3 className="mb-3 font-bold text-edw-navy">Overview</h3>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          {overviewCards.map(([label, value, icon]) => (
            <Card key={label} label={label} value={value} icon={icon} />
          ))}
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="border-b border-slate-100 p-4">
          <h3 className="font-bold text-edw-navy">Role Distribution</h3>
          <p className="mt-1 text-xs text-slate-500">
            Persentase menggunakan total user sebagai denominator; user
            multi-role dapat tercatat pada beberapa role.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-left">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3 text-right">Total Users</th>
                <th className="px-4 py-3 text-right">Active</th>
                <th className="px-4 py-3 text-right">Inactive</th>
                <th className="px-4 py-3 text-right">User %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.roleDistribution.length ? (
                data.roleDistribution.map((role) => (
                  <tr key={role.roleId}>
                    <td className="px-4 py-3">
                      <span className="font-semibold text-edw-navy">
                        {role.roleName}
                      </span>
                      <span className="ml-2 text-xs text-slate-400">
                        {role.roleCode}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {formatNumber(role.userCount)}
                    </td>
                    <td className="px-4 py-3 text-right text-emerald-700">
                      {formatNumber(role.activeUserCount)}
                    </td>
                    <td className="px-4 py-3 text-right text-slate-500">
                      {formatNumber(role.inactiveUserCount)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <div className="h-2 w-20 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-edw-teal"
                            style={{
                              width: `${Math.min(role.userPercentage, 100)}%`,
                            }}
                          />
                        </div>
                        {formatPercent(role.userPercentage)}
                      </div>
                    </td>
                  </tr>
                ))
              ) : (
                <EmptyRows columns={5} text="Belum ada role." />
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <div>
          <h3 className="font-bold text-edw-navy">Department Analysis</h3>
          <p className="mt-1 text-sm text-slate-500">
            Role distribution dihitung dari User.departmentId.
          </p>
        </div>
        {data.departmentAnalysis.length ? (
          <div className="grid gap-4 xl:grid-cols-2">
            {data.departmentAnalysis.map((department) => (
              <article
                key={department.departmentId}
                className="rounded-2xl border border-slate-200 bg-white p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h4 className="font-bold text-edw-navy">
                      {department.departmentName}
                    </h4>
                    <p className="text-xs text-slate-500">
                      {department.departmentCode} ·{" "}
                      {department.isActive ? "Aktif" : "Tidak aktif"}
                    </p>
                  </div>
                  <span className="rounded-full bg-[#B9E4E8]/40 px-2.5 py-1 text-xs font-semibold text-edw-teal">
                    {formatNumber(department.totalUsers)} users
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                  <p className="rounded-lg bg-slate-50 p-2">
                    Aktif <b>{formatNumber(department.activeUsers)}</b>
                  </p>
                  <p className="rounded-lg bg-slate-50 p-2">
                    Nonaktif <b>{formatNumber(department.inactiveUsers)}</b>
                  </p>
                  <p className="rounded-lg bg-slate-50 p-2">
                    Tanpa role{" "}
                    <b>{formatNumber(department.usersWithoutRole)}</b>
                  </p>
                </div>
                <h5 className="mt-4 text-xs font-bold uppercase tracking-wide text-slate-500">
                  Role Distribution
                </h5>
                {department.roleDistribution.length ? (
                  <ul className="mt-1 divide-y divide-slate-100">
                    {department.roleDistribution.map((role) => (
                      <li
                        key={role.roleId}
                        className="flex justify-between gap-3 py-2 text-sm"
                      >
                        <span className="truncate text-slate-600">
                          {role.roleName}
                        </span>
                        <b className="text-edw-navy">
                          {formatNumber(role.userCount)}
                        </b>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="py-4 text-center text-sm text-slate-500">
                    Tidak ada role.
                  </p>
                )}
              </article>
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Belum ada department.
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h3 className="font-bold text-edw-navy">Permission Insights</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Card
            label="Total Permissions"
            value={data.permissionInsights.totalPermissions}
            icon="permission"
          />
          <Card
            label="Assigned Permissions"
            value={data.permissionInsights.assignedPermissions}
            icon="permission"
          />
          <Card
            label="Unassigned Permissions"
            value={data.permissionInsights.unassignedPermissions}
            icon="permission"
          />
        </div>
        <div className="grid gap-4 xl:grid-cols-2">
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <h4 className="border-b border-slate-100 p-4 font-semibold text-edw-navy">
              Permission by Module
            </h4>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[500px] text-left text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Module</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3 text-right">Assigned</th>
                    <th className="px-4 py-3 text-right">Unassigned</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.permissionInsights.permissionsByModule.length ? (
                    data.permissionInsights.permissionsByModule.map(
                      (module) => (
                        <tr key={module.module}>
                          <td className="px-4 py-3 font-medium">
                            {module.module}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {formatNumber(module.permissionCount)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {formatNumber(module.assignedPermissionCount)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {formatNumber(module.unassignedPermissionCount)}
                          </td>
                        </tr>
                      ),
                    )
                  ) : (
                    <EmptyRows columns={4} text="Belum ada permission." />
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <h4 className="border-b border-slate-100 p-4 font-semibold text-edw-navy">
              Permission by Role
            </h4>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[430px] text-left text-sm">
                <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3 text-right">Permissions</th>
                    <th className="px-4 py-3 text-right">Coverage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.permissionInsights.rolePermissionDistribution.length ? (
                    data.permissionInsights.rolePermissionDistribution.map(
                      (role) => (
                        <tr key={role.roleId}>
                          <td className="px-4 py-3">
                            <span className="font-medium">{role.roleName}</span>
                            <span className="block text-xs text-slate-400">
                              {role.roleCode}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            {formatNumber(role.permissionCount)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {formatPercent(role.permissionPercentage)}
                          </td>
                        </tr>
                      ),
                    )
                  ) : (
                    <EmptyRows columns={3} text="Belum ada role." />
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      <section>
        <h3 className="mb-3 font-bold text-edw-navy">Role Utilization</h3>
        <div className="grid gap-4 lg:grid-cols-3">
          <article className="rounded-2xl border border-slate-200 bg-white p-4">
            <h4 className="font-semibold text-edw-navy">Most Used Roles</h4>
            <ul className="mt-2">
              {roleList(data.roleUtilization.mostUsedRoles)}
            </ul>
          </article>
          <article className="rounded-2xl border border-slate-200 bg-white p-4">
            <h4 className="font-semibold text-edw-navy">Least Used Roles</h4>
            <ul className="mt-2">
              {roleList(data.roleUtilization.leastUsedRoles)}
            </ul>
          </article>
          <article className="rounded-2xl border border-slate-200 bg-white p-4">
            <h4 className="font-semibold text-edw-navy">Unused Roles</h4>
            <ul className="mt-2">
              {roleList(data.roleUtilization.unusedRoles)}
            </ul>
          </article>
        </div>
      </section>

      <section>
        <h3 className="mb-3 font-bold text-edw-navy">Access Coverage</h3>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {coverageCards.map(([label, value]) => (
            <Card key={label} label={label} value={value} />
          ))}
        </div>
      </section>
    </div>
  );
}
