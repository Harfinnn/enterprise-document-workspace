import { useState, type FormEvent } from "react";
import { FileText, X } from "lucide-react";

import type {
  ManagedDocumentType,
  CreateDocumentTypePayload,
} from "./document-types.types";

interface Props {
  documentType: ManagedDocumentType | null;
  loading: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (payload: CreateDocumentTypePayload) => void;
}

export default function DocumentTypeFormModal({
  documentType,
  loading,
  error,
  onClose,
  onSubmit,
}: Props) {
  const [code, setCode] = useState(documentType?.code ?? "");
  const [name, setName] = useState(documentType?.name ?? "");
  const [description, setDescription] = useState(
    documentType?.description ?? "",
  );

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    onSubmit({
      code: code.trim().toUpperCase(),
      name: name.trim(),
      description: description.trim() || undefined,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 p-5">
          <div className="flex items-center gap-3">
            <div className="flex size-11 items-center justify-center rounded-xl bg-edw-cyan/40 text-edw-teal">
              <FileText size={21} />
            </div>

            <div>
              <h2 className="font-bold text-edw-navy">
                {documentType ? "Edit Document Type" : "Tambah Document Type"}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Kelola master tipe dokumen.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100"
          >
            <X size={19} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {error}
            </div>
          )}

          <div>
            <label className="mb-2 block text-sm font-semibold text-edw-navy">
              Kode Tipe Dokumen <span className="text-red-500">*</span>
            </label>

            <input
              required
              maxLength={50}
              pattern="[A-Za-z0-9_-]+"
              value={code}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
              placeholder="Contoh: SOP"
              className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm uppercase outline-none transition focus:border-edw-teal"
            />
          </div>

          <div>
            <label className="mb-2 block text-sm font-semibold text-edw-navy">
              Nama Tipe Dokumen <span className="text-red-500">*</span>
            </label>

            <input
              required
              maxLength={150}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Contoh: Standard Operating Procedure"
              className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none transition focus:border-edw-teal"
            />
          </div>

          <div>
            <label className="mb-2 block text-sm font-semibold text-edw-navy">
              Deskripsi
            </label>

            <textarea
              rows={3}
              maxLength={500}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="Masukkan deskripsi tipe dokumen..."
              className="w-full resize-none rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none transition focus:border-edw-teal"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-50"
            >
              Batal
            </button>

            <button
              type="submit"
              disabled={loading}
              className="rounded-xl bg-edw-teal px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-edw-navy disabled:opacity-50"
            >
              {loading
                ? "Menyimpan..."
                : documentType
                  ? "Simpan Perubahan"
                  : "Tambah Document Type"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
