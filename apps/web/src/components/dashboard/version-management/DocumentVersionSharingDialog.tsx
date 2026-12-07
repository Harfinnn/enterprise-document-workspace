import { useEffect, useState } from "react";
import { Globe, LoaderCircle, Search, Users, X } from "lucide-react";
import { apiFetch } from "../../../services/api";
import { canRevokeAudienceGrant } from "./VersionShareButton";

type Recipient = {
  id: string;
  employeeNo: string;
  fullName: string;
  email: string;
  department?: { id: string; name: string } | null;
};

type ExistingShare = {
  id: string;
  sharedWithUserId: string;
  sharedWith: Recipient;
  sharedBy: { id: string; fullName: string };
  createdAt: string;
};

type AudienceGrant = {
  id: string;
  scope: "ALL_USERS" | "ROLE_SET" | "DEPARTMENT_ROLE_SET";
  isLegacy: boolean;
  departmentId: string | null;
  createdAt: string;
  sharedByUserId: string | null;
  sharedBy: { id: string; fullName: string } | null;
  department: { id: string; name: string } | null;
  roles: { role: { code: string; name: string } }[];
};

type Props = {
  documentId: string;
  versionId: string;
  versionLabel: string;
  sharedToAllAt: string | null;
  canShareAll: boolean;
  canShareUsers: boolean;
  canManageDirectShares: boolean;
  userId: string;
  roleCodes: string[];
  onClose: () => void;
  onChanged: () => Promise<void>;
};

const API_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

