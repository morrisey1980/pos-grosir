// Helper murni untuk pemindaian barcode (scanner HID & kamera).
// Tidak menyentuh DOM agar mudah diuji di environment node.

/**
 * Bersihkan hasil scan: buang CR/LF dan karakter kontrol lain, lalu trim.
 * Case TIDAK diubah karena Code128 bersifat case-sensitive.
 */
export function normalizeScanCode(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .trim();
}

/**
 * Kode dianggap masuk akal bila minimal 4 karakter dan tidak mengandung
 * whitespace internal (spasi hasil ketikan manual biasanya bukan barcode).
 */
export function isPlausibleScan(value: string): boolean {
  const code = normalizeScanCode(value);
  return code.length >= 4 && !/\s/.test(code);
}

/** Label kamera yang ramah, dengan fallback "Kamera N". */
export function formatCameraLabel(label: string | undefined, index: number): string {
  const trimmed = label?.trim();
  return trimmed || `Kamera ${index + 1}`;
}

const BACK_CAMERA_HINT = /back|belakang|rear|environment|camera\s*0/i;

/**
 * Pilih kamera belakang bila tersedia, jika tidak pakai device pertama.
 * Mengembalikan string kosong bila daftar kosong (biar browser memilih default).
 */
export function pickPreferredCamera(
  devices: Array<{ deviceId: string; label: string }>
): string {
  if (devices.length === 0) return "";
  const back = devices.find((device) => BACK_CAMERA_HINT.test(device.label));
  return (back ?? devices[0]).deviceId;
}
