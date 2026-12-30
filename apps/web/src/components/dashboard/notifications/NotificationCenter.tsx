import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bell,
  CheckCheck,
  FileCheck,
  FileSignature,
  Inbox,
  LoaderCircle,
  X,
} from "lucide-react";

import {
  NotificationsService,
  isApprovalNotificationType,
  isSignatureNotificationType,
  type NotificationItem,
} from "../../../services/notifications/notifications.service";
import {
  APPROVAL_NOTIFICATIONS_UPDATED_EVENT,
  SIGNATURE_NOTIFICATIONS_UPDATED_EVENT,
  notificationSocketManager,
} from "../../../services/notifications/notification-socket";
import {
  resolveNotificationNavigation,
  type NotificationNavigationTarget,
} from "./notification-navigation";
import { createNotificationAudioController } from "./notification-audio";

interface NotificationCenterProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  allowedMenus?: readonly string[];
  permissions?: readonly string[];
  onNavigate?: (target: NotificationNavigationTarget) => void;
}

function formatNotificationDate(date: string) {
  const value = new Date(date);
  const now = new Date();
  const diff = now.getTime() - value.getTime();

  if (Number.isNaN(value.getTime())) return "";

  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);

  if (minutes < 1) return "Baru saja";
  if (minutes < 60) return `${minutes} menit lalu`;
  if (hours < 24) return `${hours} jam lalu`;
  if (days < 7) return `${days} hari lalu`;

  return value.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function NotificationCenter({
  isOpen,
  onOpenChange,
  allowedMenus = [],
  permissions = [],
  onNavigate,
}: NotificationCenterProps) {
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState("");
  const [currentTime, setCurrentTime] = useState(() => new Date().getTime());

  const processedNotificationIdsRef = useRef<Set<string>>(new Set());

  // Notification Audio Controller
  const audioControllerRef = useRef<ReturnType<
    typeof createNotificationAudioController
  > | null>(null);

  useEffect(() => {
    const removeUnlockListeners = () => {
      window.removeEventListener("pointerdown", handleUnlock);
      window.removeEventListener("keydown", handleUnlock);
    };

    const controller = createNotificationAudioController({
      onUnlocked: removeUnlockListeners,
      onError: (error) => {
        console.warn("Notification audio failed:", error);
      },
    });

    const handleUnlock = () => {
      void controller.unlock();
    };

    controller.init();
    audioControllerRef.current = controller;

    window.addEventListener("pointerdown", handleUnlock, { passive: true });
    window.addEventListener("keydown", handleUnlock, { passive: true });

    return () => {
      removeUnlockListeners();
      controller.destroy();
      audioControllerRef.current = null;
    };
  }, []);

  const playNotificationSound = useCallback(() => {
    void audioControllerRef.current?.play();
  }, []);

  const fetchNotifications = async () => {
    const [listResponse, countResponse] = await Promise.all([
      NotificationsService.getNotifications(1, 10),
      NotificationsService.getUnreadCount(),
    ]);

    // Catat ID yang sudah diperoleh dari backend.
    listResponse.data.forEach((notification) => {
      processedNotificationIdsRef.current.add(notification.id);
    });

    return {
      notifications: listResponse.data,
      unreadCount: countResponse,
    };
  };

  const loadNotifications = useCallback(async () => {
    try {
      const result = await fetchNotifications();

      setNotifications(result.notifications);
      setUnreadCount(result.unreadCount);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat notifikasi.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    fetchNotifications()
      .then((result) => {
        if (cancelled) return;

        setNotifications(result.notifications);
        setUnreadCount(result.unreadCount);
        setError("");
      })
      .catch((err) => {
        if (cancelled) return;

        setError(
          err instanceof Error ? err.message : "Gagal memuat notifikasi.",
        );
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return notificationSocketManager.subscribe({
      onNotification: (incoming: NotificationItem) => {
        if (!incoming?.id) return;

        // Abaikan event dengan ID yang sudah diproses.
        if (processedNotificationIdsRef.current.has(incoming.id)) {
          return;
        }

        processedNotificationIdsRef.current.add(incoming.id);

        setNotifications((current) =>
          [incoming, ...current]
            .filter(
              (item, index, items) =>
                items.findIndex((candidate) => candidate.id === item.id) ===
                index,
            )
            .slice(0, 10),
        );

        if (!incoming.readAt) {
          setUnreadCount((current) => current + 1);
          playNotificationSound();
        }
      },
      onConnect: () => {
        void loadNotifications();
      },
    });
  }, [loadNotifications, playNotificationSound]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setCurrentTime(new Date().getTime());
    }, 60 * 1000);

    return () => {
      window.clearInterval(interval);
    };
  }, []);

  const dispatchCategoryUpdated = (type?: string) => {
    if (!type || isApprovalNotificationType(type)) {
      window.dispatchEvent(new CustomEvent(APPROVAL_NOTIFICATIONS_UPDATED_EVENT));
    }
    if (!type || isSignatureNotificationType(type)) {
      window.dispatchEvent(
        new CustomEvent(SIGNATURE_NOTIFICATIONS_UPDATED_EVENT),
      );
    }
  };

  const handleMarkAsRead = async (notification: NotificationItem) => {
    if (notification.readAt) return;

    try {
      await NotificationsService.markAsRead(notification.id);

      setNotifications((current) =>
        current.map((item) =>
          item.id === notification.id
            ? { ...item, readAt: new Date().toISOString() }
            : item,
        ),
      );

      setUnreadCount((current) => Math.max(0, current - 1));

      // Dispatch hanya jika API berhasil.
      dispatchCategoryUpdated(notification.type);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Gagal memperbarui notifikasi.",
      );
    }
  };

  const handleNotificationClick = async (notification: NotificationItem) => {
    await handleMarkAsRead(notification);

    if (onNavigate) {
      const target = resolveNotificationNavigation(notification, {
        allowedMenus,
        permissions,
      });

      if (target) {
        onOpenChange(false);
        onNavigate(target);
      }
    }
  };

  const handleMarkAllAsRead = async () => {
    if (unreadCount === 0 || markingAll) return;

    setMarkingAll(true);
    setError("");

    try {
      await NotificationsService.markAllAsRead();

      const readAt = new Date().toISOString();

      setNotifications((current) =>
        current.map((item) => ({
          ...item,
          readAt: item.readAt ?? readAt,
        })),
      );

      setUnreadCount(0);

      // Dispatch hanya jika API berhasil.
      dispatchCategoryUpdated();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Gagal menandai semua notifikasi.",
      );
    } finally {
      setMarkingAll(false);
    }
  };

  // Filter notifications:
  // - Unread notifications are always visible.
  // - Read notifications are visible for 24 hours after being read.
  const visibleNotifications = notifications.filter((notification) => {
    // Notifikasi belum dibaca selalu ditampilkan.
    if (!notification.readAt) {
      return true;
    }

    const readAt = new Date(notification.readAt).getTime();

    if (Number.isNaN(readAt)) {
      return true;
    }

    const twentyFourHours = 24 * 60 * 60 * 1000;

    return currentTime - readAt < twentyFourHours;
  });

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          const nextOpen = !isOpen;
          onOpenChange(nextOpen);

          if (nextOpen) {
            setLoading(true);
            void loadNotifications();
          }
        }}
        className="relative flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-[#167D8D]"
        aria-label="Notifikasi"
        aria-expanded={isOpen}
      >
        <Bell size={20} />

        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-[19px] min-w-[19px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white ring-2 ring-white">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <>
          <button
            type="button"
            aria-label="Tutup notifikasi"
            className="fixed inset-0 z-40 cursor-default"
            onClick={() => onOpenChange(false)}
          />

          <div className="absolute right-0 top-[calc(100%+12px)] z-50 w-[min(390px,calc(100vw-32px))] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_16px_50px_rgba(15,23,42,0.16)]">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div>
                <h3 className="text-sm font-bold text-slate-800">Notifikasi</h3>
                <p className="mt-0.5 text-xs text-slate-400">
                  {unreadCount} belum dibaca
                </p>
              </div>

              <div className="flex items-center gap-2">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllAsRead}
                    disabled={markingAll}
                    className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold text-[#167D8D] transition hover:bg-[#EAF6F7] disabled:opacity-50"
                  >
                    {markingAll ? (
                      <LoaderCircle size={14} className="animate-spin" />
                    ) : (
                      <CheckCheck size={14} />
                    )}
                    Baca semua
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                  aria-label="Tutup"
                >
                  <X size={17} />
                </button>
              </div>
            </div>

            {error && (
              <div className="mx-4 mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">
                {error}
              </div>
            )}

            <div className="max-h-[420px] overflow-y-auto">
              {loading && visibleNotifications.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-12 text-slate-400">
                  <LoaderCircle size={23} className="animate-spin" />
                  <span className="text-xs">Memuat notifikasi...</span>
                </div>
              ) : visibleNotifications.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
                  <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                    <Inbox size={23} />
                  </div>
                  <p className="text-sm font-semibold text-slate-700">
                    Belum ada notifikasi
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    Notifikasi terbaru akan muncul di sini.
                  </p>
                </div>
              ) : (
                visibleNotifications.map((notification) => {
                  const isSignature = isSignatureNotificationType(
                    notification.type,
                  );

                  return (
                  <button
                    type="button"
                    key={notification.id}
                    onClick={() => void handleNotificationClick(notification)}
                    className={`flex w-full gap-3 border-b border-slate-100 px-5 py-4 text-left transition hover:bg-slate-50 ${
                      !notification.readAt ? "bg-[#F1FAFA]" : "bg-white"
                    }`}
                  >
                    <div
                      className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                        !notification.readAt
                          ? "bg-[#DDF2F2] text-[#167D8D]"
                          : "bg-slate-100 text-slate-400"
                      }`}
                    >
                      {isSignature ? (
                        <FileSignature size={19} />
                      ) : (
                        <FileCheck size={19} />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-semibold text-slate-800">
                          {notification.title}
                        </p>

                        {!notification.readAt && (
                          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[#167D8D]" />
                        )}
                      </div>

                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-500">
                        {notification.message}
                      </p>

                      <p className="mt-2 text-[11px] text-slate-400">
                        {formatNotificationDate(notification.createdAt)}
                      </p>
                    </div>
                  </button>
                  );
                })
              )}
            </div>

            <div className="border-t border-slate-100 bg-slate-50 px-5 py-3">
              <p className="text-center text-[11px] text-slate-400">
                Menampilkan {visibleNotifications.length} notifikasi
              </p>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
