import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_NOTIFICATION_SOUND_VOLUME,
  createNotificationAudioController,
  shouldPlayNotificationSound,
  type NotificationAudioElement,
} from "./notification-audio.ts";

function createFakeAudio() {
  const listeners = new Map<string, Array<() => void>>();
  const audio: NotificationAudioElement & {
    playMock: ReturnType<typeof vi.fn>;
    pauseMock: ReturnType<typeof vi.fn>;
    triggerEnded: () => void;
  } = {
    volume: 1,
    preload: "none",
    muted: false,
    currentTime: 0,
    playMock: vi.fn().mockResolvedValue(undefined),
    pauseMock: vi.fn(),
    play() {
      return audio.playMock();
    },
    pause() {
      audio.pauseMock();
    },
    addEventListener(event, handler) {
      const list = listeners.get(event) ?? [];
      list.push(handler);
      listeners.set(event, list);
    },
    removeEventListener(event, handler) {
      const list = listeners.get(event) ?? [];
      listeners.set(
        event,
        list.filter((item) => item !== handler),
      );
    },
    triggerEnded() {
      (listeners.get("ended") ?? []).forEach((handler) => handler());
    },
  };

  return audio;
}

describe("createNotificationAudioController", () => {
  it("unlocks only once and does not mute or pause on subsequent user interactions", async () => {
    const fakeAudio = createFakeAudio();
    const onUnlocked = vi.fn();
    const controller = createNotificationAudioController({
      createAudio: () => fakeAudio,
      onUnlocked,
    });

    controller.init();
    await controller.unlock();

    expect(controller.isUnlocked()).toBe(true);
    expect(onUnlocked).toHaveBeenCalledTimes(1);
    expect(fakeAudio.muted).toBe(false);
    expect(fakeAudio.pauseMock).toHaveBeenCalledTimes(1);

    // Subsequent interactions must be no-ops.
    fakeAudio.playMock.mockClear();
    fakeAudio.pauseMock.mockClear();
    await controller.unlock();

    expect(fakeAudio.playMock).not.toHaveBeenCalled();
    expect(fakeAudio.pauseMock).not.toHaveBeenCalled();
    expect(fakeAudio.muted).toBe(false);
  });

  it("ensures muted is false and volume is restored when playing a notification", async () => {
    const fakeAudio = createFakeAudio();
    fakeAudio.muted = true;
    fakeAudio.volume = 0;

    const controller = createNotificationAudioController({
      createAudio: () => fakeAudio,
    });

    await controller.play();

    expect(fakeAudio.muted).toBe(false);
    expect(fakeAudio.volume).toBe(DEFAULT_NOTIFICATION_SOUND_VOLUME);
    expect(fakeAudio.currentTime).toBe(0);
    expect(fakeAudio.playMock).toHaveBeenCalledTimes(1);
  });

  it("does not interrupt an actively playing notification when unlock is triggered", async () => {
    const fakeAudio = createFakeAudio();
    const controller = createNotificationAudioController({
      createAudio: () => fakeAudio,
    });

    await controller.play();
    fakeAudio.pauseMock.mockClear();
    fakeAudio.playMock.mockClear();

    await controller.unlock();

    expect(fakeAudio.pauseMock).not.toHaveBeenCalled();
    expect(fakeAudio.playMock).not.toHaveBeenCalled();
    expect(fakeAudio.muted).toBe(false);

    fakeAudio.triggerEnded();
  });

  it("queues playback when blocked by Chrome autoplay policy and plays once after unlock", async () => {
    const fakeAudio = createFakeAudio();
    const notAllowedError = Object.assign(new Error("Autoplay blocked"), {
      name: "NotAllowedError",
    });
    fakeAudio.playMock
      .mockRejectedValueOnce(notAllowedError)
      .mockResolvedValue(undefined);

    const onError = vi.fn();
    const controller = createNotificationAudioController({
      createAudio: () => fakeAudio,
      onError,
    });

    await controller.play();
    expect(controller.hasPendingPlay()).toBe(true);
    expect(controller.isUnlocked()).toBe(false);
    expect(onError).toHaveBeenCalledTimes(1);

    await controller.unlock();
    expect(controller.isUnlocked()).toBe(true);
    expect(controller.hasPendingPlay()).toBe(false);
    expect(fakeAudio.muted).toBe(false);
    // 1 blocked play + 1 unlock play + 1 flushed notification play
    expect(fakeAudio.playMock).toHaveBeenCalledTimes(3);
  });
});

describe("shouldPlayNotificationSound", () => {
  it("plays for unread new SIGNATURE_REQUEST_SUBMITTED and skips duplicates or read items", () => {
    const processedIds = new Set<string>(["old-1"]);

    expect(
      shouldPlayNotificationSound(
        { id: "new-1", readAt: null },
        processedIds,
      ),
    ).toBe(true);
    expect(
      shouldPlayNotificationSound(
        { id: "old-1", readAt: null },
        processedIds,
      ),
    ).toBe(false);
    expect(
      shouldPlayNotificationSound(
        { id: "read-1", readAt: "2026-12-29T00:00:00.000Z" },
        processedIds,
      ),
    ).toBe(false);
  });
});
