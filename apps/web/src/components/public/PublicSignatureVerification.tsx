import { useEffect, useState } from "react";
import { AlertTriangle, LoaderCircle, RefreshCw, ShieldCheck } from "lucide-react";

import {
  getPublicSignatureVerification,
  type PublicSignatureVerification,
} from "../../services/signature/public-signature-verification.service";

interface PublicSignatureVerificationProps {
  identifier: string;
}

export default function PublicSignatureVerificationPage({
  identifier,
}: PublicSignatureVerificationProps) {
  const [result, setResult] = useState<PublicSignatureVerification | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;

    void getPublicSignatureVerification(identifier)
      .then((data) => {
        if (!cancelled) setResult(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setResult(null);
          setError(
            err instanceof Error
              ? err.message
              : "Verifikasi belum dapat dimuat.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [identifier, attempt]);

  const handleRetry = () => {
    setLoading(true);
    setError("");
    setResult(null);
    setAttempt((value) => value + 1);
  };

  const status = result?.status;
  const statusStyle =
    status === "ACTIVE"
      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
      : status === "INACTIVE"
        ? "border-amber-200 bg-amber-50 text-amber-800"
        : "border-slate-200 bg-slate-100 text-slate-700";

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 sm:px-6 sm:py-12">
      <div className="mx-auto w-full max-w-2xl">
        <header className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-edw-navy text-white">
            <ShieldCheck size={23} />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-edw-teal">
              Enterprise Document Workspace
            </p>
            <h1 className="text-lg font-bold text-edw-navy">
              EDW — Signature Verification
            </h1>
          </div>
        </header>

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 p-5 sm:p-7">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 shrink-0 text-edw-teal" size={22} />
              <div>
                <h2 className="text-lg font-semibold text-edw-navy">
                  Verifikasi Profil Tanda Tangan
                </h2>
                <p className="mt-1 text-sm leading-6 text-slate-500">
                  Informasi ini memeriksa fingerprint profil tanda tangan EDW.
                </p>
              </div>
            </div>
          </div>

          <div className="p-5 sm:p-7">
            {loading ? (
              <div className="flex min-h-52 flex-col items-center justify-center text-center text-sm text-slate-500">
                <LoaderCircle size={28} className="mb-3 animate-spin text-edw-teal" />
                Memeriksa profil tanda tangan...
              </div>
            ) : error ? (
              <div className="flex min-h-52 flex-col items-center justify-center text-center">
                <AlertTriangle size={30} className="mb-3 text-amber-600" />
                <p className="text-sm text-slate-600">{error}</p>
                <button
                  type="button"
                  onClick={handleRetry}
                  className="mt-4 inline-flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw size={15} />Coba lagi
                </button>
              </div>
            ) : status === "INVALID" || !result ? (
              <div className="flex min-h-52 flex-col items-center justify-center text-center">
                <AlertTriangle size={30} className="mb-3 text-slate-400" />
                <p className="font-semibold text-slate-700">
                  Identifier verifikasi tidak valid
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  Tautan ini tidak cocok dengan profil tanda tangan EDW.
                </p>
              </div>
            ) : (
              <>
                <div className={`mb-6 rounded-xl border px-4 py-3 ${statusStyle}`}>
                  <p className="text-xs font-medium uppercase tracking-wide opacity-75">
                    Status verifikasi profil
                  </p>
                  <p className="mt-1 text-base font-bold">
                    {status === "ACTIVE" ? "ACTIVE — Profil aktif" : "INACTIVE — Profil dinonaktifkan"}
                  </p>
                </div>

                <dl className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">
                      Nama pemilik
                    </dt>
                    <dd className="mt-1 break-words font-semibold text-edw-navy">
                      {result.owner?.name || "Tidak tersedia"}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">
                      Departemen / unit kerja
                    </dt>
                    <dd className="mt-1 break-words font-medium text-slate-700">
                      {result.owner?.department || "Tidak tercantum"}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">
                      Tanda tangan diperbarui
                    </dt>
                    <dd className="mt-1 font-medium text-slate-700">
                      {result.updatedAt
                        ? new Date(result.updatedAt).toLocaleString("id-ID")
                        : "Tidak tersedia"}
                    </dd>
                  </div>
                </dl>

                <div className="mt-7 rounded-xl border border-cyan-100 bg-cyan-50 p-4 text-sm leading-6 text-slate-600">
                  Fingerprint SHA-256 merupakan identitas integritas file tanda tangan yang tersimpan di EDW. Halaman ini tidak menampilkan file tanda tangan asli.
                </div>
              </>
            )}
          </div>
        </section>
        <p className="mt-5 text-center text-xs text-slate-400">
          Halaman verifikasi publik EDW · Informasi profil ditampilkan sesuai kebijakan verifikasi.
        </p>
      </div>
    </main>
  );
}
