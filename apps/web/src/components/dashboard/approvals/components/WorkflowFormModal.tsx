import { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Plus,
  Shield,
  Trash2,
  X,
} from "lucide-react";
import { CustomSelect } from "../../../ui/CustomSelect";

import type {
  ApprovalWorkflow,
  WorkflowApprover,
  WorkflowClassification,
  WorkflowDepartment,
  WorkflowDepartmentScope,
  WorkflowDocumentType,
  WorkflowPayload,
} from "../master-workflow.types";

interface Props {
  workflow?: ApprovalWorkflow | null;
  approvers: WorkflowApprover[];
  approversLoading?: boolean;
  approversError?: string;
  departments: WorkflowDepartment[];
  documentTypes: WorkflowDocumentType[];
  saving: boolean;
  onClose: () => void;
  onSave: (payload: WorkflowPayload) => Promise<void>;
}

interface FormStep {
  name: string;
  assignedUserId: string;
  approverRoleId: string;
  legacyRoleLabel: string;
  departmentScope: WorkflowDepartmentScope;
  specificDepartmentId: string;
}

const newStep = (): FormStep => ({
  name: "",
  assignedUserId: "",
  approverRoleId: "",
  legacyRoleLabel: "",
  departmentScope: "DOCUMENT_DEPARTMENT",
  specificDepartmentId: "",
});

function formatApproverOptionLabel(approver: WorkflowApprover): string {
  const roleLabel = approver.roles?.map((role) => role.name).join(", ");
  const departmentLabel = approver.department?.name;
  return [approver.name, roleLabel, departmentLabel]
    .filter(Boolean)
    .join(" · ");
}

const CLASSIFICATION_OPTIONS: {
  value: WorkflowClassification;
  label: string;
  description: string;
  level: number;
}[] = [
  {
    value: "PUBLIC",
    label: "Public",
    description: "Dokumen yang dapat diakses secara umum.",
    level: 1,
  },
  {
    value: "INTERNAL",
    label: "Internal",
    description: "Dokumen untuk penggunaan internal organisasi.",
    level: 2,
  },
  {
    value: "CONFIDENTIAL",
    label: "Confidential",
    description: "Dokumen dengan akses terbatas.",
    level: 3,
  },
  {
    value: "HIGHLY_CONFIDENTIAL",
    label: "Highly Confidential",
    description: "Dokumen dengan tingkat kerahasiaan sangat tinggi.",
    level: 4,
  },
];

