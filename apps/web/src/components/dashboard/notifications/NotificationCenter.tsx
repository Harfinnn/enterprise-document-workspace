import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bell,
  CheckCheck,
  FileCheck,
  Inbox,
  LoaderCircle,
  X,
} from "lucide-react";
import { io, type Socket } from "socket.io-client";

import {
  NotificationsService,
  getNotificationsSocketUrl,
  type NotificationItem,
} from "../../../services/notifications/notifications.service";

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

export default function NotificationCenter() {
  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState("");
  const [currentTime, setCurrentTime] = useState(() => new Date().getTime());

  const socketRef = useRef<Socket | null>(null);

  const processedNotificationIdsRef = useRef<Set<string>>(new Set());

  // Notification Audio
  const notificationAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const audio = new Audio("/sounds/notification.mp3");

    audio.volume = 0.7;
    audio.preload = "auto";

    notificationAudioRef.current = audio;

    return () => {
      audio.pause();
      notificationAudioRef.current = null;
    };
  }, []);

  const playNotificationSound = useCallback(() => {
    const audio = notificationAudioRef.current;

    if (!audio) return;

    audio.currentTime = 0;

    void audio.play().catch((error) => {
      console.warn("Notification audio failed:", error);
    });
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
    const unlock = () => {
      const audio = notificationAudioRef.current;

      if (!audio) return;

      // Unlock audio melalui interaksi pengguna tanpa
      // memutar suara notifikasi secara normal.
      audio.muted = true;

      void audio
        .play()
        .then(() => {
          audio.pause();
          audio.currentTime = 0;
          audio.muted = false;
        })
        .catch(() => {
          audio.muted = false;
        });
    };

    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);

    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  useEffect(() => {
    const token = sessionStorage.getItem("edw_access_token");
    if (!token) return;

    const socket = io(`${getNotificationsSocketUrl()}/notifications`, {
      auth: { token },
      transports: ["websocket"],
      reconnection: true,
      reconnectionAttempts: Infinity,
    });

    socketRef.current = socket;

    socket.on("notification:new", (incoming: NotificationItem) => {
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
    });

    socket.on("connect", () => {
      void loadNotifications();
    });

    socket.on("connect_error", (error) => {
      console.warn("[Notification Socket] Connection error:", error.message);
    });

    // Dengarkan perubahan access token dari api.ts
    const handleAccessTokenUpdated = (event: Event) => {
      const customEvent = event as CustomEvent<{
        accessToken?: string;
      }>;

      const newToken = customEvent.detail?.accessToken;

      if (!newToken || !socketRef.current) return;

      // Perbarui kredensial dan lakukan autentikasi ulang.
      socketRef.current.auth = { token: newToken };
      socketRef.current.disconnect();
      socketRef.current.connect();
    };

    window.addEventListener(
      "edw:access-token-updated",
      handleAccessTokenUpdated,
    );

    return () => {
      window.removeEventListener(
        "edw:access-token-updated",
        handleAccessTokenUpdated,
      );

      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [loadNotifications, playNotificationSound]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setCurrentTime(new Date().getTime());
    }, 60 * 1000);

    return () => {
      window.clearInterval(interval);
    };
  }, []);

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
      window.dispatchEvent(
        new CustomEvent("edw:approval-notifications-updated"),
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Gagal memperbarui notifikasi.",
      );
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
      window.dispatchEvent(
        new CustomEvent("edw:approval-notifications-updated"),
      );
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
          setIsOpen((current) => !current);

          if (!isOpen) {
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
            onClick={() => setIsOpen(false)}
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
                  onClick={() => setIsOpen(false)}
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
                visibleNotifications.map((notification) => (
                  <button
                    type="button"
                    key={notification.id}
                    onClick={() => void handleMarkAsRead(notification)}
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
                      <FileCheck size={19} />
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
                ))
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
