import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  Eye,
  GitBranch,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ToggleLeft,
  ToggleRight,
  Workflow,
  X,
} from "lucide-react";
import WorkflowFormModal from "./components/WorkflowFormModal";
import PageHeader from "../PageHeader";
import {
  getWorkflow,
  getWorkflowMasterData,
  getWorkflows,
  saveWorkflow,
  setWorkflowActive,
} from "./master-workflow.service";
import type {
  ApprovalWorkflow,
  WorkflowApprover,
  WorkflowDepartment,
  WorkflowDocumentType,
  WorkflowPayload,
} from "./master-workflow.types";

function formatDate(value: string) {
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function scopeLabel(scope: string) {
  if (scope === "ANY_DEPARTMENT") return "Semua departemen";
  if (scope === "SPECIFIC_DEPARTMENT") return "Departemen tertentu";
  return "Departemen dokumen";
}

function WorkflowDetail({
  workflow,
  onClose,
}: {
  workflow: ApprovalWorkflow;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-4"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white shadow-2xl">
        <header className="sticky top-0 flex items-start justify-between border-b border-slate-100 bg-white px-6 py-5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold text-[#071B2B]">
                {workflow.name}
              </h2>
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">
                v{workflow.version}
              </span>
              <span
                className={`rounded-full px-2.5 py-1 text-xs font-semibold ${workflow.isActive ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}
              >
                {workflow.isActive ? "Active" : "Inactive"}
              </span>
            </div>
            <p className="mt-1 text-sm text-slate-500">
              {workflow.description || "Tidak ada deskripsi."}
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100"
            aria-label="Tutup"
          >
            <X size={20} />
          </button>
        </header>
        <div className="space-y-6 px-6 py-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-xs text-slate-500">Approval Requests</p>
              <p className="mt-1 text-xl font-bold text-[#071B2B]">
                {workflow.totalRequests}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-xs text-slate-500">Jumlah Steps</p>
              <p className="mt-1 text-xl font-bold text-[#071B2B]">
                {workflow.totalSteps}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-xs text-slate-500">Terakhir diperbarui</p>
              <p className="mt-1 text-sm font-semibold text-[#071B2B]">
                {formatDate(workflow.updatedAt)}
              </p>
            </div>
          </div>
          <section>
            <h3 className="text-sm font-bold text-[#071B2B]">Document Types</h3>
            <div className="mt-2 flex flex-wrap gap-2">
              {workflow.appliesToAllDocumentTypes ? (
                <span className="rounded-full bg-[#B9E4E8]/50 px-3 py-1.5 text-xs font-semibold text-[#071B2B]">
                  Semua Document Types, termasuk tipe baru
                </span>
              ) : (
                workflow.documentTypes.map((type) => (
                  <span
                    key={type.id}
                    className="rounded-full bg-[#B9E4E8]/50 px-3 py-1.5 text-xs font-semibold text-[#071B2B]"
                  >
                    {type.name}{" "}
                    <span className="font-normal text-slate-600">
                      · {type.code}
                    </span>
                  </span>
                ))
              )}
            </div>
          </section>
          <section>
            <h3 className="text-sm font-bold text-[#071B2B]">Approval Steps</h3>
            <ol className="mt-3 space-y-0">
              {workflow.steps.map((step, index) => (
                <li
                  key={step.id || step.stepOrder}
                  className="relative flex gap-4 pb-6 last:pb-0"
                >
                  <div className="flex w-8 shrink-0 flex-col items-center">
                    <span className="z-10 flex h-8 w-8 items-center justify-center rounded-full bg-[#167D8D] text-sm font-bold text-white">
                      {index + 1}
                    </span>
                    {index < workflow.steps.length - 1 && (
                      <span className="absolute top-8 bottom-0 w-px bg-[#B9E4E8]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 rounded-xl border border-slate-200 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-semibold text-[#071B2B]">
                        {step.name}
                      </h4>
                      <span className="rounded-full bg-cyan-50 px-2.5 py-1 text-xs font-semibold text-[#167D8D]">
                        Approval
                      </span>
                    </div>
                    {step.assignedUser ? (
                      <div className="mt-2 space-y-0.5 text-sm text-slate-600">
                        <p>
                          Approver:{" "}
                          <span className="font-semibold text-slate-800">
                            {step.assignedUser.name}
                          </span>
                        </p>
                        <p className="text-xs text-slate-500">
                          {[
                            step.approverRole?.name,
                            step.assignedUser.department?.name,
                          ]
                            .filter(Boolean)
                            .join(" · ") || step.assignedUser.email}
                        </p>
                      </div>
                    ) : (
                      <p className="mt-2 text-sm text-slate-600">
                        Approver:{" "}
                        <span className="font-semibold text-amber-700">
                          Berbasis role —{" "}
                          {step.approverRole?.name || "Role tidak tersedia"}
                        </span>
                      </p>
                    )}
                    <p className="mt-1 text-xs text-slate-500">
                      {scopeLabel(step.departmentScope)}
                      {step.specificDepartment
                        ? ` · ${step.specificDepartment.name}`
                        : ""}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </section>
    </div>
  );
}

export default function MasterWorkflow() {
  const [workflows, setWorkflows] = useState<ApprovalWorkflow[]>([]);
  const [approvers, setApprovers] = useState<WorkflowApprover[]>([]);
  const [departments, setDepartments] = useState<WorkflowDepartment[]>([]);
  const [documentTypes, setDocumentTypes] = useState<WorkflowDocumentType[]>(
    [],
  );
  const [loading, setLoading] = useState(true);
  const [masterDataLoading, setMasterDataLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [masterDataError, setMasterDataError] = useState("");
  const [search, setSearch] = useState("");
  const [formWorkflow, setFormWorkflow] = useState<
    ApprovalWorkflow | null | undefined
  >(undefined);
  const [detail, setDetail] = useState<ApprovalWorkflow | null>(null);
  const [confirmation, setConfirmation] = useState<ApprovalWorkflow | null>(
    null,
  );
  const [updatingId, setUpdatingId] = useState("");

  const loadWorkflows = useCallback(async (refresh = false) => {
    if (refresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      setWorkflows(await getWorkflows());
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat workflow.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    // Initial workflow loading
    const initializeWorkflows = async () => {
      try {
        const data = await getWorkflows();

        if (!active) return;

        setWorkflows(data);
        setError("");
      } catch (err) {
        if (!active) return;

        setError(err instanceof Error ? err.message : "Gagal memuat workflow.");
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    // Initial master data loading
    const initializeMasterData = async () => {
      try {
        const data = await getWorkflowMasterData();

        if (!active) return;

        setApprovers(data.approvers);
        setDepartments(data.departments);
        setDocumentTypes(data.documentTypes);
        setMasterDataError("");
      } catch (err) {
        if (!active) return;

        setMasterDataError(
          err instanceof Error
            ? err.message
            : "Master data tidak dapat dimuat.",
        );
      } finally {
        if (active) {
          setMasterDataLoading(false);
        }
      }
    };

    void initializeWorkflows();
    void initializeMasterData();

    return () => {
      active = false;
    };
  }, []);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return workflows;
    return workflows.filter((workflow) =>
      [
        workflow.name,
        workflow.description || "",
        ...workflow.documentTypes.map((type) => type.name),
      ].some((value) => value.toLowerCase().includes(query)),
    );
  }, [workflows, search]);
  const activeCount = workflows.filter((workflow) => workflow.isActive).length;
  const inactiveCount = workflows.length - activeCount;

  const openEdit = async (workflow: ApprovalWorkflow) => {
    if (workflow.totalRequests > 0) return;
    try {
      const fullWorkflow = await getWorkflow(workflow.id);
      setFormWorkflow(fullWorkflow);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Detail workflow gagal dimuat.",
      );
    }
  };

  const save = async (payload: WorkflowPayload) => {
    if (formWorkflow && formWorkflow.totalRequests > 0)
      throw new Error(
        "Workflow sudah memiliki histori approval. Buat workflow versi baru untuk mengubah konfigurasi.",
      );
    setSaving(true);
    try {
      await saveWorkflow(payload, formWorkflow?.id);
      setFormWorkflow(undefined);
      await loadWorkflows(true);
    } finally {
      setSaving(false);
    }
  };

  const changeStatus = async () => {
    if (!confirmation) return;
    const target = confirmation;
    setUpdatingId(target.id);
    try {
      await setWorkflowActive(target.id, !target.isActive);
      setConfirmation(null);
      await loadWorkflows(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Status workflow gagal diperbarui.",
      );
    } finally {
      setUpdatingId("");
    }
  };

  const showDetail = async (workflow: ApprovalWorkflow) => {
    try {
      setDetail(await getWorkflow(workflow.id));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Detail workflow gagal dimuat.",
      );
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Page Header */}
      <PageHeader
        icon={Workflow}
        title="Master Workflow"
        description="Kelola alur persetujuan dan pemetaan tipe dokumen."
        actions={
          <>
            <button
              type="button"
              onClick={() => void loadWorkflows(true)}
              disabled={loading || refreshing}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-600 shadow-sm hover:border-[#167D8D] hover:text-[#167D8D] disabled:opacity-50"
            >
              <RefreshCw
                size={16}
                className={refreshing ? "animate-spin" : ""}
              />
              Refresh
            </button>

            <button
              type="button"
              onClick={() => setFormWorkflow(null)}
              className="inline-flex items-center gap-2 rounded-xl bg-[#167D8D] px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[#116b79]"
            >
              <Plus size={17} />
              Buat Workflow
            </button>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-3">
        {[
          {
            label: "Total Workflow",
            value: workflows.length,
            icon: GitBranch,
            tone: "bg-cyan-50 text-[#167D8D]",
          },
          {
            label: "Active Workflow",
            value: activeCount,
            icon: CheckCircle2,
            tone: "bg-emerald-50 text-emerald-600",
          },
          {
            label: "Inactive Workflow",
            value: inactiveCount,
            icon: Clock3,
            tone: "bg-slate-100 text-slate-500",
          },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-slate-500">{item.label}</p>
                <p className="mt-2 text-3xl font-bold text-[#071B2B]">
                  {loading ? "–" : item.value}
                </p>
              </div>
              <span className={`rounded-xl p-3 ${item.tone}`}>
                <item.icon size={23} />
              </span>
            </div>
          </div>
        ))}
      </div>

      {masterDataError && (
        <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertCircle size={19} className="shrink-0" />
          <div>
            <p className="font-semibold">Master data tidak tersedia</p>
            <p className="mt-1">
              {masterDataError} Pembuatan dan pengubahan workflow memerlukan
              akses Kandidat Approver, Departments, dan Document Types.
            </p>
          </div>
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-800"
        >
          <AlertCircle size={18} className="mt-0.5 shrink-0" />
          <div className="flex-1">
            <p className="text-sm font-semibold">Operasi workflow gagal</p>
            <p className="mt-1 text-sm">{error}</p>
          </div>
          <button onClick={() => setError("")} aria-label="Tutup pesan">
            <X size={17} />
          </button>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-bold text-[#071B2B]">Daftar Workflow</h2>
            <p className="mt-1 text-xs text-slate-500">
              Workflow inactive tidak digunakan untuk pengajuan baru.
            </p>
          </div>
          <div className="relative w-full sm:max-w-xs">
            <Search
              size={17}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Cari workflow..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-[#167D8D]"
            />
          </div>
        </div>
        {loading ? (
          <div className="flex items-center justify-center gap-3 py-20 text-sm text-slate-500">
            <LoaderCircle size={22} className="animate-spin text-[#167D8D]" />
            Memuat workflow…
          </div>
        ) : error && workflows.length === 0 ? (
          <div className="py-16 text-center text-sm text-slate-500">
            Workflow belum dapat dimuat.
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center py-16 text-center">
            <GitBranch size={30} className="text-slate-300" />
            <p className="mt-3 font-semibold text-[#071B2B]">
              {workflows.length
                ? "Workflow tidak ditemukan"
                : "Belum ada workflow"}
            </p>
            <p className="mt-1 text-sm text-slate-500">
              {workflows.length
                ? "Coba kata kunci lain."
                : "Buat workflow pertama untuk memulai."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1120px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Workflow Name</th>
                  <th className="px-4 py-3">Description</th>
                  <th className="px-4 py-3">Version</th>
                  <th className="px-4 py-3">Document Types</th>
                  <th className="px-4 py-3">Steps</th>
                  <th className="px-4 py-3">Requests</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Last Updated</th>
                  <th className="px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((workflow) => (
                  <tr
                    key={workflow.id}
                    className="align-top hover:bg-slate-50/60"
                  >
                    <td className="px-4 py-4">
                      <p className="font-semibold text-[#071B2B]">
                        {workflow.name}
                      </p>
                    </td>
                    <td className="max-w-52 px-4 py-4 text-slate-500">
                      <span className="line-clamp-2">
                        {workflow.description || "—"}
                      </span>
                    </td>
                    <td className="px-4 py-4 text-slate-600">
                      v{workflow.version}
                    </td>
                    <td className="max-w-52 px-4 py-4">
                      {workflow.appliesToAllDocumentTypes ? (
                        <span className="rounded-full bg-cyan-50 px-2 py-1 text-xs text-[#167D8D]">
                          Semua tipe, termasuk baru
                        </span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {workflow.documentTypes.slice(0, 2).map((type) => (
                            <span
                              key={type.id}
                              className="rounded-full bg-cyan-50 px-2 py-1 text-xs text-[#167D8D]"
                            >
                              {type.name}
                            </span>
                          ))}
                          {workflow.documentTypes.length > 2 && (
                            <span className="rounded-full bg-slate-100 px-2 py-1 text-xs text-slate-500">
                              +{workflow.documentTypes.length - 2}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-4 text-slate-600">
                      {workflow.totalSteps}
                    </td>
                    <td className="px-4 py-4 text-slate-600">
                      {workflow.totalRequests}
                    </td>
                    <td className="px-4 py-4">
                      <span
                        className={`rounded-full px-2.5 py-1 text-xs font-semibold ${workflow.isActive ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}
                      >
                        {workflow.isActive ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-4 text-xs text-slate-500">
                      {formatDate(workflow.updatedAt)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1">
                        <button
                          title="Detail"
                          onClick={() => void showDetail(workflow)}
                          className="rounded-lg p-2 text-slate-500 hover:bg-cyan-50 hover:text-[#167D8D]"
                        >
                          <Eye size={16} />
                        </button>
                        <button
                          title={
                            workflow.totalRequests > 0
                              ? "Workflow dengan histori tidak dapat diedit"
                              : "Edit"
                          }
                          disabled={workflow.totalRequests > 0}
                          onClick={() => void openEdit(workflow)}
                          className="rounded-lg p-2 text-slate-500 hover:bg-cyan-50 hover:text-[#167D8D] disabled:cursor-not-allowed disabled:opacity-30"
                        >
                          <Pencil size={16} />
                        </button>
                        <button
                          title={workflow.isActive ? "Nonaktifkan" : "Aktifkan"}
                          onClick={() => setConfirmation(workflow)}
                          className="rounded-lg p-2 text-slate-500 hover:bg-cyan-50 hover:text-[#167D8D]"
                        >
                          {workflow.isActive ? (
                            <ToggleRight size={18} />
                          ) : (
                            <ToggleLeft size={18} />
                          )}
                        </button>
                      </div>
                      {workflow.totalRequests > 0 && (
                        <p className="mt-1 max-w-36 text-[10px] leading-3 text-slate-400">
                          Memiliki histori; konfigurasi tidak dapat diedit.
                        </p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!loading && workflows.length > 0 && (
          <div className="border-t border-slate-100 px-4 py-3 text-xs text-slate-400">
            Menampilkan {filtered.length} dari {workflows.length} workflow
          </div>
        )}
      </div>

      {formWorkflow !== undefined && (
        <WorkflowFormModal
          workflow={formWorkflow}
          approvers={approvers}
          approversLoading={masterDataLoading}
          approversError={masterDataError}
          departments={departments}
          documentTypes={documentTypes}
          saving={saving}
          onClose={() => !saving && setFormWorkflow(undefined)}
          onSave={save}
        />
      )}
      {detail && (
        <WorkflowDetail workflow={detail} onClose={() => setDetail(null)} />
      )}
      {confirmation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
          >
            <h2 className="text-lg font-bold text-[#071B2B]">
              {confirmation.isActive
                ? "Nonaktifkan workflow?"
                : "Aktifkan workflow?"}
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              {confirmation.isActive ? (
                <>
                  Workflow <strong>{confirmation.name}</strong> tidak dapat
                  dipilih untuk pengajuan baru selama nonaktif.
                </>
              ) : (
                <>
                  Workflow <strong>{confirmation.name}</strong> akan digunakan
                  untuk document type yang dipetakan. Hanya satu workflow aktif
                  yang dapat menggunakan setiap document type.
                </>
              )}
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                onClick={() => setConfirmation(null)}
                disabled={!!updatingId}
                className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600"
              >
                Batal
              </button>
              <button
                onClick={() => void changeStatus()}
                disabled={!!updatingId}
                className="rounded-xl bg-[#167D8D] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
              >
                {updatingId
                  ? "Memproses…"
                  : confirmation.isActive
                    ? "Nonaktifkan"
                    : "Aktifkan"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