export default function DocumentVersionSharingDialog({
  documentId,
  versionId,
  versionLabel,
  sharedToAllAt,
  canShareAll,
  canShareUsers,
  canManageDirectShares,
  userId,
  roleCodes,
  onClose,
  onChanged,
}: Props) {
  const [mode, setMode] = useState<"ALL" | "USERS" | null>(null);
  const [shares, setShares] = useState<ExistingShare[]>([]);
  const [audienceGrants, setAudienceGrants] = useState<AudienceGrant[]>([]);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [selected, setSelected] = useState<Recipient[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const loadShares = async () => {
    const response = await apiFetch(
      `${API_URL}/documents/${documentId}/versions/${versionId}/shares`,
    );
    const body = await response.json().catch(() => null);
    if (!response.ok)
      throw new Error(body?.message || "Gagal memuat penerima sharing.");
    setShares(body?.data ?? []);
  };

  const loadAudienceGrants = async () => {
    const response = await apiFetch(
      `${API_URL}/documents/${documentId}/versions/${versionId}/share-audiences`,
    );
    const body = await response.json().catch(() => null);
    if (!response.ok)
      throw new Error(body?.message || "Gagal memuat cakupan Share to All.");
    setAudienceGrants(body?.data ?? []);
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    void Promise.all([
      canManageDirectShares ? loadShares() : Promise.resolve(),
      loadAudienceGrants(),
    ])
      .catch((cause: unknown) => {
        if (active)
          setError(
            cause instanceof Error ? cause.message : "Gagal memuat sharing.",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [documentId, versionId, canManageDirectShares]);

  const searchRecipients = async (value: string) => {
    setSearch(value);
    setError("");
    if (value.trim().length < 2) {
      setRecipients([]);
      return;
    }
    setSearching(true);
    try {
      const response = await apiFetch(
        `${API_URL}/documents/${documentId}/share-recipients?search=${encodeURIComponent(value.trim())}`,
      );
      const body = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(body?.message || "Gagal mencari pengguna.");
      setRecipients(body?.data ?? []);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Gagal mencari pengguna.",
      );
    } finally {
      setSearching(false);
    }
  };

  const submitUsers = async () => {
    if (!selected.length || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await apiFetch(
        `${API_URL}/documents/${documentId}/versions/${versionId}/shares`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userIds: selected.map(({ id }) => id) }),
        },
      );
      const body = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(body?.message || "Gagal membagikan versi.");
      setMessage(body?.message || "Versi berhasil dibagikan.");
      setSelected([]);
      setSearch("");
      setRecipients([]);
      await loadShares();
      await onChanged();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Gagal membagikan versi.",
      );
    } finally {
      setBusy(false);
    }
  };

  const toggleShareAll = async () => {
    if (!canShareAll || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await apiFetch(
        `${API_URL}/documents/${documentId}/versions/${versionId}/share-all`,
        { method: "POST" },
      );
      const body = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(body?.message || "Gagal memperbarui Share to All.");
      setMessage(body?.message || "Status Share to All diperbarui.");
      await loadAudienceGrants();
      await onChanged();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Gagal memperbarui Share to All.",
      );
    } finally {
      setBusy(false);
    }
  };

  const revokeAudienceGrant = async (grantId: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await apiFetch(
        `${API_URL}/documents/${documentId}/versions/${versionId}/share-all/${grantId}`,
        { method: "DELETE" },
      );
      const body = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(body?.message || "Gagal mencabut cakupan.");
      setMessage(body?.message || "Cakupan sharing dicabut.");
      await loadAudienceGrants();
      await onChanged();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Gagal mencabut cakupan.",
      );
    } finally {
      setBusy(false);
    }
  };

  const revokeLegacyGlobalShare = async () => {
    if (!canShareAll || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await apiFetch(
        `${API_URL}/documents/${documentId}/versions/${versionId}/share-all`,
        { method: "DELETE" },
      );
      const body = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(body?.message || "Gagal mencabut sharing lama.");
      setMessage(body?.message || "Sharing lama dicabut.");
      await onChanged();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Gagal mencabut sharing lama.",
      );
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (recipientId: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await apiFetch(
        `${API_URL}/documents/${documentId}/versions/${versionId}/shares/${recipientId}`,
        { method: "DELETE" },
      );
      const body = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(body?.message || "Gagal mencabut akses.");
      setMessage(body?.message || "Akses penerima dicabut.");
      await loadShares();
      await onChanged();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Gagal mencabut akses.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-black/50 p-3 backdrop-blur-sm">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="version-share-title"
        className="my-auto flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
      >
        <header className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <h2
              id="version-share-title"
              className="text-lg font-bold text-edw-navy"
            >
              Bagikan Versi
            </h2>
            <p className="mt-1 truncate text-xs text-slate-500">
              {versionLabel}
            </p>
          </div>
          <button
            type="button"
            title="Tutup dialog sharing"
            aria-label="Tutup dialog sharing"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X size={18} />
          </button>
        </header>
        <div className="space-y-5 overflow-y-auto p-5">
          {!mode && (
            <div className="grid gap-3 sm:grid-cols-2">
              {canShareAll && (
                <button
                  type="button"
                  onClick={() => setMode("ALL")}
                  className="rounded-xl border border-slate-200 p-4 text-left hover:border-edw-teal hover:bg-edw-cyan/10"
                >
                  <Globe size={22} className="mb-2 text-edw-teal" />
                  <span className="block text-sm font-bold text-edw-navy">
                    Share to All
                  </span>
                  <span className="mt-1 block text-xs text-slate-500">
                    Publikasikan versi sesuai cakupan role.
                  </span>
                </button>
              )}
              {canShareUsers && (
                <button
                  type="button"
                  onClick={() => setMode("USERS")}
                  className="rounded-xl border border-slate-200 p-4 text-left hover:border-edw-teal hover:bg-edw-cyan/10"
                >
                  <Users size={22} className="mb-2 text-edw-teal" />
                  <span className="block text-sm font-bold text-edw-navy">
                    Share to Users
                  </span>
                  <span className="mt-1 block text-xs text-slate-500">
                    Pilih penerima sesuai role dan department.
                  </span>
                </button>
              )}
            </div>
          )}

          {(audienceGrants.length > 0 || sharedToAllAt) && (
            <section className="space-y-2 rounded-xl border border-slate-200 p-4">
              <h3 className="text-sm font-bold text-edw-navy">
                Cakupan Share to All aktif
              </h3>
              {sharedToAllAt &&
                !audienceGrants.some((grant) => grant.isLegacy) && (
                  <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 p-3 text-xs">
                    <span>
                      Sharing global versi lama ·{" "}
                      {new Date(sharedToAllAt).toLocaleString()}
                    </span>
                    {roleCodes.some((code) =>
                      ["IT_SUPERADMIN", "DOCUMENT_CONTROL"].includes(code),
                    ) && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void revokeLegacyGlobalShare()}
                        className="font-semibold text-red-700"
                      >
                        Cabut
                      </button>
                    )}
                  </div>
                )}
              {audienceGrants.map((grant) => {
                const canRevoke = canRevokeAudienceGrant(
                  roleCodes,
                  userId,
                  grant,
                );
                const audience =
                  grant.scope === "ALL_USERS"
                    ? "Semua role dan departemen"
                    : grant.scope === "ROLE_SET"
                      ? (grant.roles.map(({ role }) => role.name).join(", ") ||
                          "Role terpilih") + " · seluruh departemen"
                      : (grant.roles.map(({ role }) => role.name).join(", ") ||
                          "Role terpilih") +
                        ` · ${grant.department?.name ?? "departemen tersimpan"}`;
                return (
                  <div
                    key={grant.id}
                    className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 p-3 text-xs"
                  >
                    <span>
                      {audience} · oleh{" "}
                      {grant.sharedBy?.fullName ?? "akun yang dihapus"} ·{" "}
                      {new Date(grant.createdAt).toLocaleString()}
                    </span>
                    {canRevoke && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void revokeAudienceGrant(grant.id)}
                        className="shrink-0 font-semibold text-red-700"
                      >
                        Cabut
                      </button>
                    )}
                  </div>
                );
              })}
            </section>
          )}

          {mode === "ALL" && canShareAll && (
            <div className="space-y-4 rounded-xl border border-slate-200 p-4">
              <button
                type="button"
                onClick={() => setMode(null)}
                className="text-xs font-semibold text-edw-teal"
              >
                ← Kembali
              </button>
              <p className="text-sm text-slate-600">
                {roleCodes.some((code) =>
                  ["IT_SUPERADMIN", "DOCUMENT_CONTROL"].includes(code),
                )
                  ? "Seluruh role dan departemen."
                  : roleCodes.includes("MANAGEMENT")
                    ? "Hanya Department Head dari seluruh departemen."
                    : "Hanya User dari departemen Anda."}
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void toggleShareAll()}
                className="w-full rounded-lg bg-edw-teal px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
              >
                {busy ? "Memproses…" : "Bagikan cakupan ini"}
              </button>
            </div>
          )}

          {mode === "USERS" && canShareUsers && (
            <div className="space-y-4">
              <button
                type="button"
                onClick={() => setMode(null)}
                className="text-xs font-semibold text-edw-teal"
              >
                ← Kembali
              </button>
              <label className="relative block">
                <span className="sr-only">Cari penerima sharing</span>
                <Search
                  size={16}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  value={search}
                  onChange={(event) =>
                    void searchRecipients(event.target.value)
                  }
                  placeholder="Cari nama, email, atau nomor pegawai…"
                  className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-edw-teal"
                />
              </label>
              {searching && (
                <p className="flex items-center gap-2 text-xs text-slate-500">
                  <LoaderCircle size={14} className="animate-spin" /> Mencari
                  penerima…
                </p>
              )}
              {search.trim().length >= 2 && recipients.length === 0 && (
                <p className="text-center text-xs text-slate-500">
                  Pengguna yang memenuhi policy tidak ditemukan.
                </p>
              )}
              {recipients.length > 0 && (
                <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border border-slate-100 p-2">
                  {recipients.map((recipient) => {
                    const alreadyShared = shares.some(
                      (share) => share.sharedWithUserId === recipient.id,
                    );
                    const checked = selected.some(
                      ({ id }) => id === recipient.id,
                    );
                    return (
                      <label
                        key={recipient.id}
                        className="flex items-center gap-3 rounded-lg p-2 hover:bg-slate-50"
                      >
                        <input
                          type="checkbox"
                          disabled={alreadyShared}
                          checked={checked}
                          onChange={(event) =>
                            setSelected((current) =>
                              event.target.checked
                                ? [...current, recipient]
                                : current.filter(
                                    ({ id }) => id !== recipient.id,
                                  ),
                            )
                          }
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold">
                            {recipient.fullName}
                          </span>
                          <span className="block truncate text-xs text-slate-500">
                            {recipient.employeeNo} · {recipient.email}
                            {recipient.department?.name
                              ? ` · ${recipient.department.name}`
                              : ""}
                          </span>
                        </span>
                        {alreadyShared && (
                          <span className="text-[10px] text-emerald-700">
                            Sudah dibagikan
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              )}
              {selected.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void submitUsers()}
                  className="w-full rounded-lg bg-edw-teal px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {busy
                    ? "Memproses…"
                    : `Bagikan ke ${selected.length} pengguna`}
                </button>
              )}
              {canManageDirectShares && <div className="border-t border-slate-100 pt-3">
                <h3 className="text-sm font-bold text-edw-navy">
                  Penerima yang sudah memiliki akses
                </h3>
                {loading ? (
                  <p className="mt-2 flex items-center gap-2 text-xs text-slate-500">
                    <LoaderCircle size={14} className="animate-spin" /> Memuat…
                  </p>
                ) : shares.length ? (
                  <ul className="mt-2 divide-y divide-slate-100">
                    {shares.map((share) => (
                      <li
                        key={share.id}
                        className="flex items-center gap-3 py-2"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm">
                            {share.sharedWith.fullName}
                          </span>
                          <span className="block truncate text-xs text-slate-500">
                            {share.sharedWith.email} · oleh{" "}
                            {share.sharedBy.fullName} ·{" "}
                            {new Date(share.createdAt).toLocaleString()}
                          </span>
                        </span>
                        <button
                          type="button"
                          title={`Cabut akses ${share.sharedWith.fullName}`}
                          aria-label={`Cabut akses ${share.sharedWith.fullName}`}
                          disabled={busy}
                          onClick={() => void revoke(share.sharedWithUserId)}
                          className="rounded-md border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-red-600 disabled:opacity-50"
                        >
                          Cabut
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-xs text-slate-500">
                    Belum ada penerima langsung untuk versi ini.
                  </p>
                )}
              </div>}
            </div>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-lg bg-red-50 p-3 text-sm text-red-700"
            >
              {error}
            </p>
          )}
          {message && (
            <p
              role="status"
              className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700"
            >
              {message}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
