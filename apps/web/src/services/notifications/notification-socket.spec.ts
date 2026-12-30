import { describe, expect, it, vi } from "vitest";

import {
  createNotificationSocketManager,
  type NotificationSocketLike,
} from "./notification-socket.ts";

function createFakeSocket(): NotificationSocketLike & {
  emitEvent: (event: string, payload?: unknown) => void;
  disconnected: boolean;
  connectCalls: number;
  disconnectCalls: number;
  removeAllListenersCalls: number;
} {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();

  const fake = {
    auth: {} as Record<string, unknown>,
    disconnected: false,
    connectCalls: 0,
    disconnectCalls: 0,
    removeAllListenersCalls: 0,
    on(event: string, listener: (...args: never[]) => void) {
      const existing = listeners.get(event) ?? [];
      existing.push(listener as (...args: unknown[]) => void);
      listeners.set(event, existing);
    },
    removeAllListeners() {
      fake.removeAllListenersCalls += 1;
      listeners.clear();
    },
    disconnect() {
      fake.disconnected = true;
      fake.disconnectCalls += 1;
    },
    connect() {
      fake.disconnected = false;
      fake.connectCalls += 1;
      fake.emitEvent("connect");
    },
    emitEvent(event: string, payload?: unknown) {
      const list = listeners.get(event) ?? [];
      list.forEach((cb) => cb(payload));
    },
  };

  return fake;
}

describe("createNotificationSocketManager", () => {
  it("shares one single Socket.IO connection across DashboardSidebar and NotificationCenter", () => {
    const fakeSocket = createFakeSocket();
    const createSocket = vi.fn(() => fakeSocket);
    const manager = createNotificationSocketManager({
      createSocket,
      getToken: () => "jwt-token-1",
    });

    const sidebarHandler = vi.fn();
    const centerHandler = vi.fn();

    const unsubSidebar = manager.subscribe({ onNotification: sidebarHandler });
    const unsubCenter = manager.subscribe({ onNotification: centerHandler });

    expect(createSocket).toHaveBeenCalledTimes(1);
    expect(manager.getActiveSubscriberCount()).toBe(2);

    fakeSocket.emitEvent("notification:new", {
      id: "notif-1",
      type: "SIGNATURE_REQUEST_SUBMITTED",
    });

    expect(sidebarHandler).toHaveBeenCalledTimes(1);
    expect(centerHandler).toHaveBeenCalledTimes(1);

    // Unsubscribing one keeps the shared socket alive for the other.
    unsubSidebar();
    expect(fakeSocket.disconnectCalls).toBe(0);
    expect(manager.isConnectedInstanceActive()).toBe(true);

    // Unsubscribing the last cleans up listeners and disconnects once.
    unsubCenter();
    expect(fakeSocket.removeAllListenersCalls).toBe(1);
    expect(fakeSocket.disconnectCalls).toBe(1);
    expect(manager.isConnectedInstanceActive()).toBe(false);
  });

  it("prevents duplicate callbacks when the same listener is subscribed and handles idempotent unsubscribe", () => {
    const fakeSocket = createFakeSocket();
    const manager = createNotificationSocketManager({
      createSocket: () => fakeSocket,
      getToken: () => "jwt-token-1",
    });

    const sharedListener = vi.fn();
    const unsub1 = manager.subscribe({ onNotification: sharedListener });
    const unsub2 = manager.subscribe({ onNotification: sharedListener });

    fakeSocket.emitEvent("notification:new", { id: "n-1", type: "SIGNATURE_REQUEST_COMPLETED" });
    expect(sharedListener).toHaveBeenCalledTimes(1);

    unsub1();
    unsub1(); // idempotent
    expect(manager.getActiveSubscriberCount()).toBe(1);

    unsub2();
    expect(manager.getActiveSubscriberCount()).toBe(0);
    expect(fakeSocket.disconnectCalls).toBe(1);
  });

  it("reconnects with refreshed access token and notifies connect listeners", () => {
    const fakeSocket = createFakeSocket();
    let tokenListener: EventListener | undefined;
    const manager = createNotificationSocketManager({
      createSocket: () => fakeSocket,
      getToken: () => "old-token",
      addTokenListener: (listener) => {
        tokenListener = listener;
      },
      removeTokenListener: () => {
        tokenListener = undefined;
      },
    });

    const onConnect = vi.fn();
    const unsub = manager.subscribe({ onConnect });

    expect(tokenListener).toBeDefined();
    tokenListener?.(
      new CustomEvent("edw:access-token-updated", {
        detail: { accessToken: "new-token" },
      }),
    );

    expect(fakeSocket.auth).toEqual({ token: "new-token" });
    expect(fakeSocket.disconnectCalls).toBe(1);
    expect(fakeSocket.connectCalls).toBe(1);
    expect(onConnect).toHaveBeenCalledTimes(1);

    unsub();
    expect(tokenListener).toBeUndefined();
  });
});