export default function WorkflowFormModal({
  workflow,
  approvers,
  approversLoading = false,
  approversError = "",
  departments,
  documentTypes,
  saving,
  onClose,
  onSave,
}: Props) {
  const [name, setName] = useState(workflow?.name || "");
  const [description, setDescription] = useState(workflow?.description || "");

  // Workflow baru secara default mencakup seluruh document types.
  const [appliesToAllDocumentTypes, setAppliesToAllDocumentTypes] = useState(
    workflow ? workflow.appliesToAllDocumentTypes : true,
  );

  const [selectedClassifications, setSelectedClassifications] = useState<
    WorkflowClassification[]
  >(workflow?.classifications || []);

  const [selectedTypes, setSelectedTypes] = useState<string[]>(
    workflow?.documentTypes.map((type) => type.id) || [],
  );

  const [steps, setSteps] = useState<FormStep[]>(
    workflow?.steps.map((step) => ({
      name: step.name,
      assignedUserId: step.assignedUserId || step.assignedUser?.id || "",
      approverRoleId: step.approverRoleId || step.approverRole?.id || "",
      legacyRoleLabel: step.approverRole
        ? `${step.approverRole.name} (${step.approverRole.code})`
        : "",
      departmentScope: step.departmentScope,
      specificDepartmentId: step.specificDepartment?.id || "",
    })) || [newStep()],
  );

  const [error, setError] = useState("");

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) {
        onClose();
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose, saving]);

  const toggleClassification = (classification: WorkflowClassification) => {
    const isSelected = selectedClassifications.includes(classification);

    const nextClassifications = isSelected
      ? selectedClassifications.filter((item) => item !== classification)
      : [...selectedClassifications, classification];

    setSelectedClassifications(nextClassifications);

    const requiresTwoSteps = nextClassifications.some(
      (item) => item === "CONFIDENTIAL" || item === "HIGHLY_CONFIDENTIAL",
    );

    if (requiresTwoSteps) {
      setSteps((current) => {
        if (current.length >= 2) return current;

        return [
          ...current,
          ...Array.from({ length: 2 - current.length }, () => newStep()),
        ];
      });
    }
  };

  const updateStep = (index: number, patch: Partial<FormStep>) => {
    setSteps((current) =>
      current.map((step, stepIndex) =>
        stepIndex === index ? { ...step, ...patch } : step,
      ),
    );
  };

  const moveStep = (index: number, offset: number) => {
    setSteps((current) => {
      const target = index + offset;

      if (target < 0 || target >= current.length) {
        return current;
      }

      const next = [...current];

      [next[index], next[target]] = [next[target], next[index]];

      return next;
    });
  };

  const toggleDocumentType = (documentTypeId: string, checked: boolean) => {
    setSelectedTypes((current) =>
      checked
        ? [...current, documentTypeId]
        : current.filter((id) => id !== documentTypeId),
    );
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");

    if (!name.trim()) {
      setError("Nama workflow wajib diisi.");
      return;
    }

    if (selectedClassifications.length === 0) {
      setError("Pilih minimal satu Document Classification.");
      return;
    }

    if (!appliesToAllDocumentTypes && selectedTypes.length === 0) {
      setError("Pilih minimal satu Document Type.");
      return;
    }

    if (steps.length === 0) {
      setError("Workflow harus memiliki minimal satu approval step.");
      return;
    }

    if (
      steps.some(
        (step) =>
          !step.name.trim() ||
          (!step.assignedUserId && (!workflow || !step.approverRoleId)),
      )
    ) {
      setError("Setiap approval step wajib memiliki nama dan user approver.");
      return;
    }

    if (
      steps.some(
        (step) =>
          step.departmentScope === "SPECIFIC_DEPARTMENT" &&
          !step.specificDepartmentId,
      )
    ) {
      setError("Pilih departemen untuk setiap scope khusus.");
      return;
    }

    const payload: WorkflowPayload = {
      name: name.trim(),
      description: description.trim(),

      // Klasifikasi berlaku pada level workflow.
      classifications: selectedClassifications,

      appliesToAllDocumentTypes,

      documentTypeIds: appliesToAllDocumentTypes ? [] : selectedTypes,

      steps: steps.map((step, index) => ({
        stepOrder: index + 1,
        name: step.name.trim(),
        actionType: "APPROVAL",
        ...(step.assignedUserId
          ? { assignedUserId: step.assignedUserId }
          : { approverRoleId: step.approverRoleId }),
        departmentScope: step.departmentScope,

        ...(step.departmentScope === "SPECIFIC_DEPARTMENT"
          ? {
              specificDepartmentId: step.specificDepartmentId,
            }
          : {}),
      })),
    };

    try {
      await onSave(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Workflow gagal disimpan.");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-5"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) {
          onClose();
        }
      }}
    >
      <form
        onSubmit={submit}
        className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
      >
        {/* HEADER */}
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-5">
          <div>
            <div className="flex items-center gap-2">
              <div className="rounded-lg bg-cyan-50 p-2 text-[#167D8D]">
                <Shield size={19} />
              </div>

              <h2 className="text-xl font-bold text-[#071B2B]">
                {workflow ? "Edit Workflow" : "Buat Workflow"}
              </h2>
            </div>

            <p className="mt-2 text-sm text-slate-500">
              Atur klasifikasi dokumen, pemetaan tipe dokumen, dan tahapan
              persetujuan.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
            aria-label="Tutup"
          >
            <X size={20} />
          </button>
        </div>

        {/* FORM CONTENT */}
        <div className="space-y-8 overflow-y-auto px-6 py-6">
          {/* 1. WORKFLOW INFORMATION */}
          <section>
            <div className="mb-4">
              <h3 className="text-sm font-bold text-[#071B2B]">
                Informasi Workflow
              </h3>

              <p className="mt-1 text-xs text-slate-500">
                Tentukan identitas dan tujuan workflow.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-sm font-semibold text-slate-700">
                Nama Workflow
                <span className="ml-1 text-rose-500">*</span>
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={120}
                  placeholder="Contoh: Standard Document Approval"
                  disabled={saving}
                  required
                  className="mt-2 w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm font-normal outline-none transition focus:border-[#167D8D] focus:ring-4 focus:ring-[#167D8D]/10 disabled:bg-slate-50"
                />
              </label>

              <label className="text-sm font-semibold text-slate-700">
                Deskripsi
                <input
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  maxLength={500}
                  placeholder="Deskripsi workflow..."
                  disabled={saving}
                  className="mt-2 w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm font-normal outline-none transition focus:border-[#167D8D] focus:ring-4 focus:ring-[#167D8D]/10 disabled:bg-slate-50"
                />
              </label>
            </div>
          </section>

          <div className="border-t border-slate-100" />

          {/* 2. DOCUMENT CLASSIFICATION */}
          <section>
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#071B2B]">
                  Document Classification
                  <span className="ml-1 text-rose-500">*</span>
                </h3>

                <p className="mt-1 text-xs text-slate-500">
                  Pilih satu atau beberapa klasifikasi dokumen yang akan
                  menggunakan workflow ini.
                </p>
              </div>

              <span className="rounded-full bg-cyan-50 px-3 py-1.5 text-xs font-semibold text-[#167D8D]">
                Dipilih: {selectedClassifications.length} dari 4 klasifikasi
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {CLASSIFICATION_OPTIONS.map((item) => {
                const selected = selectedClassifications.includes(item.value);

                return (
                  <button
                    key={item.value}
                    type="button"
                    disabled={saving}
                    onClick={() => toggleClassification(item.value)}
                    aria-pressed={selected}
                    className={`group flex items-start gap-3 rounded-xl border p-4 text-left transition ${
                      selected
                        ? "border-[#167D8D] bg-cyan-50/70 ring-1 ring-[#167D8D]/20"
                        : "border-slate-200 bg-white hover:border-[#167D8D]/50 hover:bg-slate-50"
                    } disabled:cursor-not-allowed disabled:opacity-60`}
                  >
                    <span
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                        selected
                          ? "border-[#167D8D] bg-[#167D8D] text-white"
                          : "border-slate-300 bg-white text-transparent"
                      }`}
                    >
                      <Check size={13} strokeWidth={3} />
                    </span>

                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-[#071B2B]">
                          {item.label}
                        </span>

                        <span className="text-[10px] font-semibold text-slate-400">
                          LEVEL {item.level}
                        </span>
                      </span>

                      <span className="mt-1 block text-xs leading-5 text-slate-500">
                        {item.description}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            {selectedClassifications.length === 0 && (
              <p className="mt-3 text-xs text-amber-700">
                Pilih minimal satu klasifikasi untuk melanjutkan.
              </p>
            )}
          </section>

          <div className="border-t border-slate-100" />

          {/* 3. DOCUMENT TYPES */}
          <section>
            <div className="mb-4">
              <h3 className="text-sm font-bold text-[#071B2B]">
                Document Types
                <span className="ml-1 text-rose-500">*</span>
              </h3>

              <p className="mt-1 text-xs text-slate-500">
                Tentukan tipe dokumen yang menggunakan workflow ini. Secara
                default semua tipe dokumen tercakup.
              </p>
            </div>

            <label
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition ${
                appliesToAllDocumentTypes
                  ? "border-[#167D8D] bg-cyan-50/70"
                  : "border-slate-200 bg-white hover:border-[#167D8D]/50"
              }`}
            >
              <input
                type="checkbox"
                checked={appliesToAllDocumentTypes}
                disabled={saving}
                onChange={(event) => {
                  setAppliesToAllDocumentTypes(event.target.checked);
                }}
                className="mt-1 h-4 w-4 accent-[#167D8D]"
              />

              <span>
                <span className="block text-sm font-bold text-[#071B2B]">
                  Semua Document Types
                </span>

                <span className="mt-1 block text-xs text-slate-500">
                  Termasuk tipe dokumen yang ditambahkan kemudian.
                </span>
              </span>
            </label>

            {!appliesToAllDocumentTypes && (
              <div className="mt-3 rounded-xl border border-slate-200 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <p className="text-xs font-semibold text-slate-600">
                    Pilih Document Types
                  </p>

                  <span className="text-xs text-[#167D8D]">
                    {selectedTypes.length} dipilih
                  </span>
                </div>

                {documentTypes.length === 0 ? (
                  <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                    Tidak ada Document Type aktif yang tersedia.
                  </p>
                ) : (
                  <div className="grid max-h-52 gap-2 overflow-y-auto sm:grid-cols-2">
                    {documentTypes.map((type) => (
                      <label
                        key={type.id}
                        className="flex cursor-pointer items-center gap-2 rounded-lg p-2 text-sm text-slate-700 transition hover:bg-slate-50"
                      >
                        <input
                          type="checkbox"
                          checked={selectedTypes.includes(type.id)}
                          disabled={saving}
                          onChange={(event) =>
                            toggleDocumentType(type.id, event.target.checked)
                          }
                          className="h-4 w-4 accent-[#167D8D]"
                        />

                        <span className="min-w-0 flex-1">{type.name}</span>

                        <span className="text-xs text-slate-400">
                          {type.code}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          <div className="border-t border-slate-100" />

          {/* 4. APPROVAL STEPS */}
          <section>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#071B2B]">
                  Approval Steps
                  <span className="ml-1 text-rose-500">*</span>
                </h3>

                <p className="mt-1 text-xs text-slate-500">
                  Urutan persetujuan mengikuti posisi setiap tahap.
                </p>
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={() => setSteps((current) => [...current, newStep()])}
                className="inline-flex items-center gap-2 rounded-lg border border-[#167D8D] px-3 py-2 text-xs font-semibold text-[#167D8D] transition hover:bg-cyan-50 disabled:opacity-50"
              >
                <Plus size={15} />
                Tambah Step
              </button>
            </div>

            <div className="mt-4 space-y-3">
              {steps.map((step, index) => (
                <div
                  key={index}
                  className="rounded-xl border border-slate-200 bg-slate-50/60 p-4"
                >
                  {/* STEP HEADER */}
                  <div className="mb-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#167D8D] text-xs font-bold text-white">
                        {index + 1}
                      </span>

                      <div>
                        <p className="text-sm font-bold text-[#071B2B]">
                          Step {index + 1} · Approval
                        </p>

                        <p className="text-[10px] text-slate-400">
                          Tahap persetujuan {index + 1}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={saving || index === 0}
                        onClick={() => moveStep(index, -1)}
                        title="Naikkan urutan"
                        className="rounded-lg p-2 text-slate-500 transition hover:bg-white hover:text-[#167D8D] disabled:opacity-30"
                      >
                        <ArrowUp size={16} />
                      </button>

                      <button
                        type="button"
                        disabled={saving || index === steps.length - 1}
                        onClick={() => moveStep(index, 1)}
                        title="Turunkan urutan"
                        className="rounded-lg p-2 text-slate-500 transition hover:bg-white hover:text-[#167D8D] disabled:opacity-30"
                      >
                        <ArrowDown size={16} />
                      </button>

                      <button
                        type="button"
                        disabled={saving || steps.length === 1}
                        onClick={() =>
                          setSteps((current) =>
                            current.filter(
                              (_, stepIndex) => stepIndex !== index,
                            ),
                          )
                        }
                        title="Hapus step"
                        className="rounded-lg p-2 text-rose-500 transition hover:bg-rose-50 disabled:opacity-30"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>

                  {/* STEP FIELDS */}
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="text-xs font-semibold text-slate-600">
                      Nama Step
                      <input
                        value={step.name}
                        onChange={(event) =>
                          updateStep(index, {
                            name: event.target.value,
                          })
                        }
                        placeholder="Contoh: Review Document Control"
                        disabled={saving}
                        maxLength={120}
                        className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal outline-none transition focus:border-[#167D8D] focus:ring-4 focus:ring-[#167D8D]/10"
                      />
                    </label>

                    <label className="text-xs font-semibold text-slate-600">
                      User Approver
                      <CustomSelect
                        ariaLabel={`User Approver Step ${index + 1}`}
                        value={step.assignedUserId}
                        onChange={(value) =>
                          updateStep(index, {
                            assignedUserId: value,
                          })
                        }
                        options={approvers.map((approver) => ({
                          value: approver.id,
                          label: formatApproverOptionLabel(approver),
                        }))}
                        placeholder={
                          approversLoading
                            ? "Memuat kandidat approver..."
                            : "Pilih user approver"
                        }
                        searchable
                        searchPlaceholder="Cari nama, role, atau departemen..."
                        emptyText={
                          approversError
                            ? "Gagal memuat kandidat approver"
                            : "Tidak ada kandidat approver aktif"
                        }
                        disabled={saving || approversLoading}
                        className="mt-2"
                      />
                      {approversError && (
                        <span className="mt-1.5 block text-[11px] font-normal text-rose-600">
                          {approversError}
                        </span>
                      )}
                      {!approversLoading &&
                        !approversError &&
                        approvers.length === 0 && (
                          <span className="mt-1.5 block text-[11px] font-normal text-amber-700">
                            Belum ada user aktif dengan role MANAGEMENT atau
                            DOCUMENT_CONTROL yang memiliki permission approval.
                          </span>
                        )}
                      {!step.assignedUserId && step.approverRoleId && (
                        <span className="mt-1.5 block rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-normal text-amber-800">
                          Step ini masih menggunakan konfigurasi role-based
                          lama ({step.legacyRoleLabel || "role lama"}). Pilih
                          user approver untuk beralih ke penugasan user.
                        </span>
                      )}
                    </label>

                    <label className="text-xs font-semibold text-slate-600">
                      Department Scope
                      <CustomSelect
                        ariaLabel={`Department Scope Step ${index + 1}`}
                        value={step.departmentScope}
                        onChange={(value) =>
                          updateStep(index, {
                            departmentScope: value,
                            specificDepartmentId: "",
                          })
                        }
                        options={[
                          {
                            value: "DOCUMENT_DEPARTMENT",
                            label: "Departemen dokumen",
                          },
                          {
                            value: "ANY_DEPARTMENT",
                            label: "Semua departemen",
                          },
                          {
                            value: "SPECIFIC_DEPARTMENT",
                            label: "Departemen tertentu",
                          },
                        ]}
                        placeholder="Pilih department scope"
                        disabled={saving}
                        className="mt-2"
                      />
                    </label>

                    {step.departmentScope === "SPECIFIC_DEPARTMENT" && (
                      <label className="text-xs font-semibold text-slate-600">
                        Departemen Khusus
                        <CustomSelect
                          ariaLabel={`Departemen Khusus Step ${index + 1}`}
                          value={step.specificDepartmentId}
                          onChange={(value) =>
                            updateStep(index, {
                              specificDepartmentId: value,
                            })
                          }
                          options={departments.map((department) => ({
                            value: department.id,
                            label: `${department.name} (${department.code})`,
                          }))}
                          placeholder="Pilih departemen"
                          searchable
                          searchPlaceholder="Cari departemen..."
                          emptyText="Departemen tidak ditemukan"
                          disabled={saving}
                          className="mt-2"
                        />
                      </label>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* VALIDATION ERROR */}
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700"
            >
              {error}
            </div>
          )}
        </div>

        {/* FOOTER */}
        <div className="flex flex-wrap justify-end gap-3 border-t border-slate-100 bg-white px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-xl border border-slate-200 px-5 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
          >
            Batal
          </button>

          <button
            type="submit"
            disabled={
              saving ||
              approversLoading ||
              (!workflow && !approvers.length) ||
              (!documentTypes.length && !appliesToAllDocumentTypes)
            }
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#167D8D] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#116b79] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving
              ? "Menyimpan..."
              : workflow
                ? "Simpan Perubahan"
                : "Buat Workflow"}
          </button>
        </div>
      </form>
    </div>
  );
}
