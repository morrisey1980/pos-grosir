// tests/barcode/scan.test.ts — helper murni scan barcode (tanpa DOM/DB).

import { describe, expect, it } from "vitest";
import {
  formatCameraLabel,
  isPlausibleScan,
  normalizeScanCode,
  pickPreferredCamera,
} from "@/lib/barcode";

describe("normalizeScanCode", () => {
  it("trim spasi dan membuang CR/LF", () => {
    expect(normalizeScanCode(" 12345\r\n")).toBe("12345");
  });

  it("membuang karakter kontrol termasuk NUL", () => {
    expect(normalizeScanCode("89\u0000238\u0007")).toBe("89238");
  });

  it("tidak mengubah case (Code128 case-sensitive)", () => {
    expect(normalizeScanCode("AbC-123")).toBe("AbC-123");
  });
});

describe("isPlausibleScan", () => {
  it("menerima kode minimal 4 karakter tanpa spasi", () => {
    expect(isPlausibleScan("8992387001")).toBe(true);
    expect(isPlausibleScan(" 8992 ")).toBe(true);
  });

  it("menolak kode terlalu pendek", () => {
    expect(isPlausibleScan("123")).toBe(false);
    expect(isPlausibleScan("  \r\n ")).toBe(false);
  });

  it("menolak string dengan spasi internal", () => {
    expect(isPlausibleScan("MIE 001")).toBe(false);
  });
});

describe("formatCameraLabel", () => {
  it("memakai label device bila ada", () => {
    expect(formatCameraLabel("  Back Camera ", 0)).toBe("Back Camera");
  });

  it("fallback ke nomor urut (1-based) saat label kosong", () => {
    expect(formatCameraLabel(undefined, 1)).toBe("Kamera 2");
    expect(formatCameraLabel("   ", 0)).toBe("Kamera 1");
  });
});

describe("pickPreferredCamera", () => {
  const front = { deviceId: "front-1", label: "Front Camera" };
  const back = { deviceId: "back-1", label: "Back Camera" };

  it("mengutamakan kamera belakang/rear/environment", () => {
    expect(pickPreferredCamera([front, back])).toBe("back-1");
    expect(pickPreferredCamera([front, { deviceId: "env", label: "environment" }])).toBe("env");
    expect(pickPreferredCamera([{ deviceId: "cam0", label: "camera 0" }, front])).toBe("cam0");
  });

  it("memakai device pertama bila tidak ada kamera belakang", () => {
    expect(pickPreferredCamera([front, { deviceId: "usb", label: "USB Webcam" }])).toBe("front-1");
  });

  it("mengembalikan string kosong untuk daftar kosong", () => {
    expect(pickPreferredCamera([])).toBe("");
  });
});
