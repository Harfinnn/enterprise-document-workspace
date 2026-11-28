
import { useState } from "react";
import { X, Building2, Save } from "lucide-react";

import type {
  ManagedDepartment,
  CreateDepartmentPayload,
} from "./department-management.types";

interface DepartmentFormModalProps {
  department?: ManagedDepartment | null;
  loading: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (payload: CreateDepartmentPayload) => void;
}

export default function DepartmentFormModal({
  department,
  loading,
  error,
  onClose,
  onSubmit,
}: DepartmentFormModalProps) {
  const [code, setCode] = useState(department?.code ?? "");
  const [name, setName] = useState(department?.name ?? "");
  const [validationError, setValidationError] = useState("");

  const isEditing = Boolean(department);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setValidationError("");

    if (!code.trim() || !name.trim()) {
      setValidationError("Kode dan nama departemen wajib diisi.");
      return;
    }

    onSubmit({
      code: code.trim().toUpperCase(),
      name: name.trim(),
    });
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/50 p-4">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-edw-cyan/40 text-edw-teal">
              <Building2 size={21} />
            </div>

            <div>
              <h2 className="font-bold text-edw-navy">
                {isEditing ? "Edit Department" : "Add Department"}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {isEditing
                  ? "Perbarui informasi departemen."
                  : "Tambahkan departemen baru ke EDW."}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
          >
            <X size={19} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="space-y-5 p-6">
            <div>
              <label className="mb-2 block text-sm font-semibold text-slate-700">
                Department Code
              </label>

              <input
                type="text"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                maxLength={50}
                placeholder="Contoh: HRD"
                disabled={loading}
                className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm uppercase outline-none transition placeholder:normal-case focus:border-edw-teal disabled:bg-slate-50"
              />

              <p className="mt-1.5 text-xs text-slate-400">
                Gunakan huruf, angka, tanda hubung, atau underscore.
              </p>
            </div>

            <div>
              <label className="mb-2 block text-sm font-semibold text-slate-700">
                Department Name
              </label>

              <input
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={150}
                placeholder="Masukkan nama departemen"
                disabled={loading}
                className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none transition placeholder:text-slate-400 focus:border-edw-teal disabled:bg-slate-50"
              />
            </div>

            {(validationError || error) && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3">
                <p className="text-sm text-red-700">
                  {validationError || error}
                </p>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-3 border-t border-slate-100 px-6 py-4">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-xl bg-edw-teal px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-edw-teal/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Save size={16} />
              {loading
                ? "Saving..."
                : isEditing
                  ? "Save Changes"
                  : "Create Department"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
