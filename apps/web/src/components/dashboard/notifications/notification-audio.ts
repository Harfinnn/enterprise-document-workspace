export interface NotificationAudioElement {
  volume: number;
  preload: string;
  muted: boolean;
  currentTime: number;
  play(): Promise<void>;
  pause(): void;
  addEventListener?(event: string, handler: () => void): void;
  removeEventListener?(event: string, handler: () => void): void;
}

export const DEFAULT_NOTIFICATION_SOUND_PATH = "/sounds/notification.mp3";
export const DEFAULT_NOTIFICATION_SOUND_VOLUME = 0.7;

export function shouldPlayNotificationSound(
  notification: { id?: string; readAt?: string | null },
  processedIds: ReadonlySet<string>,
): boolean {
  if (!notification?.id) return false;
  if (processedIds.has(notification.id)) return false;
  if (notification.readAt) return false;
  return true;
}

export function createNotificationAudioController(options: {
  createAudio?: () => NotificationAudioElement;
  volume?: number;
  onUnlocked?: () => void;
  onError?: (error: unknown) => void;
}) {
  const volume = options.volume ?? DEFAULT_NOTIFICATION_SOUND_VOLUME;
  const createAudio =
    options.createAudio ??
    (() => new Audio(DEFAULT_NOTIFICATION_SOUND_PATH) as unknown as NotificationAudioElement);

  let audio: NotificationAudioElement | null = null;
  let unlocked = false;
  let unlocking = false;
  let playingNotification = false;
  let pendingPlay = false;

  const handleEnded = () => {
    playingNotification = false;
  };

  const init = () => {
    if (audio) return audio;
    const instance = createAudio();
    instance.volume = volume;
    instance.preload = "auto";
    instance.muted = false;
    instance.addEventListener?.("ended", handleEnded);
    audio = instance;
    return instance;
  };

  const play = (): Promise<void> => {
    const instance = audio ?? init();
    if (!instance) return Promise.resolve();

    instance.muted = false;
    instance.volume = volume;
    instance.currentTime = 0;
    playingNotification = true;

    return instance
      .play()
      .then(() => {
        unlocked = true;
        pendingPlay = false;
        options.onUnlocked?.();
      })
      .catch((error: unknown) => {
        playingNotification = false;
        const name =
          typeof error === "object" && error !== null && "name" in error
            ? String((error as { name?: unknown }).name)
            : "";

        if (name === "NotAllowedError") {
          unlocked = false;
          pendingPlay = true;
        }

        options.onError?.(error);
      });
  };

  const unlock = (): Promise<void> => {
    if (unlocked || unlocking || playingNotification) {
      return Promise.resolve();
    }

    const instance = audio ?? init();
    if (!instance) return Promise.resolve();

    unlocking = true;
    instance.muted = true;

    return instance
      .play()
      .then(() => {
        // Only rewind if a real notification didn't start playing during unlock.
        if (!playingNotification) {
          instance.pause();
          instance.currentTime = 0;
          instance.muted = false;
        }
        unlocked = true;
        unlocking = false;
        options.onUnlocked?.();

        if (pendingPlay && !playingNotification) {
          pendingPlay = false;
          return play();
        }
      })
      .catch(() => {
        if (!playingNotification) {
          instance.muted = false;
        }
        unlocking = false;
      });
  };

  const destroy = () => {
    if (!audio) return;
    audio.removeEventListener?.("ended", handleEnded);
    audio.pause();
    audio.muted = false;
    audio = null;
    playingNotification = false;
    unlocking = false;
    pendingPlay = false;
    unlocked = false;
  };

  return {
    init,
    unlock,
    play,
    destroy,
    isUnlocked: () => unlocked,
    hasPendingPlay: () => pendingPlay,
  };
}
