// Helper fullscreen yang murni: tidak menyentuh `document`/`window` global,
// hanya objek struktural. Dengan begitu bisa diuji di environment node dan
// dipakai ulang oleh tombol aplikasi maupun pemindai kamera.

export interface FullscreenDocument {
  fullscreenEnabled?: boolean;
  webkitFullscreenEnabled?: boolean;
  fullscreenElement?: unknown;
  webkitFullscreenElement?: unknown;
  exitFullscreen?: () => Promise<void> | void;
  webkitExitFullscreen?: () => Promise<void> | void;
}

export interface FullscreenElement {
  requestFullscreen?: () => Promise<void> | void;
  webkitRequestFullscreen?: () => Promise<void> | void;
}

export const FULLSCREEN_EVENTS = ["fullscreenchange", "webkitfullscreenchange"] as const;

/** Browser mendukung Fullscreen API (standar atau prefixed WebKit). */
export function supportsFullscreen(doc: FullscreenDocument | null | undefined): boolean {
  if (!doc) return false;
  return Boolean(doc.fullscreenEnabled) || Boolean(doc.webkitFullscreenEnabled);
}

/** Elemen yang sedang fullscreen, atau null bila tidak ada. */
export function getFullscreenElement(
  doc: FullscreenDocument | null | undefined
): unknown | null {
  if (!doc) return null;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

/** Minta satu elemen masuk fullscreen; reject bila tidak ada API yang tersedia. */
export async function requestElementFullscreen(
  el: FullscreenElement | null | undefined
): Promise<void> {
  const request = el?.requestFullscreen ?? el?.webkitRequestFullscreen;
  if (!request) {
    throw new Error("Fullscreen tidak didukung");
  }
  // Beberapa implementasi (webkit) mengembalikan undefined, jadi hasilnya
  // dinormalisasi dengan `await Promise.resolve(...)`.
  await Promise.resolve(request.call(el));
}

/** Keluar dari fullscreen; resolve diam-diam bila API tidak tersedia. */
export async function exitFullscreen(
  doc: FullscreenDocument | null | undefined
): Promise<void> {
  const exit = doc?.exitFullscreen ?? doc?.webkitExitFullscreen;
  if (!exit) return;
  await Promise.resolve(exit.call(doc));
}
