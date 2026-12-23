import { useCallback, useEffect, useRef, useState } from "react";
import {
  Upload,
  PenLine,
  Undo2,
  Eraser,
  Download,
  RefreshCw,
  Trash2,
  AlertCircle,
} from "lucide-react";
import QRCode from "qrcode";
import edwLogo from "../../../assets/logoAldoNew.png";

import { SignatureProfileService } from "../../../services/signature/signature-profile.service";
import { useFeedback } from "../../feedback/FeedbackProvider";
import { toast } from "sonner";

import type {
  SignatureProfile,
  SignatureProfileResponse,
  SignatureProfileMutationResponse,
} from "../../../services/signature/signature-profile.types";

export default function SignatureProfileManagement() {
  const { confirm } = useFeedback();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const undoStackRef = useRef<string[]>([]);
  const [profile, setProfile] = useState<SignatureProfile | null>(null);
  const [inputMethod, setInputMethod] = useState<"upload" | "draw">("upload");
  const [hasDrawing, setHasDrawing] = useState(false);
  const [drawingPreview, setDrawingPreview] = useState("");
  const [qrCode, setQrCode] = useState<{
    identifier: string;
    dataUrl?: string;
    error?: string;
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [deactivating, setDeactivating] = useState(false);

  const [error, setError] = useState("");

  const getCanvasPoint = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    const bounds = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) / bounds.width) * canvas.width,
      y: ((event.clientY - bounds.top) / bounds.height) * canvas.height,
    };
  };

  const startDrawing = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    const context = canvas.getContext("2d");
    if (!context || uploading || deactivating) return;
    undoStackRef.current.push(canvas.toDataURL("image/png"));
    drawingRef.current = true;
    canvas.setPointerCapture(event.pointerId);
    const { x, y } = getCanvasPoint(event);
    context.beginPath();
    context.moveTo(x, y);
    context.lineWidth = 3;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.strokeStyle = "#111827";
    context.lineTo(x + 0.01, y + 0.01);
    context.stroke();
    setHasDrawing(true);
    setDrawingPreview(canvas.toDataURL("image/png"));
  };

  const continueDrawing = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const context = event.currentTarget.getContext("2d");
    if (!context) return;
    const { x, y } = getCanvasPoint(event);
    context.lineTo(x, y);
    context.stroke();
    setDrawingPreview(event.currentTarget.toDataURL("image/png"));
  };

  const stopDrawing = () => {
    drawingRef.current = false;
  };

  const clearDrawing = () => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    undoStackRef.current = [];
    setHasDrawing(false);
    setDrawingPreview("");
  };

  const undoDrawing = async () => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    const previous = undoStackRef.current.pop();
    if (!canvas || !context || !previous) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    const image = new Image();
    image.src = previous;
    await new Promise<void>((resolve) => {
      image.onload = () => resolve();
      image.onerror = () => resolve();
    });
    context.drawImage(image, 0, 0);
    const preview = undoStackRef.current.length
      ? canvas.toDataURL("image/png")
      : "";
    setHasDrawing(Boolean(preview));
    setDrawingPreview(preview);
  };

  const handleSaveDrawing = async () => {
    const canvas = canvasRef.current;
    if (!canvas || !hasDrawing) return;

    setError("");
    setUploading(true);

    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );

      if (!blob) throw new Error("Gagal menyiapkan gambar tanda tangan.");

      if (blob.size > 1024 * 1024) {
        throw new Error("Ukuran gambar maksimal 1 MB.");
      }

      const file = new File([blob], "signature.png", {
        type: "image/png",
      });

      const response = (await SignatureProfileService.uploadProfile(
        file,
      )) as SignatureProfileMutationResponse;

      toast.success(response.message);

      setLoading(true);
      await loadProfile();
      clearDrawing();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Gagal menyimpan tanda tangan.",
      );
    } finally {
      setUploading(false);
    }
  };

  // =====================================================
  // LOAD PROFILE
  // =====================================================

  const loadProfile = useCallback(async () => {
    try {
      const response =
        (await SignatureProfileService.getMyProfile()) as SignatureProfileResponse;

      setProfile(response.data ?? null);
      setError("");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Gagal memuat profil tanda tangan.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  // Initial profile loading
  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    const identifier = profile?.publicVerificationIdentifier;
    if (!identifier) {
      return;
    }

    const appBaseUrl =
      import.meta.env.VITE_PUBLIC_APP_URL?.replace(/\/+$/, "") ||
      window.location.origin;
    const verificationUrl = `${appBaseUrl}/public/signature-verification/${encodeURIComponent(identifier)}`;

    let cancelled = false;

    const createQrCode = async () => {
      try {
        const qrDataUrl = await QRCode.toDataURL(verificationUrl, {
          errorCorrectionLevel: "H",
          margin: 2,
          width: 640,
          type: "image/png",
          color: {
            dark: "#FFFFFF",
            light: "#000000",
          },
        });

        // Load logo EDW
        const logo = new Image();
        logo.src = edwLogo;

        await new Promise<void>((resolve, reject) => {
          logo.onload = () => resolve();
          logo.onerror = () => reject(new Error("Gagal memuat logo EDW."));
        });

        // Load QR image
        const qrImage = new Image();
        qrImage.src = qrDataUrl;

        await new Promise<void>((resolve, reject) => {
          qrImage.onload = () => resolve();
          qrImage.onerror = () => reject(new Error("Gagal memuat QR Code."));
        });

        // Composite QR + logo
        const canvas = document.createElement("canvas");
        canvas.width = 640;
        canvas.height = 640;

        const context = canvas.getContext("2d");

        if (!context) {
          throw new Error("Canvas tidak tersedia.");
        }

        context.drawImage(qrImage, 0, 0, 640, 640);

        // Logo EDW dalam area lingkaran
        const logoAreaSize = 250;

        context.save();

        // Clipping area berbentuk lingkaran
        context.beginPath();
        context.arc(320, 320, logoAreaSize / 2, 0, Math.PI * 2);
        context.clip();

        // Alas hitam agar bagian tengah logo tidak kosong
        context.fillStyle = "#000000";
        context.beginPath();
        context.arc(320, 320, logoAreaSize / 2, 0, Math.PI * 2);
        context.fill();

        // Gambar logo EDW
        const logoSize = 230;
        const logoPosition = (640 - logoSize) / 2;

        context.drawImage(logo, logoPosition, logoPosition, logoSize, logoSize);

        context.restore();

        context.restore();

        const finalDataUrl = canvas.toDataURL("image/png");

        if (!cancelled) {
          setQrCode({
            identifier,
            dataUrl: finalDataUrl,
          });
        }
      } catch (err) {
        if (!cancelled) {
          setQrCode({
            identifier,
            error:
              err instanceof Error ? err.message : "Gagal membuat QR Code.",
          });
        }
      }
    };

    void createQrCode();

    return () => {
      cancelled = true;
    };
  }, [profile?.publicVerificationIdentifier]);

  // =====================================================
  // UPLOAD SIGNATURE
  // =====================================================

  const handleUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];

    if (!file) return;

    setError("");

    const allowedTypes = ["image/png", "image/jpeg"];

    // Validate file type
    if (!allowedTypes.includes(file.type)) {
      setError("Format file harus PNG atau JPEG.");
      event.target.value = "";
      return;
    }

    // Validate file size (1 MB)
    if (file.size > 1024 * 1024) {
      setError("Ukuran gambar maksimal 1 MB.");
      event.target.value = "";
      return;
    }

    setUploading(true);

    try {
      const response = (await SignatureProfileService.uploadProfile(
        file,
      )) as SignatureProfileMutationResponse;

      toast.success(response.message);

      setLoading(true);
      await loadProfile();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Gagal mengunggah tanda tangan.",
      );
    } finally {
      setUploading(false);
      event.target.value = "";
    }
  };

  // =====================================================
  // DEACTIVATE SIGNATURE PROFILE
  // =====================================================

  const handleDeactivate = async () => {
    const confirmation = await confirm({
      title: "Nonaktifkan Signature Profile?",
      description:
        "Apakah Anda yakin ingin menonaktifkan profil tanda tangan? Anda tidak dapat menggunakan tanda tangan ini sampai mengaktifkannya kembali.",
      variant: "warning",
      confirmLabel: "Nonaktifkan profil",
    });

    if (!confirmation.confirmed) return;

    setError("");
    setDeactivating(true);

    try {
      const response =
        (await SignatureProfileService.deleteProfile()) as SignatureProfileMutationResponse;

      toast.success(response.message);

      setLoading(true);
      await loadProfile();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Gagal menonaktifkan profil tanda tangan.",
      );
    } finally {
      setDeactivating(false);
    }
  };

  // =====================================================
  // REFRESH PROFILE
  // =====================================================

  const handleRefresh = () => {
    setLoading(true);
    setError("");

    void loadProfile();
  };

  const currentQr =
    qrCode?.identifier === profile?.publicVerificationIdentifier
      ? qrCode
      : null;

  // =====================================================
  // =====================================================
  // RENDER
  // =====================================================

  return (
    <div className="space-y-6">
      {/* ERROR MESSAGE */}
      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <AlertCircle size={18} className="mt-0.5 shrink-0" />
          {error}
        </div>
      )}

      {/* HEADER */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h3 className="font-semibold text-edw-navy">
            Profil Tanda Tangan Digital
          </h3>

          <p className="mt-1 text-sm text-slate-500">
            Kelola gambar tanda tangan yang akan digunakan dalam proses
            penandatanganan dokumen.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRefresh}
          disabled={loading || uploading || deactivating}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>

      {/* LOADING */}
      {loading ? (
        <div className="py-12 text-center text-sm text-slate-500">
          Memuat profil tanda tangan...
        </div>
      ) : (
        <>
          {/* PROFILE INFORMATION */}
          <div className="grid gap-5 lg:grid-cols-[1fr_1.2fr]">
            {/* STATUS */}
            <div className="rounded-xl border border-slate-200 p-5">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-edw-navy">
                  Status Profil
                </span>

                <span
                  className={`rounded-full px-3 py-1 text-xs font-semibold ${
                    profile?.status === "ACTIVE"
                      ? "bg-green-50 text-green-700"
                      : profile?.status === "INACTIVE"
                        ? "bg-slate-100 text-slate-600"
                        : "bg-amber-50 text-amber-700"
                  }`}
                >
                  {profile?.status ?? "BELUM TERDAFTAR"}
                </span>
              </div>

              <div className="mt-6 space-y-4 text-sm">
                <div>
                  <p className="text-xs text-slate-400">Tanggal Konfirmasi</p>

                  <p className="mt-1 font-medium text-slate-700">
                    {profile?.confirmedAt
                      ? new Date(profile.confirmedAt).toLocaleString("id-ID")
                      : "-"}
                  </p>
                </div>

                <div>
                  <p className="text-xs text-slate-400">Terakhir Diperbarui</p>

                  <p className="mt-1 font-medium text-slate-700">
                    {profile?.updatedAt
                      ? new Date(profile.updatedAt).toLocaleString("id-ID")
                      : "-"}
                  </p>
                </div>
              </div>
            </div>

            {/* SIGNATURE FINGERPRINT QR */}
            <div className="rounded-xl border border-slate-200 p-5">
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-semibold text-edw-navy">
                  QR Code Verifikasi Publik
                </h4>
              </div>

              <div className="mt-4 flex min-h-64 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center">
                {profile && currentQr?.dataUrl ? (
                  <>
                    <img
                      src={currentQr.dataUrl}
                      alt="QR Code verifikasi tanda tangan EDW"
                      className="h-48 w-48 rounded-lg"
                    />
                    <p
                      className="mt-4 w-full break-all font-mono text-xs text-slate-600"
                      aria-label="Fingerprint SHA-256"
                    >
                      {profile.signatureChecksum}
                    </p>
                    <a
                      href={currentQr.dataUrl}
                      download="signature-verification.png"
                      className="mt-4 inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-100"
                    >
                      <Download size={16} />
                      Unduh QR Code PNG
                    </a>
                  </>
                ) : profile ? (
                  <p className="text-sm text-slate-500">
                    {currentQr?.error || "Menyiapkan QR Code verifikasi..."}
                  </p>
                ) : (
                  <div className="text-center">
                    <p className="mt-2 text-sm text-slate-400">
                      Belum ada tanda tangan. Unggah gambar atau buat tanda
                      tangan untuk menghasilkan QR Code.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* SIGNATURE INPUT */}
          <div className="rounded-xl border border-slate-200 p-5">
            <h4 className="font-semibold text-edw-navy">
              {profile?.status === "ACTIVE"
                ? "Perbarui Tanda Tangan"
                : "Daftarkan Tanda Tangan"}
            </h4>

            <div className="mt-4 flex gap-2 border-b border-slate-200">
              <button
                type="button"
                onClick={() => setInputMethod("upload")}
                className={`border-b-2 px-3 py-2 text-sm font-medium ${inputMethod === "upload" ? "border-edw-teal text-edw-teal" : "border-transparent text-slate-500"}`}
              >
                <Upload size={15} className="mr-2 inline" />
                Upload Gambar
              </button>
              <button
                type="button"
                onClick={() => setInputMethod("draw")}
                className={`border-b-2 px-3 py-2 text-sm font-medium ${inputMethod === "draw" ? "border-edw-teal text-edw-teal" : "border-transparent text-slate-500"}`}
              >
                <PenLine size={15} className="mr-2 inline" />
                Gambar Langsung
              </button>
            </div>

            {inputMethod === "upload" ? (
              <>
                <p className="mt-3 text-sm text-slate-500">
                  Unggah gambar PNG atau JPEG. Ukuran maksimal 1 MB.
                </p>
                <label
                  className={`mt-4 inline-flex items-center gap-2 rounded-lg bg-edw-teal px-4 py-2.5 text-sm font-semibold text-white transition ${uploading || deactivating ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:opacity-90"}`}
                >
                  <Upload size={17} />
                  {uploading ? "Mengunggah..." : "Pilih Gambar"}
                  <input
                    type="file"
                    accept="image/png,image/jpeg"
                    onChange={handleUpload}
                    disabled={uploading || deactivating}
                    className="hidden"
                  />
                </label>
              </>
            ) : (
              <div className="mt-4">
                <p className="mb-3 text-sm text-slate-500">
                  Gambar tanda tangan pada area berikut. Hasil disimpan sebagai
                  PNG dengan latar transparan.
                </p>
                <canvas
                  ref={canvasRef}
                  width={800}
                  height={240}
                  aria-label="Area gambar tanda tangan"
                  onPointerDown={startDrawing}
                  onPointerMove={continueDrawing}
                  onPointerUp={stopDrawing}
                  onPointerCancel={stopDrawing}
                  className="h-48 w-full touch-none rounded-lg border border-dashed border-slate-300 bg-white"
                />
                {drawingPreview && (
                  <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <p className="mb-2 text-xs font-medium text-slate-500">
                      Preview
                    </p>
                    <img
                      src={drawingPreview}
                      alt="Preview tanda tangan yang digambar"
                      className="h-20 max-w-full object-contain"
                    />
                  </div>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void undoDrawing()}
                    disabled={!hasDrawing || uploading}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-600 disabled:opacity-50"
                  >
                    <Undo2 size={15} />
                    Undo
                  </button>
                  <button
                    type="button"
                    onClick={clearDrawing}
                    disabled={!hasDrawing || uploading}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-600 disabled:opacity-50"
                  >
                    <Eraser size={15} />
                    Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveDrawing()}
                    disabled={!hasDrawing || uploading || deactivating}
                    className="rounded-lg bg-edw-teal px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    {uploading ? "Menyimpan..." : "Simpan"}
                  </button>
                </div>
              </div>
            )}

            {/* DEACTIVATE PROFILE */}
            {profile?.status === "ACTIVE" && (
              <div className="mt-5 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => void handleDeactivate()}
                  disabled={deactivating || uploading}
                  className="inline-flex items-center gap-2 rounded-lg border border-red-200 px-4 py-2 text-sm font-medium text-red-600 transition hover:bg-red-50 disabled:opacity-50"
                >
                  <Trash2 size={16} />

                  {deactivating ? "Menonaktifkan..." : "Nonaktifkan Profil"}
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
