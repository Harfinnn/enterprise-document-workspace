import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AlertCircle, CheckCircle2, Info, TriangleAlert, X } from "lucide-react";

export type ToastType = "SUCCESS" | "ERROR" | "WARNING" | "INFO";
export type ConfirmationVariant = "default" | "danger" | "warning";

export interface ToastInput {
  type: ToastType;
  title: string;
  message?: string;
  duration?: number;
}

export interface ConfirmationOptions {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: ConfirmationVariant;
  note?: {
    label?: string;
    placeholder?: string;
    required?: boolean;
  };
  onConfirm?: (note: string) => void | Promise<void>;
}

export interface ConfirmationResult {
  confirmed: boolean;
  note?: string;
}

interface FeedbackContextValue {
  toast: (input: ToastInput) => void;
  confirm: (options: ConfirmationOptions) => Promise<ConfirmationResult>;
}

interface ToastItem extends ToastInput {
  id: number;
}

interface QueuedConfirmation {
  id: number;
  options: ConfirmationOptions;
  resolve: (result: ConfirmationResult) => void;
}

const FeedbackContext = createContext<FeedbackContextValue | null>(null);

const toastStyles: Record<ToastType, { icon: typeof Info; className: string }> = {
  SUCCESS: {
    icon: CheckCircle2,
    className: "border-emerald-200 bg-emerald-50 text-emerald-950",
  },
  ERROR: {
    icon: AlertCircle,
    className: "border-rose-200 bg-rose-50 text-rose-950",
  },
  WARNING: {
    icon: TriangleAlert,
    className: "border-amber-200 bg-amber-50 text-amber-950",
  },
  INFO: {
    icon: Info,
    className: "border-[#B9E4E8] bg-white text-[#071B2B]",
  },
};

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  return "Terjadi kesalahan. Silakan coba kembali.";
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [activeConfirmation, setActiveConfirmation] =
    useState<QueuedConfirmation | null>(null);
  const [confirmationNote, setConfirmationNote] = useState("");
  const [confirmationError, setConfirmationError] = useState("");
  const [confirmationBusy, setConfirmationBusy] = useState(false);
  const toastId = useRef(0);
  const confirmationId = useRef(0);
  const confirmationQueue = useRef<QueuedConfirmation[]>([]);
  const activeRef = useRef<QueuedConfirmation | null>(null);
  const busyRef = useRef(false);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const hadActiveDialogRef = useRef(false);

  const dismissToast = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.delete(id);
    setToasts((items) => items.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    (input: ToastInput) => {
      const id = ++toastId.current;
      const item: ToastItem = { ...input, id };
      setToasts((items) => [...items, item]);
      const duration = input.duration ?? 5000;
      if (duration > 0) {
        timers.current.set(id, setTimeout(() => dismissToast(id), duration));
      }
    },
    [dismissToast],
  );

  const activateNextConfirmation = useCallback(() => {
    const next = confirmationQueue.current.shift() ?? null;
    activeRef.current = next;
    setActiveConfirmation(next);
    setConfirmationNote("");
    setConfirmationError("");
    busyRef.current = false;
    setConfirmationBusy(false);
  }, []);

  const settleConfirmation = useCallback(
    (result: ConfirmationResult) => {
      const current = activeRef.current;
      if (!current) return;
      current.resolve(result);
      activateNextConfirmation();
    },
    [activateNextConfirmation],
  );

  const confirm = useCallback((options: ConfirmationOptions) => {
    return new Promise<ConfirmationResult>((resolve) => {
      const request = { id: ++confirmationId.current, options, resolve };
      if (!activeRef.current) {
        activeRef.current = request;
        setActiveConfirmation(request);
        setConfirmationNote("");
        setConfirmationError("");
      } else {
        confirmationQueue.current.push(request);
      }
    });
  }, []);

  const handleConfirm = useCallback(async () => {
    const current = activeRef.current;
    if (!current || busyRef.current) return;
    const note = confirmationNote.trim();
    if (current.options.note?.required && !note) {
      setConfirmationError("Catatan ini wajib diisi sebelum melanjutkan.");
      return;
    }

    if (current.options.onConfirm) {
      busyRef.current = true;
      setConfirmationBusy(true);
      setConfirmationError("");
      try {
        await current.options.onConfirm(note);
      } catch (error) {
        setConfirmationError(errorMessage(error));
        busyRef.current = false;
        setConfirmationBusy(false);
        return;
      }
    }

    settleConfirmation({ confirmed: true, note });
  }, [confirmationNote, settleConfirmation]);

  useEffect(() => {
    if (activeConfirmation && !hadActiveDialogRef.current) {
      returnFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      hadActiveDialogRef.current = true;
    }
    if (activeConfirmation) {
      confirmButtonRef.current?.focus();
      return;
    }
    if (hadActiveDialogRef.current) {
      returnFocusRef.current?.focus();
      returnFocusRef.current = null;
      hadActiveDialogRef.current = false;
    }
  }, [activeConfirmation]);

  useEffect(() => {
    if (!activeConfirmation) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!busyRef.current) settleConfirmation({ confirmed: false });
      }
      if (event.key !== "Tab") return;
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [activeConfirmation, settleConfirmation]);

  useEffect(
    () => () => {
      for (const timer of timers.current.values()) clearTimeout(timer);
      timers.current.clear();
      activeRef.current?.resolve({ confirmed: false });
      for (const queued of confirmationQueue.current) {
        queued.resolve({ confirmed: false });
      }
    },
    [],
  );

  const variant = activeConfirmation?.options.variant ?? "default";
  const confirmClassName =
    variant === "danger"
      ? "bg-rose-700 text-white hover:bg-rose-800 focus-visible:ring-rose-400"
      : variant === "warning"
        ? "bg-amber-500 text-[#071B2B] hover:bg-amber-600 focus-visible:ring-amber-400"
        : "bg-[#167D8D] text-white hover:bg-[#126b79] focus-visible:ring-[#167D8D]";

  return (
    <FeedbackContext.Provider value={{ toast, confirm }}>
      {children}
      <div
        aria-label="Notifikasi"
        className="fixed right-4 top-4 z-[300] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-3"
      >
        {toasts.map((item) => {
          const style = toastStyles[item.type];
          const Icon = style.icon;
          return (
            <section
              key={item.id}
              role={item.type === "ERROR" ? "alert" : "status"}
              aria-live={item.type === "ERROR" ? "assertive" : "polite"}
              className={`flex items-start gap-3 rounded-xl border p-4 shadow-xl ${style.className}`}
            >
              <Icon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{item.title}</p>
                {item.message && (
                  <p className="mt-1 whitespace-pre-wrap text-sm opacity-90">
                    {item.message}
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-label="Tutup notifikasi"
                onClick={() => dismissToast(item.id)}
                className="rounded p-1 opacity-70 transition hover:bg-black/5 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </button>
            </section>
          );
        })}
      </div>

      {activeConfirmation && (
        <div
          className="fixed inset-0 z-[310] flex items-center justify-center bg-[#071B2B]/55 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !busyRef.current) {
              settleConfirmation({ confirmed: false });
            }
          }}
        >
          <div
            ref={dialogRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="feedback-confirm-title"
            aria-describedby="feedback-confirm-description"
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
          >
            <h2
              id="feedback-confirm-title"
              className="text-lg font-semibold text-[#071B2B]"
            >
              {activeConfirmation.options.title}
            </h2>
            <p
              id="feedback-confirm-description"
              className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-600"
            >
              {activeConfirmation.options.description}
            </p>
            {activeConfirmation.options.note && (
              <label className="mt-5 block text-sm font-medium text-[#071B2B]">
                {activeConfirmation.options.note.label ?? "Catatan"}
                {activeConfirmation.options.note.required && (
                  <span aria-hidden="true" className="text-rose-600"> *</span>
                )}
                <textarea
                  autoFocus
                  value={confirmationNote}
                  onChange={(event) => {
                    setConfirmationNote(event.target.value);
                    setConfirmationError("");
                  }}
                  placeholder={activeConfirmation.options.note.placeholder}
                  required={activeConfirmation.options.note.required}
                  rows={3}
                  className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal outline-none focus:border-[#167D8D] focus:ring-2 focus:ring-[#167D8D]/20"
                />
              </label>
            )}
            {confirmationError && (
              <p role="alert" className="mt-3 text-sm text-rose-700">
                {confirmationError}
              </p>
            )}
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                disabled={confirmationBusy}
                onClick={() => settleConfirmation({ confirmed: false })}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#167D8D] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {activeConfirmation.options.cancelLabel ?? "Batal"}
              </button>
              <button
                ref={confirmButtonRef}
                type="button"
                disabled={confirmationBusy}
                onClick={() => void handleConfirm()}
                className={`inline-flex min-w-24 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 ${confirmClassName}`}
              >
                {confirmationBusy && (
                  <span
                    aria-hidden="true"
                    className="h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent"
                  />
                )}
                {confirmationBusy
                  ? "Memproses…"
                  : (activeConfirmation.options.confirmLabel ?? "Konfirmasi")}
              </button>
            </div>
          </div>
        </div>
      )}
    </FeedbackContext.Provider>
  );
}

export function useFeedback(): FeedbackContextValue {
  const context = useContext(FeedbackContext);
  if (!context) {
    throw new Error("useFeedback harus digunakan di dalam FeedbackProvider.");
  }
  return context;
}
