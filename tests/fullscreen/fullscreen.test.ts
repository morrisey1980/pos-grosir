// tests/fullscreen/fullscreen.test.ts — helper fullscreen murni (tanpa DOM).

import { describe, expect, it, vi } from "vitest";
import {
  FULLSCREEN_EVENTS,
  exitFullscreen,
  getFullscreenElement,
  requestElementFullscreen,
  supportsFullscreen,
} from "@/lib/fullscreen";

describe("supportsFullscreen", () => {
  it("true bila API native tersedia", () => {
    expect(supportsFullscreen({ fullscreenEnabled: true })).toBe(true);
  });

  it("true bila hanya API webkit tersedia", () => {
    expect(supportsFullscreen({ webkitFullscreenEnabled: true })).toBe(true);
  });

  it("false bila tidak ada dukungan / dokumen kosong", () => {
    expect(supportsFullscreen({})).toBe(false);
    expect(supportsFullscreen({ fullscreenEnabled: false })).toBe(false);
    expect(supportsFullscreen(null)).toBe(false);
    expect(supportsFullscreen(undefined)).toBe(false);
  });
});

describe("getFullscreenElement", () => {
  it("mengembalikan elemen native", () => {
    const el = { tag: "shell" };
    expect(getFullscreenElement({ fullscreenElement: el })).toBe(el);
  });

  it("fallback ke elemen webkit", () => {
    const el = { tag: "webkit" };
    expect(getFullscreenElement({ webkitFullscreenElement: el })).toBe(el);
  });

  it("null bila tidak ada elemen aktif", () => {
    expect(getFullscreenElement({})).toBeNull();
    expect(getFullscreenElement(null)).toBeNull();
  });
});

describe("requestElementFullscreen", () => {
  it("memakai requestFullscreen native bila ada", async () => {
    const native = vi.fn(() => Promise.resolve());
    const webkit = vi.fn();
    await requestElementFullscreen({ requestFullscreen: native, webkitRequestFullscreen: webkit });
    expect(native).toHaveBeenCalledTimes(1);
    expect(webkit).not.toHaveBeenCalled();
  });

  it("memakai webkitRequestFullscreen bila native tidak ada", async () => {
    const webkit = vi.fn();
    await requestElementFullscreen({ webkitRequestFullscreen: webkit });
    expect(webkit).toHaveBeenCalledTimes(1);
  });

  it("menerima implementasi yang mengembalikan void", async () => {
    const webkit = vi.fn();
    await expect(
      requestElementFullscreen({ webkitRequestFullscreen: webkit })
    ).resolves.toBeUndefined();
  });

  it("reject bila tidak ada API yang tersedia", async () => {
    await expect(requestElementFullscreen({})).rejects.toThrow("Fullscreen tidak didukung");
    await expect(requestElementFullscreen(null)).rejects.toThrow("Fullscreen tidak didukung");
  });
});

describe("exitFullscreen", () => {
  it("memanggil exitFullscreen native", async () => {
    const native = vi.fn(() => Promise.resolve());
    const webkit = vi.fn();
    await exitFullscreen({ exitFullscreen: native, webkitExitFullscreen: webkit });
    expect(native).toHaveBeenCalledTimes(1);
    expect(webkit).not.toHaveBeenCalled();
  });

  it("fallback ke webkitExitFullscreen", async () => {
    const webkit = vi.fn();
    await exitFullscreen({ webkitExitFullscreen: webkit });
    expect(webkit).toHaveBeenCalledTimes(1);
  });

  it("tidak melempar bila API tidak tersedia", async () => {
    await expect(exitFullscreen({})).resolves.toBeUndefined();
    await expect(exitFullscreen(null)).resolves.toBeUndefined();
  });
});

describe("FULLSCREEN_EVENTS", () => {
  it("mencakup event native dan webkit", () => {
    expect(FULLSCREEN_EVENTS).toContain("fullscreenchange");
    expect(FULLSCREEN_EVENTS).toContain("webkitfullscreenchange");
  });
});
