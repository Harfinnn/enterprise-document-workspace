import { io, type Socket } from "socket.io-client";

import {
  getNotificationsSocketUrl,
  type NotificationItem,
} from "./notifications.service";

export type NotificationSocketListener = (notification: NotificationItem) => void;
export type NotificationConnectListener = () => void;

export interface NotificationSocketLike {
  auth: Record<string, unknown> | ((cb: (data: object) => void) => void);
  on(event: string, listener: (...args: never[]) => void): unknown;
  off?(event: string, listener?: (...args: never[]) => void): unknown;
  removeAllListeners(): unknown;
  disconnect(): unknown;
  connect(): unknown;
}

interface SocketManagerOptions {
  createSocket: (token: string) => NotificationSocketLike;
  getToken: () => string | null;
  addTokenListener?: (listener: EventListener) => void;
  removeTokenListener?: (listener: EventListener) => void;
}

export const ACCESS_TOKEN_UPDATED_EVENT = "edw:access-token-updated";
export const APPROVAL_NOTIFICATIONS_UPDATED_EVENT =
  "edw:approval-notifications-updated";
export const SIGNATURE_NOTIFICATIONS_UPDATED_EVENT =
  "edw:signature-notifications-updated";

export function createNotificationSocketManager(options: SocketManagerOptions) {
  let socket: NotificationSocketLike | null = null;
  let refCount = 0;

  const notificationListeners = new Set<NotificationSocketListener>();
  const connectListeners = new Set<NotificationConnectListener>();

  const handleIncomingNotification = (incoming: NotificationItem) => {
    notificationListeners.forEach((listener) => listener(incoming));
  };

  const handleConnect = () => {
    connectListeners.forEach((listener) => listener());
  };

  const handleConnectError = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("[Notification Socket] Connection error:", message);
  };

  const handleAccessTokenUpdated: EventListener = (event) => {
    const customEvent = event as CustomEvent<{ accessToken?: string }>;
    const newToken = customEvent.detail?.accessToken;

    if (!newToken) return;

    if (!socket) {
      if (refCount > 0) {
        ensureConnected(newToken);
      }
      return;
    }

    socket.auth = { token: newToken };
    socket.disconnect();
    socket.connect();
  };

  const ensureConnected = (explicitToken?: string) => {
    if (socket) return socket;

    const token = explicitToken ?? options.getToken();
    if (!token) return null;

    socket = options.createSocket(token);
    socket.on("notification:new", handleIncomingNotification as never);
    socket.on("connect", handleConnect as never);
    socket.on("connect_error", handleConnectError as never);
    options.addTokenListener?.(handleAccessTokenUpdated);

    return socket;
  };

  const teardownIfUnused = () => {
    if (refCount > 0 || !socket) return;

    options.removeTokenListener?.(handleAccessTokenUpdated);
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  };

  return {
    subscribe(handlers: {
      onNotification?: NotificationSocketListener;
      onConnect?: NotificationConnectListener;
    }): () => void {
      refCount += 1;

      if (handlers.onNotification) {
        notificationListeners.add(handlers.onNotification);
      }
      if (handlers.onConnect) {
        connectListeners.add(handlers.onConnect);
      }

      ensureConnected();

      let unsubscribed = false;

      return () => {
        if (unsubscribed) return;
        unsubscribed = true;

        refCount = Math.max(0, refCount - 1);

        if (handlers.onNotification) {
          notificationListeners.delete(handlers.onNotification);
        }
        if (handlers.onConnect) {
          connectListeners.delete(handlers.onConnect);
        }

        teardownIfUnused();
      };
    },

    getActiveSubscriberCount() {
      return refCount;
    },

    isConnectedInstanceActive() {
      return socket !== null;
    },
  };
}

export const notificationSocketManager = createNotificationSocketManager({
  createSocket: (token: string): Socket =>
    io(`${getNotificationsSocketUrl()}/notifications`, {
      auth: { token },
      transports: ["websocket"],
      reconnection: true,
      reconnectionAttempts: Infinity,
    }),
  getToken: () =>
    typeof window !== "undefined"
      ? window.sessionStorage.getItem("edw_access_token")
      : null,
  addTokenListener: (listener) => {
    if (typeof window !== "undefined") {
      window.addEventListener(ACCESS_TOKEN_UPDATED_EVENT, listener);
    }
  },
  removeTokenListener: (listener) => {
    if (typeof window !== "undefined") {
      window.removeEventListener(ACCESS_TOKEN_UPDATED_EVENT, listener);
    }
  },
});
