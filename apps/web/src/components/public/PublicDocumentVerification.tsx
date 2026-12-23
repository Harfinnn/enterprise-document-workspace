import { useEffect, useState } from 'react';
import { AlertTriangle, LoaderCircle, ShieldCheck, ShieldX } from 'lucide-react';
import { getPublicDocumentVerification, type PublicDocumentVerification } from '../../services/signature/public-document-verification.service';

export default function PublicDocumentVerificationPage({ identifier }: { identifier: string }) {
  const [result, setResult] = useState<PublicDocumentVerification | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void getPublicDocumentVerification(identifier)
      .then((value) => { if (!cancelled) setResult(value); })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setResult(null);
          setError(reason instanceof Error ? reason.message : 'Verifikasi tidak dapat dimuat.');
        }
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [identifier]);

  const status = result?.status ?? 'INVALID';
  const valid = status === 'VALID';
  const revoked = status === 'REVOKED';
  const style = valid
    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
    : revoked
      ? 'border-amber-200 bg-amber-50 text-amber-800'
      : 'border-slate-200 bg-slate-100 text-slate-700';

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 sm:px-6 sm:py-12">
      <div className="mx-auto w-full max-w-2xl">
        <header className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-edw-navy text-white"><ShieldCheck size={23} /></div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-edw-teal">Enterprise Document Workspace</p>
            <h1 className="text-lg font-bold text-edw-navy">Verifikasi Dokumen EDW</h1>
          </div>
        </header>
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 p-5 sm:p-7">
            <h2 className="text-lg font-semibold text-edw-navy">Status dokumen bertanda tangan</h2>
            <p className="mt-1 text-sm leading-6 text-slate-500">Halaman ini memeriksa status dan fingerprint PDF final EDW.</p>
          </div>
          <div className="p-5 sm:p-7">
            {loading ? (
              <div className="flex min-h-48 flex-col items-center justify-center text-sm text-slate-500"><LoaderCircle size={28} className="mb-3 animate-spin text-edw-teal" />Memeriksa dokumen...</div>
            ) : error ? (
              <div className="flex min-h-48 flex-col items-center justify-center text-center"><AlertTriangle size={30} className="mb-3 text-amber-600" /><p className="text-sm text-slate-600">{error}</p></div>
            ) : (
              <>
                <div className={`flex items-center gap-3 rounded-xl border px-4 py-4 ${style}`}>
                  {valid ? <ShieldCheck size={25} /> : <ShieldX size={25} />}
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide opacity-75">Status verifikasi</p>
                    <p className="mt-1 text-lg font-bold">{valid ? 'VALID — Dokumen final terverifikasi' : revoked ? 'REVOKED — Dokumen final telah dicabut' : 'INVALID — Dokumen tidak dapat diverifikasi'}</p>
                  </div>
                </div>
                {result?.sha256 && (
                  <dl className="mt-6 space-y-5">
                    {result.issuedAt && <div><dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Tanggal diterbitkan</dt><dd className="mt-1 font-medium text-slate-700">{new Date(result.issuedAt).toLocaleString('id-ID')}</dd></div>}
                    <div><dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Fingerprint SHA-256 PDF final</dt><dd className="mt-2 break-all rounded-lg bg-slate-50 p-3 font-mono text-xs leading-6 text-slate-700 sm:text-sm">{result.sha256}</dd></div>
                  </dl>
                )}
                <p className="mt-6 rounded-xl border border-cyan-100 bg-cyan-50 p-4 text-sm leading-6 text-slate-600">Halaman publik hanya menampilkan status verifikasi dan fingerprint. Informasi internal serta file PDF tidak tersedia melalui tautan ini.</p>
              </>
            )}
          </div>
        </section>
        <p className="mt-5 text-center text-xs text-slate-400">Verifikasi publik EDW · Tidak menyediakan unduhan dokumen.</p>
      </div>
    </main>
  );
}
