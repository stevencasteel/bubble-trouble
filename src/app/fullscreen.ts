/**
 * src/app/fullscreen.ts — Fullscreen API with the WebKit prefix (iPad
 * Safari). iPhone Safari has no element fullscreen: `supported` is false there
 * and the button stays hidden (Add to Home Screen runs it fullscreen via the
 * web manifest instead).
 *
 * Owner: app agent.
 */

type WebkitDoc = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};
type WebkitEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

const doc = document as WebkitDoc;

export const fullscreenSupported = !!(doc.fullscreenEnabled || doc.webkitFullscreenEnabled);

export function isFullscreen(): boolean {
  return !!(doc.fullscreenElement || doc.webkitFullscreenElement);
}

/** Must be called from a user gesture (key press, pointer up). */
export async function toggleFullscreen(): Promise<void> {
  if (!fullscreenSupported) return;
  try {
    if (isFullscreen()) {
      if (doc.exitFullscreen) await doc.exitFullscreen();
      else await doc.webkitExitFullscreen?.();
      return;
    }
    const el = document.documentElement as WebkitEl;
    if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
    else await el.webkitRequestFullscreen?.();
    // Phones: try to lock landscape while fullscreen (Android Chrome; silently refused elsewhere).
    const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    await o?.lock?.('landscape').catch(() => undefined);
  } catch {
    // Refused (no user activation, iframe without permission): ignore.
  }
}
